// @vitest-environment jsdom
// Static pages, the admin lists (audit log, invoices, disputes, moderation, legal editor), My profile and the Notifications page.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, docs: {} as Record<string, unknown[]>, getDocsFail: new Set<string>(), getDoc: vi.fn(),
  adminWrite: vi.fn(), setUserSuspended: vi.fn(), escalate: vi.fn(), listDisputes: vi.fn(), resolveDispute: vi.fn(),
  getCategories: vi.fn(), getLegal: vi.fn(), clearCache: vi.fn(),
  listNotifications: vi.fn(), markRead: vi.fn(), pushStatus: vi.fn(), enablePush: vi.fn(), sendTestPush: vi.fn(), playChime: vi.fn(), setSound: vi.fn(), soundOn: vi.fn(),
}))
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  doc: (_d: unknown, p: string) => p, collection: (_d: unknown, p: string) => p, serverTimestamp: () => 'TS',
  query: (c: string) => ({ c }), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(),
  getDocs: async (q: { c: string }) => { if (h.getDocsFail.has(q.c)) throw new Error('denied'); return { docs: (h.docs[q.c] ?? []).map((x) => ({ id: (x as { id: string }).id, data: () => x })) } },
  getDoc: (...a: unknown[]) => h.getDoc(...a),
}))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/admin', () => ({
  adminWrite: (...a: unknown[]) => { const apply = a[3] as (b: unknown) => void; apply({ update: vi.fn(), set: vi.fn() }); return h.adminWrite(a[0], a[1], a[2]) },
  setUserSuspended: (...a: unknown[]) => h.setUserSuspended(...a),
}))
vi.mock('../../src/lib/discipline', () => ({ escalate: (...a: unknown[]) => h.escalate(...a), listDisputes: () => h.listDisputes(), resolveDispute: (...a: unknown[]) => h.resolveDispute(...a) }))
vi.mock('../../src/lib/catalog', () => ({ getCategories: () => h.getCategories(), getLegal: (...a: unknown[]) => h.getLegal(...a) }))
vi.mock('../../src/lib/cache', () => ({ clearCache: (...a: unknown[]) => h.clearCache(...a) }))
vi.mock('../../src/lib/notifications', () => ({ listNotifications: (...a: unknown[]) => h.listNotifications(...a), markRead: (...a: unknown[]) => h.markRead(...a), notificationTarget: (n: { id: string }) => (n.id === 'ext' ? { to: 'https://x.example/', external: true } : { to: `/jobs/${n.id}`, external: false }) }))
vi.mock('../../src/lib/push', () => ({ pushConfigIssues: () => ['VITE_FIREBASE_VAPID_KEY'], pushStatus: () => h.pushStatus(), enablePush: (...a: unknown[]) => h.enablePush(...a), sendTestPush: () => h.sendTestPush() }))
vi.mock('../../src/lib/sound', () => ({ playChime: (...a: unknown[]) => h.playChime(...a), setSound: (...a: unknown[]) => h.setSound(...a), soundOn: () => h.soundOn() }))
vi.mock('../../src/components/WorkerSummary', () => ({ default: ({ uid, names }: { uid: string; names: Record<string, string> }) => <p>SUMMARY {uid} {Object.values(names).join(',')}</p> }))

import HowItWorks from '../../src/pages/HowItWorks'
import MyProfile from '../../src/pages/MyProfile'
import AuditLog from '../../src/pages/admin/AuditLog'
import Invoices from '../../src/pages/admin/Invoices'
import Disputes from '../../src/pages/admin/Disputes'
import Moderation from '../../src/pages/admin/Moderation'
import LegalEditor from '../../src/pages/admin/LegalEditor'
import Notifications from '../../src/pages/Notifications'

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

