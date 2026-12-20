// Helpnear edge worker. Two jobs:
//  POST /appcheck  : verify a Cloudflare Turnstile token, then mint a Firebase App Check token (custom provider).
//  POST /push      : after a claim changes (accepted, price changed, agreed, done, confirmed, reopened, disputed, reviewed, cancelled), push the other side (FCM HTTP v1).
//  POST /push-new  : after a client posts a request, notify the workers whose service and area match it (in the site's notification list and on their phones).
//  POST /categories: the (public) service list, cached 10 minutes in the worker so visitors do not each read every category from Firestore.
//  POST /push-test : sends a test alert to the caller's own devices and says what Firebase answered.
// Secrets: FIREBASE_SA_JSON, TURNSTILE_SECRET. See worker/README.md.
import { signJwt } from './jwt'
import { runPolicy } from './policy'
import { handleAngles, handleGenerate, handleImages, handlePublish, handleRunNow, runArticleJob } from './articles'
import { pushToAdmins, pushToUser, storeNotification, testPush } from './push'
import { workerWantsRequest } from './areas'
import { handleCheckout, handleDodoWebhook } from './billing'
import { handleNotify } from './notify'
import { handleCategories } from './categories'
import { docsUrl, fsBool, fsFetch, fsString, getAccessToken, parseServiceAccount, readJson, verifyIdToken, type Env, type FsFields, type ServiceAccount } from './google'

const APPCHECK_AUDIENCE = 'https://firebaseappcheck.googleapis.com/google.firebase.appcheck.v1.TokenExchangeService'
const REQUEST_ID = /^[A-Za-z0-9-]{10,60}$/

export function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const h: Record<string, string> = { vary: 'origin' }
  if (origin && allowed.includes(origin)) {
    h['access-control-allow-origin'] = origin
    h['access-control-allow-methods'] = 'POST, OPTIONS'
    h['access-control-allow-headers'] = 'content-type, authorization'
    h['access-control-max-age'] = '86400'
  }
  return h
}

/** A copy of the list in random order (Fisher-Yates with the platform's random numbers). */
function shuffled<T>(list: T[]): T[] {
  const a = list.slice()
  const r = new Uint32Array(a.length)
  crypto.getRandomValues(r)
  for (let i = a.length - 1; i > 0; i--) { const j = r[i] % (i + 1); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

const json = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } })

async function verifyTurnstile(token: string, secret: string, ip: string | null): Promise<boolean> {
  const form = new URLSearchParams({ secret, response: token })
  if (ip) form.set('remoteip', ip)
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })
  if (!res.ok) return false
  return ((await res.json()) as { success?: boolean }).success === true
}

