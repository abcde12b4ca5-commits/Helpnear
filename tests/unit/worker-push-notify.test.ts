// The edge worker's push helpers and POST /notify, with Google/Firestore replaced by a fake fetch.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ fsFetch: vi.fn(), verify: vi.fn() }))
vi.mock('../../worker/src/google', async (orig) => ({
  ...(await orig<typeof import('../../worker/src/google')>()),
  fsFetch: h.fsFetch, verifyIdToken: h.verify, parseServiceAccount: () => ({ client_email: 'sa@x', private_key: 'k' }),
}))
import { VIBRATE, firstTime, pushToAdmins, pushToUser, storeNotification, testPush } from '../../worker/src/push'
import { handleNotify } from '../../worker/src/notify'

const env = { FIREBASE_PROJECT_ID: 'proj', SITE_URL: 'https://site.example', FIREBASE_SA_JSON: '{}' } as never
const sa = { client_email: 'sa@x', private_key: 'k' }
const res = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })
const tokenDoc = (name: string, token?: string) => ({ name, fields: token ? { token: { stringValue: token } } : {} })
/** Fake Google: lists these devices, answers each send by its token, and accepts deletes. */
const fcmByToken = (answers: Record<string, Response>, docs: unknown[]) => async (_sa: unknown, url: string, init?: RequestInit) => {
  if (url.includes('/tokens?')) return res(200, { documents: docs })
  if (url.includes('messages:send')) return answers[JSON.parse(init!.body as string).message.token].clone()
  return res(200)
}
const calls = () => h.fsFetch.mock.calls as [unknown, string, RequestInit | undefined][]
beforeEach(() => { h.fsFetch.mockReset(); h.verify.mockReset(); vi.restoreAllMocks() })

describe('pushToUser', () => {
  it('returns 0 when the saved devices cannot be read', async () => {
    h.fsFetch.mockResolvedValueOnce(res(500))
    expect(await pushToUser(sa, env, 'u1', 't', 'b', 'https://site.example/x')).toBe(0)
  })
  it('sends one notification per device with the logo and the vibration signature, and counts the accepted ones', async () => {
    h.fsFetch.mockResolvedValueOnce(res(200, { documents: [tokenDoc('d/1', 'T1'), tokenDoc('d/2'), tokenDoc('d/3', 'T3')] }))
    h.fsFetch.mockResolvedValueOnce(res(200)).mockResolvedValueOnce(res(200))
    expect(await pushToUser(sa, env, 'u1', 'Title', 'Body', 'https://site.example/jobs')).toBe(2)
    const sent = calls().filter((c) => c[1].includes('messages:send'))
    expect(sent).toHaveLength(2)
    const msg = JSON.parse(sent[0][2]!.body as string).message
    expect(msg.token).toBe('T1'); expect(msg.notification).toEqual({ title: 'Title', body: 'Body' })
    expect(msg.webpush.notification).toEqual({ icon: 'https://site.example/icon-192.png', vibrate: VIBRATE, badge: 'https://site.example/icon-192.png' })
    expect(msg.webpush.fcm_options.link).toBe('https://site.example/jobs')
    expect(calls()[0][1]).toContain('/users/u1/tokens?pageSize=20')
  })
  it('leaves the icon out for a relative link', async () => {
    h.fsFetch.mockResolvedValueOnce(res(200, { documents: [tokenDoc('d/1', 'T1')] })).mockResolvedValueOnce(res(200))
    await pushToUser(sa, env, 'u1', 't', 'b', '/jobs')
    const msg = JSON.parse(calls()[1][2]!.body as string).message
    expect(msg.webpush.notification.icon).toBeUndefined()
  })
  it('deletes a device FCM says is gone (404 or 400) but keeps it on a server error', async () => {
    const byToken = fcmByToken({ A: res(404), B: res(400), C: res(500) }, [tokenDoc('docs/a', 'A'), tokenDoc('docs/b', 'B'), tokenDoc('docs/c', 'C')])
    h.fsFetch.mockImplementation(byToken)
    expect(await pushToUser(sa, env, 'u1', 't', 'b', 'https://site.example/')).toBe(0)
    const deletes = calls().filter((c) => c[2]?.method === 'DELETE').map((c) => c[1])
    expect(deletes).toEqual(['https://firestore.googleapis.com/v1/docs/a', 'https://firestore.googleapis.com/v1/docs/b'])
  })
})

