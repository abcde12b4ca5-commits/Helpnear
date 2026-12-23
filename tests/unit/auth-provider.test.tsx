// @vitest-environment jsdom
// AuthProvider: who is signed in, the profile/worker/admin lookups and their short-lived caches, e-mail and Google sign-up and sign-in.
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  authCb: null as null | ((u: unknown) => void), unsub: vi.fn(),
  fbAuth: { currentUser: null as null | { reload: () => Promise<void>; getIdToken: (f?: boolean) => Promise<string> } },
  ensureAppCheck: vi.fn(), docs: {} as Record<string, { exists: boolean; data?: unknown } | Error>, setDoc: vi.fn(), getDocCalls: [] as string[],
  createUser: vi.fn(), signInEmail: vi.fn(), signInPopup: vi.fn(), signInCredential: vi.fn(), sendVerification: vi.fn(), fbSignOut: vi.fn(), isNewUser: false,
  getAppConfig: vi.fn(), getLegal: vi.fn(), notifyAdmin: vi.fn(), upgrade: vi.fn(), own: false, readOwnReturn: vi.fn(), assertAudience: vi.fn(), startOwnGoogleFlow: vi.fn(), claimReferral: vi.fn(), navigate: vi.fn(),
  api: null as null | Record<string, (...a: unknown[]) => Promise<unknown>> & { user: unknown; profile: unknown; worker: unknown; loading: boolean; verified: boolean; isAdmin: boolean },
}))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { h.authCb = cb; return h.unsub },
  createUserWithEmailAndPassword: (...a: unknown[]) => h.createUser(...a), signInWithEmailAndPassword: (...a: unknown[]) => h.signInEmail(...a),
  signInWithPopup: (...a: unknown[]) => h.signInPopup(...a), signInWithCredential: (...a: unknown[]) => h.signInCredential(...a),
  getAdditionalUserInfo: () => ({ isNewUser: h.isNewUser }), browserPopupRedirectResolver: {},
  GoogleAuthProvider: Object.assign(class {}, { credential: (_i: unknown, tok: string) => ({ token: tok }) }),
  sendEmailVerification: (...a: unknown[]) => h.sendVerification(...a), signOut: (...a: unknown[]) => h.fbSignOut(...a),
}))
vi.mock('firebase/firestore', () => ({
  Timestamp: class { constructor(public seconds: number, public nanoseconds: number) {} },
  doc: (_d: unknown, p: string) => p, serverTimestamp: () => 'TS', setDoc: (...a: unknown[]) => h.setDoc(...a),
  getDoc: async (p: string) => { h.getDocCalls.push(p); const d = h.docs[p]; if (d instanceof Error) throw d; return { exists: () => !!d?.exists, data: () => d?.data } },
}))
vi.mock('../../src/lib/firebase', () => ({ db: {}, ensureAppCheck: () => h.ensureAppCheck(), get auth() { return h.fbAuth } }))
vi.mock('../../src/lib/catalog', () => ({ getAppConfig: () => h.getAppConfig(), getLegal: (...a: unknown[]) => h.getLegal(...a) }))
vi.mock('../../src/lib/push', () => ({ notifyAdmin: (...a: unknown[]) => h.notifyAdmin(...a) }))
vi.mock('../../src/lib/categoryAliases', () => ({ upgradeWorkerCategories: (...a: unknown[]) => h.upgrade(...a) }))
vi.mock('../../src/lib/referrals', () => ({ claimReferral: (...a: unknown[]) => h.claimReferral(...a) }))
vi.mock('../../src/lib/googleFlow', async (orig) => ({ ...(await orig<typeof import('../../src/lib/googleFlow')>()), ownFlowWanted: () => h.own, readOwnReturn: (...a: unknown[]) => h.readOwnReturn(...a), assertTokenIsForThisSite: (...a: unknown[]) => h.assertAudience(...a), startOwnGoogleFlow: (...a: unknown[]) => h.startOwnGoogleFlow(...a) }))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }))

