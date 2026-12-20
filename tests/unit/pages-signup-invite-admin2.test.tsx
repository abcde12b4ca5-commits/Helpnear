// @vitest-environment jsdom
// Sign-up, the invite page and the admin pages for plans, settings and invitations.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  CFG_KEYS: ['maxWorkersPerRequest', 'maxCategoriesPerWorker', 'freeRequestsPerClient', 'referralFreeJobs', 'referralMaxPerUser', 'referralBadgeAt', 'penaltyWindowDays', 'clientFreezeAt', 'clientReviewAt', 'workerFreezeAt', 'workerReviewAt', 'freezeDays', 'noResponseHours', 'autoConfirmDays', 'noShowAfterHours', 'noShowFreezeAt', 'noShowFreezeDays', 'noShowWindowDays', 'disputeAfterReopens', 'freeJobsWorker', 'freeJobsClient'],
  auth: {} as Record<string, unknown>, navigate: vi.fn(), claimReferral: vi.fn(), refCfg: null as unknown, myInvites: vi.fn(), myInvitation: vi.fn(),
  adminWrite: vi.fn(), batch: { set: vi.fn(), update: vi.fn(), delete: vi.fn() }, listAllPlans: vi.fn(), getAppConfig: vi.fn(), clearCache: vi.fn(), runPolicyNow: vi.fn(),
  listReferrals: vi.fn(), decideReferral: vi.fn(), docs: {} as Record<string, unknown>, count: 0,
}))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }))
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  doc: (d: unknown, a?: string, b?: string) => { if (a === undefined) return { id: 'newid', path: `${String(d)}/newid` }; const p = b ? `${a}/${b}` : a; return { id: p.split('/').pop() || 'newid', path: p } },
  collection: (_d: unknown, p: string) => p, query: (...a: unknown[]) => a, where: vi.fn(),
  getDoc: async (r: { path: string }) => { const d = h.docs[r.path]; return { exists: () => d !== undefined, data: () => d } },
  getCountFromServer: async () => ({ data: () => ({ count: h.count }) }),
}))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/referrals', () => ({
  claimReferral: (...a: unknown[]) => h.claimReferral(...a), inviteLink: (uid: string) => `https://site.example/signup?ref=${uid}`, useReferralConfig: () => h.refCfg,
  myInvites: (...a: unknown[]) => h.myInvites(...a), myInvitation: (...a: unknown[]) => h.myInvitation(...a), listReferrals: (...a: unknown[]) => h.listReferrals(...a), decideReferral: (...a: unknown[]) => h.decideReferral(...a),
}))
vi.mock('../../src/lib/admin', () => ({ adminWrite: (...a: unknown[]) => { (a[3] as (b: unknown) => void)(h.batch); return h.adminWrite(a[0], a[1], a[2]) } }))
vi.mock('../../src/lib/payments', async (orig) => ({ ...(await orig<typeof import('../../src/lib/payments')>()), listAllPlans: () => h.listAllPlans() }))
vi.mock('../../src/lib/catalog', () => ({ DEFAULT_CONFIG: Object.fromEntries([['signupOpen', true], ['maintenanceMode', false], ['feesEnabled', false], ['autoRulesEnabled', false], ['referralEnabled', false], ['noResponseStrikes', false], ...h.CFG_KEYS.map((k: string) => [k, 5])]), getAppConfig: () => h.getAppConfig() }))
vi.mock('../../src/lib/cache', () => ({ clearCache: (...a: unknown[]) => h.clearCache(...a) }))
vi.mock('../../src/lib/discipline', () => ({ runPolicyNow: () => h.runPolicyNow() }))

import Signup from '../../src/pages/Signup'
import Invite from '../../src/pages/Invite'
import Packages from '../../src/pages/admin/Packages'
import Settings from '../../src/pages/admin/Settings'
import Referrals from '../../src/pages/admin/Referrals'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (node: React.ReactNode, path = '/') => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) ?? null
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
const check = async (el: Element | null) => { await act(async () => { (el as HTMLInputElement).click() }) }

