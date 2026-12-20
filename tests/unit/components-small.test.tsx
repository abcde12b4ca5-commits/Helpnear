// @vitest-environment jsdom
// Small shared components: UI pieces, route guards, claim forms, report/rate buttons, the worker summary, the invite card.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, referral: null as { referralEnabled: boolean; referralFreeJobs: number } | null,
  getRatings: vi.fn(), getMyReview: vi.fn(), createReview: vi.fn(), createReport: vi.fn(), getMyStrikes: vi.fn(), getAppConfig: vi.fn(),
}))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/referrals', () => ({ useReferralConfig: () => h.referral }))
vi.mock('../../src/lib/reviews', () => ({ getRatings: (...a: unknown[]) => h.getRatings(...a), getMyReview: (...a: unknown[]) => h.getMyReview(...a), createReview: (...a: unknown[]) => h.createReview(...a) }))
vi.mock('../../src/lib/reports', () => ({ createReport: (...a: unknown[]) => h.createReport(...a) }))
vi.mock('../../src/lib/requests', () => ({ getMyStrikes: (...a: unknown[]) => h.getMyStrikes(...a) }))
vi.mock('../../src/lib/catalog', () => ({ getAppConfig: () => h.getAppConfig() }))

import { Empty, ErrorBox, Field, Pill, Spinner, Switch, btn, btnGhost, card, input } from '../../src/components/ui'
import PageHeader from '../../src/components/PageHeader'
import ThemeToggle from '../../src/components/ThemeToggle'
import { ICONS, Icon } from '../../src/components/AdminIcon'
import RequestCard, { STATUS, URGENCY, formatWhen, urgencyTone } from '../../src/components/RequestCard'
import { RequireAnyRole, RequireRole, RequireWorkerOnboarding } from '../../src/components/Guards'
import InviteCard, { InviteLink } from '../../src/components/InviteCard'
import { CancelForm, DisputeForm, StatsGrid, StrikeNotice } from '../../src/components/ClaimBits'
import ReportButton from '../../src/components/ReportButton'
import RateWorker from '../../src/components/RateWorker'
import WorkerSummary from '../../src/components/WorkerSummary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (node: React.ReactNode, path = '/') => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>) }) }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event('input', { bubbles: true })) })
}
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) ?? null

beforeEach(() => {
  for (const f of [h.getRatings, h.getMyReview, h.createReview, h.createReport, h.getMyStrikes, h.getAppConfig]) f.mockReset()
  h.auth = { user: { uid: 'u1' }, profile: { role: 'client', status: 'active' }, worker: null, loading: false, verified: true }; h.referral = null
  document.documentElement.dataset.theme = 'light'; localStorage.clear()
  window.matchMedia = (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
})
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks() })

describe('ui pieces', () => {
  it('class name constants', () => { expect([btn, btnGhost, input, card]).toEqual(['hn-btn', 'hn-btn-ghost', 'hn-input', 'hn-card']) })
  it('Field links the label to its input and shows the hint only when given', async () => {
    await mount(<><Field label="Email" htmlFor="e" hint="We never share it"><input id="e" /></Field><Field label="Name" htmlFor="n"><input id="n" /></Field></>)
    expect(q('label[for="e"]')!.textContent).toBe('Email'); expect(text()).toContain('We never share it'); expect(host!.querySelectorAll('p')).toHaveLength(1)
  })
  it('ErrorBox shows an alert only when there is a message', async () => {
    await mount(<><ErrorBox message={null} /><ErrorBox message="Wrong password" /></>)
    expect(host!.querySelectorAll('[role="alert"]')).toHaveLength(1); expect(q('[role="alert"]')!.textContent).toBe('Wrong password')
  })
  it('Spinner, Empty, Pill and Switch', async () => {
    await mount(<><Spinner /><Spinner label="Wait" /><Empty>Nothing here</Empty><Pill>plain</Pill><Pill tone="g">green</Pill><Switch on label="Plans" /><Switch on={false} label="Plans" /></>)
    expect(host!.querySelectorAll('[role="status"]')).toHaveLength(2); expect(text()).toContain('Loading...'); expect(text()).toContain('Wait'); expect(text()).toContain('Nothing here')
    expect(host!.querySelectorAll('.hn-pill')[0].className).toBe('hn-pill'); expect(host!.querySelectorAll('.hn-pill')[1].className).toBe('hn-pill g')
    const [a, b] = [...host!.querySelectorAll('[role="img"]')]
    expect(a.getAttribute('aria-label')).toBe('Plans: مفعّل'); expect(a.className).toContain('on'); expect(b.getAttribute('aria-label')).toBe('Plans: متوقف'); expect(b.className).not.toContain('on')
  })
  it('PageHeader shows the optional parts only when given', async () => {
    await mount(<><PageHeader title="Jobs" /><PageHeader eyebrow="Admin" title="Users" sub="Everyone" ><button>Add</button></PageHeader></>)
    const heads = host!.querySelectorAll('header'); expect(heads[0].querySelector('.hn-eyebrow')).toBeNull(); expect(heads[0].querySelector('.hn-ph-actions')).toBeNull()
    expect(heads[1].textContent).toContain('Admin'); expect(heads[1].textContent).toContain('Everyone'); expect(heads[1].querySelector('.hn-ph-actions button')).not.toBeNull()
  })
  it('ThemeToggle flips the label with the theme', async () => {
    await mount(<ThemeToggle />)
    expect(q('button')!.getAttribute('aria-label')).toBe('Switch to night mode')
    await click(q('button')); expect(q('button')!.getAttribute('aria-label')).toBe('Switch to day mode'); expect(document.documentElement.dataset.theme).toBe('dark')
  })
  it('AdminIcon draws the named path', async () => {
    await mount(<Icon n="shield" />)
    expect(q('svg path')!.getAttribute('d')).toBe(ICONS.shield); expect(Object.keys(ICONS)).toEqual(['grid', 'shield', 'users', 'doc', 'gear', 'clock', 'plus'])
  })
})

