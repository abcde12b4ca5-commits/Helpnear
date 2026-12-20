// @vitest-environment jsdom
// Layout: header and menus, the banners (verify e-mail, frozen account, used all jobs, maintenance), the phone-alert bar and the footer.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, getAppConfig: vi.fn(), getUnreadCount: vi.fn(), getBilling: vi.fn(), ensureAppCheck: vi.fn(), listenForeground: vi.fn(), refreshPushToken: vi.fn(), showAppBadge: vi.fn(), unlockAudio: vi.fn(),
}))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/firebase', () => ({ db: {}, ensureAppCheck: () => h.ensureAppCheck() }))
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }))
vi.mock('../../src/lib/catalog', () => ({ getAppConfig: () => h.getAppConfig() }))
vi.mock('../../src/lib/notifications', () => ({ getUnreadCount: (...a: unknown[]) => h.getUnreadCount(...a) }))
vi.mock('../../src/lib/billing', async (orig) => ({ ...(await orig<typeof import('../../src/lib/billing')>()), getBilling: (...a: unknown[]) => h.getBilling(...a) }))
vi.mock('../../src/lib/push', () => ({ listenForeground: () => h.listenForeground(), refreshPushToken: (...a: unknown[]) => h.refreshPushToken(...a), showAppBadge: (...a: unknown[]) => h.showAppBadge(...a) }))
vi.mock('../../src/lib/sound', () => ({ unlockAudio: () => h.unlockAudio() }))
vi.mock('../../src/lib/useScrollFx', () => ({ useScrollFx: vi.fn(), useScrollToTop: vi.fn() }))
vi.mock('../../src/lib/useRouteMeta', () => ({ useRouteMeta: vi.fn() }))
vi.mock('../../src/components/NotificationBell', () => ({ default: ({ unread }: { unread: number }) => <i data-bell>{unread}</i> }))
vi.mock('../../src/components/PushPrompt', () => ({ default: () => <p data-push>PUSH</p> }))
vi.mock('../../src/components/InstallButton', () => ({ default: ({ variant }: { variant?: string }) => <i data-install={variant ?? 'pill'} /> }))
vi.mock('../../src/components/InviteCard', () => ({ InviteLink: ({ footer }: { footer?: boolean }) => <a href="/invite" data-invite={footer ? 'footer' : 'menu'}>Invite</a> }))
vi.mock('../../src/components/ThemeToggle', () => ({ default: () => <i data-theme-toggle /> }))

import Layout from '../../src/components/Layout'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (path = '/') => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}><Layout><p>CONTENT</p></Layout></MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => qa<HTMLButtonElement>('button').find((b) => b.textContent?.includes(label)) ?? null
const navLinks = () => qa<HTMLAnchorElement>('header nav a').map((a) => a.textContent)
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
const client = { role: 'client', displayName: 'Sam', status: 'active' }
const signedIn = (profile: Record<string, unknown> = client, extra: Record<string, unknown> = {}) => { h.auth = { user: { uid: 'u1', email: 'sam@x.co' }, profile, verified: true, isAdmin: false, signOut: vi.fn(), resendVerification: vi.fn().mockResolvedValue(undefined), refresh: vi.fn().mockResolvedValue(undefined), ...extra } }

