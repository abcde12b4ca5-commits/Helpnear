// Push helpers shared by the edge worker routes (FCM HTTP v1 with the service account).
import { docsUrl, fsFetch, fsString, type Env, type FsFields, type ServiceAccount } from './google'

/** A short double buzz then a long one: the same pattern for every Helpnear notification, so it is recognisable even when the phone is silent. */
export const VIBRATE = [120, 60, 120, 60, 240]

/** Sends one notification to every stored device token of a user (max pageSize). Removes tokens FCM says are stale. */
export async function pushToUser(sa: ServiceAccount, env: Env, userId: string, title: string, body: string, link: string, pageSize = 20): Promise<number> {
  const tokensRes = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/users/${userId}/tokens?pageSize=${pageSize}`)
  if (!tokensRes.ok) return 0
  const docs = ((await tokensRes.json()) as { documents?: { name: string; fields?: FsFields }[] }).documents ?? []
  let sent = 0
  const icon = /^https?:\/\//.test(link) ? new URL('/icon-192.png', link).href : undefined
  for (const d of docs) {
    const token = fsString(d.fields, 'token')
    if (!token) continue
    const res = await fsFetch(sa, `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
      method: 'POST',
      // the logo shows next to the notification; the vibration pattern is the site's own signature
      body: JSON.stringify({ message: { token, notification: { title, body }, webpush: { notification: { icon, vibrate: VIBRATE, badge: icon }, fcm_options: { link } } } }),
    })
    if (res.ok) sent++
    else if (res.status === 404 || res.status === 400) await fsFetch(sa, `https://firestore.googleapis.com/v1/${d.name}`, { method: 'DELETE' }) // stale token
  }
  return sent
}

/** Pushes every admin's phone (the people listed in the admins collection). Capped so one event stays well inside the 50-subrequest limit
 *  of the Cloudflare free plan: at most `maxAdmins` admins and 2 devices each. Never throws: an admin alert must not break the action behind it. */
export async function pushToAdmins(sa: ServiceAccount, env: Env, title: string, body: string, path = '/admin', maxAdmins = 3): Promise<number> {
  try {
    const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/admins?pageSize=${maxAdmins}`)
    if (!res.ok) return 0
    const docs = ((await res.json()) as { documents?: { name: string }[] }).documents ?? []
    let sent = 0
    for (const d of docs) {
      const uid = d.name.split('/').pop() ?? ''
      if (uid) sent += await pushToUser(sa, env, uid, title.slice(0, 80), body.slice(0, 140), `${env.SITE_URL}${path}`, 2)
    }
    return sent
  } catch (e) {
    console.error('admin push failed', e instanceof Error ? e.message : e)
    return 0
  }
}

/** Creates pushLog/{id}; false when it already exists (so the same event is announced only once). */
export async function firstTime(sa: ServiceAccount, env: Env, id: string): Promise<boolean> {
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/pushLog?documentId=${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ fields: {} }) })
  return res.ok
}
