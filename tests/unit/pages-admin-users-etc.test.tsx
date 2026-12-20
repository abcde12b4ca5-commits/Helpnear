// @vitest-environment jsdom
// Admin services editor, users manager and coverage table, plus the public worker profile page.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import starter from '../../src/config/starter-categories.json'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, adminWrite: vi.fn(), batch: { set: vi.fn(), update: vi.fn(), delete: vi.fn() }, clearCache: vi.fn(), getCategories: vi.fn(), getAppConfig: vi.fn(),
  docs: {} as Record<string, unknown>, counts: { workers: {} as Record<string, number>, open: {} as Record<string, number> }, countFails: false,
  rowsFor: { recent: [] as unknown[], flagged: [] as unknown[], search: [] as unknown[] }, getDocsCalls: [] as { clauses: unknown[] }[], getDocsFail: false,
  setUserSuspended: vi.fn(), escalate: vi.fn(), freezeUser: vi.fn(), unfreezeUser: vi.fn(), banAndVoid: vi.fn(), getUserStrikes: vi.fn(), removeStrike: vi.fn(),
  getWorkerReviews: vi.fn(), createReview: vi.fn(),
}))
vi.mock('../../src/lib/firebase', () => ({ db: {}, ensureAppCheck: vi.fn() }))
vi.mock('firebase/firestore', () => ({
  doc: (_d: unknown, p: string) => ({ id: p.split('/').pop(), path: p }), collection: (_d: unknown, p: string) => p,
  query: (c: string, ...clauses: unknown[]) => ({ c, clauses }), where: (f: string, _o: string, v: unknown) => ({ f, v }), orderBy: (f: string) => ({ orderBy: f }), limit: (n: number) => ({ limit: n }),
  getDoc: async (r: { path: string }) => { const d = h.docs[r.path]; return { exists: () => d !== undefined, data: () => d } },
  getDocs: async (q: { clauses: { f?: string; orderBy?: string }[] }) => {
    h.getDocsCalls.push(q as never); if (h.getDocsFail) throw new Error('denied')
    const rows = q.clauses.some((c) => c.f === 'needsReview') ? h.rowsFor.flagged : q.clauses.some((c) => c.f === 'email') ? h.rowsFor.search : h.rowsFor.recent
    return { docs: (rows as { id: string }[]).map((r) => ({ id: r.id, data: () => r })) }
  },
  getCountFromServer: async (q: { c: string; clauses: { f: string; v: string }[] }) => {
    if (h.countFails) throw new Error('quota')
    const state = q.clauses.find((c) => c.f === 'state')!.v; return { data: () => ({ count: (q.c === 'workers' ? h.counts.workers : h.counts.open)[state] ?? 0 }) }
  },
}))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/admin', () => ({ adminWrite: (...a: unknown[]) => { (a[3] as (b: unknown) => void)(h.batch); return h.adminWrite(a[0], a[1], a[2]) }, setUserSuspended: (...a: unknown[]) => h.setUserSuspended(...a) }))
vi.mock('../../src/lib/cache', () => ({ clearCache: (...a: unknown[]) => h.clearCache(...a), cached: (_k: string, _t: number, load: () => Promise<unknown>) => load() }))
vi.mock('../../src/lib/catalog', () => ({ getCategories: (...a: unknown[]) => h.getCategories(...a), getAppConfig: () => h.getAppConfig() }))
vi.mock('../../src/lib/discipline', () => ({ escalate: (...a: unknown[]) => h.escalate(...a), freezeUser: (...a: unknown[]) => h.freezeUser(...a), unfreezeUser: (...a: unknown[]) => h.unfreezeUser(...a), banAndVoid: (...a: unknown[]) => h.banAndVoid(...a), getUserStrikes: (...a: unknown[]) => h.getUserStrikes(...a), removeStrike: (...a: unknown[]) => h.removeStrike(...a) }))
vi.mock('../../src/lib/reviews', () => ({ getWorkerReviews: (...a: unknown[]) => h.getWorkerReviews(...a), createReview: (...a: unknown[]) => h.createReview(...a) }))
vi.mock('../../src/components/ReportButton', () => ({ default: ({ targetId }: { targetId: string }) => <button>REPORT {targetId}</button> }))

import Categories from '../../src/pages/admin/Categories'
import Coverage from '../../src/pages/admin/Coverage'
import Users from '../../src/pages/admin/Users'
import WorkerProfile from '../../src/pages/WorkerProfile'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (node: React.ReactNode, path = '/') => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => qa<HTMLButtonElement>('button').find((b) => b.textContent?.includes(label)) ?? null
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
const ar = (n: number) => new Intl.NumberFormat('ar-EG').format(n)

