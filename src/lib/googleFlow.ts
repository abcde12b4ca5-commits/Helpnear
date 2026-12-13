import type { Role } from './types'

// Google sign-in.
//  - Computers: Firebase's popup, as always.
//  - Phones and tablets (the installed app and browser tabs alike, so both behave the same): the site runs the sign-in itself, below.
//    A popup is unreliable on a phone (the phone can reload the page while the popup is open, the installed app has no real popups), and Firebase's
//    own redirect keeps its state in storage that Android does not carry from the app to the Google page and back. The site's own flow keeps its
//    state in localStorage, which every tab and window of the site share, so it survives however the phone hands the person back.
// Google Cloud needs one address in "Authorized redirect URIs": https://<site>/auth/google (see docs/google-signin-mobile.md).

export type GoogleIntent = { mode: 'signup'; role: Role; displayName: string } | { mode: 'signin' }

export const looksLikePhone = (ua: string = navigator.userAgent, touchPoints: number = navigator.maxTouchPoints, platform: string = navigator.platform) =>
  /android|iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1)
export function isInstalledApp(): boolean {
  try {
    return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches
  } catch { return false }
}
/** The site's own flow on phones and tablets. On a developer's own computer (localhost) there is no return address registered, so the popup is used. */
export const ownFlowWanted = (phone: boolean = looksLikePhone(), hostname: string = location.hostname) => phone && hostname !== 'localhost' && hostname !== '127.0.0.1'

/** The message a failed sign-in leaves for the page the person returns to. */
const ERROR = 'hn-google-error'
export function saveError(message: string) { try { sessionStorage.setItem(ERROR, message) } catch { /* shown nowhere: the person just sees the form again */ } }
export function takeError(): string | null {
  try { const m = sessionStorage.getItem(ERROR); if (m) sessionStorage.removeItem(ERROR); return m } catch { return null }
}

// ---- the site's own sign-in: the page sends the person to Google, Google returns to /auth/google with an access token in the address,
// and the page signs in to Firebase with it. What it must remember (a random "state" and what the person was doing) is in localStorage.

/** The public ID of the site's Google sign-in client (the "Web client" Firebase created). It is not a secret; VITE_GOOGLE_CLIENT_ID can override it. */
export const GOOGLE_CLIENT_ID: string = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '511440304742-n3knaaam5rmq7ej8jupjq7ac6h4rltf2.apps.googleusercontent.com'
const OWN_RETURN_PATH = '/auth/google'
const OWN = 'hn-google-oauth'
const OWN_TTL_MS = 15 * 60_000

export function buildGoogleAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'token', scope: 'openid email profile', state, prompt: 'select_account', include_granted_scopes: 'false' })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`
}
const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
const validIntent = (i: unknown): i is GoogleIntent => {
  const x = i as GoogleIntent | null
  return !!x && (x.mode === 'signin' || (x.mode === 'signup' && (x.role === 'client' || x.role === 'worker') && typeof x.displayName === 'string'))
}

/** Remembers the request and sends the person to Google. The returned promise never settles: the page is leaving. */
export function startOwnGoogleFlow(intent: GoogleIntent): Promise<never> {
  const state = randomState()
  try { localStorage.setItem(OWN, JSON.stringify({ state, intent, t: Date.now() })) } catch { return Promise.reject(new Error('Sign-in needs browser storage, which is blocked. Allow site data for Helpnear or sign in with your email and password.')) }
  location.assign(buildGoogleAuthUrl(GOOGLE_CLIENT_ID, location.origin + OWN_RETURN_PATH, state))
  return new Promise<never>(() => undefined)
}

const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
/**
 * This flow returns an ACCESS token (implicit grant). Any website that offers "Sign in with Google" can obtain such a token for a visitor, and the state check
 * above only proves the page was opened by this device, not that the token was issued to Helpnear. So before it is used, Google is asked who the token was
 * issued for, and anything not issued to this site's own client is refused (otherwise a token taken from another site could sign a stranger in as its owner).
 * Fails closed: if Google cannot be asked, nobody is signed in.
 */
export async function assertTokenIsForThisSite(accessToken: string, clientId: string = GOOGLE_CLIENT_ID, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  const fail = () => new Error('Google sign-in could not be verified. Please try again.')
  let info: { aud?: unknown } | null
  try {
    const res = await fetchImpl(`${TOKENINFO_URL}?access_token=${encodeURIComponent(accessToken)}`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!res.ok) throw fail()
    info = (await res.json()) as { aud?: unknown } | null
  } catch { throw fail() }
  if (!info || info.aud !== clientId) throw fail()
}

/** What the return page found, so a failure can be pinned down from a screenshot. Never contains the token itself. */
export type OwnDebug = { savedRequest: boolean; hasHash: boolean; stateMatches: boolean; hasToken: boolean; googleError: string | null }
type OwnReturn = { ok: true; accessToken: string; intent: GoogleIntent; debug: OwnDebug } | { ok: false; message: string; intent?: GoogleIntent; debug: OwnDebug }
export class OwnReturnError extends Error {
  constructor(message: string, readonly debug: OwnDebug) { super(message); this.name = 'OwnReturnError' }
}
/** Reads what Google put in the address (after the #) and checks it belongs to the request this device started. The saved request is used once. */
export function readOwnReturn(hash: string, now: number = Date.now()): OwnReturn {
  let saved: { state?: unknown; intent?: unknown; t?: unknown } | null = null
  try {
    const raw = localStorage.getItem(OWN)
    localStorage.removeItem(OWN)
    saved = raw ? JSON.parse(raw) : null
  } catch { /* unreadable: treated as no saved request */ }
  const p = new URLSearchParams(hash.replace(/^#/, ''))
  const own = saved && typeof saved.state === 'string' && typeof saved.t === 'number' && validIntent(saved.intent) && now - saved.t <= OWN_TTL_MS ? { state: saved.state, intent: saved.intent } : null
  const debug: OwnDebug = { savedRequest: own !== null, hasHash: hash.length > 1, stateMatches: own !== null && p.get('state') === own.state, hasToken: !!p.get('access_token'), googleError: p.get('error') }
  if (!own) return { ok: false, debug, message: 'The sign-in took too long or was started somewhere else. Please try again.' }
  const intent: GoogleIntent = own.intent
  if (!debug.stateMatches) return { ok: false, intent, debug, message: 'Google sign-in could not be verified. Please try again.' }
  if (debug.googleError) return { ok: false, intent, debug, message: debug.googleError === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in did not complete. Please try again.' }
  if (!debug.hasToken) return { ok: false, intent, debug, message: 'Google did not return a sign-in. Please try again.' }
  return { ok: true, accessToken: p.get('access_token')!, intent, debug }
}
