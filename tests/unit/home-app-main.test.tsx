// @vitest-environment jsdom
// The home page (calls to action and scroll effects), the route table in App, and the entry file.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ auth: {} as Record<string, unknown> }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth, AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('../../src/components/Layout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div> }))
vi.mock('../../src/components/TermsGate', () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('../../src/components/Guards', () => ({
  RequireAnyRole: ({ children }: { children: React.ReactNode }) => <div data-guard="any">{children}</div>,
  RequireRole: ({ children, role }: { children: React.ReactNode; role: string }) => <div data-guard={role}>{children}</div>,
  RequireWorkerOnboarding: ({ children }: { children: React.ReactNode }) => <div data-guard="onboarding">{children}</div>,
}))
for (const name of ['HowItWorks', 'Legal', 'Login', 'Signup', 'Onboarding', 'MyProfile', 'NewRequest', 'MyRequests', 'Feed', 'WorkerDashboard', 'WorkerProfile', 'Notifications', 'Plans', 'Admin', 'Invite', 'AuthCheck', 'GoogleReturn']) vi.doMock(`../../src/pages/${name}`, () => ({ default: () => <p>PAGE {name}</p> }))

import Home from '../../src/pages/Home'
import { TRADES } from '../../src/lib/trades'
import homeCities from '../../src/config/home-cities.json'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (node: React.ReactNode, path = '/') => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const hrefs = (sel: string) => qa<HTMLAnchorElement>(sel).map((a) => a.getAttribute('href'))

type IOCallback = (entries: { isIntersecting: boolean; target: Element; boundingClientRect: { bottom: number } }[]) => void
const observers: { cb: IOCallback; observed: Element[]; disconnected: boolean; unobserved: Element[] }[] = []
let reduce = false
let frames: FrameRequestCallback[] = []
beforeEach(() => {
  observers.length = 0; frames = []; reduce = false; h.auth = { user: null, profile: null }
  ;(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class { o = { cb: null as unknown as IOCallback, observed: [] as Element[], disconnected: false, unobserved: [] as Element[] }; constructor(cb: IOCallback) { this.o.cb = cb; observers.push(this.o) } observe(e: Element) { this.o.observed.push(e) } unobserve(e: Element) { this.o.unobserved.push(e) } disconnect() { this.o.disconnected = true } }
  window.matchMedia = ((query: string) => ({ matches: reduce && query.includes('reduce'), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
})
afterEach(() => { unmount(); vi.restoreAllMocks() })
const runFrames = async (ts = 0) => { const f = frames; frames = []; await act(async () => { f.forEach((cb) => cb(ts)) }) }

describe('Home', () => {
  it('signed out: two equally strong buttons (worker first), to sign-up with the right role', async () => {
    await mount(<Home />)
    expect(q('h1')!.textContent).toBe('Find work. Find help. Next door.'); expect(q('.hn-hero .hn-cta a.hn-y')!.getAttribute('href')).toBe('/signup?role=worker'); expect(text()).toContain('I’m a worker →'); expect(text()).toContain('Need a worker? Post a request →')
    expect(hrefs('.hn-hero .hn-cta a')).toEqual(['/signup?role=worker', '/signup']); expect(hrefs('.hn-fin a')).toEqual(['/signup?role=worker', '/signup'])
  })
  it('a signed-in client goes straight to posting a request, with one final button', async () => {
    h.auth = { user: { uid: 'c' }, profile: { role: 'client' } }; await mount(<Home />)
    expect(hrefs('.hn-hero .hn-cta a')).toEqual(['/signup?role=worker', '/post']); expect(text()).toContain('Post a request →'); expect(hrefs('.hn-fin a')).toEqual(['/post'])
  })
  it('a signed-in worker goes to the requests feed', async () => {
    h.auth = { user: { uid: 'w' }, profile: { role: 'worker' } }; await mount(<Home />)
    expect(hrefs('.hn-hero .hn-cta a')[0]).toBe('/feed'); expect(text()).toContain('See requests →'); expect(hrefs('.hn-fin a')).toEqual(['/feed'])
  })
  it('lists every trade and city with links to their pages (these are normal links, not app routes)', async () => {
    await mount(<Home />); const trades = hrefs('#services a'); expect(trades).toContain(`/services/${TRADES[0][0]}/`); expect(qa('#services .hn-tg li')).toHaveLength(TRADES.length); expect(trades).toContain('/services/')
    expect(qa('#cities .hn-tg li')).toHaveLength(homeCities.length); expect(hrefs('#cities a')).toContain(`/locations/${homeCities[0].slug}/`); expect(hrefs('#cities a')).toContain('/locations/')
  })
  it('shows the three steps and the four headline numbers', async () => {
    await mount(<Home />); expect(qa('#how .hn-hr')).toHaveLength(3); expect(qa('#nm > div').map((d) => d.textContent)).toEqual(['50states covered', `${TRADES.length}trades open`, '5workers per request, max', '$0platform fee on services'])
  })
  it('moves the hero columns with the scroll (opposite directions), once per frame', async () => {
    await mount(<Home />); Object.defineProperty(window, 'scrollY', { value: 100, configurable: true })
    window.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('scroll')); expect(frames).toHaveLength(1); await runFrames()
    expect(qa('.hn-pc').map((c) => c.style.transform)).toEqual(['translateY(-7px)', 'translateY(7px)'])
  })
  it('does not move anything for people who prefer reduced motion', async () => {
    reduce = true; await mount(<Home />); Object.defineProperty(window, 'scrollY', { value: 100, configurable: true }); window.dispatchEvent(new Event('scroll')); await runFrames(); expect(qa('.hn-pc').every((c) => c.style.transform === '')).toBe(true)
  })
  it('reveals a block when it comes into view, and also one already scrolled past', async () => {
    await mount(<Home />); const reveal = observers[0]; expect(reveal.observed.length).toBeGreaterThan(5); const [a, b, c] = reveal.observed
    await act(async () => { reveal.cb([{ isIntersecting: true, target: a, boundingClientRect: { bottom: 500 } }, { isIntersecting: false, target: b, boundingClientRect: { bottom: -10 } }, { isIntersecting: false, target: c, boundingClientRect: { bottom: 900 } }]) })
    expect(a.classList.contains('in')).toBe(true); expect(b.classList.contains('in')).toBe(true); expect(c.classList.contains('in')).toBe(false); expect(reveal.unobserved).toEqual([a, b])
  })
  it('counts the numbers up when they come into view, ending on the real values', async () => {
    await mount(<Home />); const counters = observers[1]; const nm = q('#nm')!; expect(counters.observed).toEqual([nm])
    await act(async () => { counters.cb([{ isIntersecting: false, target: nm, boundingClientRect: { bottom: 0 } }]) }); expect(frames).toHaveLength(0)
    await act(async () => { counters.cb([{ isIntersecting: true, target: nm, boundingClientRect: { bottom: 0 } }]) }); await runFrames(0); await runFrames(700); const mid = qa('#nm b').map((b) => b.textContent); expect(mid[0]).not.toBe('50'); await runFrames(2000)
    expect(qa('#nm b').map((b) => b.textContent)).toEqual(['50', String(TRADES.length), '5', '$0'])
  })
  it('shows the final numbers at once for reduced motion', async () => {
    reduce = true; await mount(<Home />); await act(async () => { observers[1].cb([{ isIntersecting: true, target: q('#nm')!, boundingClientRect: { bottom: 0 } }]) }); expect(frames).toHaveLength(0); expect(qa('#nm b')[3].textContent).toBe('$0')
  })
  it('stops listening to the scroll and the observers when the page is closed', async () => {
    const remove = vi.spyOn(window, 'removeEventListener'); await mount(<Home />); unmount(); expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function)); expect(observers.every((o) => o.disconnected)).toBe(true)
  })
})

describe('App routes', () => {
  const at = async (path: string) => { const { default: App } = await import('../../src/App'); await mount(<App />, path); await vi.waitFor(() => expect(text()).not.toContain('Loading...')) }
  const cases: [string, string, string?][] = [['/how-it-works', 'HowItWorks'], ['/legal/terms', 'Legal'], ['/login', 'Login'], ['/signup', 'Signup'], ['/auth/google', 'GoogleReturn'], ['/auth-check', 'AuthCheck'], ['/worker/abc', 'WorkerProfile'], ['/admin', 'Admin'],
    ['/invite', 'Invite', 'any'], ['/onboarding', 'Onboarding', 'onboarding'], ['/profile', 'MyProfile', 'worker'], ['/post', 'NewRequest', 'client'], ['/my-requests', 'MyRequests', 'client'], ['/feed', 'Feed', 'worker'], ['/dashboard', 'WorkerDashboard', 'worker'], ['/notifications', 'Notifications', 'any'], ['/plans', 'Plans', 'any']]
  it.each(cases)('%s shows its page', async (path, page, guard) => {
    await at(path); expect(text()).toContain(`PAGE ${page}`); if (guard) expect(q(`[data-guard="${guard}"]`)).not.toBeNull(); else expect(q('[data-guard]')).toBeNull()
  })
  it('home shows the home page inside the layout', async () => { await at('/'); expect(q('[data-testid="layout"] h1')!.textContent).toContain('Find work'); expect(q('[data-guard]')).toBeNull() })
  it('the old /claims address goes to the dashboard', async () => { await at('/claims'); expect(text()).toContain('PAGE WorkerDashboard') })
  it('an unknown address says the page was not found, with a link home', async () => { await at('/nope'); expect(text()).toContain('Page not found.'); expect(q<HTMLAnchorElement>('a[href="/"]')).not.toBeNull() })
  it('an address the server builds (like /blog/...) shows "Loading..." while the real page is fetched, but only once', async () => {
    const { default: App } = await import('../../src/App'); window.history.pushState({}, '', '/blog/some-post'); await mount(<App />, '/blog/some-post'); await vi.waitFor(() => expect(text()).toContain('Loading...')); unmount()
    window.history.pushState({}, '', '/blog/some-post?hn-reload=1'); await mount(<App />, '/blog/some-post'); await vi.waitFor(() => expect(text()).toContain('Page not found.')); window.history.pushState({}, '', '/')
  })
})

describe('entry file (main.tsx)', () => {
  it('remembers the inviter, then draws the app inside the router and the sign-in provider', async () => {
    vi.resetModules(); document.body.innerHTML = '<div id="root"></div>'
    const captureRef = vi.fn(); vi.doMock('../../src/lib/referrals', () => ({ captureRef })); vi.doMock('../../src/lib/translateSafety', () => ({})); vi.doMock('../../src/App', () => ({ default: () => <p>THE APP</p> }))
    vi.doMock('../../src/lib/auth', () => ({ AuthProvider: ({ children }: { children: React.ReactNode }) => <section data-auth>{children}</section> }))
    await act(async () => { await import('../../src/main') }); await vi.waitFor(() => expect(document.querySelector('#root [data-auth]')?.textContent).toBe('THE APP')); expect(captureRef).toHaveBeenCalledTimes(1)
  })
})
