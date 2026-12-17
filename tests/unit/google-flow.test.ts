import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertTokenIsForThisSite, buildGoogleAuthUrl, looksLikePhone, ownFlowWanted, readOwnReturn, saveError, startOwnGoogleFlow, takeError } from '../../src/lib/googleFlow'

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

function fakeStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
afterEach(() => vi.unstubAllGlobals())

describe('who uses the site\'s own sign-in', () => {
  it('phones and tablets, not computers', () => {
    expect(looksLikePhone(ANDROID, 5, 'Linux armv8l')).toBe(true)
    expect(looksLikePhone(IPHONE, 5, 'iPhone')).toBe(true)
    expect(looksLikePhone(WINDOWS, 0, 'Win32')).toBe(false)
    expect(looksLikePhone(WINDOWS, 10, 'Win32')).toBe(false) // a touch laptop is still a computer
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15'
    expect(looksLikePhone(mac, 5, 'MacIntel')).toBe(true) // an iPad asking for the desktop site
    expect(looksLikePhone(mac, 0, 'MacIntel')).toBe(false)
  })
})

describe('the app\'s own Google sign-in', () => {
  const STATE = 'abc123'
  const saved = (over: Record<string, unknown> = {}) => JSON.stringify({ state: STATE, intent: { mode: 'signin' }, t: Date.now(), ...over })
  it('is used on phones, in the installed app and in a browser tab alike, and nowhere else', () => {
    expect(ownFlowWanted(true, 'helpnear.pages.dev')).toBe(true)
    expect(ownFlowWanted(false, 'helpnear.pages.dev')).toBe(false) // computers keep the popup
    expect(ownFlowWanted(true, 'localhost')).toBe(false) // a developer's own machine has no registered return address
  })
  it('sends the person to Google with this site\'s own return address and the request\'s state', () => {
    const u = new URL(buildGoogleAuthUrl('id.apps.googleusercontent.com', 'https://helpnear.pages.dev/auth/google', STATE))
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(u.searchParams.get('client_id')).toBe('id.apps.googleusercontent.com')
    expect(u.searchParams.get('redirect_uri')).toBe('https://helpnear.pages.dev/auth/google')
    expect(u.searchParams.get('state')).toBe(STATE)
    expect(u.searchParams.get('response_type')).toBe('token')
    expect(u.searchParams.get('scope')).toBe('openid email profile')
    expect(u.searchParams.get('prompt')).toBe('select_account')
  })
  it('remembers the request before leaving and goes to Google', async () => {
    const st = fakeStorage(); let went = ''
    vi.stubGlobal('localStorage', st)
    vi.stubGlobal('location', { origin: 'https://helpnear.pages.dev', assign: (u: string) => { went = u } })
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(7) })
    void startOwnGoogleFlow({ mode: 'signup', role: 'client', displayName: 'Sam' })
    const stored = JSON.parse(st.getItem('hn-google-oauth') as string)
    expect(stored.intent).toEqual({ mode: 'signup', role: 'client', displayName: 'Sam' })
    expect(new URL(went).searchParams.get('state')).toBe(stored.state)
    expect(stored.state).toMatch(/^[0-9a-f]{32}$/)
  })
  it('accepts a return that matches the request, once', () => {
    const st = fakeStorage(); vi.stubGlobal('localStorage', st)
    st.setItem('hn-google-oauth', saved({ intent: { mode: 'signup', role: 'worker', displayName: 'Lee' } }))
    expect(readOwnReturn(`#state=${STATE}&access_token=tok123&token_type=Bearer`)).toMatchObject({ ok: true, accessToken: 'tok123', intent: { mode: 'signup', role: 'worker', displayName: 'Lee' }, debug: { savedRequest: true, stateMatches: true, hasToken: true } })
    expect(readOwnReturn(`#state=${STATE}&access_token=tok123`).ok).toBe(false) // the saved request was used up
  })
  it('tells which step failed, without ever containing the token', () => {
    const st = fakeStorage(); vi.stubGlobal('localStorage', st)
    const r = readOwnReturn('#access_token=secret-token')
    expect(r).toMatchObject({ ok: false, debug: { savedRequest: false, hasHash: true, hasToken: true } })
    expect(JSON.stringify(r)).not.toContain('secret-token')
    st.setItem('hn-google-oauth', saved())
    expect(readOwnReturn('#state=wrong&access_token=x')).toMatchObject({ ok: false, debug: { savedRequest: true, stateMatches: false } })
    st.setItem('hn-google-oauth', saved())
    expect(readOwnReturn('')).toMatchObject({ ok: false, debug: { hasHash: false } })
  })
  it('refuses a wrong state, a cancelled sign-in, a missing token and an old request', () => {
    const st = fakeStorage(); vi.stubGlobal('localStorage', st)
    st.setItem('hn-google-oauth', saved()); expect(readOwnReturn('#state=other&access_token=t').ok).toBe(false)
    st.setItem('hn-google-oauth', saved()); expect(readOwnReturn(`#state=${STATE}&error=access_denied`)).toMatchObject({ ok: false, message: 'Google sign-in was cancelled.' })
    st.setItem('hn-google-oauth', saved()); expect(readOwnReturn(`#state=${STATE}`).ok).toBe(false)
    st.setItem('hn-google-oauth', saved({ t: Date.now() - 20 * 60_000 })); expect(readOwnReturn(`#state=${STATE}&access_token=t`).ok).toBe(false)
    expect(readOwnReturn(`#state=${STATE}&access_token=t`).ok).toBe(false) // nothing saved at all
    st.setItem('hn-google-oauth', 'not json'); expect(readOwnReturn(`#state=${STATE}&access_token=t`).ok).toBe(false)
    st.setItem('hn-google-oauth', saved({ intent: { mode: 'signup', role: 'admin', displayName: 'x' } })); expect(readOwnReturn(`#state=${STATE}&access_token=t`).ok).toBe(false)
  })
})

