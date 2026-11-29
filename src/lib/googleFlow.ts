import type { Role } from './types'

// Google sign-in on phones and in the installed app.
// A popup is unreliable there (the phone can reload the page while the popup is open, and the installed app has no real popups),
// so on those devices we use the redirect flow instead. That flow only works when Firebase's helper page has the site's own address:
// the Cloudflare variable VITE_FIREBASE_AUTH_DOMAIN must be the site's domain (the proxy in functions/__/ serves the helper page).
// Until that is set, nothing changes: the popup is used everywhere, exactly as before.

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
const proxied = () => authDomainIsThisSite(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN)

/** Redirect flow only where it works and where the popup does not. */
export const shouldRedirectForGoogle = () => proxied() && (looksLikePhone() || isInstalledApp())
/** True when Google sign-in is likely to misbehave and the person should know about the alternative. */
export const googleMayFailHere = () => !proxied() && looksLikePhone() && isInstalledApp()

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
