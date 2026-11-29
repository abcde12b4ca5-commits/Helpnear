import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/lib/catalog'
import { captureRef, inviteLink, isRefCode, readRef } from '../../src/lib/referrals'

// The helpers under test never touch Firebase here; importing the real client would need a project key.
vi.mock('../../src/lib/firebase', () => ({ auth: {}, db: {}, ensureAppCheck: async () => undefined }))

const UID = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4' // a Firebase-style uid (28 letters and digits)

function fakeStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('invite links', () => {
  it('accepts only uid-shaped codes', () => {
    expect(isRefCode(UID)).toBe(true)
    for (const bad of ['', 'short', 'x'.repeat(41), `${UID}!`, `${UID}/../`, '<script>alert(1)</script>', null, 42]) expect(isRefCode(bad), String(bad)).toBe(false)
  })
  it('builds the sign-up link from the inviter uid', () => {
    expect(inviteLink(UID, 'https://helpnear.pages.dev')).toBe(`https://helpnear.pages.dev/signup?ref=${UID}`)
  })
  it('remembers a valid ?ref= for 30 days and ignores anything else', () => {
    vi.stubGlobal('localStorage', fakeStorage())
    captureRef('?ref=nonsense')
    expect(readRef()).toBeNull()
    captureRef(`?utm=1&ref=${UID}`)
    expect(readRef()).toBe(UID)
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 31 * 864e5)
    expect(readRef()).toBeNull()
  })
  it('does not break when storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } })
    expect(() => captureRef(`?ref=${UID}`)).not.toThrow()
    expect(readRef()).toBeNull()
  })
})

describe('program defaults', () => {
  it('is switched off until an admin turns it on, with sane limits', () => {
    expect(DEFAULT_CONFIG.referralEnabled).toBe(false)
    expect(DEFAULT_CONFIG.referralInviterPct).toBeLessThanOrEqual(100)
    expect(DEFAULT_CONFIG.referralInviteePct).toBeLessThanOrEqual(100)
    expect(DEFAULT_CONFIG.referralRewardDays).toBeGreaterThan(0)
    expect(DEFAULT_CONFIG.referralMaxPerUser).toBeGreaterThan(0)
  })
})
