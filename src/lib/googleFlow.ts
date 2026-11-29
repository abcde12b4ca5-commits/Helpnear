import type { Role } from './types'

// Google sign-in on phones and in the installed app.
// A popup is unreliable there (the phone can reload the page while the popup is open, the installed app has no real popups, and browsers keep
// Firebase's helper page from sharing storage with the site). So on those devices sign-in goes to Google in the same window and comes back (the
// "redirect" flow), with Firebase's helper page served from the site's own address (functions/__/auth and functions/__/firebase proxy it).
// Computers keep the popup. The one setup needed is in Google Cloud: see docs/google-signin-mobile.md.

export type GoogleIntent = { mode: 'signup'; role: Role; displayName: string } | { mode: 'signin' }
const INTENT = 'hn-google-intent'
const ERROR = 'hn-google-error'

export const authDomainIsThisSite = (authDomain: string | undefined, host: string = location.host) => !!authDomain && authDomain.trim().toLowerCase() === host.toLowerCase()
export const looksLikePhone = (ua: string = navigator.userAgent, touchPoints: number = navigator.maxTouchPoints, platform: string = navigator.platform) =>
  /android|iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1)
export function isInstalledApp(): boolean {
  try {
    return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches
  } catch { return false }
}
/** True on phones, tablets and the installed app (never on a developer's own computer, where there is no proxy). */
export function sameSiteHandlerWanted(phone: boolean = looksLikePhone(), installed: boolean = isInstalledApp(), hostname: string = location.hostname): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1') return false
  return phone || installed
}
/** Inside the installed app on a phone Android opens Google's page in a separate tab, so the sign-in state saved before leaving is gone when the
 *  person comes back ("missing initial state"). Neither the popup nor the redirect can work there, so Google sign-in is not started and the person is told what to do. */
export const googleBlockedInApp = (phone: boolean = looksLikePhone(), installed: boolean = isInstalledApp()) => phone && installed
export const GOOGLE_IN_APP_MESSAGE = 'Google sign-in cannot finish inside the installed app on a phone. Open Helpnear in your phone\'s browser and sign in with Google there, then open the app again (you will usually be signed in already). Or sign in here with your email and password.'

/** Redirect flow exactly where the popup does not work. */
export const shouldRedirectForGoogle = () => sameSiteHandlerWanted()

export function saveIntent(i: GoogleIntent) { try { sessionStorage.setItem(INTENT, JSON.stringify(i)) } catch { /* storage blocked: sign-in still starts, the result just cannot be finished here */ } }
export function takeIntent(): GoogleIntent | null {
  try {
    const raw = sessionStorage.getItem(INTENT)
    if (!raw) return null
    sessionStorage.removeItem(INTENT)
    const i = JSON.parse(raw) as GoogleIntent
    if (i.mode === 'signin') return i
    if (i.mode === 'signup' && (i.role === 'client' || i.role === 'worker') && typeof i.displayName === 'string') return i
  } catch { /* unreadable: ignored */ }
  return null
}
export function saveError(message: string) { try { sessionStorage.setItem(ERROR, message) } catch { /* shown nowhere: the person just sees the form again */ } }
export function takeError(): string | null {
  try { const m = sessionStorage.getItem(ERROR); if (m) sessionStorage.removeItem(ERROR); return m } catch { return null }
}