describe('RequestCard', () => {
  const r = { title: 'Fix sink', categoryName: 'Plumbing', city: 'Austin', state: 'TX', area: 'Zilker', description: 'Leaks\nbadly', urgency: 'asap', budgetRange: '$100', status: 'open', claimsCount: 1, workersNeeded: 2, scheduledAt: null } as never
  it('shows title, place, distance, urgency, budget, status and worker count', async () => {
    await mount(<ul><RequestCard r={r} distanceMiles={3.4}><button>Offer</button></RequestCard></ul>)
    expect(text()).toContain('Fix sink'); expect(text()).toContain('Plumbing · Zilker, Austin, TX · 3 mi away'); expect(text()).toContain('As soon as possible'); expect(text()).toContain('Budget: $100')
    expect(text()).toContain('Open'); expect(text()).toContain('Workers: 1 of 2'); expect(q('button')!.textContent).toBe('Offer')
  })
  it('never shows "0 mi away", defaults workers needed to 1, and shows no actions box without children', async () => {
    await mount(<ul><RequestCard r={{ ...(r as object), area: '', budgetRange: '', workersNeeded: undefined, urgency: 'weird', status: 'odd' } as never} distanceMiles={0.1} /></ul>)
    expect(text()).toContain('1 mi away'); expect(text()).toContain('Workers: 1 of 1'); expect(text()).toContain('weird'); expect(text()).not.toContain('Budget'); expect(host!.querySelector('li > div:last-child button')).toBeNull()
  })
  it('helpers: labels, tone and a readable date', () => {
    expect(URGENCY.this_week).toBe('This week'); expect(STATUS.filled).toBe('All workers found'); expect(urgencyTone('asap')).toBe('y'); expect(urgencyTone('flexible')).toBeUndefined()
    expect(formatWhen(null)).toBe(''); expect(formatWhen({ toDate: () => new Date(2026, 11, 5, 9, 30) })).toMatch(/Dec 5.*9:30\s?AM/)
  })
})

