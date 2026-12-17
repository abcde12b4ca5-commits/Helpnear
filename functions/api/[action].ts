// Phone alerts and the service list, served by the site itself (Cloudflare Pages Functions): no separate worker to create or deploy.
//   POST /api/push       a claim changed (accepted, price changed, agreed, done...): notify the other side, in the site and on their phone
//   POST /api/push-new   a client posted a request: notify the workers whose service and area match
//   POST /api/push-test  the "Send a test alert" button: sends to the caller's own devices and says what Firebase answered
//   POST /api/notify     the admins' phones hear about a sign-up or a new dispute; the two people of a job hear about an admin's decision on it
//   POST /api/categories the (public) service list, cached 10 minutes so visitors do not each read every category from Firestore
// The logic is the same tested code the separate worker uses (worker/src); only these routes are exposed here.
// (/notify was missing from this list, so without a separate worker every admin alert answered 404 and was dropped.)
// Needs, in Cloudflare Pages > Settings > Variables and secrets: the secret FIREBASE_SA_JSON (the same one the article tools use).
import worker from '../../worker/src/index'
import type { Env } from '../../worker/src/google'
import { DEFAULT_PROJECT } from '../_lib/project'

const MAX_BODY = 20_000
const ROUTES = new Set(['push', 'push-new', 'push-test', 'notify', 'categories'])
const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export const onRequest = async ({ request, env, params }: { request: Request; env: Record<string, unknown>; params: { action?: string | string[] } }): Promise<Response> => {
  const action = String(Array.isArray(params.action) ? params.action[0] : params.action ?? '')
  if (!ROUTES.has(action)) return reply({ error: 'not found' }, 404)
  if (request.method !== 'POST') return reply({ error: 'method not allowed' }, 405)
  // Every body these routes take is a few hundred bytes of JSON: refuse anything bigger before reading it (a big upload would only cost memory).
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return reply({ error: 'body too large' }, 413)
  const e = env as Partial<Env>
  if (!e.FIREBASE_SA_JSON) return reply({ error: 'Phone alerts are not set up yet: add the secret FIREBASE_SA_JSON in Cloudflare Pages > Settings > Variables and secrets, then redeploy.' }, 503)
  const origin = new URL(request.url).origin
  const full = { ...e, FIREBASE_PROJECT_ID: e.FIREBASE_PROJECT_ID || DEFAULT_PROJECT, ALLOWED_ORIGINS: e.ALLOWED_ORIGINS || origin, SITE_URL: e.SITE_URL || origin } as Env
  // The body is copied as text: building a Request from another Request's stream needs extra options on some runtimes.
  const body = await request.text()
  if (body.length > MAX_BODY) return reply({ error: 'body too large' }, 413) // a request without a content-length header
  const inner = new Request(new URL(`/${action}`, request.url), { method: 'POST', headers: request.headers, body })
  return worker.fetch(inner, full)
}
