import { JwtError, importJwk, signJwt, verifyJwt, type Jwk } from './jwt'

export interface ServiceAccount { client_email: string; private_key: string }
export interface Env {
  /** Cloudflare Workers AI binding (add [ai] binding = "AI" in wrangler.toml). Used for blog drafts. */
  AI?: { run(model: string, input: unknown): Promise<unknown> }
  /** Optional: another Workers AI text model id. Default is Llama 3.3 70B (fast). */
  AI_MODEL?: string
  /** Optional secret: free Pexels API key for stock photos in articles. */
  PEXELS_API_KEY?: string
  /** Optional: the IndexNow key (the same one as the key file in /public) so new articles are announced to Bing right away. */
  INDEXNOW_KEY?: string
  TELEGRAM_BOT_TOKEN?: string // optional: a Telegram message for every automatic article
  TELEGRAM_CHAT_ID?: string
  /** Optional: site name used in prompts. Default Helpnear. */
  SITE_NAME?: string
  /** Optional: the real person who reviews and publishes articles. Stored on each article when published and shown as "Reviewed by" (and as `editor` in the page's structured data). Leave empty to show no name. */
  EDITOR_NAME?: string
  /** Optional: that person's job or credential (shown after the name), for example "Licensed general contractor". Only write what is true. */
  EDITOR_TITLE?: string
  /** Optional. Set to 'true' (wrangler var) to require a verified e-mail again. Off by default. */
  REQUIRE_VERIFIED_EMAIL?: string
  /** Dodo Payments (commission). Secrets: DODO_API_KEY, DODO_WEBHOOK_SECRET (whsec_...). Variables: DODO_PRODUCT_ID (a one-time "pay what you want" product), DODO_ENV ('live' or 'test', default test), DODO_MIN_CENTS (the product's minimum price in cents, default 100). */
  DODO_API_KEY?: string
  DODO_WEBHOOK_SECRET?: string
  DODO_PRODUCT_ID?: string
  DODO_ENV?: string
  DODO_MIN_CENTS?: string
  /** E-mail fallback (optional). Secret RESEND_API_KEY (resend.com) and variable EMAIL_FROM, for example `Helpnear <alerts@yourdomain.com>` (the domain must be verified at Resend).
   *  When both are set, a person who has NO phone/computer alerts turned on gets the same notification by e-mail instead of hearing nothing. Off when either is missing. */
  RESEND_API_KEY?: string
  EMAIL_FROM?: string
  /** Set to 'true' to also e-mail workers about new requests near them (off by default: it can use up a free e-mail quota fast). */
  EMAIL_NEW_REQUESTS?: string
  FIREBASE_SA_JSON: string
  TURNSTILE_SECRET: string
  FIREBASE_PROJECT_ID: string
  FIREBASE_APP_ID: string
  ALLOWED_ORIGINS: string
  SITE_URL: string
  /** Max workers pushed per new request. Keep it small on the Cloudflare free plan (50 subrequests per call). Default 10. */
  MAX_NEW_PUSH?: string
  /** Scheduled fair-use run: subrequest budget (free plan allows 50 per invocation). Default 40. */
  CRON_SUBREQUEST_LIMIT?: string
  /** Scheduled fair-use run: items handled per task per run. Default 5. */
  CRON_MAX_ITEMS?: string
}

const SCOPES = 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore'
let tokenCache: { token: string; exp: number } | null = null

export function parseServiceAccount(env: Env): ServiceAccount {
  let sa: ServiceAccount
  try { sa = JSON.parse(env.FIREBASE_SA_JSON) as ServiceAccount } catch { throw new Error('FIREBASE_SA_JSON is not valid JSON') }
  if (!sa.client_email || !sa.private_key) throw new Error('FIREBASE_SA_JSON is missing client_email or private_key')
  return sa
}

