import type { ErrorEvent, Breadcrumb } from '@sentry/browser'

/** Error reporting with Sentry (free Developer plan). Turn it on by setting VITE_SENTRY_DSN (Sentry > Settings > Projects > your project > Client Keys (DSN)) and rebuilding.
 *  Without the DSN nothing is loaded and nothing is sent.
 *  What is on, on purpose: uncaught errors only. What is off: performance tracing, Session Replay, user identity, IP address, console breadcrumbs.
 *  Emails, phone numbers and the query string / hash of every address are removed before anything leaves the browser (see scrubText / scrubUrl).
 *  The Sentry code is fetched as its own file after the page starts, so it never delays the first paint. */

// https://<public key>@<host>.sentry.io/<numeric project id> (a DSN is a public value, it is meant to be in browser code)
const DSN = /^https:\/\/[a-f0-9]{16,64}@[a-z0-9.-]+\.sentry\.io\/\d+$/i

export function isValidDsn(dsn: string | undefined): dsn is string {
  return DSN.test((dsn ?? '').trim())
}

const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g
const PHONE = /(?:\+?\d[\s().-]{0,2}){9,}\d/g

/** Removes email addresses and phone-number-like digit runs from free text. */
export function scrubText(s: string): string {
  return s.replace(EMAIL, '[email]').replace(PHONE, '[phone]')
}

/** Replaces long id-like path segments (Firebase user ids, document ids) with :id. Plain words and hyphenated slugs are left alone. */
function maskIds(path: string): string {
  return path.replace(/[A-Za-z0-9_]{20,}/g, (m) => (/[0-9A-Z]/.test(m) ? ':id' : m))
}

/** Keeps only origin + path (ids masked): the query string and hash can carry invite codes, sign-in tokens or search terms. */
export function scrubUrl(u: string): string {
  try {
    const x = new URL(u, 'https://placeholder.invalid')
    const path = maskIds(x.pathname)
    return u.startsWith('http') ? `${x.origin}${path}` : path
  } catch {
    return maskIds(scrubText(u.split(/[?#]/)[0]))
  }
}

/** Runs on every event just before it is sent. Exported so it can be tested. */
export function scrubEvent<T extends ErrorEvent>(event: T): T {
  if (event.message) event.message = scrubText(event.message)
  for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value)
  if (event.request) {
    if (event.request.url) event.request.url = scrubUrl(event.request.url)
    delete event.request.cookies
    delete event.request.headers
    delete event.request.query_string
  }
  delete event.user
  for (const b of event.breadcrumbs ?? []) {
    if (b.message) b.message = scrubText(b.message)
    const d = b.data as Record<string, unknown> | undefined
    if (d) for (const k of ['url', 'from', 'to']) if (typeof d[k] === 'string') d[k] = scrubUrl(d[k] as string)
  }
  return event
}

function scrubBreadcrumb(b: Breadcrumb): Breadcrumb | null {
  return b.category === 'console' ? null : b // console output can hold anything a developer logged
}

type SentryModule = typeof import('./sentryClient')
let loaded: Promise<SentryModule | null> | null = null

/** Starts Sentry. Returns false (and does nothing) when there is no valid DSN or on the local dev server. Safe to call twice. */
export function initMonitoring(dsn: string | undefined = import.meta.env.VITE_SENTRY_DSN as string | undefined): boolean {
  if (import.meta.env.DEV || !isValidDsn(dsn)) return false
  if (loaded) return true
  const clean = dsn.trim()
  loaded = import('./sentryClient')
    .then((S) => {
      S.init({
        dsn: clean,
        environment: 'production',
        // Sentry 11 replaced sendDefaultPii with dataCollection: everything personal is switched off.
        dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, stackFrameVariables: false, databaseQueryData: false, queues: false },
        maxBreadcrumbs: 20,
        beforeSend: scrubEvent,
        beforeBreadcrumb: scrubBreadcrumb,
        ignoreErrors: ['ResizeObserver loop limit exceeded', 'ResizeObserver loop completed with undelivered notifications', 'Non-Error promise rejection captured'],
        denyUrls: [/^chrome-extension:\/\//i, /^moz-extension:\/\//i, /^safari-(web-)?extension:\/\//i],
      })
      return S
    })
    .catch(() => null) // blocked by an ad blocker or offline: the site must keep working
  return true
}

/** Sends an error that was caught by the error boundary (React does not rethrow those, so Sentry would not see them otherwise). */
export function reportError(error: unknown, componentStack?: string | null): void {
  if (!loaded) return
  void loaded.then((S) => {
    if (!S) return
    S.withScope((scope) => {
      if (componentStack) scope.setExtra('componentStack', scrubText(componentStack).slice(0, 2000))
      S.captureException(error)
    })
  })
}
