import { doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { API_URL, app, auth, db } from './firebase'
import { playChime } from './sound'

const VAPID: string = import.meta.env.VITE_FIREBASE_VAPID_KEY ?? ''

export const pushConfigured = Boolean(VAPID && import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID)

/** The build settings phone alerts need and this site does not have (empty = all present). Names are the Cloudflare Pages variables. */
export function pushConfigIssues(): string[] {
  const missing: string[] = []
  if (!VAPID) missing.push('VITE_FIREBASE_VAPID_KEY')
  if (!import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) missing.push('VITE_FIREBASE_MESSAGING_SENDER_ID')
  return missing
}

export async function pushSupported(): Promise<boolean> {
  if (!pushConfigured || !('serviceWorker' in navigator) || !('Notification' in window)) return false
  const { isSupported } = await import('firebase/messaging')
  return isSupported()
}

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

const isStandalone = (): boolean => (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches
const isIOS = (): boolean => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/**
 * Where this device stands with phone alerts:
 *  'unsupported' push is not set up on this site, or the browser cannot do it (nothing to show),
 *  'install-first' an iPhone or iPad in Safari: Apple only lets a site that was added to the Home Screen send alerts,
 *  'ask' the browser can do it and the person has not been asked yet, 'on' allowed, 'blocked' the person said no in the browser settings.
 */
export type PushStatus = 'unsupported' | 'install-first' | 'ask' | 'on' | 'blocked'
export async function pushStatus(): Promise<PushStatus> {
  if (!pushConfigured) return 'unsupported'
  if (isIOS() && !isStandalone()) return 'install-first'
  if (!(await pushSupported())) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  return Notification.permission === 'granted' ? 'on' : 'ask'
}

/** Registers the service worker and stores this device's FCM token under users/{uid}/tokens (only when it is new for this device). */
async function registerDevice(uid: string): Promise<{ registration: ServiceWorkerRegistration; stored: boolean } | null> {
  const cfg = new URLSearchParams({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? '', authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '', appId: import.meta.env.VITE_FIREBASE_APP_ID ?? '',
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
  })
  const registration = await navigator.serviceWorker.register(`/firebase-messaging-sw.js?${cfg.toString()}`)
  const { getMessaging, getToken } = await import('firebase/messaging')
  const token = await getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: registration })
  if (!token) return null
  const id = await sha(token)
  const mark = `hn:push:${uid}`
  let known = false
  try { known = localStorage.getItem(mark) === id } catch { /* no storage: just write it */ }
  if (!known) {
    await setDoc(doc(db, `users/${uid}/tokens/${id}`), { token, createdAt: serverTimestamp() })
    try { localStorage.setItem(mark, id) } catch { /* no storage */ }
  }
  return { registration, stored: !known }
}

/** Asks permission, registers this device and shows a first alert so the person sees that it works. */
export async function enablePush(uid: string): Promise<'enabled' | 'denied'> {
  if (await Notification.requestPermission() !== 'granted') return 'denied'
  const done = await registerDevice(uid)
  if (!done) return 'denied'
  void done.registration.showNotification('Alerts are on', { body: 'You will get new requests, offers and service updates here, even when the site is closed.', icon: '/icon-192.png', vibrate: [120, 60, 120, 60, 240] } as NotificationOptions)
  return 'enabled'
}

/** Signed-in people who already allowed alerts: keep this device's token fresh (browsers rotate tokens) without asking anything. Silent on every failure. */
export async function refreshPushToken(uid: string): Promise<void> {
  try {
    if (!pushConfigured || !('Notification' in window) || Notification.permission !== 'granted' || !(await pushSupported())) return
    await registerDevice(uid)
  } catch { /* alerts keep working with the stored token */ }
}

/** The number on the installed app's icon (Android and iPhone home-screen apps). Quietly does nothing where the browser has no badges. */
export function showAppBadge(count: number): void {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  try { void (count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.())?.catch(() => undefined) } catch { /* no badge support */ }
}

