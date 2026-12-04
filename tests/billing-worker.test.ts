/* eslint-disable @typescript-eslint/no-explicit-any */
// Plan payments in the edge worker (Dodo Payments). Run with: npm run test:worker (no emulator, no network).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { handleCheckout, handleDodoWebhook, verifyWebhook } from '../worker/src/billing'
import { resetAccessTokenCache, type Env } from '../worker/src/google'
import { signJwt } from '../worker/src/jwt'

let pem = ''
let publicJwk: Record<string, unknown> = {}
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const der = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----`
  publicJwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
})
afterEach(() => { vi.unstubAllGlobals(); resetAccessTokenCache() })

const SECRET_RAW = 'super-secret-signing-key-for-tests'
const SECRET = `whsec_${btoa(SECRET_RAW)}`
const D = 'projects/proj/databases/(default)/documents'
const s = (v: string) => ({ stringValue: v })
const i = (n: number) => ({ integerValue: String(n) })
const bool = (v: boolean) => ({ booleanValue: v })
const t = (ms: number) => ({ timestampValue: new Date(ms).toISOString() })
const INV = 'a'.repeat(32)

const env = (over: Partial<Env> = {}): Env => ({
  FIREBASE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }), TURNSTILE_SECRET: '', FIREBASE_PROJECT_ID: 'proj', FIREBASE_APP_ID: '',
  ALLOWED_ORIGINS: 'https://site.test', SITE_URL: 'https://site.test', DODO_API_KEY: 'dodo-key', DODO_WEBHOOK_SECRET: SECRET, DODO_PRODUCT_ID: 'pdt_1', DODO_ENV: 'test', DODO_MIN_CENTS: '100', ...over,
})

async function sign(raw: string, id = 'msg_1', timestamp = String(Math.floor(Date.now() / 1000)), secretRaw = SECRET_RAW) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secretRaw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${raw}`)))
  return { id, timestamp, signature: `v1,${btoa(String.fromCharCode(...sig))}` }
}
const webhookReq = async (body: object, over: { id?: string; timestamp?: string; secretRaw?: string } = {}) => {
  const raw = JSON.stringify(body)
  const h = await sign(raw, over.id, over.timestamp, over.secretRaw)
  return new Request('https://w.test/webhooks/dodo', { method: 'POST', body: raw, headers: { 'webhook-id': h.id, 'webhook-timestamp': h.timestamp, 'webhook-signature': h.signature } })
}

interface Call { method: string; url: string; body: any }
/** A small fake of Firestore REST + Dodo + FCM. `docs` is path -> document; commits are recorded; `failCommits` makes the first N commits fail (a concurrent change). */
function fake(opts: { docs?: Record<string, any>; payment?: any; paymentStatus?: number; failCommits?: number; queryRows?: any[]; dodoCheckout?: any }) {
  const calls: Call[] = []
  let failures = opts.failCommits ?? 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
    if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    if (url.includes('dodopayments.com/payments/')) return opts.payment ? Response.json(opts.payment, { status: opts.paymentStatus ?? 200 }) : new Response('{}', { status: 404 })
    if (url.includes('dodopayments.com/checkouts')) return Response.json(opts.dodoCheckout ?? { checkout_url: 'https://checkout.dodo.test/abc', session_id: 'cks_1' })
    if (url.endsWith(':commit')) { if (failures > 0) { failures--; return new Response('{}', { status: 409 }) } return new Response('{}', { status: 200 }) }
    if (url.endsWith(':runQuery')) return Response.json(opts.queryRows?.length ? opts.queryRows : [{ readTime: 'x' }])
    if (method === 'GET') {
      const path = url.split('/documents/')[1]?.split('?')[0] ?? ''
      if (path === 'admins') return Response.json({ documents: [{ name: `${D}/admins/adm1` }] })
      if (path.endsWith('/tokens')) return Response.json({ documents: [{ name: `${D}/${path}/t1`, fields: { token: s('tok') } }] })
      const found = opts.docs?.[path]
      return found ? Response.json(found) : new Response('{}', { status: 404 })
    }
    return new Response('{}', { status: 200 })
  }))
  return calls
}
const commits = (calls: Call[]) => calls.filter((c) => c.url.endsWith(':commit'))