beforeEach(() => {
  for (const f of [h.navigate, h.claimReferral, h.myInvites, h.myInvitation, h.adminWrite, h.listAllPlans, h.getAppConfig, h.clearCache, h.runPolicyNow, h.listReferrals, h.decideReferral, h.batch.set, h.batch.update, h.batch.delete]) f.mockReset()
  h.docs = {}; h.count = 0; h.refCfg = null; h.auth = { user: { uid: 'u1' } }; sessionStorage.clear()
  h.adminWrite.mockResolvedValue(undefined); h.claimReferral.mockResolvedValue(undefined); h.getAppConfig.mockResolvedValue({ referralMaxPerUser: 3, referralFreeJobs: 2, referralEnabled: true })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('Signup page', () => {
  const signUp = vi.fn(); const signUpWithGoogle = vi.fn()
  const fill = async () => { await type(q('#name'), '  Sam L  '); await type(q('#email'), ' sam@x.co '); await type(q('#password'), 'secret12') }
  const accept = async () => { const [a, b] = [...host!.querySelectorAll('input[type="checkbox"]')]; await check(a); await check(b) }
  beforeEach(() => { signUp.mockReset(); signUpWithGoogle.mockReset(); signUp.mockResolvedValue(undefined); h.auth = { signUp, signUpWithGoogle } })
  const radios = () => [...host!.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
  it('starts as a client, or as a worker when the link says so, and the person can switch', async () => {
    await mount(<Signup />); expect(radios().map((r) => r.checked)).toEqual([false, true]); await check(radios()[0]); expect(radios().map((r) => r.checked)).toEqual([true, false]); unmount()
    await mount(<Signup />, '/signup?role=worker'); expect(radios().map((r) => r.checked)).toEqual([true, false])
  })
  it('does not send anything until the person confirms their age and the terms', async () => {
    await mount(<Signup />); await fill(); await click(button('Create account'))
    expect(q('[role="alert"]')!.textContent).toContain('18 or older'); expect(signUp).not.toHaveBeenCalled()
  })
  it('refuses a password shorter than 8 characters', async () => {
    await mount(<Signup />); await fill(); await type(q('#password'), 'short'); await accept(); await click(button('Create account'))
    expect(q('[role="alert"]')!.textContent).toContain('at least 8'); expect(signUp).not.toHaveBeenCalled()
  })
  it('creates a client account with trimmed details, claims an invite reward and goes to post a request', async () => {
    await mount(<Signup />); await fill(); await accept(); await click(button('Create account'))
    expect(signUp).toHaveBeenCalledWith({ email: 'sam@x.co', password: 'secret12', displayName: 'Sam L', role: 'client' }); expect(h.claimReferral).toHaveBeenCalledWith('client'); expect(h.navigate).toHaveBeenCalledWith('/post')
  })
  it('a worker goes on to set up their profile', async () => {
    await mount(<Signup />, '/signup?role=worker'); await fill(); await accept(); await click(button('Create account')); expect(h.navigate).toHaveBeenCalledWith('/onboarding')
  })
  it('shows a readable error and lets the person try again when sign-up fails', async () => {
    signUp.mockRejectedValue(new Error('Sign-ups are currently closed.')); await mount(<Signup />); await fill(); await accept(); await click(button('Create account'))
    expect(q('[role="alert"]')!.textContent).toBe('Sign-ups are currently closed.'); expect(button('Create account')!.disabled).toBe(false); expect(h.navigate).not.toHaveBeenCalled()
  })
  it('Google sign-up needs the same confirmations, then uses the role Google returns', async () => {
    await mount(<Signup />); await click(button('Sign up with Google')); expect(q('[role="alert"]')!.textContent).toContain('18 or older'); expect(signUpWithGoogle).not.toHaveBeenCalled()
    signUpWithGoogle.mockResolvedValue('worker'); await type(q('#name'), ' Sam '); await accept(); await click(button('Sign up with Google'))
    expect(signUpWithGoogle).toHaveBeenCalledWith({ role: 'client', displayName: 'Sam' }); expect(h.claimReferral).toHaveBeenCalledWith('worker'); expect(h.navigate).toHaveBeenCalledWith('/onboarding')
  })
  it('Google sign-up shows its error', async () => {
    signUpWithGoogle.mockRejectedValue(new Error('popup closed')); await mount(<Signup />); await accept(); await click(button('Sign up with Google')); expect(q('[role="alert"]')!.textContent).toBe('popup closed')
  })
  it('shows the message a failed Google redirect left behind, and links to the terms and sign-in', async () => {
    sessionStorage.setItem('hn-google-error', 'Google said no'); await mount(<Signup />)
    expect(q('[role="alert"]')!.textContent).toBe('Google said no'); expect(q('a[href="/legal/terms"]')!.getAttribute('rel')).toContain('noopener'); expect(q('a[href="/login"]')).not.toBeNull()
  })
})

describe('Invite page', () => {
  const ref = (o = {}) => ({ id: 'r1', status: 'rewarded', freeJobs: 2, rewardedAt: { toDate: () => new Date(2026, 0, 5) }, ...o })
  beforeEach(() => { h.refCfg = { referralEnabled: true, referralFreeJobs: 2, referralBadgeAt: 3 }; h.myInvites.mockResolvedValue([]); h.myInvitation.mockResolvedValue(null) })
  it('waits for the settings, and says the program is closed when it is off', async () => {
    h.refCfg = null; await mount(<Invite />); expect(text()).toContain('Loading'); unmount()
    h.refCfg = { referralEnabled: false, referralFreeJobs: 2, referralBadgeAt: 3 }; await mount(<Invite />); expect(text()).toContain('not open yet'); expect(q('input[aria-label="Your invite link"]')).toBeNull()
  })
  it('shows the person\'s own link and the reward in the steps', async () => {
    await mount(<Invite />); expect(q<HTMLInputElement>('input[readonly]')!.value).toBe('https://site.example/signup?ref=u1'); expect(text()).toContain('get 2 free services')
    unmount(); h.refCfg = { referralEnabled: true, referralFreeJobs: 1, referralBadgeAt: 3 }; await mount(<Invite />); expect(text()).toContain('get 1 free service')
  })
  it('copies the link, or says how to copy it by hand', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await mount(<Invite />); await click(button('Copy link')); expect(writeText).toHaveBeenCalledWith('https://site.example/signup?ref=u1'); expect(text()).toContain('Link copied.')
    writeText.mockRejectedValue(new Error('denied')); await click(button('Copy link')); expect(text()).toContain('Press and hold the link')
  })
  it('offers Share only where the browser can share, and ignores a closed share sheet', async () => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); await mount(<Invite />); expect(button('Share')).toBeNull(); unmount()
    const share = vi.fn().mockRejectedValue(new Error('closed')); Object.defineProperty(navigator, 'share', { value: share, configurable: true }); await mount(<Invite />)
    await click(button('Share')); expect(share.mock.calls[0][0]).toMatchObject({ url: 'https://site.example/signup?ref=u1' })
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
  })
  it('counts invited, waiting and rewarded, and lists the rewards', async () => {
    h.myInvites.mockResolvedValue([ref(), ref({ id: 'r2', freeJobs: 1 }), ref({ id: 'r3', status: 'pending' })]); await mount(<Invite />)
    expect(text()).toContain('Invited: 3'); expect(text()).toContain('Waiting for review: 1'); expect(text()).toContain('Rewarded: 2'); expect(text()).toContain('2 of 3'); expect(text()).toContain('2 free services added'); expect(text()).toContain('1 free service added')
  })
  it('awards the Community builder badge at the configured number of rewards', async () => {
    h.myInvites.mockResolvedValue([ref(), ref({ id: 'r2' }), ref({ id: 'r3' })]); await mount(<Invite />); expect(text()).toContain('Community builder. Thank you')
  })
  it('shows zeros when the invites cannot be read', async () => { h.myInvites.mockRejectedValue(new Error('x')); await mount(<Invite />); expect(text()).toContain('Invited: 0') })
  it('tells an invited person what their invitation means in each state', async () => {
    h.myInvitation.mockResolvedValue({ id: 'a', status: 'pending' }); await mount(<Invite />); expect(text()).toContain('You were invited to Helpnear by a friend'); unmount()
    h.myInvitation.mockResolvedValue({ id: 'a', status: 'rewarded', rewardedAt: { toDate: () => new Date(2026, 0, 5) } }); await mount(<Invite />); expect(text()).toContain('Your friend earned their free services (Jan 5, 2026)'); unmount()
    h.myInvitation.mockResolvedValue({ id: 'a', status: 'rejected' }); await mount(<Invite />); expect(text()).toContain('not eligible for a reward')
  })
})