describe('route guards', () => {
  const app = (guard: React.ReactNode) => <Routes><Route path="/" element={guard} /><Route path="/login" element={<p>LOGIN</p>} /><Route path="/onboarding" element={<p>ONBOARDING</p>} /><Route path="/home" element={<p>HOME</p>} /></Routes>
  const worker = { matchKeys: ['k'] }
  it('RequireRole: waits while loading, sends visitors to login, explains a missing profile or a suspension', async () => {
    h.auth = { loading: true }; await mount(app(<RequireRole role="client"><p>SECRET</p></RequireRole>)); expect(text()).toContain('Loading')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: null }; await mount(app(<RequireRole role="client"><p>SECRET</p></RequireRole>)); expect(text()).toBe('LOGIN')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: null }; await mount(app(<RequireRole role="client"><p>SECRET</p></RequireRole>)); expect(text()).toContain('could not load your profile')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'client', status: 'suspended' } }; await mount(app(<RequireRole role="client"><p>SECRET</p></RequireRole>)); expect(text()).toContain('suspended')
  })
  it('RequireRole: the wrong role goes home, a worker without a profile goes to onboarding, the right role sees the page', async () => {
    h.auth = { loading: false, user: {}, profile: { role: 'worker', status: 'active' }, worker }
    await mount(<Routes><Route path="/guarded" element={<RequireRole role="client"><p>SECRET</p></RequireRole>} /><Route path="/" element={<p>ELSEWHERE</p>} /></Routes>, '/guarded'); expect(text()).toBe('ELSEWHERE')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'worker', status: 'active' }, worker: null }
    await mount(app(<RequireRole role="worker"><p>SECRET</p></RequireRole>)); expect(text()).toBe('ONBOARDING')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'worker', status: 'active' }, worker }
    await mount(app(<RequireRole role="worker"><p>SECRET</p></RequireRole>)); expect(text()).toBe('SECRET')
  })
  it('RequireWorkerOnboarding lets only signed-in workers in (no profile needed yet)', async () => {
    h.auth = { loading: false, user: null }; await mount(app(<RequireWorkerOnboarding><p>FORM</p></RequireWorkerOnboarding>)); expect(text()).toBe('LOGIN')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'client' } }; await mount(<Routes><Route path="/guarded" element={<RequireWorkerOnboarding><p>FORM</p></RequireWorkerOnboarding>} /><Route path="/" element={<p>ELSEWHERE</p>} /></Routes>, '/guarded'); expect(text()).toBe('ELSEWHERE')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'worker' } }; await mount(app(<RequireWorkerOnboarding><p>FORM</p></RequireWorkerOnboarding>)); expect(text()).toBe('FORM')
  })
  it('RequireAnyRole: clients pass, workers need a profile, suspended accounts are stopped', async () => {
    h.auth = { loading: false, user: {}, profile: { role: 'client', status: 'active' } }; await mount(app(<RequireAnyRole><p>PAGE</p></RequireAnyRole>)); expect(text()).toBe('PAGE')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'worker', status: 'active' }, worker: {} }; await mount(app(<RequireAnyRole><p>PAGE</p></RequireAnyRole>)); expect(text()).toBe('ONBOARDING')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: {}, profile: { role: 'client', status: 'suspended' } }; await mount(app(<RequireAnyRole><p>PAGE</p></RequireAnyRole>)); expect(text()).toContain('suspended')
    act(() => root!.unmount()); host!.remove()
    h.auth = { loading: false, user: null }; await mount(app(<RequireAnyRole><p>PAGE</p></RequireAnyRole>)); expect(text()).toBe('LOGIN')
  })
})

describe('invite card and link', () => {
  it('shows nothing while the program is off', async () => {
    await mount(<><InviteCard /><InviteLink /></>); expect(text()).toBe('')
    h.referral = { referralEnabled: false, referralFreeJobs: 2 }; act(() => root!.unmount()); host!.remove(); await mount(<><InviteCard /><InviteLink /></>); expect(text()).toBe('')
  })
  it('shows the reward, with the singular for one service, and links to /invite', async () => {
    h.referral = { referralEnabled: true, referralFreeJobs: 1 }
    await mount(<InviteCard />); expect(text()).toContain('get 1 free service.'); expect(q('a')!.getAttribute('href')).toBe('/invite')
    act(() => root!.unmount()); host!.remove(); h.referral = { referralEnabled: true, referralFreeJobs: 3 }
    await mount(<InviteCard />); expect(text()).toContain('get 3 free services.')
  })
  it('InviteLink in the footer has a separator; in a menu it is a plain link with the given class', async () => {
    h.referral = { referralEnabled: true, referralFreeJobs: 1 }
    await mount(<><InviteLink footer /><InviteLink className="menu" /></>)
    expect(text()).toContain('· Invite & earn'); expect(host!.querySelectorAll('a')[1].className).toBe('menu')
  })
})