/** Mints an App Check token for the web app using a custom token signed by the service account. */
export async function mintAppCheckToken(env: Env, sa: ServiceAccount): Promise<{ token: string; expireTimeMillis: number }> {
  const now = Math.floor(Date.now() / 1000)
  // The token's lifetime is requested with the `ttl` claim inside the signed custom token (this is how the Admin SDK does it; the REST body has no ttl field).
  // 24 hours (allowed range: 30 minutes to 7 days) means the browser asks this Worker about once a day instead of once an hour.
  const customToken = await signJwt(
    { iss: sa.client_email, sub: sa.client_email, aud: APPCHECK_AUDIENCE, app_id: env.FIREBASE_APP_ID, ttl: '86400s', iat: now, exp: now + 300 },
    sa.private_key,
  )
  const res = await fetch(`https://firebaseappcheck.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/apps/${env.FIREBASE_APP_ID}:exchangeCustomToken`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await getAccessToken(sa)}` },
    body: JSON.stringify({ customToken }),
  })
  if (!res.ok) throw new Error(`exchangeCustomToken HTTP ${res.status}`)
  const out = (await res.json()) as { token: string; ttl?: string }
  const ttl = Number.parseInt(out.ttl ?? '3600', 10) || 3600 // the answer says how long the token really lives
  return { token: out.token, expireTimeMillis: Date.now() + ttl * 1000 }
}

async function handleAppCheck(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const { turnstileToken } = (await readJson(req)) as { turnstileToken?: string }
  if (!turnstileToken || typeof turnstileToken !== 'string' || turnstileToken.length > 2048) return json({ error: 'missing token' }, 400, cors)
  if (!(await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET, req.headers.get('CF-Connecting-IP')))) return json({ error: 'verification failed' }, 403, cors)
  return json(await mintAppCheckToken(env, parseServiceAccount(env)), 200, cors)
}

type PushEvent = 'offer_from_worker' | 'offer_counter' | 'offer_agreed' | 'offer_declined' | 'accepted' | 'quote_updated' | 'agreed' | 'done' | 'confirmed' | 'reopened' | 'reviewed' | 'disputed_by_worker' | 'disputed_by_client' | 'cancelled_by_worker' | 'cancelled_by_client'
/** caller: who may trigger it. status: the claim status that must really be stored ('' = no check). */
const EVENTS: Record<PushEvent, { caller: 'worker' | 'client'; status: string; title: string }> = {
  accepted: { caller: 'worker', status: '', title: 'A worker accepted your request' },
  // price negotiation: there is no claim yet, so these are checked against the offer document instead (status '' = any state, so a decline can still be pushed)
  offer_from_worker: { caller: 'worker', status: '', title: 'A worker suggested a different price' },
  offer_counter: { caller: 'client', status: '', title: 'The client suggested a price' },
  offer_agreed: { caller: 'client', status: '', title: 'The client agreed to your price' },
  offer_declined: { caller: 'client', status: '', title: 'The client declined your price' },
  quote_updated: { caller: 'worker', status: 'accepted', title: 'A worker updated the price or scope. Please review it.' },
  done: { caller: 'worker', status: 'done', title: 'A worker marked your service as done. Please confirm.' },
  cancelled_by_worker: { caller: 'worker', status: 'cancelled', title: 'A worker cancelled' },
  agreed: { caller: 'client', status: '', title: 'The client agreed to your price' },
  confirmed: { caller: 'client', status: 'confirmed', title: 'The client confirmed your service' },
  reopened: { caller: 'client', status: '', title: 'The client says the work is not finished' },
  reviewed: { caller: 'client', status: 'confirmed', title: 'You got a new review' },
  disputed_by_worker: { caller: 'worker', status: 'disputed', title: 'A worker asked an admin to review this service' },
  disputed_by_client: { caller: 'client', status: 'disputed', title: 'The client asked an admin to review this service' },
  cancelled_by_client: { caller: 'client', status: 'cancelled', title: 'The client cancelled' },
}
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/
/** What an admin's phone shows for each step (the admin panel is in Arabic). */
/** Events that are not listed here do not ping the admins (disputes already do through /notify). */
const ADMIN_TITLES: Partial<Record<PushEvent, string>> = {
  accepted: 'عامل قبل طلب', agreed: 'العميل وافق على السعر', done: 'عامل أنهى خدمة', confirmed: 'العميل أكّد الخدمة',
  reopened: 'العميل أعاد فتح الطلب', cancelled_by_worker: 'عامل ألغى طلب', cancelled_by_client: 'عميل ألغى طلب',
}

async function handlePush(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  if (env.REQUIRE_VERIFIED_EMAIL === 'true' && !user.emailVerified) return json({ error: 'email not verified' }, 403, cors)

  const b = (await readJson(req)) as { requestId?: string; event?: string; workerId?: string }
  if (!b.requestId || !REQUEST_ID.test(b.requestId)) return json({ error: 'bad request id' }, 400, cors)
  const requestId = b.requestId
  const event = (b.event ?? 'accepted') as PushEvent
  // Own keys only: EVENTS['__proto__'] / ['constructor'] used to pass this check and skip every authorization step below.
  if (typeof event !== 'string' || !Object.prototype.hasOwnProperty.call(EVENTS, event)) return json({ error: 'bad event' }, 400, cors)
  const spec = EVENTS[event]
  const workerId = spec.caller === 'worker' ? user.uid : b.workerId
  if (!workerId || !USER_ID.test(workerId)) return json({ error: 'bad worker id' }, 400, cors)

  const sa = parseServiceAccount(env)
  const base = docsUrl(env.FIREBASE_PROJECT_ID)
  // The claim must really exist (checked with the service account, not trusted from the client). A price negotiation has no claim yet: its own document proves it.
  const isOffer = event.startsWith('offer_')
  const claim = await fsFetch(sa, isOffer ? `${base}/offers/${requestId}_${workerId}` : `${base}/requests/${requestId}/claims/${workerId}`)
  if (claim.status === 404) return json({ error: isOffer ? 'no offer' : 'no claim' }, 403, cors)
  if (!claim.ok) return json({ error: 'upstream error' }, 502, cors)
  if (spec.status) {
    const status = fsString(((await claim.json()) as { fields?: FsFields }).fields, 'status')
    if (status !== spec.status) return json({ error: 'claim state does not match' }, 409, cors)
  }

  const reqDoc = await fsFetch(sa, `${base}/requests/${requestId}`)
  if (!reqDoc.ok) return json({ error: 'upstream error' }, 502, cors)
  const fields = ((await reqDoc.json()) as { fields?: FsFields }).fields
  const clientId = fsString(fields, 'clientId')
  const title = fsString(fields, 'title').slice(0, 60)
  if (!clientId) return json({ error: 'request not found' }, 404, cors)
  if (spec.caller === 'client' && clientId !== user.uid) return json({ error: 'not the request owner' }, 403, cors)

  // One push per claim and event (repeatable events get a one-hour bucket). Atomic create, 409 when it already exists.
  const logId = event === 'accepted' ? `${requestId}_${workerId}` : `${requestId}_${workerId}_${event}_${Math.floor(Date.now() / 3600_000)}`
  const log = await fsFetch(sa, `${base}/pushLog?documentId=${logId}`, { method: 'POST', body: JSON.stringify({ fields: {} }) })
  if (log.status === 409) return json({ sent: 0, reason: 'already sent' }, 200, cors)
  if (!log.ok) return json({ error: 'upstream error' }, 502, cors)

  const toClient = spec.caller === 'worker'
  const sent = await pushToUser(sa, env, toClient ? clientId : workerId, spec.title, title, `${env.SITE_URL}${toClient ? '/my-requests' : '/dashboard'}`)
  const adminTitle = ADMIN_TITLES[event]
  if (adminTitle) await pushToAdmins(sa, env, adminTitle, title) // the admin's phone hears about every step too (once per claim and event, same log as above)
  return json({ sent }, 200, cors)
}

/** After a client posts a request: push the (few) workers whose service + area match. Matching uses workers.matchKeys. */
async function handlePushNew(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  if (env.REQUIRE_VERIFIED_EMAIL === 'true' && !user.emailVerified) return json({ error: 'email not verified' }, 403, cors)

  const { requestId } = (await readJson(req)) as { requestId?: string }
  if (!requestId || !REQUEST_ID.test(requestId)) return json({ error: 'bad request id' }, 400, cors)

  const sa = parseServiceAccount(env)
  const base = docsUrl(env.FIREBASE_PROJECT_ID)
  const reqDoc = await fsFetch(sa, `${base}/requests/${requestId}`)
  if (!reqDoc.ok) return json({ error: 'upstream error' }, 502, cors)
  const fields = ((await reqDoc.json()) as { fields?: FsFields }).fields
  if (!fields || fsString(fields, 'clientId') !== user.uid) return json({ error: 'not the request owner' }, 403, cors)
  if (fsString(fields, 'status') !== 'open') return json({ sent: 0, reason: 'not open' }, 200, cors)
  const matchKey = fsString(fields, 'matchKey')
  if (!matchKey) return json({ error: 'request has no match key' }, 400, cors)

  // One fan-out per request: atomic create, 409 when it already exists.
  const log = await fsFetch(sa, `${base}/pushLog?documentId=new_${requestId}`, { method: 'POST', body: JSON.stringify({ fields: {} }) })
  if (log.status === 409) return json({ sent: 0, reason: 'already sent' }, 200, cors)
  if (!log.ok) return json({ error: 'upstream error' }, 502, cors)

  const max = Math.min(Math.max(Number.parseInt(env.MAX_NEW_PUSH ?? '8', 10) || 8, 1), 40) // default 8: each worker costs 4 subrequests (notification + device list + 2 sends) inside the free plan's 50
  const [city, state, area] = [fsString(fields, 'city'), fsString(fields, 'state'), fsString(fields, 'area')]
  const q = await fsFetch(sa, `${base}:runQuery`, {
    method: 'POST',
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'workers' }], where: { fieldFilter: { field: { fieldPath: 'matchKeys' }, op: 'ARRAY_CONTAINS', value: { stringValue: matchKey } } }, limit: Math.min(max * 3, 60) } }), // a few more than we will push: some are dropped below (not their city or neighborhood)
  })
  if (!q.ok) return json({ error: 'upstream error' }, 502, cors)
  const rows = shuffled(((await q.json()) as { document?: { name: string; fields?: FsFields } }[]).filter((r) => r.document)) // random order: with more matching workers than the cap, every worker gets a turn instead of the same first few every time
  const title = `${fsString(fields, 'categoryName')}: ${fsString(fields, 'title')}`.slice(0, 100)
  let sent = 0, workers = 0
  for (const r of rows) {
    const d = r.document!
    if (!fsBool(d.fields, 'isListed')) continue
    if (!workerWantsRequest(d.fields, city, state, area)) continue
    const workerId = d.name.split('/').pop() ?? ''
    if (!workerId || workerId === user.uid) continue
    if (workers >= max) break
    workers++
    const where = city ? ` in ${area ? `${area}, ` : ''}${city}` : ''
    await storeNotification(sa, env, workerId, `${requestId}_${workerId}_new`, requestId, 'new_request', `New request${where}: ${title}`) // shows in the site's bell and Notifications page
    sent += await pushToUser(sa, env, workerId, (city ? `New request in ${area ? `${area}, ` : ''}${city}` : 'New request near you').slice(0, 80), title, `${env.SITE_URL}/feed`, 2, env.EMAIL_NEW_REQUESTS === 'true')
  }
  await pushToAdmins(sa, env, 'طلب جديد على الموقع', title)
  return json({ sent, workers }, 200, cors)
}

/** Sends a test alert to the caller's own devices. One call per 30 seconds per person. Tells the owner exactly why an alert does not arrive. */
async function handlePushTest(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  if (!USER_ID.test(user.uid)) return json({ error: 'bad user id' }, 400, cors)
  const sa = parseServiceAccount(env)
  const log = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/pushLog?documentId=test_${user.uid}_${Math.floor(Date.now() / 30_000)}`, { method: 'POST', body: JSON.stringify({ fields: {} }) })
  if (log.status === 409) return json({ error: 'wait 30 seconds before the next test' }, 429, cors)
  if (!log.ok) return json({ error: 'upstream error', status: log.status }, 502, cors)
  return json(await testPush(sa, env, user.uid, `${env.SITE_URL}/notifications`), 200, cors)
}