/** OAuth2 access token for the service account (cached until one minute before expiry). */
export async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (tokenCache && tokenCache.exp - 60 > now) return tokenCache.token
  const assertion = await signJwt({ iss: sa.client_email, sub: sa.client_email, scope: SCOPES, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }, sa.private_key)
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  if (!res.ok) throw new Error(`token endpoint HTTP ${res.status}`)
  const json = (await res.json()) as { access_token: string; expires_in: number }
  tokenCache = { token: json.access_token, exp: now + json.expires_in }
  return json.access_token
}

export function resetAccessTokenCache() { tokenCache = null; jwksCache = null }

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
let jwksCache: { keys: Jwk[]; at: number } | null = null
const JWKS_TTL_MS = 3600_000
/** A token with an unknown kid may trigger a refetch at most this often, so random kids cannot turn every request into a call to Google. */
const JWKS_UNKNOWN_KID_REFETCH_MS = 60_000

async function getFirebaseKey(kid: string): Promise<CryptoKey | null> {
  const age = jwksCache ? Date.now() - jwksCache.at : Infinity
  const known = jwksCache?.keys.some((k) => k.kid === kid) ?? false
  if (!jwksCache || age > JWKS_TTL_MS || (!known && age > JWKS_UNKNOWN_KID_REFETCH_MS)) {
    const res = await fetch(JWKS_URL)
    if (!res.ok) throw new Error(`jwks HTTP ${res.status}`)
    jwksCache = { keys: ((await res.json()) as { keys: Jwk[] }).keys, at: Date.now() }
  }
  const jwk = jwksCache.keys.find((k) => k.kid === kid)
  return jwk ? importJwk(jwk) : null
}

/** Request body as a plain object. Anything else (bad JSON, null, an array, a string, more than 100 KB) becomes {} so the caller answers 400, never a crash. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') ?? 0) > 100_000) return {} // declared too big: do not even read it
  let text: string
  try { text = await req.text() } catch { return {} }
  if (text.length > 100_000) return {}
  try {
    const v: unknown = JSON.parse(text)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch { return {} }
}

interface VerifiedUser { uid: string; emailVerified: boolean }

/** Verifies a Firebase Auth ID token (signature, expiry, issuer, audience). */
export async function verifyIdToken(idToken: string, projectId: string, getKey: (kid: string) => Promise<CryptoKey | null> = getFirebaseKey, now = Date.now()): Promise<VerifiedUser> {
  const p = await verifyJwt(idToken, getKey, now)
  if (p.aud !== projectId || p.iss !== `https://securetoken.google.com/${projectId}`) throw new JwtError('wrong audience or issuer')
  // The uid goes straight into Firestore document paths, so refuse anything but the characters Firebase Auth generates.
  if (typeof p.sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(p.sub)) throw new JwtError('missing or invalid subject')
  return { uid: p.sub, emailVerified: p.email_verified === true }
}

// ---- Firestore REST (service account bypasses security rules; used only for narrowly scoped reads/writes) ----
export const docsUrl = (projectId: string) => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`

export async function fsFetch(sa: ServiceAccount, url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken(sa)
  return fetch(url, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, 'content-type': 'application/json' } })
}

export type FsFields = Record<string, { stringValue?: string; booleanValue?: boolean; integerValue?: string; doubleValue?: number; timestampValue?: string; arrayValue?: { values?: { stringValue?: string }[] } }>
export const fsString = (f: FsFields | undefined, key: string): string => f?.[key]?.stringValue ?? ''
/** A list of strings (an empty or missing field gives []). */
export const fsStrings = (f: FsFields | undefined, key: string): string[] => (f?.[key]?.arrayValue?.values ?? []).map((v) => v.stringValue ?? '').filter(Boolean)
export const fsBool = (f: FsFields | undefined, key: string): boolean => f?.[key]?.booleanValue === true
export const fsNum = (f: FsFields | undefined, key: string, fallback = 0): number => {
  const v = f?.[key]
  if (!v) return fallback
  if (v.integerValue !== undefined) return Number(v.integerValue)
  return v.doubleValue ?? fallback
}
/** Timestamp field as epoch milliseconds (0 when missing). */
export const fsTime = (f: FsFields | undefined, key: string): number => {
  const t = f?.[key]?.timestampValue
  return t ? Date.parse(t) || 0 : 0
}