beforeEach(() => {
  for (const f of [h.getAppConfig, h.getUnreadCount, h.getBilling, h.ensureAppCheck, h.listenForeground, h.refreshPushToken, h.showAppBadge, h.unlockAudio]) f.mockReset()
  h.auth = { user: null, profile: null, verified: false, isAdmin: false }; h.getAppConfig.mockResolvedValue({ maintenanceMode: false, feesEnabled: false, freeJobsWorker: 3, freeJobsClient: 3 }); h.getUnreadCount.mockResolvedValue(0); h.listenForeground.mockResolvedValue(undefined); h.getBilling.mockResolvedValue(null)
  sessionStorage.clear(); Object.defineProperty(window, 'scrollY', { value: 0, configurable: true }); vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1 })
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('Layout: signed-out visitor', () => {
  it('shows the public links and both sign-up buttons, and reads nothing from the database', async () => {
    await mount('/'); expect(navLinks()).toEqual(expect.arrayContaining(['Services', 'How it works', 'Blog', 'Sign in', 'Hire a worker', 'Join as a worker'])); expect(text()).toContain('CONTENT'); expect(h.getAppConfig).not.toHaveBeenCalled(); expect(h.ensureAppCheck).not.toHaveBeenCalled()
  })
  it('on the home page the header is transparent with a trust line; elsewhere it is solid without it', async () => {
    await mount('/'); expect(q('header.hn-nav')!.className).not.toContain('solid'); expect(text()).toContain('Free to use · No platform fee on services'); expect(q('main')!.className).toBe('w-full flex-1'); unmount()
    await mount('/how-it-works'); expect(q('header.hn-nav')!.className).toContain('solid'); expect(text()).not.toContain('Free to use · No platform fee on services'); expect(q('main')!.className).toContain('max-w-4xl')
  })
  it('turns solid after scrolling down the home page', async () => {
    await mount('/'); Object.defineProperty(window, 'scrollY', { value: 50, configurable: true }); await act(async () => { window.dispatchEvent(new Event('scroll')) }); expect(q('header.hn-nav')!.className).toContain('solid')
  })
  it('wider pages (admin, requests, jobs) get a wider content area', async () => {
    for (const p of ['/admin/users', '/feed', '/dashboard']) { await mount(p); expect(q('main')!.className).toContain('max-w-6xl'); unmount() }
  })
  it('the sign-in and sign-up pages load the site settings and warm up bot protection while the person types', async () => {
    await mount('/login'); expect(h.getAppConfig).toHaveBeenCalled(); expect(h.ensureAppCheck).toHaveBeenCalled()
  })
  it('the footer links the legal pages and offers "Post a job" to signed-out visitors', async () => {
    await mount('/'); const f = qa<HTMLAnchorElement>('footer a').map((a) => a.getAttribute('href')); expect(f).toEqual(expect.arrayContaining(['/services/', '/locations/', '/how-it-works/', '/pricing/', '/blog', '/legal/terms', '/legal/privacy', '/legal/guidelines', '/legal/disclaimer', '/signup'])); expect(q('[data-invite]')).toBeNull()
  })
  it('the first tap unlocks audio, only once', async () => {
    await mount('/'); window.dispatchEvent(new Event('pointerdown')); window.dispatchEvent(new Event('pointerdown')); expect(h.unlockAudio).toHaveBeenCalledTimes(1)
  })
  it('the mobile menu opens and closes, and has the sign-in links', async () => {
    await mount('/how-it-works'); const toggle = q('button[aria-controls="mobile-menu"]')!; expect(toggle.getAttribute('aria-expanded')).toBe('false'); expect(q('#mobile-menu')).toBeNull()
    await click(toggle); expect(q('#mobile-menu')!.textContent).toContain('Join as a worker'); expect(toggle.getAttribute('aria-label')).toBe('Close menu'); await click(toggle); expect(q('#mobile-menu')).toBeNull()
  })
})

describe('Layout: signed in', () => {
  it('a client sees client links, an avatar initial, and can sign out', async () => {
    signedIn(); await mount('/my-requests'); expect(navLinks()).toEqual(expect.arrayContaining(['Post a request', 'My requests'])); expect(navLinks()).not.toContain('Sign in'); expect(q('.hn-av')!.textContent).toBe('S'); await click(button('Sign out')); expect((h.auth.signOut as ReturnType<typeof vi.fn>)).toHaveBeenCalled()
  })
  it('a worker sees worker links', async () => { signedIn({ ...client, role: 'worker' }); await mount('/feed'); expect(navLinks()).toEqual(expect.arrayContaining(['Requests', 'My services', 'Profile'])); expect(navLinks()).not.toContain('Post a request') })
  it('the Admin link only shows for admins', async () => { signedIn(client, { isAdmin: true }); await mount('/feed'); expect(navLinks()).toContain('Admin'); unmount(); signedIn(); await mount('/feed'); expect(navLinks()).not.toContain('Admin') })
  it('uses the e-mail initial when the profile has no name', async () => { signedIn({ role: 'client', status: 'active' }); await mount('/feed'); expect(q('.hn-av')!.textContent).toBe('S') })
  it('shows the unread count on the app icon, the bell and the mobile menu', async () => {
    signedIn(); h.getUnreadCount.mockResolvedValue(3); await mount('/feed'); await vi.waitFor(() => expect(h.showAppBadge).toHaveBeenCalledWith(3)); expect(qa('[data-bell]')[0].textContent).toBe('3')
    await click(q('button[aria-controls="mobile-menu"]')); expect(q('#mobile-menu')!.textContent).toContain('Notifications (3)'); expect(q('#mobile-menu [data-invite]')).not.toBeNull(); expect(q('footer [data-invite="footer"]')).not.toBeNull()
  })
  it('keeps working when the unread count cannot be read', async () => { signedIn(); h.getUnreadCount.mockRejectedValueOnce(new Error('x')); await mount('/feed'); expect(text()).toContain('CONTENT'); expect(h.showAppBadge).not.toHaveBeenCalled() })
  it('starts phone alerts for a signed-in person and keeps the device\'s token fresh', async () => { signedIn(); await mount('/profile'); expect(h.listenForeground).toHaveBeenCalled(); expect(h.refreshPushToken).toHaveBeenCalledWith('u1'); expect(q('[data-push]')).not.toBeNull() })
  it('does not start alerts before the profile has loaded, and hides the alerts bar on the notifications page', async () => {
    signedIn(null as never); await mount('/feed'); expect(h.listenForeground).not.toHaveBeenCalled(); unmount(); signedIn(); await mount('/notifications'); expect(q('[data-push]')).toBeNull()
    unmount(); signedIn(); await mount('/feed'); expect(q('[data-push]')).toBeNull() // these pages show their own bigger alerts box
    unmount(); signedIn(); await mount('/my-requests'); expect(q('[data-push]')).toBeNull()
  })
  it('a signed-in person loads the site settings, and a maintenance notice appears when it is on', async () => {
    signedIn(); h.getAppConfig.mockResolvedValue({ maintenanceMode: true, feesEnabled: false }); await mount('/feed'); await vi.waitFor(() => expect(text()).toContain('is in maintenance mode')); expect(h.ensureAppCheck).toHaveBeenCalled()
  })
})