describe('pushToAdmins', () => {
  it('pushes every listed admin with at most 2 devices, trimming the title and body', async () => {
    h.fsFetch.mockImplementation(async (_sa: unknown, url: string) => {
      if (url.includes('/admins?')) return res(200, { documents: [{ name: 'x/admins/a1' }, { name: 'x/admins/a2' }] })
      if (url.includes('/tokens?')) return res(200, { documents: [tokenDoc('t/1', 'T')] })
      return res(200)
    })
    const n = await pushToAdmins(sa, env, 'T'.repeat(200), 'B'.repeat(300), '/admin/disputes')
    expect(n).toBe(2)
    expect(calls()[0][1]).toContain('/admins?pageSize=3')
    expect(calls().filter((c) => c[1].includes('pageSize=2'))).toHaveLength(2)
    const msg = JSON.parse(calls().find((c) => c[1].includes('messages:send'))![2]!.body as string).message
    expect(msg.notification.title).toHaveLength(80); expect(msg.notification.body).toHaveLength(140)
    expect(msg.webpush.fcm_options.link).toBe('https://site.example/admin/disputes')
  })
  it('returns 0 when the admins cannot be read, and never throws', async () => {
    h.fsFetch.mockResolvedValueOnce(res(403))
    expect(await pushToAdmins(sa, env, 't', 'b')).toBe(0)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    h.fsFetch.mockRejectedValueOnce(new Error('network'))
    expect(await pushToAdmins(sa, env, 't', 'b')).toBe(0)
  })
})

describe('firstTime and storeNotification', () => {
  it('firstTime is true only when the log entry was created, and the id is URL-encoded', async () => {
    h.fsFetch.mockResolvedValueOnce(res(200)).mockResolvedValueOnce(res(409))
    expect(await firstTime(sa, env, 'a b/c')).toBe(true)
    expect(calls()[0][1]).toContain('pushLog?documentId=a%20b%2Fc')
    expect(await firstTime(sa, env, 'same')).toBe(false)
  })
  it('storeNotification writes an unread system notice and cuts the message at 140 characters', async () => {
    h.fsFetch.mockResolvedValueOnce(res(200))
    expect(await storeNotification(sa, env, 'u1', 'id1', 'r1', 'claimed', 'm'.repeat(300))).toBe(true)
    expect(calls()[0][1]).toContain('/notifications/u1/items?documentId=id1')
    const f = JSON.parse(calls()[0][2]!.body as string).fields
    expect(f.message.stringValue).toHaveLength(140); expect(f.read).toEqual({ booleanValue: false }); expect(f.fromId.stringValue).toBe('system')
  })
  it('storeNotification is false for a repeat, and false (not a crash) when the network fails', async () => {
    h.fsFetch.mockResolvedValueOnce(res(409))
    expect(await storeNotification(sa, env, 'u1', 'id1', 'r1', 't', 'm')).toBe(false)
    h.fsFetch.mockRejectedValueOnce(new Error('down'))
    expect(await storeNotification(sa, env, 'u1', 'id1', 'r1', 't', 'm')).toBe(false)
  })
})

describe('testPush', () => {
  it('explains a failure to read the devices', async () => {
    h.fsFetch.mockResolvedValueOnce(res(403))
    const r = await testPush(sa, env, 'u1', 'https://site.example/notifications')
    expect(r.devices).toBe(0); expect(r.failures[0].status).toBe(403); expect(r.failures[0].reason).toContain('FIREBASE_SA_JSON')
  })
  it('reports sent devices and a plain-words reason for each failure, removing dead addresses', async () => {
    h.fsFetch.mockImplementation(fcmByToken({ A: res(200), B: res(403, { error: { message: 'API disabled' } }), C: res(404, { error: { message: 'UNREGISTERED' } }), D: new Response('not json', { status: 500 }) }, [tokenDoc('docs/a', 'A'), tokenDoc('docs/b', 'B'), tokenDoc('docs/c', 'C'), tokenDoc('docs/d', 'D'), tokenDoc('docs/e')]))
    const r = await testPush(sa, env, 'u1', 'https://site.example/notifications')
    expect(r.devices).toBe(5); expect(r.sent).toBe(1)
    expect(r.failures.map((f) => f.status)).toEqual([403, 404, 500])
    expect(r.failures[0].reason).toContain('Firebase Cloud Messaging API'); expect(r.failures[0].reason).toContain('API disabled')
    expect(r.failures[1].reason).toContain('no longer valid')
    expect(r.failures[2].reason).toBe('Firebase answered HTTP 500.')
    expect(calls().filter((c) => c[2]?.method === 'DELETE').map((c) => c[1])).toEqual(['https://firestore.googleapis.com/v1/docs/c'])
  })
})

