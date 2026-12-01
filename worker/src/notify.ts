// POST /notify: events that have no other server step, so the admin's phone still hears about them. The caller is verified and the event is checked
// against the real data (a user cannot make the admin's phone buzz with something that did not happen), once per event, with a daily cap per caller.
import { docsUrl, fsFetch, fsString, fsTime, parseServiceAccount, verifyIdToken, type Env } from './google'
import { firstTime, pushToAdmins } from './push'

const json = (body: unknown, status: number, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } })
const REQUEST_ID = /^[A-Za-z0-9-]{10,60}$/
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/

export async function handleNotify(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let user
  try { user = await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID) } catch { return json({ error: 'unauthorized' }, 401, cors) }
  const b = (await req.json().catch(() => ({}))) as { event?: string; requestId?: string; workerId?: string }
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
  return json({ error: 'bad event' }, 400, cors)
}