export type PushEvent = 'offer_from_worker' | 'offer_counter' | 'offer_agreed' | 'offer_declined' | 'accepted' | 'quote_updated' | 'agreed' | 'done' | 'confirmed' | 'reopened' | 'reviewed' | 'disputed_by_worker' | 'disputed_by_client' | 'cancelled_by_worker' | 'cancelled_by_client'

async function callWorker(path: string, body: Record<string, string>): Promise<void> {
  if (!auth.currentUser) return
  try {
    const idToken = await auth.currentUser.getIdToken()
    await fetch(`${API_URL}${path}`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: JSON.stringify(body) }) // keepalive: the alert still goes out if the person closes or leaves the page right after the action
  } catch { /* push is best-effort and never blocks the action */ }
}

/** Fire-and-forget: asks the edge worker to push the other side of a claim. Client-side events must name the worker. */
export function notifyEvent(event: PushEvent, requestId: string, workerId?: string): Promise<void> {
  return callWorker('/push', { requestId, event, ...(workerId ? { workerId } : {}) })
}

/** Fire-and-forget: asks the edge worker to push the workers whose area and service match a new request. */
export function notifyNewRequest(requestId: string): Promise<void> {
  return callWorker('/push-new', { requestId })
}

/** Fire-and-forget: tells the admins' phones about something new that has no other server step (a sign-up, a dispute). The worker checks it really happened. */
export function notifyAdmin(event: 'signup' | 'dispute', requestId?: string, workerId?: string): Promise<void> {
  return callWorker('/notify', { event, ...(requestId ? { requestId } : {}), ...(workerId ? { workerId } : {}) })
}

/** Fire-and-forget: an admin decided a dispute, so the client and the worker both get it in the app and on their phone. The worker checks the decision really exists. */
export function notifyDisputeResolved(requestId: string, workerId: string): Promise<void> {
  return callWorker('/notify', { event: 'dispute_resolved', requestId, workerId })
}

let listening = false
/** While the site is open, a push that arrives shows the notification and plays the site's chime. (In the background the phone uses its own sound.)
 *  Only starts for people who turned push on; everyone else never downloads the messaging code. */
export async function listenForeground(): Promise<void> {
  if (listening || !pushConfigured || !('Notification' in window) || Notification.permission !== 'granted') return
  if (!(await pushSupported())) return
  listening = true
  const { getMessaging, onMessage } = await import('firebase/messaging')
  onMessage(getMessaging(app), (payload) => {
    playChime()
    const n = payload.notification
    if (!n?.title) return
    void navigator.serviceWorker.getRegistration().then((r) => r?.showNotification(n.title ?? '', { body: n.body, icon: '/icon-192.png', vibrate: [120, 60, 120, 60, 240] } as NotificationOptions))
  })
}

/** Asks the worker to send a test alert to this account's devices and turns its answer into plain words (what arrived, or exactly why not). */
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  if (!auth.currentUser) return { ok: false, message: 'Sign in first.' }
  try {
    const idToken = await auth.currentUser.getIdToken()
    const res = await fetch(`${API_URL}/push-test`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: '{}' })
    if (res.status === 429) return { ok: false, message: 'Wait 30 seconds, then try again.' }
    const body = (await res.json().catch(() => ({}))) as { devices?: number; sent?: number; failures?: { status: number; reason: string }[]; error?: string }
    if (!res.ok) return { ok: false, message: `The notification server answered HTTP ${res.status}${body.error ? `: ${body.error}` : ''}.` }
    const { devices = 0, sent = 0, failures = [] } = body
    if (devices === 0 && failures.length === 0) return { ok: false, message: 'No device is saved for this account. Turn on alerts on this phone, then test again.' }
    if (sent > 0 && failures.length === 0) return { ok: true, message: `Sent to ${sent} device${sent === 1 ? '' : 's'}. It should show up in a few seconds. If it does not, check the phone's notification settings for this browser or app.` }
    return { ok: sent > 0, message: `${sent} of ${devices} sent. ${failures.map((f) => f.reason).join(' ')}` }
  } catch {
    return { ok: false, message: 'Could not reach the notification server. Check your internet connection, and that the latest version of the site has finished deploying.' }
  }
}
