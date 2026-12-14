// @vitest-environment jsdom
// Phone-alert client code: what this device can do, turning alerts on, telling the edge worker about events, the test button.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: { currentUser: { getIdToken: async () => 'tok' } as { getIdToken: () => Promise<string> } | null },
  setDoc: vi.fn(), isSupported: vi.fn(), getToken: vi.fn(), onMessage: vi.fn(), playChime: vi.fn(),
}))
vi.mock('../../src/lib/firebase', () => ({ API_URL: 'https://api.example', app: {}, db: {}, get auth() { return h.auth } }))
vi.mock('firebase/firestore', () => ({ doc: (_d: unknown, p: string) => p, serverTimestamp: () => 'TS', setDoc: (...a: unknown[]) => h.setDoc(...a) }))
vi.mock('firebase/messaging', () => ({ isSupported: () => h.isSupported(), getMessaging: () => ({}), getToken: (...a: unknown[]) => h.getToken(...a), onMessage: (...a: unknown[]) => h.onMessage(...a) }))
vi.mock('../../src/lib/sound', () => ({ playChime: () => h.playChime() }))

const reg = { showNotification: vi.fn() }
const setDevice = (o: { perm?: NotificationPermission; ua?: string; standalone?: boolean; sw?: boolean; notif?: boolean }) => {
  const { perm = 'default', ua = 'Mozilla/5.0 (Linux; Android 14)', standalone = false, sw = true, notif = true } = o
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
  Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
  Object.defineProperty(navigator, 'serviceWorker', { value: sw ? { register: vi.fn().mockResolvedValue(reg), getRegistration: vi.fn().mockResolvedValue(reg) } : undefined, configurable: true })
  if (!sw) delete (navigator as unknown as Record<string, unknown>).serviceWorker
  if (notif) (window as unknown as { Notification: unknown }).Notification = { permission: perm, requestPermission: vi.fn().mockResolvedValue(perm === 'default' ? 'granted' : perm) }
  else delete (window as unknown as { Notification?: unknown }).Notification
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia
}
const load = async (vapid = 'vapid-key', sender = '123') => {
  vi.resetModules(); vi.stubEnv('VITE_FIREBASE_VAPID_KEY', vapid); vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', sender)
  return import('../../src/lib/push')
}
beforeEach(() => {
  for (const f of [h.setDoc, h.isSupported, h.getToken, h.onMessage, h.playChime, reg.showNotification]) f.mockReset()
  h.isSupported.mockResolvedValue(true); h.getToken.mockResolvedValue('device-token-1'); h.auth.currentUser = { getIdToken: async () => 'tok' }
  localStorage.clear(); setDevice({})
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('configuration and device status', () => {
  it('lists the missing Cloudflare variables by name', async () => {
    expect((await load('', '')).pushConfigIssues()).toEqual(['VITE_FIREBASE_VAPID_KEY', 'VITE_FIREBASE_MESSAGING_SENDER_ID'])
    expect((await load('k', '')).pushConfigIssues()).toEqual(['VITE_FIREBASE_MESSAGING_SENDER_ID'])
    const ok = await load(); expect(ok.pushConfigIssues()).toEqual([]); expect(ok.pushConfigured).toBe(true)
  })
  it('is "unsupported" when the site has no alert settings or the browser cannot do alerts', async () => {
    expect(await (await load('', '')).pushStatus()).toBe('unsupported')
    setDevice({ sw: false }); expect(await (await load()).pushStatus()).toBe('unsupported')
    setDevice({ notif: false }); expect(await (await load()).pushStatus()).toBe('unsupported')
    setDevice({}); h.isSupported.mockResolvedValue(false); expect(await (await load()).pushStatus()).toBe('unsupported')
  })
  it('an iPhone in Safari must add the site to the Home Screen first; the installed app can go on', async () => {
    setDevice({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' }); expect(await (await load()).pushStatus()).toBe('install-first')
    setDevice({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', standalone: true, perm: 'default' }); expect(await (await load()).pushStatus()).toBe('ask')
  })
  it('maps the browser permission to blocked / on / ask', async () => {
    setDevice({ perm: 'denied' }); expect(await (await load()).pushStatus()).toBe('blocked')
    setDevice({ perm: 'granted' }); expect(await (await load()).pushStatus()).toBe('on')
    setDevice({ perm: 'default' }); expect(await (await load()).pushStatus()).toBe('ask')
  })
})

describe('enablePush', () => {
  it('stops when the person says no', async () => {
    setDevice({ perm: 'denied' }); const p = await load()
    expect(await p.enablePush('u1')).toBe('denied'); expect(h.setDoc).not.toHaveBeenCalled()
  })
  it('registers the worker file with the site settings, saves a hashed token once, and shows the first alert', async () => {
    const p = await load()
    expect(await p.enablePush('u1')).toBe('enabled')
    const url = (navigator.serviceWorker.register as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(url).toMatch(/^\/firebase-messaging-sw\.js\?/); expect(url).toContain('messagingSenderId=123')
    expect(h.getToken.mock.calls[0][1]).toMatchObject({ vapidKey: 'vapid-key', serviceWorkerRegistration: reg })
    expect(h.setDoc).toHaveBeenCalledTimes(1)
    const [path, data] = h.setDoc.mock.calls[0] as [string, { token: string; createdAt: string }]
    expect(path).toMatch(/^users\/u1\/tokens\/[0-9a-f]{64}$/); expect(data).toEqual({ token: 'device-token-1', createdAt: 'TS' })
    expect(reg.showNotification).toHaveBeenCalledWith('Alerts are on', expect.objectContaining({ icon: '/icon-192.png' }))
    await p.enablePush('u1'); expect(h.setDoc).toHaveBeenCalledTimes(1) // same device: not written again
  })
  it('denies when no token comes back', async () => {
    h.getToken.mockResolvedValue(''); expect(await (await load()).enablePush('u1')).toBe('denied'); expect(reg.showNotification).not.toHaveBeenCalled()
  })
  it('still saves the token when browser storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') }); vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(await (await load()).enablePush('u1')).toBe('enabled'); expect(h.setDoc).toHaveBeenCalledTimes(1)
  })
})

describe('refreshPushToken', () => {
  it('does nothing unless alerts are already allowed and supported', async () => {
    setDevice({ perm: 'default' }); await (await load()).refreshPushToken('u1'); expect(h.getToken).not.toHaveBeenCalled()
    setDevice({ perm: 'granted' }); h.isSupported.mockResolvedValue(false); await (await load()).refreshPushToken('u1'); expect(h.getToken).not.toHaveBeenCalled()
  })
  it('refreshes the token silently for people who allowed alerts, and swallows every failure', async () => {
    setDevice({ perm: 'granted' }); const p = await load()
    await p.refreshPushToken('u1'); expect(h.setDoc).toHaveBeenCalledTimes(1)
    h.getToken.mockRejectedValue(new Error('fcm down')); await expect(p.refreshPushToken('u1')).resolves.toBeUndefined()
  })
})

describe('showAppBadge', () => {
  it('sets or clears the icon badge, and is harmless where it is not supported', async () => {
    const p = await load(); const set = vi.fn().mockResolvedValue(undefined); const clear = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'setAppBadge', { value: set, configurable: true }); Object.defineProperty(navigator, 'clearAppBadge', { value: clear, configurable: true })
    p.showAppBadge(3); expect(set).toHaveBeenCalledWith(3); p.showAppBadge(0); expect(clear).toHaveBeenCalled()
    set.mockRejectedValue(new Error('no')); expect(() => p.showAppBadge(2)).not.toThrow()
    delete (navigator as unknown as Record<string, unknown>).setAppBadge; delete (navigator as unknown as Record<string, unknown>).clearAppBadge
    expect(() => { p.showAppBadge(1); p.showAppBadge(0) }).not.toThrow()
  })
})

describe('telling the edge worker', () => {
  const body = (f: ReturnType<typeof vi.fn>, i = 0) => JSON.parse((f.mock.calls[i][1] as RequestInit).body as string)
  it('notifyEvent, notifyNewRequest and notifyAdmin post the right path and body with the sign-in token', async () => {
    const p = await load(); const f = vi.fn().mockResolvedValue({}); vi.stubGlobal('fetch', f)
    await p.notifyEvent('accepted', 'r1', 'w1'); await p.notifyEvent('done', 'r1'); await p.notifyNewRequest('r2'); await p.notifyAdmin('signup'); await p.notifyAdmin('dispute', 'r1', 'w1')
    expect(f.mock.calls.map((c) => c[0])).toEqual(['https://api.example/push', 'https://api.example/push', 'https://api.example/push-new', 'https://api.example/notify', 'https://api.example/notify'])
    expect(body(f, 0)).toEqual({ requestId: 'r1', event: 'accepted', workerId: 'w1' }); expect(body(f, 1)).toEqual({ requestId: 'r1', event: 'done' })
    expect(body(f, 2)).toEqual({ requestId: 'r2' }); expect(body(f, 3)).toEqual({ event: 'signup' }); expect(body(f, 4)).toEqual({ event: 'dispute', requestId: 'r1', workerId: 'w1' })
    expect((f.mock.calls[0][1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' })
  })
  it('does nothing when signed out, and never throws when the network fails', async () => {
    const p = await load(); const f = vi.fn().mockRejectedValue(new Error('offline')); vi.stubGlobal('fetch', f)
    h.auth.currentUser = null; await p.notifyNewRequest('r1'); expect(f).not.toHaveBeenCalled()
    h.auth.currentUser = { getIdToken: async () => 'tok' }; await expect(p.notifyNewRequest('r1')).resolves.toBeUndefined()
  })
})

describe('listenForeground', () => {
  it('does not start for people who have not allowed alerts', async () => {
    setDevice({ perm: 'default' }); await (await load()).listenForeground(); expect(h.onMessage).not.toHaveBeenCalled()
  })
  it('starts once, plays the chime and shows the notice while the site is open', async () => {
    setDevice({ perm: 'granted' }); const p = await load()
    await p.listenForeground(); await p.listenForeground(); expect(h.onMessage).toHaveBeenCalledTimes(1)
    const onMsg = h.onMessage.mock.calls[0][1] as (m: unknown) => void
    onMsg({ notification: { title: 'New offer', body: 'Sam sent a price' } })
    expect(h.playChime).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(reg.showNotification).toHaveBeenCalledWith('New offer', expect.objectContaining({ body: 'Sam sent a price' })))
    onMsg({ notification: {} }); onMsg({}); expect(h.playChime).toHaveBeenCalledTimes(3); expect(reg.showNotification).toHaveBeenCalledTimes(1)
  })
})

describe('sendTestPush', () => {
  const answer = (status: number, body: unknown, ok = status < 400) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, status, json: async () => body }))
  it('asks to sign in first', async () => { h.auth.currentUser = null; expect(await (await load()).sendTestPush()).toEqual({ ok: false, message: 'Sign in first.' }) })
  it('explains a rate limit and a server error', async () => {
    const p = await load()
    answer(429, {}); expect((await p.sendTestPush()).message).toContain('Wait 30 seconds')
    answer(500, { error: 'boom' }); expect((await p.sendTestPush()).message).toBe('The notification server answered HTTP 500: boom.')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('html') } })); expect((await p.sendTestPush()).message).toBe('The notification server answered HTTP 502.')
  })
  it('says no device is saved, and reports success with the right singular or plural', async () => {
    const p = await load()
    answer(200, { devices: 0, sent: 0, failures: [] }); expect(await p.sendTestPush()).toMatchObject({ ok: false, message: expect.stringContaining('No device is saved') })
    answer(200, { devices: 1, sent: 1, failures: [] }); expect((await p.sendTestPush()).message).toContain('Sent to 1 device.')
    answer(200, { devices: 2, sent: 2, failures: [] }); expect((await p.sendTestPush()).message).toContain('Sent to 2 devices.')
  })
  it('a partial result lists what went wrong; none sent is not ok', async () => {
    const p = await load()
    answer(200, { devices: 2, sent: 1, failures: [{ status: 404, reason: 'Gone.' }] }); expect(await p.sendTestPush()).toEqual({ ok: true, message: '1 of 2 sent. Gone.' })
    answer(200, { devices: 1, sent: 0, failures: [{ status: 403, reason: 'Refused.' }] }); expect(await p.sendTestPush()).toEqual({ ok: false, message: '0 of 1 sent. Refused.' })
  })
  it('reports an unreachable server in plain words', async () => {
    const p = await load(); vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect((await p.sendTestPush()).message).toContain('Could not reach the notification server')
  })
})