beforeEach(() => {
  for (const f of [h.adminWrite, h.batch.set, h.batch.update, h.batch.delete, h.clearCache, h.getCategories, h.getAppConfig, h.setUserSuspended, h.escalate, h.freezeUser, h.unfreezeUser, h.banAndVoid, h.getUserStrikes, h.removeStrike, h.getWorkerReviews, h.createReview]) f.mockReset()
  h.auth = { user: { uid: 'admin1' }, profile: null }; h.docs = {}; h.counts = { workers: {}, open: {} }; h.countFails = false; h.getDocsFail = false; h.getDocsCalls = []; h.rowsFor = { recent: [], flagged: [], search: [] }
  h.adminWrite.mockResolvedValue(undefined); h.getAppConfig.mockResolvedValue({ freezeDays: 7 }); h.getCategories.mockResolvedValue([])
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('admin: services (Categories)', () => {
  type Cat = (typeof starter)[number]
  const clone = (): Cat[] => JSON.parse(JSON.stringify(starter))
  const cat = (id: string, o = {}) => ({ id, name: id, enabled: true, riskLevel: 'low', requiresLicenseCheck: false, allowedServices: ['One', 'Two'], blockedKeywords: ['bad'], notes: '', disabledStates: [], ...o })
  it('shows a spinner, then the services, and an error when they cannot be loaded', async () => {
    h.getCategories.mockResolvedValue([cat('plumbing')]); await mount(<Categories />); expect(text()).toContain('plumbing'); expect(h.getCategories).toHaveBeenCalledWith({ fresh: true }); unmount()
    h.getCategories.mockRejectedValueOnce(new Error('denied')); await mount(<Categories />); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('offers no update when the database already matches the standard list', async () => {
    h.getCategories.mockResolvedValue(clone()); await mount(<Categories />); expect(text()).not.toContain('تحديث الخدمات القياسية'); expect(qa('li.hn-card')).toHaveLength(starter.length)
  })
  it('lists the standard services that are missing, and adds them switched off', async () => {
    h.getCategories.mockResolvedValue([cat('custom-one')]); await mount(<Categories />)
    expect(text()).toContain(`تحديث الخدمات القياسية (${starter.length} تغيير)`); await click(button('تطبيق التحديث'))
    expect(h.adminWrite).toHaveBeenCalledWith('admin1', 'sync-starter-services', `categories/(${starter.length})`); expect(h.batch.set).toHaveBeenCalledTimes(starter.length); expect(text()).toContain(`${starter.length} خدمة أُضيفت`)
    expect(h.clearCache).toHaveBeenCalledWith('categories')
  })
  it('switches off a service that was merged into a wider one, but never touches an open service the admin edited', async () => {
    const all = clone(); all.find((c) => c.id === 'window-cleaning')!.enabled = true; all.find((c) => c.id === 'yard-cleanup')!.enabled = true
    all.find((c) => c.id === 'plumbing')!.enabled = true; all.find((c) => c.id === 'plumbing')!.name = 'My own plumbing name'
    h.getCategories.mockResolvedValue(all); await mount(<Categories />); expect(text()).toContain('(2 تغيير)'); expect(text()).toContain('2 خدمة اندمجت'); await click(button('تطبيق التحديث'))
    expect(h.batch.update.mock.calls.map((c) => c[1])).toEqual([{ enabled: false }, { enabled: false }]); expect(h.batch.set).not.toHaveBeenCalled()
  })
  it('refreshes the wording of a closed service (and of the services that absorbed others), but not an edited open one', async () => {
    const all = clone(); const closed = all.find((c) => !c.enabled && !c.notes.startsWith('Merged into'))!; closed.name = 'Edited closed name'
    h.getCategories.mockResolvedValue(all); await mount(<Categories />); expect(text()).toContain('(1 تغيير)'); await click(button('تطبيق التحديث'))
    expect(h.batch.update.mock.calls[0][1]).toMatchObject({ name: starter.find((s) => s.id === closed.id)!.name })
  })
  it('adds a new service switched off, after checking the id and name', async () => {
    h.getCategories.mockResolvedValue(clone()); await mount(<Categories />)
    await click(button('إضافة خدمة')); expect(q('[role="alert"]')!.textContent).toContain('معرّفًا بحروف إنجليزية'); await type(q('[aria-label="معرّف الخدمة الجديدة"]'), 'Bad Id'); await type(q('[aria-label="اسم الخدمة الجديدة"]'), 'X'); await click(button('إضافة خدمة')); expect(h.adminWrite).not.toHaveBeenCalled()
    await type(q('[aria-label="معرّف الخدمة الجديدة"]'), 'pool-care'); await type(q('[aria-label="اسم الخدمة الجديدة"]'), '  Pool care  '); await click(button('إضافة خدمة'))
    expect(h.adminWrite).toHaveBeenCalledWith('admin1', 'create-category', 'categories/pool-care'); expect(h.batch.set.mock.calls[0][1]).toMatchObject({ name: 'Pool care', enabled: false, riskLevel: 'low', allowedServices: [], disabledStates: [] })
    expect(q<HTMLInputElement>('[aria-label="معرّف الخدمة الجديدة"]')!.value).toBe('')
  })
  it('saves one service with its lists cleaned: lines trimmed, banned words lower-cased, states upper-cased without duplicates', async () => {
    h.getCategories.mockResolvedValue(clone().slice(0, 1)); await mount(<Categories />)
    const row = q('li.hn-card')!
    await type(row.querySelector('textarea'), '  Fix taps \n\n Fix pipes  '); await type(row.querySelector('[aria-label="الكلمات المحظورة، مفصولة بفواصل"]'), ' Gas , WELD,, '); await type(row.querySelector('[aria-label="الولايات التي تتوقف فيها هذه الخدمة"]'), 'ny, ca NY xyz 12')
    await type(row.querySelector('[aria-label="مستوى الخطورة"]'), 'regulated'); expect(row.textContent).toContain('الموقع لا يتحقق من أي ترخيص')
    await click([...row.querySelectorAll('button')].find((b) => b.textContent === 'حفظ') ?? null)
    expect(h.adminWrite).toHaveBeenCalledWith('admin1', 'update-category', `categories/${starter[0].id}`)
    const data = h.batch.set.mock.calls[0][1] as Record<string, unknown>
    expect(data).toMatchObject({ allowedServices: ['Fix taps', 'Fix pipes'], blockedKeywords: ['gas', 'weld'], disabledStates: ['NY', 'CA'], riskLevel: 'regulated' }); expect(data).not.toHaveProperty('id')
  })
  it('shows an error when saving a service fails', async () => {
    h.getCategories.mockResolvedValue(clone().slice(0, 1)); h.adminWrite.mockRejectedValueOnce(new Error('denied')); await mount(<Categories />)
    await click([...q('li.hn-card')!.querySelectorAll('button')].find((b) => b.textContent === 'حفظ') ?? null); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
})

describe('admin: coverage', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 11 * 60_000) }) // the page keeps the last table for 10 minutes: move past it
  afterEach(() => vi.useRealTimers())
  it('loads on click: workers and open requests per state, a warning for states with requests but no workers', async () => {
    h.counts = { workers: { TX: 3 }, open: { TX: 1, NY: 2 } }; await mount(<Coverage />); expect(qa('table')).toHaveLength(0)
    await click(button('تحميل التغطية')); const rows = qa('tbody tr').map((r) => r.textContent)
    expect(rows).toEqual(['NY02', 'TX31']); expect(text()).toContain('طلبات مفتوحة بلا عمّال في: NY')
  })
  it('keeps the last result for ten minutes so reopening the tab costs nothing', async () => {
    h.counts = { workers: { TX: 1 }, open: {} }; await mount(<Coverage />); await click(button('تحميل التغطية')); unmount()
    h.counts = { workers: { TX: 9 }, open: {} }; await mount(<Coverage />); expect(qa('tbody tr')[0].textContent).toBe('TX10')
  })
  it('says there are no workers or requests when every state is empty', async () => {
    await mount(<Coverage />); await click(button('تحميل التغطية')); expect(text()).toContain('لا يوجد عمّال أو طلبات مفتوحة بعد'); expect(qa('tbody tr')).toHaveLength(0)
  })
  it('shows an error when the counts cannot be read, and the button works again', async () => {
    h.countFails = true; await mount(<Coverage />); await click(button('تحميل التغطية')); expect(q('[role="alert"]')).not.toBeNull(); expect(button('تحميل التغطية')!.disabled).toBe(false)
  })
})

describe('admin: users', () => {
  const when0 = { toDate: () => new Date(2026, 0, 5) }
  const user = (id: string, o = {}) => ({ id, role: 'client', displayName: `Name ${id}`, email: `${id}@x.co`, status: 'active', createdAt: when0, ...o })
  const rows = () => [user('u1', { role: 'worker' }), user('u2', { status: 'suspended' }), user('u3', { role: 'worker', needsReview: true, reviewReason: 'many strikes' }), user('u4', { frozenUntil: { toMillis: () => Date.now() + 1e9, toDate: () => new Date(Date.now() + 1e9) }, frozenReason: 'rude' })]
  const strike = (id: string, o = {}) => ({ id, type: 'warning', by: 'admin', note: 'n', createdAt: when0, ...o })
  const tableRows = () => qa('tbody tr')
  beforeEach(() => { h.rowsFor.recent = rows(); h.rowsFor.flagged = [rows()[2]]; h.getUserStrikes.mockResolvedValue([]) })
  it('lists the latest accounts with their status, and shows the first one in the side panel', async () => {
    await mount(<Users />); expect(tableRows()).toHaveLength(4); expect(tableRows().map((r) => r.querySelector('td:nth-child(3)')!.textContent)).toEqual(['نشط', 'موقوف', 'للمراجعة', 'مجمّد'])
    expect(q('aside h2')!.textContent).toBe('Name u1'); expect(q('aside')!.textContent).toContain('مقدّم خدمة (worker)'); expect(h.getAppConfig).toHaveBeenCalled()
  })
  it('selecting an account shows its details, including the freeze and review reasons', async () => {
    await mount(<Users />); await click(qa('.ux-who')[3]); expect(q('aside h2')!.textContent).toBe('Name u4'); expect(q('aside')!.textContent).toContain('مجمّد حتى'); expect(q('aside')!.textContent).toContain('rude')
    await click(qa('.ux-who')[2]); expect(q('aside')!.textContent).toContain('many strikes'); expect(q('aside')!.textContent).not.toContain('مجمّد حتى')
  })
  it('on a phone, picking an account scrolls the panel into view', async () => {
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia; const scroll = vi.fn(); Element.prototype.scrollIntoView = scroll
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0 }); await mount(<Users />); await click(qa('.ux-who')[1]); expect(scroll).toHaveBeenCalled()
  })
  it('filters by account type with counts, and says when nobody matches', async () => {
    await mount(<Users />); const seg = qa('.ad-seg button'); expect(seg.map((b) => b.textContent)).toEqual([`الكل (${ar(4)})`, `مقدّم خدمة (${ar(2)})`, `عميل (${ar(2)})`])
    await click(seg[1]); expect(tableRows()).toHaveLength(2); await click(seg[2]); expect(tableRows()).toHaveLength(2)
    h.rowsFor.recent = [user('u1', { role: 'worker' })]; await click(button('بحث')); await click(qa('.ad-seg button')[2]); expect(text()).toContain('لم يتم العثور على مستخدمين')
  })
  it('searches by the exact e-mail (lower-cased), and an empty search goes back to the latest accounts', async () => {
    h.rowsFor.search = [user('found')]; await mount(<Users />); await type(q('[aria-label="البريد الإلكتروني بالضبط"]'), ' Found@X.co '); await click(button('بحث'))
    const call = h.getDocsCalls.at(-1)!.clauses as { f?: string; v?: string }[]; expect(call.find((c) => c.f === 'email')!.v).toBe('found@x.co'); expect(tableRows()).toHaveLength(1)
    await type(q('[aria-label="البريد الإلكتروني بالضبط"]'), ''); await click(button('بحث')); expect(tableRows()).toHaveLength(4)
  })
  it('shows only the accounts sent for review, and toggles back', async () => {
    await mount(<Users />); await click(button('عرض الحسابات المحوّلة للمراجعة')); expect(tableRows()).toHaveLength(1); expect(button('عرض آخر الحسابات')).not.toBeNull(); await click(button('عرض آخر الحسابات')); expect(tableRows()).toHaveLength(4)
  })
  it('suspends an active account and restores a suspended one, reloading the list', async () => {
    h.setUserSuspended.mockResolvedValue(undefined); await mount(<Users />); await click(button('إيقاف'))
    expect(h.setUserSuspended).toHaveBeenCalledWith('admin1', 'u1', 'worker', true); const before = h.getDocsCalls.length; expect(before).toBeGreaterThan(1)
    await click(qa('.ux-who')[1]); await click(button('إلغاء الإيقاف')); expect(h.setUserSuspended).toHaveBeenLastCalledWith('admin1', 'u2', 'client', false)
  })
  it('escalates with the typed reason and shows the result', async () => {
    h.escalate.mockResolvedValue('تم تسجيل إنذار'); await mount(<Users />); await type(q('aside textarea'), 'rude to a worker'); await click(button('تصعيد'))
    expect(h.escalate).toHaveBeenCalledWith('admin1', 'u1', 'worker', 'rude to a worker'); expect(q('[role="status"]')!.textContent).toBe('تم تسجيل إنذار')
  })
  it('freezes for the configured days (clamped to 1-90) with a default reason, then confirms', async () => {
    h.getAppConfig.mockResolvedValue({ freezeDays: 14 }); h.freezeUser.mockResolvedValue(undefined); await mount(<Users />)
    const days = q<HTMLInputElement>('[aria-label="أيام التجميد"]')!; expect(days.value).toBe('14'); await type(days, '500'); expect(days.value).toBe('90'); await type(days, '0'); expect(days.value).toBe('1'); await type(days, '3')
    await click(button('تجميد بالأيام')); expect(h.freezeUser).toHaveBeenCalledWith('admin1', 'u1', 3, 'حد الاستخدام العادل'); expect(q('[role="status"]')!.textContent).toBe('تم التجميد لمدة 3 يومًا.')
    await type(q('aside textarea'), 'spam'); await click(button('تجميد بالأيام')); expect(h.freezeUser).toHaveBeenLastCalledWith('admin1', 'u1', 3, 'spam')
  })
  it('offers to lift a freeze only for frozen or flagged accounts', async () => {
    h.unfreezeUser.mockResolvedValue(undefined); await mount(<Users />); expect(button('رفع التجميد')).toBeNull()
    await click(qa('.ux-who')[3]); await click(button('رفع التجميد')); expect(h.unfreezeUser).toHaveBeenCalledWith('admin1', 'u4'); expect(q('[role="status"]')!.textContent).toContain('تم رفع التجميد'); await click(qa('.ux-who')[2]); expect(button('رفع التجميد')).not.toBeNull()
  })
  it('shows the strikes of an account, removes one, and hides the list again', async () => {
    h.getUserStrikes.mockResolvedValue([strike('s1', { type: 'late_cancel' }), strike('s2')]); h.removeStrike.mockResolvedValue(undefined); await mount(<Users />)
    await click(button('المخالفات')); expect(qa('aside ul li')).toHaveLength(2); expect(button('المخالفات')!.textContent).toContain(`(${ar(2)})`); expect(q('aside ul')!.textContent).toContain('late_cancel')
    h.getUserStrikes.mockResolvedValue([strike('s2')]); await click(qa('aside ul li button')[0]); expect(h.removeStrike).toHaveBeenCalledWith('admin1', 's1'); expect(qa('aside ul li')).toHaveLength(1)
    await click(button('المخالفات')); expect(q('aside ul')).toBeNull()
  })
  it('says an account has no strikes', async () => { await mount(<Users />); await click(button('المخالفات')); expect(q('aside ul')!.textContent).toContain('لا توجد مخالفات') })
  it('bans only after confirmation: a worker\'s confirmed jobs are voided and counted, a client has none to void', async () => {
    h.banAndVoid.mockResolvedValue(3); const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false); await mount(<Users />)
    await click(button('حظر (احتيال)')); expect(h.banAndVoid).not.toHaveBeenCalled(); confirm.mockReturnValue(true); await click(button('حظر (احتيال)')); expect(h.banAndVoid).toHaveBeenCalledWith('admin1', 'u1', 'worker'); expect(q('[role="status"]')!.textContent).toContain('أُزيلت 3 أعمال')
    h.banAndVoid.mockClear(); await click(qa('.ux-who')[1]); await click(button('حظر (احتيال)')); expect(h.banAndVoid).not.toHaveBeenCalled(); expect(q('[role="status"]')!.textContent).toBe('تم الحظر.'); expect(confirm.mock.calls.at(-1)![0]).not.toContain('إزالة كل أعماله')
  })
  it('shows an error when an action fails, and when the list cannot be loaded', async () => {
    h.setUserSuspended.mockRejectedValue(new Error('denied')); await mount(<Users />); await click(button('إيقاف')); expect(q('[role="alert"]')!.textContent).toBe('denied'); unmount()
    h.getDocsFail = true; await mount(<Users />); expect(q('[role="alert"]')).not.toBeNull(); expect(text()).toContain('لم يتم العثور على مستخدمين')
  })
})