import { AuthProvider, useAuth } from '../../src/lib/auth'
import { OwnReturnError } from '../../src/lib/googleFlow'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
function Probe() { const a = useAuth(); useEffect(() => { h.api = a as never }); return null }
const mount = async () => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter><AuthProvider><Probe /></AuthProvider></MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const call = <T,>(name: string, ...args: unknown[]) => act(async () => h.api![name](...args)) as unknown as Promise<T>
const signInAs = async (u: unknown) => { await act(async () => { h.authCb!(u); await Promise.resolve() }); await vi.waitFor(() => expect(h.api!.loading).toBe(false)) }
const fbUser = (o = {}) => ({ uid: 'u1', email: 'sam@x.co', displayName: 'Sam Lee', emailVerified: true, getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: true } }), getIdToken: vi.fn().mockResolvedValue('t'), delete: vi.fn().mockResolvedValue(undefined), ...o })
const profile = (o = {}) => ({ role: 'client', displayName: 'Sam', status: 'active', ...o })
const legal = { terms: { version: '2' }, privacy: { version: '5' } }

beforeEach(() => {
  for (const f of [h.unsub, h.ensureAppCheck, h.setDoc, h.createUser, h.signInEmail, h.signInPopup, h.signInCredential, h.sendVerification, h.fbSignOut, h.getAppConfig, h.getLegal, h.notifyAdmin, h.upgrade, h.readOwnReturn, h.startOwnGoogleFlow, h.claimReferral, h.navigate]) f.mockReset()
  h.docs = {}; h.getDocCalls = []; h.own = false; h.isNewUser = false; h.fbAuth.currentUser = null; sessionStorage.clear()
  h.getAppConfig.mockResolvedValue({ signupOpen: true }); h.getLegal.mockImplementation(async (id: string) => legal[id as 'terms' | 'privacy'])
  h.upgrade.mockImplementation(async (_u: string, w: unknown) => w); h.setDoc.mockResolvedValue(undefined); h.fbSignOut.mockResolvedValue(undefined); h.claimReferral.mockResolvedValue(undefined); h.sendVerification.mockResolvedValue(undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('useAuth', () => {
  it('must be used inside the provider', () => {
    function Bad() { useAuth(); return null }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const d = document.createElement('div'); const r = createRoot(d)
    expect(() => act(() => r.render(<Bad />))).toThrow('inside AuthProvider')
  })
})

describe('who is signed in', () => {
  it('starts loading, and signed-out means no profile, no worker and no admin link', async () => {
    await mount(); expect(h.api!.loading).toBe(true)
    await signInAs(null)
    expect(h.api).toMatchObject({ user: null, profile: null, worker: null, verified: false, isAdmin: false })
  })
  it('an account whose e-mail is not confirmed is not verified', async () => {
    h.docs['users/u1'] = { exists: true, data: profile() }
    await mount(); await signInAs(fbUser({ emailVerified: false }))
    expect(h.api!.verified).toBe(false)
  })
  it('stops listening to sign-in changes when the app closes', async () => { await mount(); unmount(); expect(h.unsub).toHaveBeenCalled() })
  it('a signed-in client gets the profile, is treated as verified, and bot protection starts first', async () => {
    h.docs['users/u1'] = { exists: true, data: profile() }; await mount(); await signInAs(fbUser())
    expect(h.api).toMatchObject({ profile: profile(), worker: null, verified: true, isAdmin: false }); expect(h.ensureAppCheck).toHaveBeenCalled()
    expect(h.getDocCalls).not.toContain('workers/u1')
  })
  it('a signed-in worker also gets the worker profile, with the merged services carried over', async () => {
    h.docs['users/u1'] = { exists: true, data: profile({ role: 'worker' }) }; h.docs['workers/u1'] = { exists: true, data: { categories: ['old'] } }
    h.upgrade.mockResolvedValue({ categories: ['new'] }); await mount(); await signInAs(fbUser())
    expect(h.upgrade).toHaveBeenCalledWith('u1', { categories: ['old'] }); expect(h.api!.worker).toEqual({ categories: ['new'] })
  })
  it('a worker who has not finished onboarding has no worker profile, and that state is not cached', async () => {
    h.docs['users/u1'] = { exists: true, data: profile({ role: 'worker' }) }; await mount(); await signInAs(fbUser())
    expect(h.api!.worker).toBeNull(); expect(sessionStorage.getItem('hn:profile:u1')).toBeNull()
  })
  it('a complete profile is cached for this tab, so the next load costs no reads', async () => {
    h.docs['users/u1'] = { exists: true, data: profile() }; await mount(); await signInAs(fbUser())
    expect(sessionStorage.getItem('hn:profile:u1')).not.toBeNull(); h.getDocCalls = []
    await signInAs(fbUser()); expect(h.getDocCalls).not.toContain('users/u1')
  })
  it('turns saved timestamps back into real Timestamp objects', async () => {
    sessionStorage.setItem('hn:profile:u1', JSON.stringify({ at: Date.now(), p: { role: 'client', createdAt: { seconds: 10, nanoseconds: 5 } }, w: null }))
    await mount(); await signInAs(fbUser())
    const ts = (h.api!.profile as { createdAt: { seconds: number; nanoseconds: number } }).createdAt; expect(ts.constructor.name).not.toBe('Object'); expect([ts.seconds, ts.nanoseconds]).toEqual([10, 5])
  })
  it('ignores a cache that is too old or dated in the future, and reads again', async () => {
    h.docs['users/u1'] = { exists: true, data: profile({ displayName: 'Fresh' }) }
    sessionStorage.setItem('hn:profile:u1', JSON.stringify({ at: Date.now() - 11 * 60_000, p: profile({ displayName: 'Stale' }), w: null })); await mount(); await signInAs(fbUser())
    expect((h.api!.profile as { displayName: string }).displayName).toBe('Fresh'); unmount(); h.getDocCalls = []
    sessionStorage.setItem('hn:profile:u1', JSON.stringify({ at: Date.now() + 3_600_000, p: profile({ displayName: 'Future' }), w: null })); await mount(); await signInAs(fbUser())
    expect(h.getDocCalls).toContain('users/u1')
  })
  it('with the service down, keeps working from the last copy in this tab (even an old one)', async () => {
    sessionStorage.setItem('hn:profile:u1', JSON.stringify({ at: Date.now() - 3_600_000, p: profile({ displayName: 'Old copy' }), w: null }))
    h.docs['users/u1'] = new Error('unavailable'); await mount(); await signInAs(fbUser())
    expect((h.api!.profile as { displayName: string }).displayName).toBe('Old copy')
  })
  it('with the service down and no copy, the profile stays empty but the app still finishes loading', async () => {
    h.docs['users/u1'] = new Error('unavailable'); await mount(); await signInAs(fbUser()); expect(h.api!.profile).toBeNull()
  })
  it('signing out clears every saved profile', async () => {
    sessionStorage.setItem('hn:profile:u1', '{}'); sessionStorage.setItem('keep', '1'); await mount(); await signInAs(null)
    expect(sessionStorage.getItem('hn:profile:u1')).toBeNull(); expect(sessionStorage.getItem('keep')).toBe('1')
  })
})

describe('admin link', () => {
  it('shows for an admin, remembers it for 15 minutes, and does not ask again', async () => {
    h.docs['users/u1'] = { exists: true, data: profile() }; h.docs['admins/u1'] = { exists: true }; await mount(); await signInAs(fbUser())
    await vi.waitFor(() => expect(h.api!.isAdmin).toBe(true)); expect(JSON.parse(sessionStorage.getItem('hn:isAdmin:u1')!).v).toBe(true)
    h.getDocCalls = []; await signInAs(fbUser()); expect(h.getDocCalls).not.toContain('admins/u1'); expect(h.api!.isAdmin).toBe(true)
  })
  it('an expired or future-dated hint is ignored, and a failed lookup means not admin', async () => {
    sessionStorage.setItem('hn:isAdmin:u1', JSON.stringify({ at: Date.now() - 16 * 60_000, v: true })); h.docs['users/u1'] = { exists: true, data: profile() }; h.docs['admins/u1'] = new Error('denied')
    await mount(); await signInAs(fbUser()); expect(h.getDocCalls).toContain('admins/u1'); expect(h.api!.isAdmin).toBe(false)
  })
})

describe('e-mail sign-up and sign-in', () => {
  beforeEach(async () => { h.docs['users/u1'] = { exists: true, data: profile() }; await mount(); await signInAs(null) })
  const args = { email: 'sam@x.co', password: 'secret12', displayName: 'Sam', role: 'client' }
  it('refuses while sign-ups are closed or the legal texts are missing, before creating any account', async () => {
    h.getAppConfig.mockResolvedValue({ signupOpen: false }); await expect(call('signUp', args)).rejects.toThrow('closed')
    h.getAppConfig.mockResolvedValue({ signupOpen: true }); h.getLegal.mockResolvedValue(null); await expect(call('signUp', args)).rejects.toThrow('Legal documents')
    expect(h.createUser).not.toHaveBeenCalled()
  })
  it('creates the account and its profile with the accepted terms, alerts the admin and loads the profile', async () => {
    const u = fbUser(); h.createUser.mockResolvedValue({ user: u }); await call('signUp', args)
    expect(h.createUser.mock.calls[0].slice(1)).toEqual(['sam@x.co', 'secret12'])
    expect(h.setDoc).toHaveBeenCalledWith('users/u1', { role: 'client', displayName: 'Sam', email: 'sam@x.co', termsVersion: '2', privacyVersion: '5', termsAcceptedAt: 'TS', over18: true, status: 'active', createdAt: 'TS' })
    expect(h.notifyAdmin).toHaveBeenCalledWith('signup'); expect(h.api!.user).toBe(u)
    expect(h.sendVerification).toHaveBeenCalledWith(u)
  })
  it('never leaves an account without a profile: it is deleted when saving the profile fails', async () => {
    const u = fbUser(); h.createUser.mockResolvedValue({ user: u }); h.setDoc.mockRejectedValue(new Error('denied'))
    await expect(call('signUp', args)).rejects.toThrow('denied'); expect(u.delete).toHaveBeenCalled(); expect(h.notifyAdmin).not.toHaveBeenCalled()
  })
  it('signIn starts bot protection and signs in', async () => { await call('signIn', 'a@b.co', 'pw'); expect(h.ensureAppCheck).toHaveBeenCalled(); expect(h.signInEmail.mock.calls[0].slice(1)).toEqual(['a@b.co', 'pw']) })
  it('signOut, resendVerification and refresh', async () => {
    await call('signOut'); expect(h.fbSignOut).toHaveBeenCalled()
    await call('resendVerification'); expect(h.sendVerification).not.toHaveBeenCalled()
    await call('refresh'); expect(h.getDocCalls.filter((p) => p === 'users/u1')).toHaveLength(0)
    const cur = { reload: vi.fn().mockResolvedValue(undefined), getIdToken: vi.fn().mockResolvedValue('t'), uid: 'u1' }; h.fbAuth.currentUser = cur as never
    await call('resendVerification'); expect(h.sendVerification).toHaveBeenCalledWith(cur)
    await call('refresh'); expect(cur.reload).toHaveBeenCalled(); expect(cur.getIdToken).toHaveBeenCalledWith(true); expect(h.getDocCalls).toContain('users/u1')
  })
})

describe('Google sign-up (popup)', () => {
  beforeEach(async () => { await mount(); await signInAs(null) })
  const cred = (o = {}) => ({ user: fbUser(o) })
  it('refuses while closed or without legal texts, before opening Google', async () => {
    h.getAppConfig.mockResolvedValue({ signupOpen: false }); await expect(call('signUpWithGoogle', { role: 'client', displayName: '' })).rejects.toThrow('closed')
    h.getAppConfig.mockResolvedValue({ signupOpen: true }); h.getLegal.mockResolvedValue(null); await expect(call('signUpWithGoogle', { role: 'client', displayName: '' })).rejects.toThrow('Legal documents'); expect(h.signInPopup).not.toHaveBeenCalled()
  })
  it('on a phone the site runs the sign-in itself', async () => {
    h.own = true; h.startOwnGoogleFlow.mockResolvedValue(undefined); await call('signUpWithGoogle', { role: 'worker', displayName: 'Sam' })
    expect(h.startOwnGoogleFlow).toHaveBeenCalledWith({ mode: 'signup', role: 'worker', displayName: 'Sam' }); expect(h.signInPopup).not.toHaveBeenCalled()
  })
  it('an existing member is simply signed in, with their own role', async () => {
    h.signInPopup.mockResolvedValue(cred()); h.docs['users/u1'] = { exists: true, data: profile({ role: 'worker' }) }
    expect(await call('signUpWithGoogle', { role: 'client', displayName: '' })).toBe('worker'); expect(h.setDoc).not.toHaveBeenCalled()
  })
  it('a new member gets a profile (name from the form, else Google, else the e-mail) and the admin is told', async () => {
    h.signInPopup.mockResolvedValue(cred()); h.docs['users/u1'] = { exists: false }
    expect(await call('signUpWithGoogle', { role: 'client', displayName: 'Typed' })).toBe('client')
    expect(h.setDoc.mock.calls[0][1]).toMatchObject({ role: 'client', displayName: 'Typed', email: 'sam@x.co', termsVersion: '2', over18: true }); expect(h.notifyAdmin).toHaveBeenCalledWith('signup')
    await call('signUpWithGoogle', { role: 'client', displayName: '' }); expect(h.setDoc.mock.calls[1][1]).toMatchObject({ displayName: 'Sam Lee' })
    h.signInPopup.mockResolvedValue(cred({ displayName: null })); await call('signUpWithGoogle', { role: 'client', displayName: '' }); expect(h.setDoc.mock.calls[2][1]).toMatchObject({ displayName: 'sam' })
    h.signInPopup.mockResolvedValue(cred({ displayName: null, email: null })); await call('signUpWithGoogle', { role: 'client', displayName: '' }); expect(h.setDoc.mock.calls[3][1]).toMatchObject({ displayName: 'User' })
  })
  it('cuts a very long name at 60 characters', async () => {
    h.signInPopup.mockResolvedValue(cred()); h.docs['users/u1'] = { exists: false }; await call('signUpWithGoogle', { role: 'client', displayName: 'n'.repeat(100) })
    expect((h.setDoc.mock.calls[0][1] as { displayName: string }).displayName).toHaveLength(60)
  })
  it('undoes the account when the legal texts disappear after Google answered: a brand-new account is deleted, an old one is signed out', async () => {
    h.docs['users/u1'] = { exists: false }
    const fresh = cred(); h.isNewUser = true; h.signInPopup.mockResolvedValue(fresh)
    h.getLegal.mockResolvedValueOnce(legal.terms).mockResolvedValueOnce(legal.privacy).mockResolvedValue(null)
    await expect(call('signUpWithGoogle', { role: 'client', displayName: '' })).rejects.toThrow('Legal documents'); expect(fresh.user.delete).toHaveBeenCalled(); expect(h.setDoc).not.toHaveBeenCalled()
    h.isNewUser = false; h.getLegal.mockReset(); h.getLegal.mockResolvedValueOnce(legal.terms).mockResolvedValueOnce(legal.privacy).mockResolvedValue(null)
    await expect(call('signUpWithGoogle', { role: 'client', displayName: '' })).rejects.toThrow('Legal documents'); expect(h.fbSignOut).toHaveBeenCalled()
  })
  it('undoes the account the same way when saving the profile fails', async () => {
    h.docs['users/u1'] = { exists: false }; h.setDoc.mockRejectedValue(new Error('denied'))
    const fresh = cred(); h.isNewUser = true; h.signInPopup.mockResolvedValue(fresh)
    await expect(call('signUpWithGoogle', { role: 'client', displayName: '' })).rejects.toThrow('denied'); expect(fresh.user.delete).toHaveBeenCalled()
    h.isNewUser = false; await expect(call('signUpWithGoogle', { role: 'client', displayName: '' })).rejects.toThrow('denied'); expect(h.fbSignOut).toHaveBeenCalled(); expect(h.notifyAdmin).not.toHaveBeenCalled()
  })
})

describe('Google sign-in (existing accounts only)', () => {
  beforeEach(async () => { await mount(); await signInAs(null) })
  it('phones use the site\'s own flow; computers use the popup and load the profile', async () => {
    h.own = true; h.startOwnGoogleFlow.mockResolvedValue(undefined); await call('signInWithGoogle'); expect(h.startOwnGoogleFlow).toHaveBeenCalledWith({ mode: 'signin' })
    h.own = false; h.docs['users/u1'] = { exists: true, data: profile() }; h.signInPopup.mockResolvedValue({ user: fbUser() }); await call('signInWithGoogle'); expect(h.api!.user).not.toBeNull()
  })
  it('without a Helpnear profile no half-created account is left, and the person is told to sign up first', async () => {
    const c = { user: fbUser() }; h.docs['users/u1'] = { exists: false }; h.signInPopup.mockResolvedValue(c); h.isNewUser = true
    await expect(call('signInWithGoogle')).rejects.toThrow('No Helpnear account found'); expect(c.user.delete).toHaveBeenCalled()
    h.isNewUser = false; await expect(call('signInWithGoogle')).rejects.toThrow('No Helpnear account found'); expect(h.fbSignOut).toHaveBeenCalled()
  })
})

describe('coming back from Google (phones)', () => {
  beforeEach(async () => { await mount(); await signInAs(null); h.assertAudience.mockReset(); h.assertAudience.mockResolvedValue(undefined) })
  const ok = (intent: unknown) => ({ ok: true, accessToken: 'tok', intent, debug: {} })
  it('a bad answer stops with a technical report and signs nobody in', async () => {
    h.readOwnReturn.mockReturnValue({ ok: false, message: 'expired', debug: { savedRequest: false } }); const steps: string[] = []
    await expect(call('finishOwnGoogleReturn', '#x', (s: string) => steps.push(s))).rejects.toBeInstanceOf(OwnReturnError); expect(h.signInCredential).not.toHaveBeenCalled(); expect(steps).toHaveLength(1)
  })
  it('a token that was not issued to this site signs nobody in (token taken from another site)', async () => {
    h.readOwnReturn.mockReturnValue(ok({ mode: 'signin' })); h.assertAudience.mockRejectedValue(new Error('Google sign-in could not be verified. Please try again.'))
    await expect(call('finishOwnGoogleReturn', '#x', () => undefined)).rejects.toBeInstanceOf(OwnReturnError)
    expect(h.assertAudience).toHaveBeenCalledWith('tok'); expect(h.signInCredential).not.toHaveBeenCalled(); expect(h.navigate).not.toHaveBeenCalled()
  })
  it('a sign-in goes home, reporting each step', async () => {
    h.readOwnReturn.mockReturnValue(ok({ mode: 'signin' })); h.signInCredential.mockResolvedValue({ user: fbUser() }); h.docs['users/u1'] = { exists: true, data: profile() }; const steps: string[] = []
    await call('finishOwnGoogleReturn', '#x', (s: string) => steps.push(s))
    expect(h.signInCredential.mock.calls[0][1]).toEqual({ token: 'tok' }); expect(steps[1]).toContain('Signing you in'); expect(steps[2]).toBe('Almost done…'); expect(h.navigate).toHaveBeenCalledWith('/', { replace: true })
  })
  it('a client sign-up creates the profile, claims an invite reward and goes to post a request; a worker goes to onboarding', async () => {
    h.signInCredential.mockResolvedValue({ user: fbUser() }); h.docs['users/u1'] = { exists: false }; const steps: string[] = []
    h.readOwnReturn.mockReturnValue(ok({ mode: 'signup', role: 'client', displayName: 'Sam' })); await call('finishOwnGoogleReturn', '#x', (s: string) => steps.push(s))
    expect(steps[2]).toBe('Creating your profile…'); expect(h.claimReferral).toHaveBeenCalledWith('client'); expect(h.navigate).toHaveBeenCalledWith('/post', { replace: true })
    h.readOwnReturn.mockReturnValue(ok({ mode: 'signup', role: 'worker', displayName: 'Sam' })); await call('finishOwnGoogleReturn', '#x', () => undefined); expect(h.navigate).toHaveBeenLastCalledWith('/onboarding', { replace: true })
  })
})