describe('the message a failed sign-in leaves for the next screen', () => {
  it('is kept once', () => {
    vi.stubGlobal('sessionStorage', fakeStorage())
    saveError('No Helpnear account found')
    expect(takeError()).toBe('No Helpnear account found')
    expect(takeError()).toBeNull()
  })
  it('does not break when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } })
    expect(() => saveError('x')).not.toThrow()
    expect(takeError()).toBeNull()
  })
})

describe('the access token must have been issued to this site', () => {
  const CLIENT = 'site-client.apps.googleusercontent.com'
  const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response)
  it('accepts a token issued to this site and asks Google without sending cookies or a referrer', async () => {
    const f = answer({ aud: CLIENT, azp: CLIENT })
    await expect(assertTokenIsForThisSite('tok+1/2', CLIENT, f as unknown as typeof fetch)).resolves.toBeUndefined()
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://oauth2.googleapis.com/tokeninfo?access_token=tok%2B1%2F2'); expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
  })
  it('refuses a token issued to another site', async () => {
    await expect(assertTokenIsForThisSite('t', CLIENT, answer({ aud: 'attacker.apps.googleusercontent.com', azp: CLIENT }) as unknown as typeof fetch)).rejects.toThrow('could not be verified')
  })
  it('refuses when Google does not answer, answers with an error, or answers with something else (it fails closed)', async () => {
    await expect(assertTokenIsForThisSite('t', CLIENT, vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch)).rejects.toThrow('could not be verified')
    await expect(assertTokenIsForThisSite('t', CLIENT, answer({ error: 'invalid_token' }, false) as unknown as typeof fetch)).rejects.toThrow('could not be verified')
    await expect(assertTokenIsForThisSite('t', CLIENT, answer(null) as unknown as typeof fetch)).rejects.toThrow('could not be verified')
    await expect(assertTokenIsForThisSite('t', CLIENT, answer({}) as unknown as typeof fetch)).rejects.toThrow('could not be verified')
  })
})
