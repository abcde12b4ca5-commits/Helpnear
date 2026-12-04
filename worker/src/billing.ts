// Plan payments with Dodo Payments (see docs/commission.md).
//  POST /billing/checkout : a signed-in person picks a plan (packages/{id}). The worker reads the plan and its price itself (never from the browser),
//                           creates a Dodo checkout session for exactly that price ("pay what you want" product + amount) and returns its URL.
//  POST /webhooks/dodo    : Dodo says a payment succeeded. Verifies the signature, asks Dodo's API for the payment (never trusts the webhook body alone),
//                           checks the amount, then in ONE atomic commit marks the invoice paid and adds the plan's jobs to the person's limit, which lifts the pause.
// The invoice is the lock: it is paid at most once (update-time precondition), so retries and duplicate webhooks cannot credit twice.
import { afterPurchase, EMPTY_BILLING, type BillingDoc, type Side } from '../../src/lib/billingMath'
import type { AppConfig } from '../../src/lib/types'
import { docsUrl, fsBool, fsFetch, fsNum, fsString, fsTime, parseServiceAccount, readJson, verifyIdToken, type Env, type FsFields, type ServiceAccount } from './google'
import { firstTime, pushToAdmins, pushToUser } from './push'

const json = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } })

const str = (v: string) => ({ stringValue: v })
const int = (n: number) => ({ integerValue: String(Math.round(n)) })
const ts = (ms: number) => ({ timestampValue: new Date(ms).toISOString() })
const INVOICE_ID = /^[a-f0-9]{32}$/
const PENDING_REUSE_MS = 2 * 3600_000

interface Doc { name: string; updateTime: string; fields?: FsFields }

const dodoBase = (env: Env): string => (env.DODO_ENV === 'live' ? 'https://live.dodopayments.com' : 'https://test.dodopayments.com')
const minCents = (env: Env): number => Math.max(50, Number.parseInt(env.DODO_MIN_CENTS ?? '100', 10) || 100)

async function getDoc(sa: ServiceAccount, env: Env, path: string): Promise<Doc | null> {
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/${path}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`firestore read ${path}: ${res.status}`)
  return (await res.json()) as Doc
}

export function configFrom(f: FsFields | undefined): AppConfig {
  return { feesEnabled: fsBool(f, 'feesEnabled'), freeJobsWorker: fsNum(f, 'freeJobsWorker', 10), freeJobsClient: fsNum(f, 'freeJobsClient', 10) } as AppConfig
}

export function billingFrom(f: FsFields | undefined): BillingDoc | null {
  if (!f) return null
  return { wCount: fsNum(f, 'wCount'), wBought: fsNum(f, 'wBought'), wKey: fsString(f, 'wKey'), cCount: fsNum(f, 'cCount'), cBought: fsNum(f, 'cBought'), cKey: fsString(f, 'cKey') }
}