describe('Layout: banners', () => {
  it('asks an unverified person to verify, and resends or refreshes with a message', async () => {
    signedIn(client, { verified: false }); await mount('/feed'); expect(text()).toContain('Please verify your email'); expect(text()).toContain('sam@x.co')
    await click(button('Resend')); expect((h.auth.resendVerification as ReturnType<typeof vi.fn>)).toHaveBeenCalled(); expect(text()).toContain('Verification email sent.'); await click(button('I have verified')); expect(text()).toContain('Status refreshed.')
    ;(h.auth.refresh as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('network')); await click(button('I have verified')); expect(text()).toContain('network')
  })
  it('no verify banner for signed-out visitors or verified people', async () => { await mount('/'); expect(text()).not.toContain('Please verify'); unmount(); signedIn(); await mount('/feed'); expect(text()).not.toContain('Please verify') })
  it('tells a frozen account until when, why, and what it cannot do (worker or client)', async () => {
    signedIn({ ...client, role: 'worker', frozenUntil: ts(Date.now() + 5 * 86_400_000), frozenReason: 'rude' }); await mount('/feed'); const alert = q('[role="alert"]')!.textContent!; expect(alert).toContain('Your account is limited until'); expect(alert).toContain(': rude'); expect(alert).toContain('You cannot accept new requests'); unmount()
    signedIn({ ...client, frozenUntil: ts(Date.now() + 86_400_000) }); await mount('/feed'); expect(q('[role="alert"]')!.textContent).toContain('You cannot post new requests')
  })
  it('does not show a freeze that already ended', async () => { signedIn({ ...client, frozenUntil: ts(Date.now() - 1000) }); await mount('/feed'); expect(text()).not.toContain('Your account is limited') })
  it('shows the Plans link only while plans are on', async () => {
    signedIn(); await mount('/feed'); await vi.waitFor(() => expect(h.getAppConfig).toHaveBeenCalled()); expect(navLinks()).not.toContain('Plans'); unmount()
    h.getAppConfig.mockResolvedValue({ maintenanceMode: false, feesEnabled: true, freeJobsWorker: 3, freeJobsClient: 3 }); await mount('/feed'); await vi.waitFor(() => expect(navLinks()).toContain('Plans'))
  })
  it('an account that used all its jobs sees the banner and "Plans (renew)", but not on the plans page itself', async () => {
    signedIn({ ...client, role: 'worker' }); h.getAppConfig.mockResolvedValue({ maintenanceMode: false, feesEnabled: true, freeJobsWorker: 3, freeJobsClient: 3 }); h.getBilling.mockResolvedValue({ wCount: 3, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' })
    await mount('/feed'); await vi.waitFor(() => expect(text()).toContain('You have used all your services.')); expect(navLinks()).toContain('Plans (renew)'); expect(q<HTMLAnchorElement>('[role="alert"] a')!.getAttribute('href')).toBe('/plans'); unmount()
    await mount('/plans'); await vi.waitFor(() => expect(h.getBilling).toHaveBeenCalled()); expect(text()).not.toContain('You have used all your services.')
  })
  it('does not show the banner while the person still has services left, and remembers the answer for 5 minutes', async () => {
    signedIn(); h.getAppConfig.mockResolvedValue({ maintenanceMode: false, feesEnabled: true, freeJobsWorker: 3, freeJobsClient: 3 }); h.getBilling.mockResolvedValue({ wCount: 0, wBought: 0, wKey: '', cCount: 1, cBought: 0, cKey: '' })
    await mount('/feed'); await vi.waitFor(() => expect(sessionStorage.getItem('hn_paused_u1')).not.toBeNull()); expect(text()).not.toContain('You have used all your services.'); const reads = h.getBilling.mock.calls.length; unmount(); await mount('/feed'); await vi.waitFor(() => expect(text()).toContain('CONTENT')); expect(h.getBilling).toHaveBeenCalledTimes(reads)
  })
})