const invoiceDoc = (over: Record<string, unknown> = {}) => ({
  name: `${D}/invoices/${INV}`, updateTime: '2026-11-10T10:00:00Z',
  fields: { userId: s('w1'), side: s('worker'), packageId: s('pkg1'), packageName: s('Starter'), jobs: i(20), chargeCents: i(1500), status: s('pending'), sessionId: s('cks_1'), checkoutUrl: s('https://checkout.dodo.test/abc'), createdAt: t(Date.now() - 60_000), ...over },
})
const billingDoc = (over: Record<string, unknown> = {}) => ({
  name: `${D}/billing/w1`, updateTime: '2026-11-10T10:00:01Z',
  fields: { wCount: i(10), wBought: i(5), wKey: s('a:R5:w1'), cCount: i(0), cBought: i(0), cKey: s(''), ...over },
})
const configDoc = (over: Record<string, unknown> = {}) => ({ name: `${D}/config/app`, fields: { feesEnabled: bool(true), freeJobsWorker: i(10), freeJobsClient: i(10), ...over } })
const userDoc = (role = 'worker', status = 'active') => ({ name: `${D}/users/w1`, fields: { role: s(role), status: s(status) } })
const pkgDoc = (over: Record<string, unknown> = {}) => ({ name: `${D}/packages/pkg1`, fields: { name: s('Starter'), role: s('worker'), jobs: i(20), priceCents: i(1500), active: bool(true), ...over } })
const succeeded = (over: Record<string, unknown> = {}) => ({ status: 'succeeded', metadata: { invoiceId: INV, userId: 'w1', side: 'worker', packageId: 'pkg1' }, total_amount: 1500, currency: 'USD', checkout_session_id: 'cks_1', ...over })
const event = { type: 'payment.succeeded', data: { payment_id: 'pay_1' } }

describe('Dodo webhook signature', () => {
  it('accepts a correct signature and rejects a wrong secret, a changed body and an old timestamp', async () => {
    const raw = '{"a":1}'
    const ok = await sign(raw)
    expect(await verifyWebhook(raw, ok, SECRET)).toBe(true)
    expect(await verifyWebhook(raw, await sign(raw, 'msg_1', ok.timestamp, 'another-secret'), SECRET)).toBe(false)
    expect(await verifyWebhook('{"a":2}', ok, SECRET)).toBe(false)
    const old = await sign(raw, 'msg_1', String(Math.floor(Date.now() / 1000) - 3600))
    expect(await verifyWebhook(raw, old, SECRET)).toBe(false)
    expect(await verifyWebhook(raw, { id: null, timestamp: null, signature: null }, SECRET)).toBe(false)
  })
  it('accepts when one of several signatures in the header matches', async () => {
    const raw = '{"a":1}'
    const ok = await sign(raw)
    expect(await verifyWebhook(raw, { ...ok, signature: `v1,AAAA ${ok.signature}` }, SECRET)).toBe(true)
  })
})