/** Admin-only: runs the fair-use rules now (the same code the schedule runs), so an admin can check it works. */
async function handleRunPolicy(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  const sa = parseServiceAccount(env)
  const admin = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/admins/${user.uid}`)
  if (!admin.ok) return json({ error: 'admins only' }, 403, cors)
  return json(await runPolicy(env), 200, cors)
}

export default {
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    ctx.waitUntil(runArticleJob(env).then((r) => { if (r.ran) console.log('article job', JSON.stringify(r)) }).catch((e) => console.error('article job failed', e instanceof Error ? e.message : e)))
    ctx.waitUntil(runPolicy(env).then((r) => console.log('fair-use run', JSON.stringify(r))).catch((e) => console.error('fair-use run failed', e instanceof Error ? e.message : e)))
  },
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req.headers.get('origin'), env)
    // A missing variable used to crash here (Cloudflare error 1101). Say what is wrong instead.
    if (!env.ALLOWED_ORIGINS || !env.FIREBASE_PROJECT_ID) return json({ error: 'worker is not configured: set ALLOWED_ORIGINS and FIREBASE_PROJECT_ID under Settings > Variables and secrets, then Deploy' }, 503, cors)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, cors)
    const path = new URL(req.url).pathname
    try {
      if (path === '/appcheck') return await handleAppCheck(req, env, cors)
      if (path === '/push') return await handlePush(req, env, cors)
      if (path === '/push-new') return await handlePushNew(req, env, cors)
      if (path === '/push-test') return await handlePushTest(req, env, cors)
      if (path === '/categories') return await handleCategories(env, cors)
      if (path === '/notify') return await handleNotify(req, env, cors)
      if (path === '/billing/checkout') return await handleCheckout(req, env, cors)
      if (path === '/webhooks/dodo') return await handleDodoWebhook(req, env, cors)
      if (path === '/run-policy') return await handleRunPolicy(req, env, cors)
      if (path === '/articles/angles') return await handleAngles(req, env, cors)
      if (path === '/articles/generate') return await handleGenerate(req, env, cors)
      if (path === '/articles/publish') return await handlePublish(req, env, cors)
      if (path === '/articles/images') return await handleImages(req, env, cors)
      if (path === '/articles/run-now') return await handleRunNow(req, env, cors)
      return json({ error: 'not found' }, 404, cors)
    } catch (e) {
      console.error('worker error', e instanceof Error ? e.message : e)
      return json({ error: 'internal error' }, 500, cors)
    }
  },
}