describe('POST /notify', () => {
  const cors = { 'access-control-allow-origin': '*' }
  const call = (body: unknown, auth: string | null = 'Bearer good') => handleNotify(new Request('https://w.example/notify', { method: 'POST', headers: auth ? { authorization: auth, 'content-type': 'application/json' } : {}, body: JSON.stringify(body) }), env, cors)
  const body = async (r: Response) => (await r.json()) as Record<string, unknown>
  const fields = (o: Record<string, string>) => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === 'createdAt' ? { timestampValue: v } : { stringValue: v }])) })
  beforeEach(() => h.verify.mockResolvedValue({ uid: 'u1', emailVerified: true }))

  it('refuses a missing or invalid sign-in token', async () => {
    expect((await call({ event: 'signup' }, null)).status).toBe(401)
    expect((await call({ event: 'signup' }, 'Basic abc')).status).toBe(401)
    h.verify.mockRejectedValueOnce(new Error('expired'))
    expect((await call({ event: 'signup' })).status).toBe(401)
  })
  it('rejects an unknown event and a dispute event with bad ids', async () => {
    expect((await call({ event: 'hack' })).status).toBe(400)
    expect((await call({ event: 'dispute', requestId: '../x', workerId: 'w' })).status).toBe(400)
    expect((await call({ event: 'dispute', requestId: 'abcdefghijk' })).status).toBe(400)
  })
  it('signup: needs a profile, a new one (under 1 hour), and only announces once', async () => {
    h.fsFetch.mockResolvedValueOnce(res(404))
    expect(await body(await call({ event: 'signup' }))).toEqual({ sent: 0, reason: 'no profile' })
    h.fsFetch.mockResolvedValueOnce(res(200, fields({ createdAt: new Date(Date.now() - 2 * 3600_000).toISOString() })))
    expect(await body(await call({ event: 'signup' }))).toEqual({ sent: 0, reason: 'not new' })
    h.fsFetch.mockResolvedValueOnce(res(200, fields({ createdAt: new Date().toISOString() }))).mockResolvedValueOnce(res(409))
    expect(await body(await call({ event: 'signup' }))).toEqual({ sent: 0, reason: 'already sent' })
  })
  it('signup: a new worker alerts the admins once, with the role and name', async () => {
    h.fsFetch.mockImplementation(async (_s: unknown, url: string) => {
      if (url.endsWith('/users/u1')) return res(200, fields({ createdAt: new Date().toISOString(), role: 'worker', displayName: 'Sam' }))
      if (url.includes('pushLog')) return res(200)
      if (url.includes('/admins?')) return res(200, { documents: [{ name: 'x/admins/a1' }] })
      if (url.includes('/tokens?')) return res(200, { documents: [tokenDoc('t/1', 'T')] })
      return res(200)
    })
    expect(await body(await call({ event: 'signup' }))).toEqual({ sent: 1 })
    const msg = JSON.parse(calls().find((c) => c[1].includes('messages:send'))![2]!.body as string).message
    expect(msg.notification.title).toContain('عامل'); expect(msg.notification.body).toBe('Sam')
  })
  it('dispute: needs a real claim that is disputed, and the caller must be one of its two sides', async () => {
    const req = { event: 'dispute', requestId: 'req-abcdefghij', workerId: 'w1' }
    h.fsFetch.mockResolvedValueOnce(res(404))
    expect(await body(await call(req))).toEqual({ sent: 0, reason: 'no claim' })
    h.fsFetch.mockResolvedValueOnce(res(200, fields({ status: 'accepted' })))
    expect(await body(await call(req))).toEqual({ sent: 0, reason: 'not disputed' })
    h.fsFetch.mockResolvedValueOnce(res(200, fields({ status: 'disputed', clientId: 'someone-else' })))
    expect((await call(req)).status).toBe(403)
  })
  it('dispute: the client or the worker can report it, once', async () => {
    const req = { event: 'dispute', requestId: 'req-abcdefghij', workerId: 'w1' }
    h.fsFetch.mockResolvedValueOnce(res(200, fields({ status: 'disputed', clientId: 'u1', title: 'Fix sink' }))).mockResolvedValueOnce(res(409))
    expect(await body(await call(req))).toEqual({ sent: 0, reason: 'already sent' })
    h.verify.mockResolvedValue({ uid: 'w1', emailVerified: true })
    h.fsFetch.mockImplementation(async (_s: unknown, url: string) => {
      if (url.includes('/claims/')) return res(200, fields({ status: 'disputed', clientId: 'c9', title: 'Fix sink' }))
      if (url.includes('/admins?')) return res(200, { documents: [] })
      return res(200)
    })
    expect(await body(await call(req))).toEqual({ sent: 0 })
  })

  describe('dispute_resolved (an admin decided a dispute)', () => {
    const req = { event: 'dispute_resolved', requestId: 'req-abcdefghij', workerId: 'w1' }
    /** Fake Firestore: u1 is an admin, the claim is as given, notifications are created fresh, both people have one phone. */
    const world = (claim: Record<string, string> | null, opts: { admin?: boolean; fresh?: boolean } = {}) => h.fsFetch.mockImplementation(async (_s: unknown, url: string, init?: RequestInit) => {
      if (url.includes('/admins/')) return res(opts.admin === false ? 404 : 200)
      if (url.includes('/claims/')) return claim ? res(200, fields(claim)) : res(404)
      if (url.includes('/notifications/')) return res(opts.fresh === false ? 409 : 200)
      if (url.includes('/tokens?')) return res(200, { documents: [tokenDoc('t/1', 'T')] })
      void init
      return res(200)
    })
    const pushes = () => calls().filter((c) => c[1].includes('messages:send')).map((c) => JSON.parse(c[2]!.body as string).message)

    it('only an admin can announce a decision', async () => {
      world({ status: 'confirmed', resolution: 'ok', clientId: 'c9', title: 'Fix sink' }, { admin: false })
      expect((await call(req)).status).toBe(403)
      expect(pushes()).toHaveLength(0)
    })
    it('refuses bad ids, a missing claim, and a claim that has no decision yet', async () => {
      expect((await call({ event: 'dispute_resolved', requestId: '../x', workerId: 'w1' })).status).toBe(400)
      world(null)
      expect(await body(await call(req))).toEqual({ sent: 0, reason: 'no claim' })
      world({ status: 'disputed', clientId: 'c9', title: 'T' })
      expect(await body(await call(req))).toEqual({ sent: 0, reason: 'not resolved' })
      world({ status: 'confirmed', clientId: 'c9', title: 'T' }) // confirmed the normal way: no admin decision stored
      expect(await body(await call(req))).toEqual({ sent: 0, reason: 'not resolved' })
      world({ status: 'voided', resolution: 'Removed by an admin (fraud)', clientId: 'c9', title: 'T' })
      expect(await body(await call(req))).toEqual({ sent: 0, reason: 'not resolved' })
      expect(pushes()).toHaveLength(0)
    })
    it.each([
      ['confirmed', 'confirmed the service'],
      ['cancelled', 'cancelled the service'],
      ['accepted', 'sent the service back so it can continue'],
    ])('a %s decision is stored for and pushed to BOTH the client and the worker', async (status, words) => {
      world({ status, resolution: '', clientId: 'c9', title: 'Fix sink' })
      expect(await body(await call(req))).toEqual({ sent: 2 })
      const stored = calls().filter((c) => c[1].includes('/notifications/')).map((c) => c[1])
      expect(stored.some((u) => u.includes('/notifications/c9/items'))).toBe(true)
      expect(stored.some((u) => u.includes('/notifications/w1/items'))).toBe(true)
      expect(stored[0]).toContain(`resolved_${status}_`)
      const sent = pushes()
      expect(sent).toHaveLength(2)
      expect(sent[0].notification.body).toContain(words); expect(sent[0].notification.body).toContain('Fix sink')
      expect(sent.map((m) => m.webpush.fcm_options.link).sort()).toEqual(['https://site.example/dashboard', 'https://site.example/my-requests'])
    })
    it('a repeat of the same decision creates nothing and pushes nothing', async () => {
      world({ status: 'confirmed', resolution: 'ok', clientId: 'c9', title: 'Fix sink' }, { fresh: false })
      expect(await body(await call(req))).toEqual({ sent: 0 })
      expect(pushes()).toHaveLength(0)
    })
  })
})
