// POST /notify: events that have no other server step, so the right phone still hears about them (the admins' phones for a sign-up or a new dispute,
// the two people of a job for an admin's decision on their dispute). The caller is verified and the event is checked
// against the real data (a user cannot make the admin's phone buzz with something that did not happen), once per event, with a daily cap per caller.
import { docsUrl, fsFetch, fsString, fsTime, parseServiceAccount, readJson, verifyIdToken, type Env } from './google'
import { firstTime, pushToAdmins, pushToUser, storeNotification } from './push'

const json = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } })
const REQUEST_ID = /^[A-Za-z0-9-]{10,60}$/
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/

export async function handleNotify(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  const b = (await readJson(req)) as { event?: string; requestId?: string; workerId?: string }
  const sa = parseServiceAccount(env)
  const base = docsUrl(env.FIREBASE_PROJECT_ID)

  if (b.event === 'signup') {
    const u = await fsFetch(sa, `${base}/users/${user.uid}`)
    if (!u.ok) return json({ sent: 0, reason: 'no profile' }, 200, cors)
    const f = ((await u.json()) as { fields?: Record<string, never> }).fields
    // only a profile created in the last hour counts as a new sign-up
    const created = fsTime(f, 'createdAt')
    if (!created || Date.now() - created > 3600_000) return json({ sent: 0, reason: 'not new' }, 200, cors)
    if (!(await firstTime(sa, env, `adm_signup_${user.uid}`))) return json({ sent: 0, reason: 'already sent' }, 200, cors)
    const role = fsString(f, 'role') === 'worker' ? 'عامل' : 'عميل'
    return json({ sent: await pushToAdmins(sa, env, `مستخدم جديد (${role})`, fsString(f, 'displayName').slice(0, 40) || 'تسجيل جديد', '/admin') }, 200, cors)
  }

  if (b.event === 'dispute' && b.requestId && b.workerId && REQUEST_ID.test(b.requestId) && USER_ID.test(b.workerId)) {
    const c = await fsFetch(sa, `${base}/requests/${b.requestId}/claims/${b.workerId}`)
    if (!c.ok) return json({ sent: 0, reason: 'no claim' }, 200, cors)
    const f = ((await c.json()) as { fields?: Record<string, never> }).fields
    if (fsString(f, 'status') !== 'disputed') return json({ sent: 0, reason: 'not disputed' }, 200, cors)
    if (user.uid !== fsString(f, 'clientId') && user.uid !== b.workerId) return json({ error: 'not a party of this job' }, 403, cors)
    if (!(await firstTime(sa, env, `adm_dispute_${b.requestId}_${b.workerId}`))) return json({ sent: 0, reason: 'already sent' }, 200, cors)
    return json({ sent: await pushToAdmins(sa, env, 'نزاع جديد يحتاج مراجعة', fsString(f, 'title').slice(0, 80), '/admin') }, 200, cors)
  }

  // An admin decided a dispute: the client and the worker both hear about it (stored in the app, and on their phones). Only an admin can announce it,
  // and only when the claim really carries a decision (resolveDispute always writes `resolution`, and moves the claim out of "disputed").
  if (b.event === 'dispute_resolved' && b.requestId && b.workerId && REQUEST_ID.test(b.requestId) && USER_ID.test(b.workerId)) {
    const admin = await fsFetch(sa, `${base}/admins/${user.uid}`)
    if (!admin.ok) return json({ error: 'forbidden' }, 403, cors)
    const c = await fsFetch(sa, `${base}/requests/${b.requestId}/claims/${b.workerId}`)
    if (!c.ok) return json({ sent: 0, reason: 'no claim' }, 200, cors)
    const f = ((await c.json()) as { fields?: Record<string, never> }).fields
    const status = fsString(f, 'status')
    if (!f || !('resolution' in f) || !['confirmed', 'accepted', 'cancelled'].includes(status)) return json({ sent: 0, reason: 'not resolved' }, 200, cors)
    const what = status === 'confirmed' ? 'confirmed the service' : status === 'cancelled' ? 'cancelled the service' : 'sent the service back so it can continue'
    const message = `An admin reviewed the dispute and ${what}: ${fsString(f, 'title').slice(0, 80)}`
    // One id per decision and hour: a retry or a second tap creates nothing and pushes nothing, a later decision on the same job is announced again.
    const id = `${b.requestId}_${b.workerId}_resolved_${status}_${Math.floor(Date.now() / 3600_000)}`
    let sent = 0
    for (const [toId, path] of [[fsString(f, 'clientId'), '/my-requests'], [b.workerId, '/dashboard']]) {
      if (!toId || !USER_ID.test(toId)) continue
      if (await storeNotification(sa, env, toId, id, b.requestId, 'system', message)) sent += await pushToUser(sa, env, toId, 'A dispute was decided', message, `${env.SITE_URL}${path}`, 2)
    }
    return json({ sent }, 200, cors)
  }
  return json({ error: 'bad event' }, 400, cors)
}