describe('claim forms and notices', () => {
  it('StatsGrid shows each number with its label', async () => {
    await mount(<StatsGrid items={[['Done', 4], ['Earned', '$10.00']]} />); expect(text()).toContain('Done'); expect(text()).toContain('$10.00')
  })
  it('CancelForm sends the trimmed reason, shows it is busy, and can be closed', async () => {
    let finish!: () => void
    const onCancel = vi.fn(() => new Promise<void>((res) => { finish = res })); const onClose = vi.fn()
    await mount(<CancelForm onCancel={onCancel} onClose={onClose} />)
    await type(q('input'), '  changed my mind  '); await click(button('Confirm cancel'))
    expect(onCancel).toHaveBeenCalledWith('changed my mind'); expect(button('Cancelling...')).not.toBeNull()
    await act(async () => { finish() }); expect(button('Confirm cancel')).not.toBeNull()
    await click(button('Keep service')); expect(onClose).toHaveBeenCalled()
  })
  it('CancelForm asks the browser to require a reason of 3 to 200 characters', async () => {
    await mount(<CancelForm onCancel={vi.fn()} onClose={() => undefined} />)
    const field = q<HTMLInputElement>('input')!
    expect([field.required, field.minLength, field.maxLength]).toEqual([true, 3, 200])
  })
  it('DisputeForm sends the reason for the admin to read', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    await mount(<DisputeForm onSubmit={onSubmit} onClose={() => undefined} />)
    await type(q('textarea'), '  work was not done  '); await click(button('Ask an admin to review'))
    expect(onSubmit).toHaveBeenCalledWith('work was not done')
  })
  const cfg = { penaltyWindowDays: 30, clientFreezeAt: 3, workerFreezeAt: 5, freezeDays: 7 }
  it('StrikeNotice counts only recent strikes that are not warnings, and states the limit for that role', async () => {
    const now = Date.now()
    h.getAppConfig.mockResolvedValue(cfg)
    h.getMyStrikes.mockResolvedValue([{ type: 'late_cancel', createdAt: { toMillis: () => now } }, { type: 'warning', createdAt: { toMillis: () => now } }, { type: 'conduct', createdAt: { toMillis: () => now - 40 * 86_400_000 } }])
    await mount(<StrikeNotice uid="u1" role="worker" />)
    expect(text()).toContain('You have 1 strike in the last 30 days'); expect(text()).toContain('At 5, your account is limited for 7 days')
    act(() => root!.unmount()); host!.remove()
    h.getMyStrikes.mockResolvedValue([{ type: 'no_show', createdAt: { toMillis: () => now } }, { type: 'late_cancel', createdAt: { toMillis: () => now } }])
    await mount(<StrikeNotice uid="u1" role="client" />); expect(text()).toContain('2 strikes'); expect(text()).toContain('At 3,')
  })
  it('StrikeNotice shows nothing without strikes, and nothing (no crash) when loading fails', async () => {
    h.getAppConfig.mockResolvedValue(cfg); h.getMyStrikes.mockResolvedValue([])
    await mount(<StrikeNotice uid="u1" role="client" />); expect(text()).toBe('')
    act(() => root!.unmount()); host!.remove()
    h.getMyStrikes.mockRejectedValue(new Error('x')); await mount(<StrikeNotice uid="u1" role="client" />); expect(text()).toBe('')
  })
})

describe('ReportButton', () => {
  it('is hidden for signed-out or unverified people', async () => {
    h.auth = { user: null, verified: false }; await mount(<ReportButton targetType="request" targetId="r1" />); expect(text()).toBe('')
    act(() => root!.unmount()); host!.remove(); h.auth = { user: { uid: 'u1' }, verified: false }; await mount(<ReportButton targetType="request" targetId="r1" />); expect(text()).toBe('')
  })
  it('sends a trimmed report and thanks the person; Send stays off until the reason has 3 characters', async () => {
    h.createReport.mockResolvedValue(undefined)
    await mount(<ReportButton targetType="worker" targetId="w1" />)
    await click(button('Report')); expect(button('Send')!.disabled).toBe(true)
    await type(q('input'), '  spam  '); expect(button('Send')!.disabled).toBe(false); await click(button('Send'))
    expect(h.createReport).toHaveBeenCalledWith({ reporterId: 'u1', targetType: 'worker', targetId: 'w1', reason: 'spam' })
    expect(text()).toContain('Report sent. Thank you.'); expect(q('input')).toBeNull()
  })
  it('shows a readable message when sending fails', async () => {
    h.createReport.mockRejectedValue(new Error('boom'))
    await mount(<ReportButton targetType="request" targetId="r1" />)
    await click(button('Report')); await type(q('input'), 'bad'); await click(button('Send'))
    expect(q('[role="status"]')!.textContent).not.toBe(''); expect(text()).not.toContain('Report sent')
  })
})