/** Counter document after a purchase: the existing one gets only its Bought field raised; a person with no counters yet gets a full document. */
function purchaseWrite(env: Env, userId: string, side: Side, jobs: number, existing: Doc | null): unknown {
  const field = side === 'worker' ? 'wBought' : 'cBought'
  if (existing) {
    const next = afterPurchase(billingFrom(existing.fields), side, jobs)
    return { update: { name: existing.name, fields: { [field]: int(next[field] ?? 0) } }, updateMask: { fieldPaths: [field] }, currentDocument: { updateTime: existing.updateTime } }
  }
  const fresh = { ...EMPTY_BILLING, ...afterPurchase(null, side, jobs) }
  return {
    update: { name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/billing/${userId}`, fields: {
      wCount: int(fresh.wCount), wBought: int(fresh.wBought), wKey: str(''), cCount: int(fresh.cCount), cBought: int(fresh.cBought), cKey: str(''),
    } },
    currentDocument: { exists: false },
  }
}

async function commit(sa: ServiceAccount, env: Env, writes: unknown[]): Promise<boolean> {
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}:commit`, { method: 'POST', body: JSON.stringify({ writes }) })
  return res.ok
}

const notificationWrite = (env: Env, userId: string, id: string, message: string, now: number) => ({
  update: { name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/notifications/${userId}/items/${id}`, fields: { type: str('system'), requestId: str('billing'), fromId: str('system'), message: str(message), read: { booleanValue: false }, createdAt: ts(now) } },
  currentDocument: { exists: false },
})

// ------------------------------------------------------------------ checkout
const PACKAGE_ID = /^[A-Za-z0-9_-]{1,64}$/

export async function handleCheckout(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  if (!env.DODO_API_KEY || !env.DODO_PRODUCT_ID) return json({ error: 'payments are not set up yet' }, 503, cors)
  const body = (await readJson(req)) as { packageId?: string }
  if (!body.packageId || !PACKAGE_ID.test(body.packageId)) return json({ error: 'choose a plan' }, 400, cors)

  const sa = parseServiceAccount(env)
  const cfg = configFrom((await getDoc(sa, env, 'config/app'))?.fields)
  if (!cfg.feesEnabled) return json({ error: 'plans are not active' }, 409, cors)
  const profile = await getDoc(sa, env, `users/${user.uid}`)
  const side: Side | null = fsString(profile?.fields, 'role') === 'worker' ? 'worker' : fsString(profile?.fields, 'role') === 'client' ? 'client' : null
  if (!side || (fsString(profile?.fields, 'status') && fsString(profile?.fields, 'status') !== 'active')) return json({ error: 'this account cannot buy a plan' }, 403, cors)

  // The plan and its price come from Firestore, never from the browser.
  const pkg = await getDoc(sa, env, `packages/${body.packageId}`)
  if (!pkg || !fsBool(pkg.fields, 'active') || fsString(pkg.fields, 'role') !== side) return json({ error: 'this plan is not available' }, 404, cors)
  const jobs = fsNum(pkg.fields, 'jobs')
  const price = fsNum(pkg.fields, 'priceCents')
  if (!Number.isInteger(jobs) || jobs < 1 || !Number.isInteger(price) || price < minCents(env)) return json({ error: 'this plan cannot be bought right now' }, 409, cors) // below the Dodo product minimum, or broken
  const now = Date.now()

  // Reuse an unpaid invoice for the same plan so a double tap or a second tab cannot create two payments for it.
  const q = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}:runQuery`, {
    method: 'POST',
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'invoices' }], where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: str(user.uid) } },
      { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: str('pending') } },
    ] } }, limit: 10 } }),
  })
  if (q.ok) {
    const rows = ((await q.json()) as { document?: Doc }[]).filter((r) => r.document).map((r) => r.document!)
    const same = rows.find((d) => fsString(d.fields, 'packageId') === body.packageId && fsNum(d.fields, 'jobs') === jobs && fsNum(d.fields, 'chargeCents') === price
      && fsString(d.fields, 'checkoutUrl') && now - fsTime(d.fields, 'createdAt') < PENDING_REUSE_MS)
    if (same) return json({ url: fsString(same.fields, 'checkoutUrl') }, 200, cors)
  }

  const id = crypto.randomUUID().replaceAll('-', '')
  const create = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/invoices?documentId=${id}`, {
    method: 'POST',
    body: JSON.stringify({ fields: { userId: str(user.uid), side: str(side), packageId: str(body.packageId), packageName: str(fsString(pkg.fields, 'name').slice(0, 60)), jobs: int(jobs), chargeCents: int(price), status: str('pending'), createdAt: ts(now) } }),
  })
  if (!create.ok) return json({ error: 'upstream error' }, 502, cors)

  const dodo = await fetch(`${dodoBase(env)}/checkouts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.DODO_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      product_cart: [{ product_id: env.DODO_PRODUCT_ID, quantity: 1, amount: price }], // "pay what you want" product: this exact amount is charged
      return_url: `${env.SITE_URL}/plans?paid=1`,
      metadata: { invoiceId: id, userId: user.uid, side, packageId: body.packageId },
    }),
  }).catch(() => null)
  const out = dodo?.ok ? ((await dodo.json().catch(() => null)) as { checkout_url?: string; session_id?: string } | null) : null
  if (!out?.checkout_url) {
    console.error('dodo checkout failed', dodo?.status ?? 'network')
    await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/invoices/${id}`, { method: 'DELETE' })
    return json({ error: 'the payment page could not be created, please try again' }, 502, cors)
  }
  await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/invoices/${id}?updateMask.fieldPaths=checkoutUrl&updateMask.fieldPaths=sessionId`, {
    method: 'PATCH', body: JSON.stringify({ fields: { checkoutUrl: str(out.checkout_url), sessionId: str(out.session_id ?? '') } }),
  })
  return json({ url: out.checkout_url }, 200, cors)
}

// ------------------------------------------------------------------ webhook
const b64 = (s: string): Uint8Array<ArrayBuffer> => { const bin = atob(s); const out = new Uint8Array(new ArrayBuffer(bin.length)); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out }