describe('Dodo webhook', () => {
  it('rejects a bad signature, and refuses everything while the secrets are not set', async () => {
    fake({})
    expect((await handleDodoWebhook(await webhookReq(event, { secretRaw: 'wrong' }), env(), {})).status).toBe(401)
    expect((await handleDodoWebhook(await webhookReq(event), env({ DODO_WEBHOOK_SECRET: undefined }), {})).status).toBe(503)
  })

  it('credits a paid plan once: marks the invoice paid, adds the plan jobs to the limit, tells the user and the admin', async () => {
    const calls = fake({ payment: succeeded(), docs: { [`invoices/${INV}`]: invoiceDoc(), 'billing/w1': billingDoc() } })
    const res = await handleDodoWebhook(await webhookReq(event), env(), {})
    expect(await res.json()).toEqual({ credited: true })
    const c = commits(calls)
    expect(c).toHaveLength(1)
    const w = c[0].body.writes
    expect(w[0].update.fields.status.stringValue).toBe('paid')
    expect(w[0].currentDocument.updateTime).toBe('2026-11-10T10:00:00Z') // guarded: only a still-pending invoice can be paid
    expect(w[1].update.name).toContain('/notifications/w1/items/pay_')
    const b = w.find((x: any) => x.update.name.endsWith('/billing/w1'))
    expect(b.update.fields.wBought.integerValue).toBe('25') // 5 bought before + 20 in this plan
    expect(Object.keys(b.update.fields)).toEqual(['wBought']) // the jobs used are never touched
    expect(b.currentDocument.updateTime).toBe('2026-11-10T10:00:01Z')
    expect(calls.some((x) => x.url.includes('fcm.googleapis.com'))).toBe(true) // push to the user and to the admin
  })

  it('a person who has no counters yet gets a fresh document with the bought jobs (client side too)', async () => {
    const calls = fake({ payment: succeeded({ metadata: { invoiceId: INV, userId: 'c9', side: 'client' } }), docs: { [`invoices/${INV}`]: invoiceDoc({ userId: s('c9'), side: s('client'), jobs: i(7) }) } })
    expect(await (await handleDodoWebhook(await webhookReq(event), env(), {})).json()).toEqual({ credited: true })
    const b = commits(calls)[0].body.writes.find((x: any) => x.update.name.endsWith('/billing/c9'))
    expect(b.currentDocument).toEqual({ exists: false })
    expect(b.update.fields.cBought.integerValue).toBe('7')
    expect(b.update.fields.cCount.integerValue).toBe('0')
    expect(b.update.fields.wBought.integerValue).toBe('0')
  })

  it('a duplicate delivery of the same payment credits nothing again', async () => {
    const calls = fake({ payment: succeeded(), docs: { [`invoices/${INV}`]: invoiceDoc({ status: s('paid') }), 'billing/w1': billingDoc() } })
    const res = await handleDodoWebhook(await webhookReq(event), env(), {})
    expect(await res.json()).toEqual({ already: true })
    expect(commits(calls)).toHaveLength(0)
  })

  it('does not credit a payment that is smaller than the plan price, or one without a readable amount, and alerts the admin', async () => {
    for (const payment of [succeeded({ total_amount: 100 }), succeeded({ total_amount: undefined })]) {
      const calls = fake({ payment, docs: { [`invoices/${INV}`]: invoiceDoc(), 'billing/w1': billingDoc() } })
      const res = await handleDodoWebhook(await webhookReq(event), env(), {})
      expect(await res.json()).toEqual({ ignored: 'amount' })
      expect(commits(calls)).toHaveLength(0)
      expect(calls.some((x) => x.url.includes('fcm.googleapis.com'))).toBe(true)
    }
  })

  it('does not credit a payment made in another currency even when the number looks big enough, and alerts the admin', async () => {
    for (const currency of ['JPY', 'EGP', undefined]) {
      const calls = fake({ payment: succeeded({ total_amount: 5000, currency }), docs: { [`invoices/${INV}`]: invoiceDoc(), 'billing/w1': billingDoc() } })
      const res = await handleDodoWebhook(await webhookReq(event), env(), {})
      expect(await res.json()).toEqual({ ignored: 'currency' })
      expect(commits(calls)).toHaveLength(0)
      expect(calls.some((c) => c.url.includes('fcm.googleapis.com'))).toBe(true)
    }
  })

  it('does not credit a payment from a different checkout session', async () => {
    const calls = fake({ payment: succeeded({ checkout_session_id: 'cks_other' }), docs: { [`invoices/${INV}`]: invoiceDoc(), 'billing/w1': billingDoc() } })
    expect(await (await handleDodoWebhook(await webhookReq(event), env(), {})).json()).toEqual({ ignored: 'session' })
    expect(commits(calls)).toHaveLength(0)
  })

  it('ignores payments that are not plans, events that are not successes, and unconfirmed payments', async () => {
    fake({ payment: succeeded({ metadata: {} }) })
    expect(await (await handleDodoWebhook(await webhookReq(event), env(), {})).json()).toEqual({ ignored: 'not a plan payment' })
    fake({ payment: succeeded({ status: 'failed' }) })
    expect(await (await handleDodoWebhook(await webhookReq(event), env(), {})).json()).toEqual({ ignored: 'not succeeded' })
    fake({})
    expect(await (await handleDodoWebhook(await webhookReq({ type: 'refund.succeeded', data: {} }), env(), {})).json()).toEqual({ ignored: 'refund.succeeded' })
    fake({ payment: undefined }) // Dodo cannot confirm it: a non-2xx answer makes Dodo retry
    expect((await handleDodoWebhook(await webhookReq(event), env(), {})).status).toBe(502)
  })

  it('reads the counters again and retries when they changed during the payment', async () => {
    const calls = fake({ payment: succeeded(), failCommits: 1, docs: { [`invoices/${INV}`]: invoiceDoc(), 'billing/w1': billingDoc() } })
    expect(await (await handleDodoWebhook(await webhookReq(event), env(), {})).json()).toEqual({ credited: true })
    expect(commits(calls)).toHaveLength(2)
  })
})

