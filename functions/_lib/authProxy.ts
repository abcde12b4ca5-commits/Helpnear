// Serves Firebase's sign-in helper pages (/__/auth/* and /__/firebase/*) from the site's own address.
// Why: on phones, Google sign-in works reliably only when the helper page has the same address as the site (browsers block it otherwise).
// It does nothing until the Cloudflare variable VITE_FIREBASE_AUTH_DOMAIN is set to the site's own domain (see docs/google-signin-mobile.md).
const DEFAULT_PROJECT = 'helpnear-48ff5' // the same fallback functions/_lib/blog.ts uses

export async function proxyToFirebase({ request, env }: { request: Request; env: Record<string, unknown> }): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 })
  const project = String(env.VITE_FIREBASE_PROJECT_ID || env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT)
  if (!/^[a-z0-9-]{4,40}$/.test(project)) return new Response('Bad project id', { status: 500 })
  const url = new URL(request.url)
  const upstream = `https://${project}.firebaseapp.com${url.pathname}${url.search}`
  const headers = new Headers(request.headers)
  headers.delete('cookie') // nothing here needs the site's cookies
  headers.delete('host')
  const res = await fetch(upstream, {
    method: request.method,
    headers,
    body: request.method === 'POST' ? request.body : undefined,
    redirect: 'manual', // a redirect (to Google) must reach the browser untouched
  })
  const out = new Response(res.body, res)
  out.headers.set('cache-control', url.pathname.endsWith('/handler') ? 'no-store' : out.headers.get('cache-control') ?? 'public, max-age=300')
  return out
}