/** Standard Webhooks: HMAC-SHA256 over "{id}.{timestamp}.{raw body}" with the base64 secret after "whsec_". The header may hold several "v1,<sig>" entries. */
export async function verifyWebhook(raw: string, h: { id: string | null; timestamp: string | null; signature: string | null }, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!h.id || !h.timestamp || !h.signature) return false
  const t = Number(h.timestamp)
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300) return false // replay protection
  try {
    const key = await crypto.subtle.importKey('raw', b64(secret.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    const data = new TextEncoder().encode(`${h.id}.${h.timestamp}.${raw}`)
    for (const part of h.signature.split(' ')) {
      const [version, sig] = part.split(',')
      if (version !== 'v1' || !sig) continue
      if (await crypto.subtle.verify('HMAC', key, b64(sig), data)) return true // constant-time compare
    }
  } catch { /* malformed secret or signature: not verified */ }
  return false
}

interface DodoPayment { status?: string; metadata?: Record<string, string>; total_amount?: number; currency?: string; checkout_session_id?: string }

export async function handleDodoWebhook(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  if (!env.DODO_WEBHOOK_SECRET || !env.DODO_API_KEY) return json({ error: 'payments are not set up yet' }, 503, cors) // fail closed
  const raw = await req.text()
  const ok = await verifyWebhook(raw, { id: req.headers.get('webhook-id'), timestamp: req.headers.get('webhook-timestamp'), signature: req.headers.get('webhook-signature') }, env.DODO_WEBHOOK_SECRET)
  if (!ok) return json({ error: 'bad signature' }, 401, cors)

  let event: { type?: string; data?: { payment_id?: string; id?: string } }
  try { event = JSON.parse(raw) } catch { return json({ error: 'bad body' }, 400, cors) }
  if (event.type !== 'payment.succeeded') return json({ ignored: event.type ?? 'unknown' }, 200, cors)
  const paymentId = event.data?.payment_id ?? event.data?.id
  if (!paymentId || !/^[A-Za-z0-9_-]{4,80}$/.test(paymentId)) return json({ error: 'no payment id' }, 400, cors)

  // Never trust the webhook body alone: read the payment from Dodo with our API key.
  const pay = await fetch(`${dodoBase(env)}/payments/${paymentId}`, { headers: { authorization: `Bearer ${env.DODO_API_KEY}` } }).catch(() => null)
  if (!pay?.ok) return json({ error: 'could not confirm the payment, retry' }, 502, cors) // non-2xx: Dodo retries
  const payment = (await pay.json().catch(() => ({}))) as DodoPayment
  if (payment.status !== 'succeeded') return json({ ignored: 'not succeeded' }, 200, cors)
  const invoiceId = payment.metadata?.invoiceId ?? ''
  if (!INVOICE_ID.test(invoiceId)) return json({ ignored: 'not a plan payment' }, 200, cors)

  const sa = parseServiceAccount(env)
  const alert = (reason: string) => pushToAdmins(sa, env, 'دفعة باقة تحتاج مراجعة', `${reason} (${paymentId})`, '/admin')

  for (let attempt = 0; attempt < 3; attempt++) {
    const invoice = await getDoc(sa, env, `invoices/${invoiceId}`)
    if (!invoice) return json({ ignored: 'unknown invoice' }, 200, cors)
    if (fsString(invoice.fields, 'status') !== 'pending') return json({ already: true }, 200, cors) // paid before: a retry or duplicate

    // The amount really paid must cover the invoice; a cheaper payment (for example through a payment link with copied metadata) never credits it.
    const charge = fsNum(invoice.fields, 'chargeCents')
    // total_amount is in the PAYER's currency (smallest unit). With adaptive currency a payment of 100 yen or 100 piastres would look like 100 cents,
    // so anything that is not USD is never auto-credited: the admin is alerted and decides by hand. (Keep Adaptive Currency off for the plan product.)
    if (payment.currency !== 'USD') {
      console.error('plan payment currency is not USD', invoiceId, payment.currency)
      await alert('عملة الدفع ليست الدولار، راجع الدفعة يدويًا')
      return json({ ignored: 'currency' }, 200, cors)
    }
    if (typeof payment.total_amount !== 'number' || payment.total_amount < charge) {
      console.error('plan payment amount mismatch', invoiceId, payment.total_amount, charge)
      await alert('المبلغ المدفوع لا يطابق الفاتورة')
      return json({ ignored: 'amount' }, 200, cors)
    }
    const sessionId = fsString(invoice.fields, 'sessionId')
    if (typeof payment.checkout_session_id === 'string' && sessionId && payment.checkout_session_id !== sessionId) {
      await alert('جلسة الدفع لا تطابق الفاتورة')
      return json({ ignored: 'session' }, 200, cors)
    }

    const userId = fsString(invoice.fields, 'userId')
    const side: Side = fsString(invoice.fields, 'side') === 'client' ? 'client' : 'worker'
    const jobs = fsNum(invoice.fields, 'jobs')
    const billingDoc = await getDoc(sa, env, `billing/${userId}`)
    const now = Date.now()
    const writes: unknown[] = [
      { update: { name: invoice.name, fields: { status: str('paid'), paymentId: str(paymentId), paidAt: ts(now) } }, updateMask: { fieldPaths: ['status', 'paymentId', 'paidAt'] }, currentDocument: { updateTime: invoice.updateTime } },
      notificationWrite(env, userId, `pay_${invoiceId}`, `Payment received: ${jobs} more jobs added. Your account is active.`, now),
      purchaseWrite(env, userId, side, jobs, billingDoc),
    ]
    if (await commit(sa, env, writes)) {
      await pushToUser(sa, env, userId, 'Payment received', `${jobs} more jobs added to your account.`, `${env.SITE_URL}/plans`, 2)
      if (await firstTime(sa, env, `pay_${invoiceId}`)) await pushToAdmins(sa, env, 'تم شراء باقة', `${fsString(invoice.fields, 'packageName') || 'باقة'} · ${(charge / 100).toFixed(2)} دولار`, '/admin')
      return json({ credited: true }, 200, cors)
    }
    // Someone changed the counters at the same moment (a job accepted while paying): read again and retry.
  }
  return json({ error: 'busy, retry' }, 409, cors) // non-2xx: Dodo retries later
}
