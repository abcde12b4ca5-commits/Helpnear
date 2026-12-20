// Worker logic tests. Run with: npm run test:worker (no emulator needed).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { b64url, importJwk, signJwt, verifyJwt, type Jwk } from '../worker/src/jwt'
import { resetAccessTokenCache, verifyIdToken, type Env } from '../worker/src/google'
import worker, { corsHeaders } from '../worker/src/index'
import { resetCategoriesCache } from '../worker/src/categories'

let pem = ''
let publicJwk: Jwk
const toPem = (der: ArrayBuffer) => `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----`

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  pem = toPem(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  publicJwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' } as Jwk
})
afterEach(() => { vi.unstubAllGlobals(); resetAccessTokenCache(); resetCategoriesCache() })

const getKey = async (kid: string) => (kid === 'k1' ? importJwk(publicJwk) : null)
const nowSec = () => Math.floor(Date.now() / 1000)
const idToken = (over: Record<string, unknown> = {}, kid = 'k1') =>
  signJwt({ iss: 'https://securetoken.google.com/proj', aud: 'proj', sub: 'user1', iat: nowSec(), exp: nowSec() + 3600, email_verified: true, ...over }, pem, { kid })

describe('jwt', () => {
  it('round-trips a signed token', async () => {
    const p = await verifyJwt(await idToken(), getKey)
    expect(p.sub).toBe('user1')
  })
  it('rejects tampered, expired, unknown-key and malformed tokens', async () => {
    const t = await idToken()
    const [h, , s] = t.split('.')
    await expect(verifyJwt(`${h}.${b64url(JSON.stringify({ sub: 'evil', exp: nowSec() + 99, iat: nowSec() }))}.${s}`, getKey)).rejects.toThrow()
    await expect(verifyJwt(await idToken({ exp: nowSec() - 10 }), getKey)).rejects.toThrow('expired')
    await expect(verifyJwt(await idToken({}, 'other'), getKey)).rejects.toThrow('unknown key')
    await expect(verifyJwt('abc', getKey)).rejects.toThrow('malformed')
  })
})

describe('verifyIdToken', () => {
  it('accepts a valid token and reads email_verified', async () => {
    expect(await verifyIdToken(await idToken(), 'proj', getKey)).toEqual({ uid: 'user1', emailVerified: true })
    expect((await verifyIdToken(await idToken({ email_verified: false }), 'proj', getKey)).emailVerified).toBe(false)
  })
  it('rejects wrong audience, issuer or missing subject', async () => {
    await expect(verifyIdToken(await idToken({ aud: 'other' }), 'proj', getKey)).rejects.toThrow()
    await expect(verifyIdToken(await idToken({ iss: 'https://evil.example' }), 'proj', getKey)).rejects.toThrow()
    await expect(verifyIdToken(await idToken({ sub: '' }), 'proj', getKey)).rejects.toThrow()
  })
  it('rejects a subject that could escape a Firestore document path', async () => {
    for (const sub of ['a/b', 'a?x=1', '../admins/x', 'a b', 'x'.repeat(129)]) await expect(verifyIdToken(await idToken({ sub }), 'proj', getKey)).rejects.toThrow()
  })
})

const env = (): Env => ({
  FIREBASE_SA_JSON: JSON.stringify({ client_email: 'sa@proj.iam.gserviceaccount.com', private_key: pem }),
  TURNSTILE_SECRET: 'secret', FIREBASE_PROJECT_ID: 'proj', FIREBASE_APP_ID: '1:123:web:abc',
  ALLOWED_ORIGINS: 'https://site.example, http://localhost:5173', SITE_URL: 'https://site.example',
})
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://w.example${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site.example', ...headers }, body: JSON.stringify(body) })