describe('admin: plans (Packages)', () => {
  const plan = (o = {}) => ({ id: 'p1', name: 'Starter', role: 'worker', jobs: 20, priceCents: 1500, active: true, sort: 1, ...o })
  const field = (label: string) => q(`[aria-label="${label}"]`)
  beforeEach(() => h.listAllPlans.mockResolvedValue([plan()]))
  it('lists the plans with role, jobs, price and whether they are on', async () => {
    await mount(<Packages />); expect(text()).toContain('Starter'); expect(text()).toContain('20 طلب'); expect(text()).toContain('$15.00'); expect(text()).toContain('مفعّلة')
  })
  it('says there are no plans, and shows an error when they cannot be read', async () => {
    h.listAllPlans.mockResolvedValue([]); await mount(<Packages />); expect(text()).toContain('لا توجد باقات بعد'); unmount()
    h.listAllPlans.mockRejectedValueOnce(new Error('denied')); await mount(<Packages />); expect(q('[role="alert"]')).not.toBeNull()
  })
  it('checks the form before saving: name, number of jobs and a price of at least $1', async () => {
    await mount(<Packages />); await click(button('إضافة الباقة')); expect(q('[role="alert"]')!.textContent).toContain('اسمًا للباقة')
    await type(field('اسم الباقة'), 'Big'); await type(field('عدد الطلبات'), '0'); await click(button('إضافة الباقة')); expect(q('[role="alert"]')!.textContent).toContain('بين 1 و100000')
    await type(field('عدد الطلبات'), '100001'); await click(button('إضافة الباقة')); expect(q('[role="alert"]')!.textContent).toContain('بين 1 و100000')
    await type(field('عدد الطلبات'), '10'); await type(field('السعر بالدولار'), '0.5'); await click(button('إضافة الباقة')); expect(q('[role="alert"]')!.textContent).toContain('لا يقل عن 1 دولار'); expect(h.adminWrite).not.toHaveBeenCalled()
  })
  it('adds a plan: the price is stored in cents, the name trimmed and cut at 60, and the list reloads', async () => {
    await mount(<Packages />); await type(field('اسم الباقة'), `  ${'N'.repeat(80)}  `); await type(field('عدد الطلبات'), '25.9'); await type(field('السعر بالدولار'), '9.99'); await type(field('لمن'), 'client'); await type(field('الترتيب'), '3')
    await click(button('إضافة الباقة'))
    expect(h.adminWrite).toHaveBeenCalledWith('u1', 'create-package', 'packages/newid')
    const [, data] = h.batch.set.mock.calls[0] as [unknown, Record<string, unknown>]
    expect(data).toEqual({ name: 'N'.repeat(60), role: 'client', jobs: 25, priceCents: 999, active: true, sort: 3 }); expect(text()).toContain('تم حفظ الباقة'); expect(h.listAllPlans).toHaveBeenCalledTimes(2)
  })
  it('edits an existing plan (filling the form first) and can cancel the edit', async () => {
    await mount(<Packages />); await click(button('تعديل'))
    expect((field('اسم الباقة') as HTMLInputElement).value).toBe('Starter'); expect((field('السعر بالدولار') as HTMLInputElement).value).toBe('15'); expect(button('حفظ التعديل')).not.toBeNull()
    await click(button('إلغاء التعديل')); expect((field('اسم الباقة') as HTMLInputElement).value).toBe(''); await click(button('تعديل')); await click(button('حفظ التعديل'))
    expect(h.adminWrite).toHaveBeenCalledWith('u1', 'update-package', 'packages/p1')
  })
  it('switches a plan off or on, and shows an error when that fails', async () => {
    await mount(<Packages />); await click(button('إيقاف')); expect(h.adminWrite).toHaveBeenCalledWith('u1', 'toggle-package', 'packages/p1'); expect(h.batch.update.mock.calls[0][1]).toEqual({ active: false })
    h.adminWrite.mockRejectedValue(new Error('denied')); await click(button('إيقاف')); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('deletes only after the admin confirms', async () => {
    await mount(<Packages />); const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await click(button('حذف')); expect(h.adminWrite).not.toHaveBeenCalled(); confirm.mockReturnValue(true); await click(button('حذف')); expect(h.adminWrite).toHaveBeenCalledWith('u1', 'delete-package', 'packages/p1')
  })
})

describe('admin: settings', () => {
  const clean = () => { for (const f of [h.runPolicyNow]) f.mockReset() }
  beforeEach(() => { clean(); h.getAppConfig.mockResolvedValue({ signupOpen: false, feesEnabled: true, maxWorkersPerRequest: 4, freeJobsWorker: 7, freeJobsClient: 3 }) })
  const num = (id: string) => q<HTMLInputElement>(`#${id}`)!
  it('loads the saved settings (clearing the old copy first)', async () => {
    await mount(<Settings />); expect(h.clearCache).toHaveBeenCalledWith('config'); expect(num('maxWorkersPerRequest').value).toBe('4'); expect(num('freeJobsWorker').value).toBe('7')
    const boxes = [...host!.querySelectorAll<HTMLInputElement>('label > input[type="checkbox"]')]; expect(boxes[0].checked).toBe(false); expect(boxes[2].checked).toBe(true)
  })
  it('keeps every number inside its allowed range', async () => {
    await mount(<Settings />); await type(num('maxWorkersPerRequest'), '500'); expect(num('maxWorkersPerRequest').value).toBe('10'); await type(num('maxWorkersPerRequest'), '-3'); expect(num('maxWorkersPerRequest').value).toBe('1')
    await type(num('maxWorkersPerRequest'), 'abc'); expect(num('maxWorkersPerRequest').value).toBe('1'); await type(num('freeJobsWorker'), '0'); expect(num('freeJobsWorker').value).toBe('1'); await type(num('freeJobsClient'), '999999'); expect(num('freeJobsClient').value).toBe('100000')
  })
  it('saves everything with an audit entry, and shows an error when saving fails', async () => {
    await mount(<Settings />); await check([...host!.querySelectorAll('label > input[type="checkbox"]')][0]); await click(button('حفظ الإعدادات'))
    expect(h.adminWrite).toHaveBeenCalledWith('u1', 'update-config', 'config/app'); expect(h.batch.set.mock.calls[0][1]).toMatchObject({ signupOpen: true, freeJobsWorker: 7 }); expect(text()).toContain('تم الحفظ')
    h.adminWrite.mockRejectedValue(new Error('denied')); await click(button('حفظ الإعدادات')); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('runs the fair-use rules now and reports what happened', async () => {
    await mount(<Settings />); h.runPolicyNow.mockResolvedValue({ disabled: true }); await click(button('تشغيل قواعد')); expect(text()).toContain('متوقفة')
    h.runPolicyNow.mockResolvedValue({ autoConfirmed: 2, released: 1, strikes: 3, frozen: 0, flagged: 4, stoppedEarly: true }); await click(button('تشغيل قواعد')); expect(text()).toContain('تأكيد تلقائي: 2'); expect(text()).toContain('عدم حضور: 0'); expect(text()).toContain('توقف مبكرًا')
    h.runPolicyNow.mockRejectedValue(new Error('The worker answered 403.')); await click(button('تشغيل قواعد')); expect(q('[role="alert"]')!.textContent).toBe('The worker answered 403.')
  })
  it('shows an error when the settings cannot be loaded, and keeps the defaults', async () => {
    h.getAppConfig.mockRejectedValue(new Error('offline')); await mount(<Settings />); expect(q('[role="alert"]')!.textContent).toBe('offline'); expect(num('maxWorkersPerRequest').value).toBe('5')
  })
})

describe('admin: invitations (Referrals)', () => {
  const r = (o = {}) => ({ id: 'invitee1', inviterId: 'inviter1', inviteeRole: 'client', status: 'pending', createdAt: { toDate: () => new Date(2026, 0, 5) }, ...o })
  beforeEach(() => {
    h.listReferrals.mockResolvedValue([r()]); h.decideReferral.mockResolvedValue(undefined)
    h.docs['users/invitee1'] = { displayName: 'New Client', email: 'new@x.co' }; h.docs['users/inviter1'] = { displayName: 'Inviter', email: 'inv@x.co' }
  })
  it('shows who invited whom, with names and e-mails, and the current rules', async () => {
    await mount(<Referrals />); expect(text()).toContain('New Client'); expect(text()).toContain('new@x.co'); expect(text()).toContain('Inviter'); expect(text()).toContain('نظام الدعوات مفعّل'); expect(text()).toContain('2 طلب مجاني'); expect(h.listReferrals).toHaveBeenCalledWith('pending')
  })
  it('for a worker shows how many reviews they have, and falls back to the id when the user has no profile', async () => {
    h.listReferrals.mockResolvedValue([r({ id: 'w9', inviteeRole: 'worker' })]); h.docs['workers/w9'] = { ratingCount: 4 }; await mount(<Referrals />)
    expect(text()).toContain('تقييمات: 4'); expect(text()).toContain('w9'); expect(text()).toContain('مقدّم خدمة')
  })
  it('switches between pending, rewarded and rejected lists, and says when a list is empty', async () => {
    await mount(<Referrals />); h.listReferrals.mockResolvedValue([r({ status: 'rewarded', freeJobs: 2, rewardedAt: { toDate: () => new Date(2026, 0, 9) } })]); await click(button('تمت المكافأة'))
    expect(h.listReferrals).toHaveBeenLastCalledWith('rewarded'); expect(text()).toContain('2 طلب مجاني'); expect(button('اعتماد المكافأة')).toBeNull()
    h.listReferrals.mockResolvedValue([]); await click(button('مرفوضة')); expect(text()).toContain('لا توجد دعوات في هذه الحالة')
  })
  it('approves after confirmation: the inviter gets the configured free services, and the list reloads', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false); await mount(<Referrals />)
    await click(button('اعتماد المكافأة')); expect(h.decideReferral).not.toHaveBeenCalled(); confirm.mockReturnValue(true); await click(button('اعتماد المكافأة'))
    expect(h.decideReferral).toHaveBeenCalledWith('u1', 'invitee1', { freeJobs: 2 }); expect(text()).toContain('تم اعتماد المكافأة'); expect(h.listReferrals).toHaveBeenCalledTimes(2)
  })
  it('refuses to approve when the inviter already reached the maximum rewarded invites', async () => {
    h.count = 3; const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true); await mount(<Referrals />); await click(button('اعتماد المكافأة'))
    expect(q('[role="alert"]')!.textContent).toContain('الحد الأقصى (3 دعوات'); expect(confirm).not.toHaveBeenCalled(); expect(h.decideReferral).not.toHaveBeenCalled()
  })
  it('rejects after confirmation, with no reward', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true); await mount(<Referrals />); await click(button('رفض')); expect(h.decideReferral).toHaveBeenCalledWith('u1', 'invitee1', false); expect(text()).toContain('تم رفض الدعوة')
  })
  it('shows an error when the decision fails, and when the list cannot be read', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true); h.decideReferral.mockRejectedValue(new Error('denied')); await mount(<Referrals />); await click(button('رفض')); expect(q('[role="alert"]')!.textContent).toBe('denied'); unmount()
    h.listReferrals.mockRejectedValue(new Error('offline')); await mount(<Referrals />); expect(q('[role="alert"]')).not.toBeNull(); expect(text()).toContain('لا توجد دعوات')
  })
})
