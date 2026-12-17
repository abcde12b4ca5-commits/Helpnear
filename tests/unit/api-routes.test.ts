// The site's own /api (Cloudflare Pages Function) serves exactly the routes the app calls. A missing one answers 404 and the app drops the alert silently,
// which is how the admin alerts (sign-up, dispute) never reached anybody when no separate worker was set up.
import { describe, expect, it } from 'vitest'
import { onRequest } from '../../functions/api/[action]'

const call = (action: string, method = 'POST', env: Record<string, unknown> = {}) =>
  onRequest({ request: new Request(`https://x.test/api/${action}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }), env, params: { action } })

describe('the site API routes', () => {
  it.each(['push', 'push-new', 'push-test', 'notify', 'categories'])('%s is served (without the secret it says what is missing, it is not a 404)', async (route) => {
    const r = await call(route)
    expect(r.status).toBe(503)
    expect(((await r.json()) as { error: string }).error).toContain('FIREBASE_SA_JSON')
  })
  it('404s unknown routes and refuses a GET', async () => {
    expect((await call('nope')).status).toBe(404)
    expect((await call('notify', 'GET', { FIREBASE_SA_JSON: '{}' })).status).toBe(405)
  })
  it('every route the app calls through callWorker exists here', async () => {
    const { readFileSync } = await import('node:fs')
    const used = [...readFileSync('src/lib/push.ts', 'utf8').matchAll(/callWorker\('\/([a-z-]+)'/g)].map((m) => m[1])
    expect(used.length).toBeGreaterThan(3)
    for (const route of used) expect((await call(route)).status, route).not.toBe(404)
  })
})