describe('RateWorker', () => {
  const props = { requestId: 'r1', workerId: 'w1', clientId: 'c1', workerName: 'Sam' }
  it('shows the rating already given, as stars for both questions', async () => {
    h.getMyReview.mockResolvedValue({ rating: 4, punctuality: 5, quality: 3 }); await mount(<RateWorker {...props} />)
    expect(text()).toContain('You rated Sam: on time ★★★★★, quality ★★★☆☆. Thank you!')
  })
  it('an older review (only overall stars) shows the same stars for both', async () => {
    h.getMyReview.mockResolvedValue({ rating: 4 }); await mount(<RateWorker {...props} />)
    expect(text()).toContain('on time ★★★★☆, quality ★★★★☆')
  })
  it('asks for both star rows first, then saves a trimmed review and shows the thank-you', async () => {
    h.getMyReview.mockResolvedValue(null); h.createReview.mockResolvedValue(undefined)
    await mount(<RateWorker {...props} />)
    expect(text()).toContain('Did the worker keep the appointment time?'); expect(text()).toContain('How was the quality of the work?')
    await click(button('Send rating')); expect(text()).toContain('Tap the stars for both questions'); expect(h.createReview).not.toHaveBeenCalled()
    await click(q('[aria-label="Did the worker keep the appointment time?: 5 stars"]')); await click(button('Send rating')); expect(h.createReview).not.toHaveBeenCalled()
    await click(q('[aria-label="How was the quality of the work?: 4 stars"]')); await type(q('textarea'), '  great  '); await click(button('Send rating'))
    expect(h.createReview).toHaveBeenCalledWith({ requestId: 'r1', workerId: 'w1', clientId: 'c1', punctuality: 5, quality: 4, text: 'great' }); expect(text()).toContain('on time ★★★★★, quality ★★★★☆')
  })
  it('shows the error when saving fails, and still shows the form when the earlier review cannot be read', async () => {
    h.getMyReview.mockRejectedValue(new Error('offline')); h.createReview.mockRejectedValue(new Error('denied'))
    await mount(<RateWorker {...props} />)
    expect(text()).toContain('How was Sam?'); await click(q('[aria-label="Did the worker keep the appointment time?: 1 star"]')); await click(q('[aria-label="How was the quality of the work?: 1 star"]')); await click(button('Send rating'))
    expect(q('[role="alert"]')).not.toBeNull(); expect(button('Send rating')!.disabled).toBe(false)
  })
})

describe('WorkerSummary', () => {
  const base = { displayName: 'sam lee', categories: ['plumbing', 'x'], workMode: 'radius', city: 'Austin', state: 'TX', radiusMiles: 25, bio: '', licenseNote: '', insuranceNote: '' } as never
  const names = { plumbing: 'Plumbing' }
  it('full card: initial, place and radius, reviews, service names, empty bio, and the links', async () => {
    h.getRatings.mockResolvedValue({ w1: { average: 4.66, count: 3 } })
    await mount(<WorkerSummary uid="w1" worker={base} names={names} />)
    expect(q('.hn-avatar')!.textContent).toBe('S'); expect(text()).toContain('Austin, TX · travels up to 25 miles'); expect(text()).toContain('4.7 ★ (3 reviews)')
    expect(text()).toContain('Services you chose (2)'); expect(text()).toContain('Plumbing'); expect(text()).toContain('x'); expect(text()).toContain('You have not written anything yet')
    expect(text()).toContain('License'); expect(text()).toContain('Not added'); expect(host!.querySelector('a[href="/worker/w1"]')).not.toBeNull()
  })
  it('compact card: no bio, license or links; city workers list their cities; singular review', async () => {
    h.getRatings.mockResolvedValue({ w1: { average: 5, count: 1 } })
    await mount(<WorkerSummary uid="w1" compact names={names} worker={{ ...(base as object), workMode: 'cities', cities: ['TX|Austin'] } as never} />)
    expect(text()).toContain('Works in 1 city: Austin, TX'); expect(text()).toContain('5.0 ★ (1 review)'); expect(text()).not.toContain('About you'); expect(host!.querySelector('a[href="/feed"]')).toBeNull()
  })
  it('says "no reviews yet" with none or when ratings fail, and marks license notes as self-reported', async () => {
    h.getRatings.mockRejectedValue(new Error('x'))
    await mount(<WorkerSummary uid="w1" names={names} worker={{ ...(base as object), licenseNote: 'TX-123', bio: 'I fix things' } as never} />)
    expect(text()).toContain('no reviews yet'); expect(text()).toContain('TX-123 (self-reported, not verified by'); expect(text()).toContain('I fix things')
  })
})
