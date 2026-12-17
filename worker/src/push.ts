// Push helpers shared by the edge worker routes (FCM HTTP v1 with the service account).
import { docsUrl, fsFetch, fsString, type Env, type FsFields, type ServiceAccount } from './google'

/** A short double buzz then a long one: the same pattern for every Helpnear notification, so it is recognisable even when the phone is silent. */
export const VIBRATE = [120, 60, 120, 60, 240]

/** Sends one notification to every stored device token of a user (max pageSize). Removes tokens FCM says are stale. */
export async function pushToUser(sa: ServiceAccount, env: Env, userId: string, title: string, body: string, link: string, pageSize = 20, emailFallback = true): Promise<number> {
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
  // Nobody heard it on a device (no alerts turned on, or every saved device was stale): send it by e-mail so the news is not lost.
  if (sent === 0 && emailFallback) sent += (await emailToUser(sa, env, userId, title, body, link)) ? 1 : 0
  return sent
}

const EMAIL_OK = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,255}$/

/** E-mails one user through Resend. Does nothing (and returns false) unless RESEND_API_KEY and EMAIL_FROM are set. Never throws:
 *  a mail problem must not break the action behind it. Costs two subrequests (the user's profile and the send), so it is used only
 *  when a push reached nobody. The message carries the same short text as the push and never an address or a phone number. */
export async function emailToUser(sa: ServiceAccount, env: Env, userId: string, title: string, body: string, link: string): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return false
  try {
    const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/users/${userId}`)
    if (!res.ok) return false
    const email = fsString(((await res.json()) as { fields?: FsFields }).fields, 'email').trim()
    if (!EMAIL_OK.test(email)) return false
    const site = env.SITE_URL.replace(/\/+$/, '')
    const text = `${body}\n\nOpen it here: ${link}\n\n---\nYou get this e-mail because you have a Helpnear account and no phone alerts turned on. Turn on alerts at ${site}/notifications and these e-mails stop.`
    const send = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [email], subject: title.slice(0, 120), text }),
    })
    if (!send.ok) console.error('email failed', send.status)
    return send.ok
  } catch (e) {
    console.error('email failed', e instanceof Error ? e.message : e)
    return false
  }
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
      if (uid) sent += await pushToUser(sa, env, uid, title.slice(0, 80), body.slice(0, 140), `${env.SITE_URL}${path}`, 2, false)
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

/** Stores an in-app notification written by the server (the service account is not bound by the Firestore rules). Fixed id, so a repeat does nothing.
 *  True only when it was created now. Never throws: the phone push does not depend on it. */
export async function storeNotification(sa: ServiceAccount, env: Env, userId: string, id: string, requestId: string, type: string, message: string): Promise<boolean> {
  try {
    const fields: FsFields = {
      type: { stringValue: type }, requestId: { stringValue: requestId }, fromId: { stringValue: 'system' },
      message: { stringValue: message.slice(0, 140) }, read: { booleanValue: false }, createdAt: { timestampValue: new Date().toISOString() },
    }
    const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/notifications/${userId}/items?documentId=${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ fields }) })
    return res.ok
  } catch { return false }
}

interface PushTestResult { devices: number; sent: number; failures: { status: number; reason: string }[] }

/** What a failed FCM answer means, in words the site owner can act on. */
function explainFcm(status: number, fcmMessage: string): string {
  const detail = fcmMessage ? ` (${fcmMessage.slice(0, 160)})` : ''
  if (status === 401 || status === 403) return `Firebase refused the sender, HTTP ${status}. Turn on "Firebase Cloud Messaging API" for this Google Cloud project, and check that the worker secret FIREBASE_SA_JSON is a key of the same project.${detail}`
  if (status === 404 || status === 400) return `This device's saved address is no longer valid, so it was removed. Turn alerts off and on again on that device.${detail}`
  return `Firebase answered HTTP ${status}.${detail}`
}

/** Sends a test alert to the caller's own devices (max 5) and reports, per device, what Firebase answered. Used by the "Send a test alert" button. */
export async function testPush(sa: ServiceAccount, env: Env, userId: string, link: string): Promise<PushTestResult> {
  const tokensRes = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/users/${userId}/tokens?pageSize=5`)
  if (!tokensRes.ok) return { devices: 0, sent: 0, failures: [{ status: tokensRes.status, reason: `The saved devices of this account could not be read (HTTP ${tokensRes.status}). Check FIREBASE_PROJECT_ID and FIREBASE_SA_JSON on the worker.` }] }
  const docs = ((await tokensRes.json()) as { documents?: { name: string; fields?: FsFields }[] }).documents ?? []
  const icon = /^https?:\/\//.test(link) ? new URL('/icon-192.png', link).href : undefined
  const out: PushTestResult = { devices: docs.length, sent: 0, failures: [] }
  for (const d of docs) {
    const token = fsString(d.fields, 'token')
    if (!token) continue
    const res = await fsFetch(sa, `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
      method: 'POST',
      body: JSON.stringify({ message: { token, notification: { title: 'Helpnear test alert', body: 'If you can read this on your phone, alerts work.' }, webpush: { notification: { icon, vibrate: VIBRATE, badge: icon }, fcm_options: { link } } } }),
    })
    if (res.ok) { out.sent++; continue }
    let msg = ''
    try { msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? '' } catch { /* no body */ }
    out.failures.push({ status: res.status, reason: explainFcm(res.status, msg) })
    if (res.status === 404 || res.status === 400) await fsFetch(sa, `https://firestore.googleapis.com/v1/${d.name}`, { method: 'DELETE' })
  }
  return out
}