describe('cors', () => {
  it('allows listed origins only', () => {
    expect(corsHeaders('https://site.example', env())['access-control-allow-origin']).toBe('https://site.example')
    expect(corsHeaders('https://evil.example', env())['access-control-allow-origin']).toBeUndefined()
  })
  it('answers preflight and rejects non-POST', async () => {
    expect((await worker.fetch(new Request('https://w.example/push', { method: 'OPTIONS', headers: { origin: 'https://site.example' } }), env())).status).toBe(204)
    expect((await worker.fetch(new Request('https://w.example/push', { method: 'GET' }), env())).status).toBe(405)
  })
})

describe('POST /appcheck', () => {
  it('refuses when Turnstile verification fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false })))
    expect((await worker.fetch(post('/appcheck', { turnstileToken: 'bad' }), env())).status).toBe(403)
  })
  it('mints an App Check token after Turnstile succeeds, with the expected claims', async () => {
    let customToken = ''
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('turnstile')) return Response.json({ success: true })
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes('exchangeCustomToken')) {
        expect(url).toContain('/projects/proj/apps/1:123:web:abc:exchangeCustomToken')
        const sent = JSON.parse(String(init?.body)) as Record<string, unknown>
        expect(Object.keys(sent)).toEqual(['customToken']) // the REST request has no ttl field: Google would reject it
        customToken = sent.customToken as string
        return Response.json({ token: 'appcheck-token', ttl: '3600s' })
      }
      throw new Error(`unexpected fetch ${url}`)
    }))
    const res = await worker.fetch(post('/appcheck', { turnstileToken: 'ok' }), env())
    expect(res.status).toBe(200)
    expect(((await res.json()) as { token: string }).token).toBe('appcheck-token')
    const claims = JSON.parse(atob(customToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>
    expect(claims.app_id).toBe('1:123:web:abc')
    expect(claims.aud).toBe('https://firebaseappcheck.googleapis.com/google.firebase.appcheck.v1.TokenExchangeService')
    expect(claims.iss).toBe('sa@proj.iam.gserviceaccount.com')
    expect(claims.ttl).toBe('86400s') // lifetime requested inside the signed token, like the Admin SDK: 24 hours
  })
  it('rejects a missing token', async () => {
    expect((await worker.fetch(post('/appcheck', {}), env())).status).toBe(400)
  })
})

describe('POST /push', () => {
  it('requires a bearer token', async () => {
    expect((await worker.fetch(post('/push', { requestId: 'abcdefghij1234567890' }), env())).status).toBe(401)
    expect((await worker.fetch(post('/push', { requestId: 'abcdefghij1234567890' }, { authorization: 'Bearer junk' }), env())).status).toBe(401)
  })
  const REQ = 'abcdefghij1234567890'
  const mockCloud = (opts: { claim?: number; log?: number } = {}) => {
    const sent: string[] = []
    const deleted: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') { deleted.push(url); return new Response('{}') }
      if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes(`/requests/${REQ}/claims/user1`)) return new Response('{}', { status: opts.claim ?? 200 })
      if (url.includes('/pushLog?')) return new Response('{}', { status: opts.log ?? 200 })
      if (url.endsWith(`/requests/${REQ}`)) return Response.json({ fields: { clientId: { stringValue: 'owner1' }, title: { stringValue: 'Clean my house' } } })
      if (url.includes('/users/owner1/tokens')) return Response.json({ documents: [
        { name: 'projects/proj/databases/(default)/documents/users/owner1/tokens/t1', fields: { token: { stringValue: 'good' } } },
        { name: 'projects/proj/databases/(default)/documents/users/owner1/tokens/t2', fields: { token: { stringValue: 'stale' } } },
      ] })
      if (url.includes('messages:send')) {
        const tok = (JSON.parse(String(init?.body)) as { message: { token: string } }).message.token
        sent.push(tok)
        return new Response('{}', { status: tok === 'stale' ? 404 : 200 })
      }
      throw new Error(`unexpected fetch ${url}`)
    }))
    return { sent, deleted }
  }
  const authed = async () => ({ authorization: `Bearer ${await idToken()}` })

  it('sends a push to the owner after a verified claim and removes stale tokens', async () => {
    const m = mockCloud()
    const res = await worker.fetch(post('/push', { requestId: REQ }, await authed()), env())
    expect(res.status).toBe(200)
    expect(((await res.json()) as { sent: number }).sent).toBe(1)
    expect(m.sent).toEqual(['good', 'stale'])
    expect(m.deleted.some((u) => u.endsWith('/tokens/t2'))).toBe(true)
  })
  it('refuses callers who did not claim the request', async () => {
    mockCloud({ claim: 404 })
    expect((await worker.fetch(post('/push', { requestId: REQ }, await authed()), env())).status).toBe(403)
  })
  it('does not send twice for the same claim', async () => {
    const m = mockCloud({ log: 409 })
    const res = await worker.fetch(post('/push', { requestId: REQ }, await authed()), env())
    expect(((await res.json()) as { sent: number }).sent).toBe(0)
    expect(m.sent).toEqual([])
  })
  it('rejects unverified emails (when REQUIRE_VERIFIED_EMAIL=true) and malformed request ids', async () => {
    mockCloud()
    const unverified = { authorization: `Bearer ${await idToken({ email_verified: false })}` }
    expect((await worker.fetch(post('/push', { requestId: REQ }, unverified), { ...env(), REQUIRE_VERIFIED_EMAIL: 'true' })).status).toBe(403)
    expect((await worker.fetch(post('/push', { requestId: '../x' }, await authed()), env())).status).toBe(400)
  })
})