beforeEach(() => {
  for (const f of [h.getDoc, h.adminWrite, h.setUserSuspended, h.escalate, h.listDisputes, h.resolveDispute, h.getCategories, h.getLegal, h.clearCache, h.listNotifications, h.markRead, h.pushStatus, h.enablePush, h.sendTestPush, h.playChime, h.setSound, h.soundOn]) f.mockReset()
  h.docs = {}; h.getDocsFail.clear(); h.auth = { user: { uid: 'admin1' }, worker: null, profile: { role: 'client' } }
  h.adminWrite.mockResolvedValue(undefined); h.setUserSuspended.mockResolvedValue(undefined); h.soundOn.mockReturnValue(true); h.pushStatus.mockResolvedValue('unsupported')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('HowItWorks', () => {
  it('shows the five steps, both sign-up links and the disclaimer', async () => {
    await mount(<HowItWorks />)
    expect(host!.querySelectorAll('ol > li')).toHaveLength(5); expect(text()).toContain('Pay directly'); expect(text()).toContain('never handles service payments')
    expect(q('a[href="/signup"]')).not.toBeNull(); expect(q('a[href="/signup?role=worker"]')).not.toBeNull(); expect(text()).toContain('self-reported and not verified')
  })
})

describe('MyProfile', () => {
  it('sends a person without a worker profile to onboarding', async () => {
    h.getCategories.mockResolvedValue([]); await mount(<Routes><Route path="/" element={<MyProfile />} /><Route path="/onboarding" element={<p>ONBOARDING</p>} /></Routes>)
    expect(text()).toBe('ONBOARDING')
  })
  it('shows the worker summary with the service names, after loading them', async () => {
    h.auth = { user: { uid: 'w1' }, worker: { displayName: 'Sam' } }; h.getCategories.mockResolvedValue([{ id: 'plumbing', name: 'Plumbing' }])
    await mount(<MyProfile />); expect(text()).toContain('SUMMARY w1 Plumbing'); expect(q('h1')!.textContent).toBe('My profile')
  })
  it('shows the error, and no endless spinner, when the services cannot be loaded', async () => {
    h.auth = { user: { uid: 'w1' }, worker: {} }; h.getCategories.mockRejectedValue(new Error('offline'))
    await mount(<MyProfile />); expect(q('[role="alert"]')!.textContent).toBe('offline'); expect(text()).not.toContain('Loading')
  })
})

describe('admin: audit log and invoices', () => {
  it('audit log lists each action with its target and the admin', async () => {
    h.docs.adminLog = [{ id: 'l1', action: 'suspend-user', targetPath: 'users/u1', adminId: 'admin1', createdAt: { toDate: () => new Date(2026, 11, 1) } }, { id: 'l2', action: 'x', targetPath: 'p', adminId: 'a', createdAt: null }]
    await mount(<AuditLog />); expect(text()).toContain('suspend-user'); expect(text()).toContain('users/u1'); expect(host!.querySelectorAll('p')).toHaveLength(2)
  })
  it('audit log: empty message, and an error message when reading is denied', async () => {
    await mount(<AuditLog />); expect(text()).toContain('لا توجد إجراءات إدارية بعد'); unmount()
    h.getDocsFail.add('adminLog'); await mount(<AuditLog />); expect(q('[role="alert"]')).not.toBeNull()
  })
  it('invoices: counts the paid ones and totals them, with the side and a short user id', async () => {
    h.docs.invoices = [
      { id: 'i1', userId: 'abcdefghijk', side: 'worker', status: 'paid', chargeCents: 1500, packageName: 'Starter', jobs: 20, createdAt: { toMillis: () => 1_700_000_000_000 } },
      { id: 'i2', userId: 'zzzz', side: 'client', status: 'pending', chargeCents: 500, jobs: 5, createdAt: { toMillis: () => 1_700_000_100_000 } },
    ]
    await mount(<Invoices />)
    expect(text()).toContain('آخر 2 فاتورة'); expect(text()).toContain('$15.00'); expect(text()).toContain('abcdefgh'); expect(text()).not.toContain('abcdefghi'); expect(text()).toContain('بانتظار الدفع'); expect(text()).toContain('باقة')
  })
  it('invoices: empty and error states', async () => {
    await mount(<Invoices />); expect(text()).toContain('لا توجد فواتير بعد'); unmount(); h.getDocsFail.add('invoices'); await mount(<Invoices />); expect(q('[role="alert"]')).not.toBeNull()
  })
})

describe('admin: disputes', () => {
  const claim = { requestId: 'r1', workerId: 'w1', clientId: 'c1', title: 'Fix sink', categoryName: 'Plumbing', workerName: 'Sam', quotedCents: 5000, finalCents: 4500, reopenCount: 2, disputeBy: 'client', disputeReason: 'Not done' }
  const inputs = () => [...host!.querySelectorAll('input')]
  beforeEach(() => { h.listDisputes.mockResolvedValue([claim]); h.resolveDispute.mockResolvedValue(undefined) })
  it('shows the job, both prices, who raised it and why', async () => {
    await mount(<Disputes />)
    expect(text()).toContain('Fix sink'); expect(text()).toContain('$50.00'); expect(text()).toContain('$45.00'); expect(text()).toContain('العميل'); expect(text()).toContain('Not done'); expect(text()).toContain('2 مرة')
  })
  it('says there are no open disputes', async () => { h.listDisputes.mockResolvedValue([]); await mount(<Disputes />); expect(text()).toContain('لا توجد نزاعات مفتوحة') })
  it('asks for a decision note of at least 3 characters before doing anything', async () => {
    await mount(<Disputes />); await click(button('تأكيد إنجاز العمل'))
    expect(q('[role="alert"]')!.textContent).toContain('3 أحرف'); expect(h.resolveDispute).not.toHaveBeenCalled()
  })
  it('confirms with the amount in cents (default: the worker\'s final price) and reloads the list', async () => {
    await mount(<Disputes />); await type(inputs()[0], 'Work was done'); await click(button('تأكيد إنجاز العمل'))
    expect(h.resolveDispute).toHaveBeenCalledWith('admin1', claim, 'confirm', { finalCents: 4500, note: 'Work was done', strikeTo: null })
    expect(h.listDisputes).toHaveBeenCalledTimes(2)
  })
  it('uses an amount typed by the admin, and refuses one that is not a valid dollar amount', async () => {
    await mount(<Disputes />); await type(inputs()[0], 'ok note'); await type(inputs()[1], '12.50'); await click(button('تأكيد إنجاز العمل'))
    expect(h.resolveDispute.mock.calls[0][3]).toMatchObject({ finalCents: 1250 })
    await type(inputs()[1], 'abc'); await click(button('تأكيد إنجاز العمل')); expect(q('[role="alert"]')!.textContent).toContain('مبلغًا نهائيًا صحيحًا'); expect(h.resolveDispute).toHaveBeenCalledTimes(1)
  })
  it('resume and cancel need no amount, and pass the side that gets a strike', async () => {
    await mount(<Disputes />); await type(inputs()[0], 'worker no show'); await type(q('select'), 'worker')
    await click(button('إعادته للعمل')); expect(h.resolveDispute).toHaveBeenLastCalledWith('admin1', claim, 'resume', { finalCents: undefined, note: 'worker no show', strikeTo: 'worker' })
    await click(button('إلغاء العمل')); expect(h.resolveDispute).toHaveBeenLastCalledWith('admin1', claim, 'cancel', expect.objectContaining({ strikeTo: 'worker' }))
  })
  it('shows the error when saving the decision fails', async () => {
    h.resolveDispute.mockRejectedValue(new Error('The request no longer exists.')); await mount(<Disputes />); await type(inputs()[0], 'cancel it'); await click(button('إلغاء العمل'))
    expect(q('[role="alert"]')!.textContent).toBe('The request no longer exists.')
  })
  it('shows an error and an empty list when the disputes cannot be read', async () => { h.listDisputes.mockRejectedValue(new Error('denied')); await mount(<Disputes />); expect(q('[role="alert"]')).not.toBeNull(); expect(text()).toContain('لا توجد نزاعات') })
})

describe('admin: moderation', () => {
  const report = (o = {}) => ({ id: 'rp1', reporterId: 'u9', targetType: 'request', targetId: 'req1', reason: 'spam', status: 'open', ...o })
  const request = (o = {}) => ({ id: 'req1', title: 'Fix sink', categoryName: 'Plumbing', city: 'Austin', state: 'TX', area: '', status: 'open', ...o })
  const calls = () => h.adminWrite.mock.calls.map((c) => `${c[1]}|${c[2]}`)
  it('lists open reports and the latest requests, with empty states', async () => {
    h.docs.reports = [report()]; h.docs.requests = [request()]; await mount(<Moderation />)
    expect(text()).toContain('البلاغات المفتوحة'); expect(text()).toContain('spam'); expect(text()).toContain('Fix sink'); unmount()
    h.docs = {}; await mount(<Moderation />); expect(text()).toContain('لا توجد بلاغات مفتوحة')
  })
  it('resolve and dismiss write an audit entry for that report, and reload', async () => {
    h.docs.reports = [report()]; await mount(<Moderation />)
    await click(button('تم الحل')); await click(button('رفض البلاغ'))
    expect(calls()).toEqual(['report-resolved|reports/rp1', 'report-dismissed|reports/rp1'])
  })
  it('removing a reported request removes it, then closes the report', async () => {
    h.docs.reports = [report()]; await mount(<Moderation />); await click(button('حذف الطلب وإغلاق البلاغ'))
    expect(calls()).toEqual(['request-removed|requests/req1', 'report-resolved|reports/rp1'])
  })
  it('suspending a reported worker suspends them, then closes the report', async () => {
    h.docs.reports = [report({ targetType: 'worker', targetId: 'w1' })]; await mount(<Moderation />); await click(button('إيقاف العامل وإغلاق البلاغ'))
    expect(h.setUserSuspended).toHaveBeenCalledWith('admin1', 'w1', 'worker', true); expect(calls()).toEqual(['report-resolved|reports/rp1'])
  })
  it('an upheld report on a request applies the warning/freeze/ban ladder to the request\'s owner', async () => {
    h.docs.reports = [report()]; h.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ clientId: 'c7' }) }); h.escalate.mockResolvedValue('تم تسجيل إنذار')
    await mount(<Moderation />); await click(button('البلاغ صحيح'))
    expect(h.escalate).toHaveBeenCalledWith('admin1', 'c7', 'client', 'بلاغ: spam'); expect(text()).toContain('تم تسجيل إنذار'); expect(calls()).toEqual(['report-resolved|reports/rp1'])
  })
  it('an upheld report on a worker applies the ladder to that worker', async () => {
    h.docs.reports = [report({ targetType: 'worker', targetId: 'w1', reason: 'r'.repeat(300) })]; h.escalate.mockResolvedValue('ok'); await mount(<Moderation />); await click(button('البلاغ صحيح'))
    expect(h.escalate.mock.calls[0].slice(0, 3)).toEqual(['admin1', 'w1', 'worker']); expect((h.escalate.mock.calls[0][3] as string).length).toBe(200)
  })
  it('an upheld report whose request is gone shows why and does not close the report', async () => {
    h.docs.reports = [report()]; h.getDoc.mockResolvedValue({ exists: () => false }); await mount(<Moderation />); await click(button('البلاغ صحيح'))
    expect(q('[role="alert"]')!.textContent).toContain('لم يعد موجودًا'); expect(h.escalate).not.toHaveBeenCalled(); expect(h.adminWrite).not.toHaveBeenCalled()
  })
  it('hides and restores requests', async () => {
    h.docs.requests = [request(), request({ id: 'req2', status: 'removed' })]; await mount(<Moderation />)
    await click(button('حذف')); await click(button('استعادة'))
    expect(calls()).toEqual(['request-removed|requests/req1', 'request-open|requests/req2'])
  })
  it('a signed-out session shows a readable error instead of crashing', async () => {
    h.docs.reports = [report()]; h.auth = { user: null }; await mount(<Moderation />); await click(button('تم الحل'))
    expect(q('[role="alert"]')!.textContent).toBe('Please sign in again.'); expect(h.adminWrite).not.toHaveBeenCalled()
  })
  it('shows an error when the lists cannot be read', async () => { h.getDocsFail.add('reports'); h.getDocsFail.add('requests'); await mount(<Moderation />); expect(q('[role="alert"]')).not.toBeNull() })
})