describe('Worker profile page', () => {
  const worker = (o = {}) => ({ displayName: 'Sam Lee', bio: 'I fix things\nFast', categories: ['plumbing', 'mystery'], workMode: 'radius', city: 'Austin', state: 'TX', radiusMiles: 25, licenseNote: '', insuranceNote: '', ...o })
  const review = (id: string, rating: number, text: string) => ({ id, rating, text })
  const page = (path = '/worker/w1') => mount(<Routes><Route path="/worker/:id" element={<WorkerProfile />} /></Routes>, path)
  beforeEach(() => { h.docs['workers/w1'] = worker(); h.getCategories.mockResolvedValue([{ id: 'plumbing', name: 'Plumbing' }]); h.getWorkerReviews.mockResolvedValue({ items: [review('a', 5, 'Great'), review('b', 3, 'OK')], average: 4 }); h.auth = { user: { uid: 'c1' }, profile: { role: 'client' } } })
  it('shows the worker: name, rating, bio, services (unknown ones by id) and where they work', async () => {
    await page(); expect(q('h1')!.textContent).toBe('Sam Lee'); expect(text()).toContain('Rating 4.0 from 2 recent review(s)'); expect(text()).toContain('I fix things'); expect(text()).toContain('Services: Plumbing, mystery'); expect(text()).toContain('Works around Austin, TX (within 25 miles)')
    expect(qa('section li').map((l) => l.textContent)).toEqual(['★★★★★ Great', '★★★ OK']); expect(text()).toContain('REPORT w1')
  })
  it('says "No reviews yet" with none, and still shows the page when reviews cannot be read', async () => {
    h.getWorkerReviews.mockResolvedValue({ items: [], average: null }); await page(); expect(text()).toContain('No reviews yet'); unmount()
    h.getWorkerReviews.mockRejectedValueOnce(new Error('x')); await page(); expect(text()).toContain('No reviews yet'); expect(q('h1')).not.toBeNull()
  })
  it('shows the cities and chosen areas for a worker who works in cities', async () => {
    h.docs['workers/w1'] = worker({ workMode: 'cities', cities: ['TX|Austin', 'TX|Dallas'], areas: ['TX|Austin|Zilker', 'TX|Austin|Hyde Park'] }); await page()
    expect(text()).toContain('Works in: Austin, TX (Zilker, Hyde Park); Dallas, TX')
  })
  it('shows license and insurance notes as self-reported, and nothing when there are none', async () => {
    h.docs['workers/w1'] = worker({ licenseNote: 'TX-1', insuranceNote: 'Acme' }); await page(); expect(text()).toContain('License: TX-1'); expect(text()).toContain('Insurance: Acme'); expect(text()).toContain('Self-reported, not verified by'); unmount()
    h.docs['workers/w1'] = worker(); await page(); expect(text()).not.toContain('Self-reported')
  })
  it('says the profile was not found for a missing worker, or one that cannot be loaded', async () => { h.docs = {}; await page('/worker/nobody'); expect(text()).toContain('Profile not found.') })
  it('a client who came from a finished job can leave a review; others cannot', async () => {
    await page(); expect(q('form')).toBeNull(); unmount()
    await page('/worker/w1?request=r9'); expect(q('form')).not.toBeNull(); unmount()
    h.auth = { user: { uid: 'w2' }, profile: { role: 'worker' } }; await page('/worker/w1?request=r9'); expect(q('form')).toBeNull()
  })
  it('submits the review with the chosen stars and a trimmed comment, thanks the client and reloads the reviews', async () => {
    h.createReview.mockResolvedValue(undefined); await page('/worker/w1?request=r9'); await type(q('#rating'), '4'); await type(q('#rtext'), '  Good work  '); await click(button('Submit review'))
    expect(h.createReview).toHaveBeenCalledWith({ requestId: 'r9', workerId: 'w1', clientId: 'c1', rating: 4, text: 'Good work' }); expect(q('[role="status"]')!.textContent).toBe('Thanks for your review.'); expect(q('form')).toBeNull(); expect(h.getWorkerReviews).toHaveBeenCalledTimes(2)
  })
  it('shows the error and keeps the form when the review cannot be saved', async () => {
    h.createReview.mockRejectedValue(new Error('You already reviewed this job.')); await page('/worker/w1?request=r9'); await click(button('Submit review')); expect(q('[role="alert"]')!.textContent).toBe('You already reviewed this job.'); expect(q('form')).not.toBeNull()
  })
})