describe('POST /push (client-side events) and /push-new', () => {
  const REQ = 'abcdefghij1234567890'
  const stored: { to: string; id: string; body: { fields: Record<string, { stringValue?: string }> } }[] = []
  beforeEach(() => { stored.length = 0 })
  const authed = async (claims: Record<string, unknown> = {}) => ({ authorization: `Bearer ${await idToken(claims)}` })
  const doc = (path: string, fields: Record<string, unknown>) => ({ name: `projects/proj/databases/(default)/documents/${path}`, fields })
  const mock = (opts: { offer?: boolean; offerStatus?: string; claimStatus?: string; owner?: string; log?: number; reqFields?: Record<string, unknown>; workerRows?: unknown[]; claimOnly?: string } = {}) => {
    const sent: { token: string; title: string }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response('{}')
      if (url.includes('/notifications/') && url.includes('/items?documentId=')) { stored.push({ to: url.split('/notifications/')[1].split('/')[0], id: decodeURIComponent(url.split('documentId=')[1]), body: JSON.parse(String(init?.body)) as { fields: Record<string, { stringValue?: string }> } }); return new Response('{}') }
      if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes(`/requests/${REQ}/claims/worker9`)) return Response.json({ fields: { status: { stringValue: opts.claimStatus ?? 'confirmed' } } })
      if (url.includes(`/offers/${REQ}_`)) return opts.offer === false ? new Response('{}', { status: 404 }) : Response.json({ fields: { status: { stringValue: opts.offerStatus ?? 'open' } } })
      if (url.includes('/pushLog?')) return new Response('{}', { status: opts.log ?? 200 })
      if (url.endsWith(`/requests/${REQ}`)) return Response.json({ fields: { clientId: { stringValue: opts.owner ?? 'user1' }, title: { stringValue: 'Clean my house' }, categoryName: { stringValue: 'Cleaning' }, status: { stringValue: 'open' }, matchKey: { stringValue: 'cleaning|9vk1' }, ...opts.reqFields } })
      if (url.endsWith(':runQuery')) {
        const body = JSON.parse(String(init?.body)) as { structuredQuery: { where: { fieldFilter: { op: string; value: { stringValue: string } } } } }
        expect(body.structuredQuery.where.fieldFilter.op).toBe('ARRAY_CONTAINS')
        expect(body.structuredQuery.where.fieldFilter.value.stringValue).toBe('cleaning|9vk1')
        return Response.json(opts.workerRows ?? [
          { document: doc('workers/w1', { isListed: { booleanValue: true } }) },
          { document: doc('workers/w2', { isListed: { booleanValue: false } }) },
          { readTime: 'x' },
        ])
      }
      if (url.includes('/users/') && url.includes('/tokens')) {
        const who = url.split('/users/')[1].split('/')[0]
        return Response.json({ documents: [doc(`users/${who}/tokens/t1`, { token: { stringValue: `tok-${who}` } })] })
      }
      if (url.includes('messages:send')) {
        const m = (JSON.parse(String(init?.body)) as { message: { token: string; notification: { title: string } } }).message
        sent.push({ token: m.token, title: m.notification.title })
        return new Response('{}')
      }
      throw new Error(`unexpected fetch ${url}`)
    }))
    return sent
  }

  it('pushes the worker when the request owner confirms a service', async () => {
    const sent = mock()
    const res = await worker.fetch(post('/push', { requestId: REQ, event: 'confirmed', workerId: 'worker9' }, await authed()), env())
    expect(res.status).toBe(200)
    expect(sent).toEqual([{ token: 'tok-worker9', title: 'The client confirmed your service' }])
  })
  it('refuses a client event from someone who does not own the request', async () => {
    mock({ owner: 'someoneelse' })
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'confirmed', workerId: 'worker9' }, await authed()), env())).status).toBe(403)
  })
  it('refuses an event that does not match the stored claim status', async () => {
    mock({ claimStatus: 'accepted' })
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'confirmed', workerId: 'worker9' }, await authed()), env())).status).toBe(409)
  })
  it('rejects unknown events and missing worker ids', async () => {
    mock()
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'hack' }, await authed()), env())).status).toBe(400)
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'agreed' }, await authed()), env())).status).toBe(400)
  })

  describe('price negotiation events (there is no claim yet: the offer document proves it)', () => {
    it('pushes the worker when the client counters, agrees or declines, even after the offer was closed', async () => {
      for (const [event, title, offerStatus] of [['offer_counter', 'The client suggested a price', 'open'], ['offer_agreed', 'The client agreed to your price', 'open'], ['offer_declined', 'The client declined your price', 'declined']] as const) {
        const sent = mock({ offerStatus }); const res = await worker.fetch(post('/push', { requestId: REQ, event, workerId: 'worker9' }, await authed()), env())
        expect(res.status).toBe(200); expect(sent).toEqual([{ token: 'tok-worker9', title }])
      }
    })
    it('pushes the client when a worker sends or changes a price (the caller is the worker)', async () => {
      const sent = mock({ owner: 'owner1' }); const res = await worker.fetch(post('/push', { requestId: REQ, event: 'offer_from_worker' }, await authed()), env())
      expect(res.status).toBe(200); expect(sent).toEqual([{ token: 'tok-owner1', title: 'A worker suggested a different price' }])
    })
    it('refuses when there is no such offer, or when a client event comes from someone who does not own the request', async () => {
      mock({ offer: false }); expect((await worker.fetch(post('/push', { requestId: REQ, event: 'offer_counter', workerId: 'worker9' }, await authed()), env())).status).toBe(403)
      mock({ offer: false, owner: 'owner1' }); expect((await worker.fetch(post('/push', { requestId: REQ, event: 'offer_from_worker' }, await authed()), env())).status).toBe(403)
      mock({ owner: 'someoneelse' }); expect((await worker.fetch(post('/push', { requestId: REQ, event: 'offer_agreed', workerId: 'worker9' }, await authed()), env())).status).toBe(403)
    })
    it('needs a worker id for the client\'s events', async () => {
      mock(); expect((await worker.fetch(post('/push', { requestId: REQ, event: 'offer_counter' }, await authed()), env())).status).toBe(400)
    })
    it('sends each kind of event once per hour', async () => {
      const sent = mock({ log: 409 }); const res = await worker.fetch(post('/push', { requestId: REQ, event: 'offer_counter', workerId: 'worker9' }, await authed()), env())
      expect(await res.json()).toEqual({ sent: 0, reason: 'already sent' }); expect(sent).toEqual([])
    })
  })

  it('/push-new pushes only listed workers matching the request, never the owner', async () => {
    const sent = mock()
    const res = await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), env())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sent: 1, workers: 1 })
    expect(sent).toEqual([{ token: 'tok-w1', title: 'New request near you' }])
  })
  it('/push-new also stores an in-app notification for each matched worker (bell and Notifications page), not for the owner', async () => {
    mock({ reqFields: austinReq('Hyde Park'), workerRows: [cityWorker('wall', ['TX|Austin'], []), cityWorker('user1', ['TX|Austin'], [])] })
    await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), env())
    expect(stored).toHaveLength(1)
    expect(stored[0].to).toBe('wall')
    expect(stored[0].id).toBe(`${REQ}_wall_new`)
    expect(stored[0].body.fields.type.stringValue).toBe('new_request')
    expect(stored[0].body.fields.message.stringValue).toBe('New request in Hyde Park, Austin: Cleaning: Clean my house')
    expect(stored[0].body.fields.fromId.stringValue).toBe('system')
  })
  it('/push-test sends to the caller\'s own devices only, once per 30 seconds, and explains a Firebase refusal', async () => {
    const sentTo: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response('{}')
      if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes('/pushLog?')) return new Response('{}', { status: url.includes('documentId=test_user1_') && sentTo.length > 0 ? 409 : 200 })
      if (url.includes('/users/user1/tokens')) return Response.json({ documents: [doc('users/user1/tokens/t1', { token: { stringValue: 'tok-user1' } })] })
      if (url.includes('messages:send')) {
        sentTo.push((JSON.parse(String(init?.body)) as { message: { token: string } }).message.token)
        return new Response('{}')
      }
      throw new Error(`unexpected fetch ${url}`)
    }))
    const ok = await worker.fetch(post('/push-test', {}, await authed()), env())
    expect(await ok.json()).toEqual({ devices: 1, sent: 1, failures: [] })
    expect(sentTo).toEqual(['tok-user1'])
    expect((await worker.fetch(post('/push-test', {}, await authed()), env())).status).toBe(429) // same 30-second window
  })
  it('/push-test says why Firebase refused (API not enabled)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response('{}')
      if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes('/pushLog?')) return new Response('{}')
      if (url.includes('/users/user1/tokens')) return Response.json({ documents: [doc('users/user1/tokens/t1', { token: { stringValue: 'tok-user1' } })] })
      if (url.includes('messages:send')) return Response.json({ error: { message: 'API not enabled' } }, { status: 403 })
      throw new Error(`unexpected fetch ${url}`)
    }))
    const out = (await (await worker.fetch(post('/push-test', {}, await authed()), env())).json()) as { devices: number; sent: number; failures: { status: number; reason: string }[] }
    expect(out.devices).toBe(1)
    expect(out.sent).toBe(0)
    expect(out.failures[0].status).toBe(403)
    expect(out.failures[0].reason).toContain('Firebase Cloud Messaging API')
  })
  it('/push-test needs a signed-in user', async () => {
    mock()
    expect((await worker.fetch(post('/push-test', {}), env())).status).toBe(401)
  })
  it('/push-new is owner-only and sends once per request', async () => {
    mock({ owner: 'someoneelse' })
    expect((await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), env())).status).toBe(403)
    const sent = mock({ log: 409 })
    const res = await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), env())
    expect(await res.json()).toEqual({ sent: 0, reason: 'already sent' })
    expect(sent).toEqual([])
  })
  it('accepts the ids of grouped requests (groupId-0) for /push-new', async () => {
    const grouped = 'abcdefghij1234567890-1'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.endsWith(`/requests/${grouped}`)) return Response.json({ fields: { clientId: { stringValue: 'user1' }, status: { stringValue: 'open' }, matchKey: { stringValue: 'cleaning|9vk1' }, title: { stringValue: 'T' }, categoryName: { stringValue: 'C' } } })
      if (url.includes('/pushLog?')) return new Response('{}', { status: 409 })
      throw new Error(`unexpected fetch ${url} ${init?.method}`)
    }))
    const res = await worker.fetch(post('/push-new', { requestId: grouped }, await authed()), env())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sent: 0, reason: 'already sent' })
  })
  const list = (...v: string[]) => ({ arrayValue: { values: v.map((stringValue) => ({ stringValue })) } })
  const cityWorker = (id: string, cities: string[], areas: string[]) => ({ document: doc(`workers/${id}`, { isListed: { booleanValue: true }, workMode: { stringValue: 'cities' }, cities: list(...cities), areas: list(...areas) }) })
  const austinReq = (area: string) => ({ city: { stringValue: 'Austin' }, state: { stringValue: 'TX' }, area: { stringValue: area } })

  it('/push-new names the neighborhood and only pushes city workers who want that city and neighborhood', async () => {
    const sent = mock({
      reqFields: austinReq('Hyde Park'),
      workerRows: [
        cityWorker('wall', ['TX|Austin'], []), // whole city
        cityWorker('whyde', ['TX|Austin'], ['TX|Austin|Hyde Park', 'TX|Austin|Zilker']), // this neighborhood
        cityWorker('wzilker', ['TX|Austin'], ['TX|Austin|Zilker']), // another neighborhood only: not pushed
        cityWorker('wdallas', ['TX|Dallas'], []), // another city that shares the map cell: not pushed
        { document: doc('workers/wradius', { isListed: { booleanValue: true }, workMode: { stringValue: 'radius' } }) }, // radius workers: cell match as before
      ],
    })
    const res = await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), env())
    expect(await res.json()).toEqual({ sent: 3, workers: 3 })
    expect(sent.map((x) => x.token).sort()).toEqual(['tok-wall', 'tok-whyde', 'tok-wradius'])
    expect(sent.every((x) => x.title === 'New request in Hyde Park, Austin')).toBe(true)
  })
  it('/push-new reaches everyone in the city when the client posted for the whole city', async () => {
    const sent = mock({ reqFields: austinReq(''), workerRows: [cityWorker('wzilker', ['TX|Austin'], ['TX|Austin|Zilker'])] })
    const res = await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), env())
    expect(await res.json()).toEqual({ sent: 1, workers: 1 })
    expect(sent[0].title).toBe('New request in Austin')
  })
  it('/push-new never pushes more workers than the cap, even when more match', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => cityWorker(`w${i}`, ['TX|Austin'], []))
    const sent = mock({ reqFields: austinReq(''), workerRows: rows })
    const res = await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), { ...env(), MAX_NEW_PUSH: '4' })
    expect(await res.json()).toEqual({ sent: 4, workers: 4 })
    expect(sent).toHaveLength(4)
  })
  it('/push-new spreads the alerts: with more matching workers than the cap, different workers are chosen on different requests', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => cityWorker(`w${i}`, ['TX|Austin'], []))
    const chosen = new Set<string>()
    for (let n = 0; n < 6; n++) {
      const sent = mock({ reqFields: austinReq(''), workerRows: rows })
      await worker.fetch(post('/push-new', { requestId: REQ }, await authed()), { ...env(), MAX_NEW_PUSH: '4' })
      expect(sent).toHaveLength(4)
      chosen.add(sent.map((m) => String(m.title)).join('|') + JSON.stringify(sent.map((m) => m.token)))
    }
    expect(chosen.size).toBeGreaterThan(1) // the same four every time would mean the same workers always hear first
  })
  it('pushes the client when the worker changes the price, and says so', async () => {
    const sent = mock({ claimStatus: 'accepted' })
    const res = await worker.fetch(post('/push', { requestId: REQ, event: 'quote_updated' }, await authed({ user_id: 'worker9', sub: 'worker9' })), env())
    expect(res.status).toBe(200)
    expect(sent[0]).toEqual({ token: 'tok-user1', title: 'A worker updated the price or scope. Please review it.' })
  })
  it('pushes the worker about a review only for a confirmed job, and the other side about a dispute only when it is one', async () => {
    let sent = mock({ claimStatus: 'confirmed' })
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'reviewed', workerId: 'worker9' }, await authed()), env())).status).toBe(200)
    expect(sent).toEqual([{ token: 'tok-worker9', title: 'You got a new review' }])
    mock({ claimStatus: 'accepted' })
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'reviewed', workerId: 'worker9' }, await authed()), env())).status).toBe(409) // not confirmed: no fake review alert
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'disputed_by_client', workerId: 'worker9' }, await authed()), env())).status).toBe(409) // not disputed
    sent = mock({ claimStatus: 'disputed' })
    expect((await worker.fetch(post('/push', { requestId: REQ, event: 'disputed_by_client', workerId: 'worker9' }, await authed()), env())).status).toBe(200)
    expect(sent[0].title).toBe('The client asked an admin to review this service')
  })
  it('/push-new requires a verified token', async () => {
    mock()
    expect((await worker.fetch(post('/push-new', { requestId: REQ }), env())).status).toBe(401)
    expect((await worker.fetch(post('/push-new', { requestId: REQ }, await authed({ email_verified: false })), { ...env(), REQUIRE_VERIFIED_EMAIL: 'true' })).status).toBe(403)
  })
})

