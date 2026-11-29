import { afterEach, describe, expect, it, vi } from 'vitest'
import { authDomainIsThisSite, googleBlockedInApp, looksLikePhone, sameSiteHandlerWanted, saveError, saveIntent, takeError, takeIntent } from '../../src/lib/googleFlow'

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

function fakeStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
afterEach(() => vi.unstubAllGlobals())

describe('when the redirect flow is used for Google sign-in', () => {
  it('only when Firebase is set up on the site\'s own address', () => {
    expect(authDomainIsThisSite('helpnear.pages.dev', 'helpnear.pages.dev')).toBe(true)
    expect(authDomainIsThisSite('HelpNear.pages.dev ', 'helpnear.pages.dev')).toBe(true)
    expect(authDomainIsThisSite('helpnear-48ff5.firebaseapp.com', 'helpnear.pages.dev')).toBe(false)
    expect(authDomainIsThisSite(undefined, 'helpnear.pages.dev')).toBe(false)
    expect(authDomainIsThisSite('', 'helpnear.pages.dev')).toBe(false)
  })
  it('recognises phones and tablets, not computers', () => {
    expect(looksLikePhone(ANDROID, 5, 'Linux armv8l')).toBe(true)
    expect(looksLikePhone(IPHONE, 5, 'iPhone')).toBe(true)
    expect(looksLikePhone(WINDOWS, 0, 'Win32')).toBe(false)
    expect(looksLikePhone(WINDOWS, 10, 'Win32')).toBe(false) // a touch laptop is still a computer
    expect(looksLikePhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 5, 'MacIntel')).toBe(true) // iPad asking for the desktop site
    expect(looksLikePhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 0, 'MacIntel')).toBe(false)
  })
})

describe('inside the installed app on a phone', () => {
  it('Google sign-in is not started (Android would lose its state); everywhere else it is', () => {
    expect(googleBlockedInApp(true, true)).toBe(true)
    expect(googleBlockedInApp(true, false)).toBe(false) // a phone browser tab
    expect(googleBlockedInApp(false, true)).toBe(false) // an installed app on a computer
    expect(googleBlockedInApp(false, false)).toBe(false)
  })
})

describe('the sign-in helper address', () => {
  it('is the site\'s own address on phones and in the installed app, never on a developer computer', () => {
    expect(sameSiteHandlerWanted(true, false, 'helpnear.pages.dev')).toBe(true)
    expect(sameSiteHandlerWanted(false, true, 'helpnear.pages.dev')).toBe(true)
    expect(sameSiteHandlerWanted(false, false, 'helpnear.pages.dev')).toBe(false)
    expect(sameSiteHandlerWanted(true, true, 'localhost')).toBe(false)
  })
})

describe('the sign-in that was started before leaving for Google', () => {
  it('is remembered once and then forgotten', () => {
    vi.stubGlobal('sessionStorage', fakeStorage())
    saveIntent({ mode: 'signup', role: 'worker', displayName: 'Sam' })
    expect(takeIntent()).toEqual({ mode: 'signup', role: 'worker', displayName: 'Sam' })
    expect(takeIntent()).toBeNull()
    saveIntent({ mode: 'signin' })
    expect(takeIntent()).toEqual({ mode: 'signin' })
  })
  it('ignores anything that is not a valid intent', () => {
    const st = fakeStorage()
    vi.stubGlobal('sessionStorage', st)
    st.setItem('hn-google-intent', 'not json')
    expect(takeIntent()).toBeNull()
    st.setItem('hn-google-intent', JSON.stringify({ mode: 'signup', role: 'admin', displayName: 'x' }))
    expect(takeIntent()).toBeNull()
  })
  it('keeps the error message for the next screen, once', () => {
    vi.stubGlobal('sessionStorage', fakeStorage())
    saveError('No Helpnear account found')
    expect(takeError()).toBe('No Helpnear account found')
    expect(takeError()).toBeNull()
  })
  it('does not break when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } })
    expect(() => saveIntent({ mode: 'signin' })).not.toThrow()
    expect(takeIntent()).toBeNull()
    expect(takeError()).toBeNull()
  })
})