describe('plan checkout', () => {
  const req = async (packageId = 'pkg1', uid = 'w1') => new Request('https://w.test/billing/checkout', {
    method: 'POST', headers: { authorization: `Bearer ${await signJwt({ iss: 'https://securetoken.google.com/proj', aud: 'proj', sub: uid, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, email_verified: true }, pem, { kid: 'k1' })}` }, body: JSON.stringify(packageId ? { packageId } : {}) // '' = no plan chosen,
  })
  const docs = (over: Record<string, unknown> = {}) => ({ 'config/app': configDoc(), 'users/w1': userDoc(), 'packages/pkg1': pkgDoc(), ...over })

  it('needs a signed-in user and configured payments', async () => {
    fake({})
    expect((await handleCheckout(new Request('https://w.test/billing/checkout', { method: 'POST' }), env(), {})).status).toBe(401)
    expect((await handleCheckout(await req(), env({ DODO_API_KEY: undefined }), {})).status).toBe(503)
  })

  it('needs a plan id, and refuses while plans are switched off', async () => {
    fake({ docs: docs() })
    expect((await handleCheckout(await req(''), env(), {})).status).toBe(400)
    expect((await handleCheckout(await req('../x'), env(), {})).status).toBe(400)
    fake({ docs: docs({ 'config/app': configDoc({ feesEnabled: bool(false) }) }) })
    expect((await handleCheckout(await req(), env(), {})).status).toBe(409)
  })

  it('creates the invoice and a Dodo checkout for exactly the plan price, read from Firestore', async () => {
    const calls = fake({ docs: docs() })
    const res = await handleCheckout(await req(), env(), {})
    expect(await res.json()).toEqual({ url: 'https://checkout.dodo.test/abc' })
    const dodo = calls.find((c) => c.url.endsWith('dodopayments.com/checkouts'))!
    expect(dodo.url.startsWith('https://test.dodopayments.com')).toBe(true)
    expect(dodo.body.product_cart).toEqual([{ product_id: 'pdt_1', quantity: 1, amount: 1500 }]) // the plan's price, nothing the browser said
    expect(dodo.body.metadata).toMatchObject({ userId: 'w1', side: 'worker', packageId: 'pkg1' })
    expect(dodo.body.metadata.invoiceId).toMatch(/^[a-f0-9]{32}$/)
    expect(dodo.body.return_url).toBe('https://site.test/plans?paid=1')
    const created = calls.find((c) => c.method === 'POST' && c.url.includes('/invoices?documentId='))!
    expect(created.body.fields.chargeCents.integerValue).toBe('1500')
    expect(created.body.fields.jobs.integerValue).toBe('20')
    expect(created.body.fields.status.stringValue).toBe('pending')
  })

  it('uses the live address in live mode', async () => {
    const calls = fake({ docs: docs() })
    await handleCheckout(await req(), env({ DODO_ENV: 'live' }), {})
    expect(calls.find((c) => c.url.endsWith('dodopayments.com/checkouts'))!.url.startsWith('https://live.dodopayments.com')).toBe(true)
  })

  it('refuses a plan for the other role, a switched-off plan, a missing plan and a suspended account', async () => {
    fake({ docs: docs({ 'users/w1': userDoc('client') }) })
    expect((await handleCheckout(await req(), env(), {})).status).toBe(404) // a client cannot buy a worker plan
    fake({ docs: docs({ 'packages/pkg1': pkgDoc({ active: bool(false) }) }) })
    expect((await handleCheckout(await req(), env(), {})).status).toBe(404)
    fake({ docs: docs({ 'packages/pkg1': undefined }) })
    expect((await handleCheckout(await req('nope'), env(), {})).status).toBe(404)
    fake({ docs: docs({ 'users/w1': userDoc('worker', 'suspended') }) })
    expect((await handleCheckout(await req(), env(), {})).status).toBe(403)
  })

  it('refuses a plan priced below the payment minimum of the Dodo product', async () => {
    fake({ docs: docs({ 'packages/pkg1': pkgDoc({ priceCents: i(50) }) }) })
    expect((await handleCheckout(await req(), env({ DODO_MIN_CENTS: '100' }), {})).status).toBe(409)
  })

  it('reuses the unpaid invoice of the same plan instead of creating a second payment', async () => {
    const calls = fake({ docs: docs(), queryRows: [{ document: invoiceDoc() }] })
    const res = await handleCheckout(await req(), env(), {})
    expect(await res.json()).toEqual({ url: 'https://checkout.dodo.test/abc' })
    expect(calls.some((c) => c.url.endsWith('dodopayments.com/checkouts'))).toBe(false)
  })

  it('removes the invoice when Dodo cannot create the payment page', async () => {
    const calls = fake({ docs: docs(), dodoCheckout: {} })
    expect((await handleCheckout(await req(), env(), {})).status).toBe(502)
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/invoices/'))).toBe(true)
  })
})