describe('admin: legal editor', () => {
  beforeEach(() => h.getLegal.mockResolvedValue({ title: 'Terms', version: '3', body: 'Body text', isDraft: false }))
  it('loads the chosen document (clearing its cache first) and reloads when another is chosen', async () => {
    await mount(<LegalEditor />)
    expect(h.clearCache).toHaveBeenCalledWith('legal:terms'); expect(q<HTMLInputElement>('#t')!.value).toBe('Terms'); expect(q<HTMLInputElement>('#v')!.value).toBe('3'); expect(q<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false)
    h.getLegal.mockResolvedValue(null); await type(q('#doc'), 'privacy'); expect(h.getLegal).toHaveBeenLastCalledWith('privacy'); expect(q<HTMLInputElement>('#t')!.value).toBe('privacy'); expect(q<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)
  })
  it('refuses to publish without a version number', async () => {
    await mount(<LegalEditor />); await type(q('#v'), '  '); await click(button('نشر'))
    expect(q('[role="alert"]')!.textContent).toContain('رقم الإصدار مطلوب'); expect(h.adminWrite).not.toHaveBeenCalled()
  })
  it('publishes with an audit entry, and warns that a new Terms version must be accepted again', async () => {
    await mount(<LegalEditor />); await click(button('نشر'))
    expect(h.adminWrite).toHaveBeenCalledWith('admin1', 'publish-legal', 'legal/terms'); expect(text()).toContain('سيُطلب من كل المستخدمين قبول نسخة الشروط الجديدة')
    await type(q('#doc'), 'guidelines'); await click(button('نشر')); expect(q('[role="status"]')!.textContent).toBe('تم النشر.')
  })
  it('shows the error when publishing fails', async () => {
    h.adminWrite.mockRejectedValue(new Error('denied')); await mount(<LegalEditor />); await click(button('نشر')); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('shows the error when the document cannot be loaded', async () => {
    h.getLegal.mockRejectedValueOnce(new Error('offline')); await mount(<LegalEditor />); expect(q('[role="alert"]')!.textContent).toBe('offline')
  })
})

describe('Notifications page', () => {
  const n = (id: string, read = false) => ({ id, read, message: `msg ${id}`, type: 't', requestId: 'r1' })
  beforeEach(() => { h.listNotifications.mockResolvedValue([n('a'), n('b', true), n('ext')]); h.markRead.mockResolvedValue(undefined) })
  it('lists notifications with links to where they lead, an external link as a plain anchor, and marks one read when opened', async () => {
    await mount(<Notifications />)
    expect(text()).toContain('msg a'); expect(host!.querySelector('a[href="/jobs/a"]')!.textContent).toBe('View and mark read'); expect(host!.querySelector('a[href="/jobs/b"]')!.textContent).toBe('View'); expect(host!.querySelector('a[href="https://x.example/"]')).not.toBeNull()
    await click(host!.querySelector('a[href="/jobs/a"]')); expect(h.markRead).toHaveBeenCalledWith('admin1', 'a')
    await click(host!.querySelector('a[href="/jobs/b"]')); expect(h.markRead).toHaveBeenCalledTimes(1) // already read
  })
  it('says there are none, and shows an error when loading fails', async () => {
    h.listNotifications.mockResolvedValue([]); await mount(<Notifications />); expect(text()).toContain('No notifications yet'); unmount()
    h.listNotifications.mockRejectedValue(new Error('denied')); await mount(<Notifications />); expect(q('[role="alert"]')).not.toBeNull()
  })
  it('names the missing build settings when phone alerts are not set up', async () => {
    await mount(<Notifications />); expect(text()).toContain('Missing build settings: VITE_FIREBASE_VAPID_KEY')
  })
  it('explains each device status', async () => {
    h.pushStatus.mockResolvedValue('blocked'); await mount(<Notifications />); expect(text()).toContain('blocked for this site'); unmount()
    h.pushStatus.mockResolvedValue('install-first'); await mount(<Notifications />); expect(text()).toContain('Add to Home Screen'); unmount()
    h.pushStatus.mockResolvedValue('on'); await mount(<Notifications />); expect(text()).toContain('Phone alerts are on for this device')
  })
  it('turns alerts on from the page, or says permission was not granted', async () => {
    h.pushStatus.mockResolvedValue('ask'); h.enablePush.mockResolvedValue('enabled'); await mount(<Notifications />)
    await click(button('Turn on phone alerts')); expect(h.enablePush).toHaveBeenCalledWith('admin1'); expect(text()).toContain('Phone alerts are on'); unmount()
    h.pushStatus.mockResolvedValue('ask'); h.enablePush.mockResolvedValue('denied'); await mount(<Notifications />); await click(button('Turn on phone alerts')); expect(text()).toContain('blocked for this site')
  })
  it('sends a test alert and shows what happened, in green for success and red for a problem', async () => {
    h.pushStatus.mockResolvedValue('on'); h.sendTestPush.mockResolvedValueOnce({ ok: true, message: 'Sent to 1 device.' }); await mount(<Notifications />)
    await click(button('Send a test alert')); expect(q('p.text-ok')!.textContent).toBe('Sent to 1 device.')
    h.sendTestPush.mockResolvedValueOnce({ ok: false, message: 'No device is saved.' }); await click(button('Send a test alert')); expect(q('p.text-danger-tx')!.textContent).toBe('No device is saved.')
  })
  it('toggles the sound (playing a sample when turned on) and plays a test sound', async () => {
    await mount(<Notifications />)
    expect(button('Notification sound')!.textContent).toContain('On'); await click(button('Notification sound'))
    expect(h.setSound).toHaveBeenCalledWith(false); expect(button('Notification sound')!.textContent).toContain('Off'); expect(h.playChime).not.toHaveBeenCalled()
    await click(button('Notification sound')); expect(h.setSound).toHaveBeenLastCalledWith(true); expect(h.playChime).toHaveBeenCalledWith(true)
    await click(button('Test sound')); expect(h.playChime).toHaveBeenCalledTimes(2)
  })
})