describe('POST /categories (the service list, cached in the worker)', () => {
  const catDoc = (id: string, over: Record<string, unknown> = {}) => ({
    name: `projects/proj/databases/(default)/documents/categories/${id}`,
    fields: { name: { stringValue: `Name ${id}` }, enabled: { booleanValue: true }, riskLevel: { stringValue: 'low' }, requiresLicenseCheck: { booleanValue: false }, allowedServices: { arrayValue: { values: [{ stringValue: 'a' }] } }, notes: { stringValue: '' }, ...over },
  })
  const stub = (docs: unknown[], fail = { on: false }) => {
    const calls = { firestore: 0 }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes('/documents/categories')) { calls.firestore++; return fail.on ? new Response('{}', { status: 429 }) : Response.json({ documents: docs }) }
      throw new Error(`unexpected fetch ${url}`)
    }))
    return calls
  }
  const ask = () => worker.fetch(new Request('https://w.example/categories', { method: 'POST', headers: { origin: 'https://site.example' } }), env())

  it('returns every category in the shape the app uses, with empty lists where a field is missing', async () => {
    stub([catDoc('handyman'), catDoc('tv', { enabled: { booleanValue: false }, disabledStates: { arrayValue: { values: [{ stringValue: 'NY' }] } } })])
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('https://site.example')
    const rows = (await res.json()) as { id: string; name: string; enabled: boolean; allowedServices: string[]; blockedKeywords: string[]; disabledStates: string[] }[]
    expect(rows.map((r) => r.id)).toEqual(['handyman', 'tv'])
    expect(rows[0]).toMatchObject({ name: 'Name handyman', enabled: true, allowedServices: ['a'], blockedKeywords: [], disabledStates: [] })
    expect(rows[1]).toMatchObject({ enabled: false, disabledStates: ['NY'] })
  })
  it('reads Firestore once for many visitors inside 10 minutes', async () => {
    const calls = stub([catDoc('handyman')])
    for (let i = 0; i < 25; i++) expect((await ask()).status).toBe(200)
    expect(calls.firestore).toBe(1)
  })
  it('reads again after 10 minutes, and keeps serving the old list when Firestore refuses (quota used up)', async () => {
    vi.useFakeTimers()
    try {
      const fail = { on: false }
      const calls = stub([catDoc('handyman')], fail)
      await ask()
      vi.setSystemTime(Date.now() + 11 * 60_000)
      await ask()
      expect(calls.firestore).toBe(2)
      fail.on = true
      vi.setSystemTime(Date.now() + 11 * 60_000)
      const res = await ask()
      expect(res.status).toBe(200)
      expect(((await res.json()) as { id: string }[])[0].id).toBe('handyman')
    } finally { vi.useRealTimers() }
  })
  it('answers 502 only when there is no list at all yet and Firestore refuses', async () => {
    stub([], { on: true })
    expect((await ask()).status).toBe(502)
  })
})

