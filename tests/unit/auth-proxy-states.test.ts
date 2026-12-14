import { afterEach, describe, expect, it, vi } from 'vitest'
import { proxyToFirebase } from '../../functions/_lib/authProxy'
import { STATE_NAMES, stateName } from '../../src/lib/states'

afterEach(() => vi.unstubAllGlobals())

const call = (url: string, init: RequestInit = {}, env: Record<string, unknown> = {}) => proxyToFirebase({ request: new Request(url, init), env })
const stubFetch = (res: Response = new Response('ok', { headers: { 'cache-control': 'public, max-age=60' } })) => {
  const f = vi.fn().mockResolvedValue(res)
  vi.stubGlobal('fetch', f)
  return f
}

describe('proxyToFirebase (sign-in helper pages served from the site address)', () => {
  it('refuses methods other than GET, POST and HEAD without calling Firebase', async () => {
    const f = stubFetch()
    expect((await call('https://site.example/__/auth/handler', { method: 'DELETE' })).status).toBe(405)
    expect((await call('https://site.example/__/auth/handler', { method: 'PUT', body: 'x' })).status).toBe(405)
    expect(f).not.toHaveBeenCalled()
  })

  it('rejects a project id that is not a plain Firebase id', async () => {
    const f = stubFetch()
    const res = await call('https://site.example/__/auth/handler', {}, { VITE_FIREBASE_PROJECT_ID: 'evil.com/x' })
    expect(res.status).toBe(500)
    expect(f).not.toHaveBeenCalled()
  })

  it('forwards the path and query to the project\'s firebaseapp.com address, redirects untouched', async () => {
    const f = stubFetch()
    await call('https://site.example/__/auth/iframe?apiKey=k&lang=en', {}, { VITE_FIREBASE_PROJECT_ID: 'my-proj-1' })
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://my-proj-1.firebaseapp.com/__/auth/iframe?apiKey=k&lang=en')
    expect(init.redirect).toBe('manual')
    expect(init.method).toBe('GET')
  })

  it('uses FIREBASE_PROJECT_ID when the VITE one is missing, and the built-in project as the last fallback', async () => {
    const f = stubFetch()
    await call('https://site.example/__/auth/x', {}, { FIREBASE_PROJECT_ID: 'second-proj' })
    expect((f.mock.calls[0] as [string])[0]).toContain('https://second-proj.firebaseapp.com/')
    await call('https://site.example/__/auth/x')
    expect((f.mock.calls[1] as [string])[0]).toMatch(/^https:\/\/helpnear-48ff5\.firebaseapp\.com\//)
  })

  it('never sends the site\'s cookies or its own host header upstream', async () => {
    const f = stubFetch()
    await call('https://site.example/__/auth/x', { headers: { cookie: 'session=secret', host: 'site.example', accept: 'text/html' } })
    const sent = new Headers((f.mock.calls[0] as [string, RequestInit])[1].headers)
    expect(sent.get('cookie')).toBeNull()
    expect(sent.get('host')).toBeNull()
    expect(sent.get('accept')).toBe('text/html')
  })

  it('sends the body only for POST', async () => {
    const f = stubFetch()
    await call('https://site.example/__/auth/handler', { method: 'POST', body: 'a=1' })
    expect((f.mock.calls[0] as [string, RequestInit])[1].body).toBeTruthy()
    await call('https://site.example/__/auth/handler')
    expect((f.mock.calls[1] as [string, RequestInit])[1].body).toBeUndefined()
  })

  it('never caches the /handler page, and keeps a normal page cache time (or 5 minutes)', async () => {
    stubFetch(new Response('h', { headers: { 'cache-control': 'public, max-age=60' } }))
    expect((await call('https://site.example/__/auth/handler')).headers.get('cache-control')).toBe('no-store')
    stubFetch(new Response('p', { headers: { 'cache-control': 'public, max-age=60' } }))
    expect((await call('https://site.example/__/auth/iframe')).headers.get('cache-control')).toBe('public, max-age=60')
    stubFetch(new Response('p'))
    expect((await call('https://site.example/__/auth/iframe')).headers.get('cache-control')).toBe('public, max-age=300')
  })
})

describe('US state names', () => {
  it('has the 50 states, DC and 5 territories, each with a 2-letter code', () => {
    const codes = Object.keys(STATE_NAMES)
    expect(codes).toHaveLength(56)
    expect(codes.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true)
    expect(new Set(Object.values(STATE_NAMES)).size).toBe(56)
  })
  it('leaves out the military mail codes on purpose', () => {
    for (const c of ['AA', 'AE', 'AP']) expect(STATE_NAMES[c]).toBeUndefined()
  })
  it('returns the name, or the code itself when it is unknown', () => {
    expect(stateName('TX')).toBe('Texas')
    expect(stateName('DC')).toBe('District of Columbia')
    expect(stateName('ZZ')).toBe('ZZ')
    expect(stateName('')).toBe('')
  })
})