describe('the site\'s own function for /api/push, /api/push-new, /api/push-test, /api/categories (no separate worker)', () => {
  const pagesEnv = (over: Record<string, unknown> = {}) => ({ FIREBASE_SA_JSON: env().FIREBASE_SA_JSON, ...over })
  const call = async (action: string, e: Record<string, unknown>, headers: Record<string, string> = {}, method = 'POST') => {
    const { onRequest } = await import('../functions/api/[action]')
    return onRequest({ request: new Request(`https://helpnear.pages.dev/api/${action}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: method === 'POST' ? '{}' : undefined }), env: e, params: { action } })
  }
  const stubGoogle = () => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('securetoken@system')) return Response.json({ keys: [publicJwk] })
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
    if (url.includes('/documents/categories')) return Response.json({ documents: [{ name: 'projects/helpnear-48ff5/databases/(default)/documents/categories/handyman', fields: { name: { stringValue: 'Handyman' }, enabled: { booleanValue: true } } }] })
    if (url.includes('/pushLog?')) return new Response('{}')
    if (url.includes('/users/user1/tokens')) return Response.json({ documents: [] })
    throw new Error(`unexpected fetch ${url}`)
  }))

  it('exposes only its five routes (push, push-new, push-test, notify, categories): the admin routes of the worker stay closed', async () => {
    for (const a of ['run-policy', 'appcheck', 'billing', 'anything']) expect((await call(a, pagesEnv())).status).toBe(404)
    // /notify checks the caller's token and the real data itself (like /push), so it is served here: without it every admin alert answered 404 and was dropped
    expect((await call('notify', pagesEnv())).status).not.toBe(404)
  })
  it('refuses a big body before reading it', async () => {
    const { onRequest } = await import('../functions/api/[action]')
    const big = 'x'.repeat(30_000)
    const asked = (headers: Record<string, string>) => onRequest({ request: new Request('https://helpnear.pages.dev/api/push', { method: 'POST', headers, body: big }), env: pagesEnv(), params: { action: 'push' } })
    expect((await asked({ 'content-length': '30000' })).status).toBe(413)
    expect((await asked({})).status).toBe(413) // no content-length header: caught after reading
  })
  it('only answers POST', async () => {
    expect((await call('categories', pagesEnv(), {}, 'GET')).status).toBe(405)
  })
  it('says what to add when the secret is missing', async () => {
    const res = await call('push-test', {})
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: string }).error).toContain('FIREBASE_SA_JSON')
  })
  it('serves the service list on the site\'s own address, with the project id defaulted', async () => {
    stubGoogle()
    const res = await call('categories', pagesEnv())
    expect(res.status).toBe(200)
    expect(((await res.json()) as { id: string; name: string }[])[0]).toMatchObject({ id: 'handyman', name: 'Handyman' })
  })
  it('runs /api/push-test for a signed-in user (token checked against the default project) and refuses without one', async () => {
    stubGoogle()
    expect((await call('push-test', pagesEnv({ FIREBASE_PROJECT_ID: 'proj' }))).status).toBe(401)
    const ok = await call('push-test', pagesEnv({ FIREBASE_PROJECT_ID: 'proj' }), { authorization: `Bearer ${await idToken()}` })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ devices: 0, sent: 0, failures: [] })
  })
})
