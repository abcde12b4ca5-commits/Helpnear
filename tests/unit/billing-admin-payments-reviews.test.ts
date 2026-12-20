// Firestore-facing helpers with Firebase mocked: counters in a transaction, admin writes with an audit entry, plans and invoices, reviews.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  fb: { WORKER_URL: 'https://worker.example' as string, auth: { currentUser: { getIdToken: async () => 'tok' } as { getIdToken: () => Promise<string> } | null } },
  getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), writeBatch: vi.fn(),
  clearCache: vi.fn(), sendNotification: vi.fn(), notifyEvent: vi.fn(),
}))
vi.mock('../../src/lib/firebase', () => ({ db: {}, get WORKER_URL() { return h.fb.WORKER_URL }, get auth() { return h.fb.auth } }))
vi.mock('firebase/firestore', () => ({
  doc: (a: unknown, b?: string) => (typeof b === 'string' ? b : `${String(a)}/new`),
  collection: (_db: unknown, p: string) => p,
  getDoc: h.getDoc, getDocs: h.getDocs, setDoc: h.setDoc, writeBatch: h.writeBatch,
  query: (...a: unknown[]) => a, where: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), serverTimestamp: () => 'TS',
}))
vi.mock('../../src/lib/notifications', () => ({ sendNotification: h.sendNotification }))
vi.mock('../../src/lib/push', () => ({ notifyEvent: h.notifyEvent }))
vi.mock('../../src/lib/cache', async (orig) => { const real = await orig<typeof import('../../src/lib/cache')>(); return { ...real, clearCache: (...a: unknown[]) => { h.clearCache(...a); return real.clearCache(...(a as [string?])) } } })

import { BillingPausedError, getBilling, writeAccept, writeCancel } from '../../src/lib/billing'
import { afterAccept, afterCancel, billKey, firstBilling } from '../../src/lib/billingMath'
import { adminWrite, setUserSuspended } from '../../src/lib/admin'
import { dollars, listAllPlans, listMyInvoices, listPlansFor, startCheckout, toInvoice } from '../../src/lib/payments'
import { createReview, getMyReview, getRatings, getWorkerReviews } from '../../src/lib/reviews'
import { clearCache } from '../../src/lib/cache'

const snap = (docs: { id: string; data: Record<string, unknown> }[]) => ({ docs: docs.map((d) => ({ id: d.id, data: () => d.data })) })
beforeEach(() => {
  for (const f of [h.getDoc, h.getDocs, h.setDoc, h.writeBatch, h.clearCache, h.sendNotification, h.notifyEvent]) f.mockReset()
  clearCache(); h.clearCache.mockClear()
  h.fb.WORKER_URL = 'https://worker.example'; h.fb.auth.currentUser = { getIdToken: async () => 'tok' }
  vi.unstubAllGlobals()
})

describe('billing helpers', () => {
  it('getBilling returns the person\'s counters, or null when they have none yet', async () => {
    h.getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ wCount: 3 }) })
    expect(await getBilling('u1')).toEqual({ wCount: 3 })
    h.getDoc.mockResolvedValueOnce({ exists: () => false })
    expect(await getBilling('u1')).toBeNull()
  })

  it('the paused message names what is blocked for each side', () => {
    const w = new BillingPausedError('worker'); const c = new BillingPausedError('client')
    expect(w.message).toContain('accept requests'); expect(c.message).toContain('post requests')
    expect(w.name).toBe('BillingPausedError'); expect(w).toBeInstanceOf(Error); expect(c.side).toBe('client')
  })

  it('writeAccept updates existing counters, and creates them the first time', () => {
    const tx = { update: vi.fn(), set: vi.fn() }
    const data = { wCount: 2, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' } as never
    writeAccept(tx as never, 'u1', 'worker', { exists: true, data }, 'r1', 'w1')
    expect(tx.update).toHaveBeenCalledWith('billing/u1', afterAccept(data, 'worker', billKey('a', 'r1', 'w1')))
    expect(tx.set).not.toHaveBeenCalled()
    const tx2 = { update: vi.fn(), set: vi.fn() }
    writeAccept(tx2 as never, 'u1', 'client', { exists: false, data: null }, 'r1', 'w1')
    expect(tx2.set).toHaveBeenCalledWith('billing/u1', firstBilling('client', billKey('a', 'r1', 'w1')))
    expect(tx2.update).not.toHaveBeenCalled()
  })

  it('writeCancel takes a job back only when counters exist', () => {
    const tx = { update: vi.fn(), set: vi.fn() }
    writeCancel(tx as never, 'u1', 'worker', { exists: false, data: null }, 'r1', 'w1')
    expect(tx.update).not.toHaveBeenCalled()
    const data = { wCount: 2, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' } as never
    writeCancel(tx as never, 'u1', 'worker', { exists: true, data }, 'r1', 'w1')
    expect(tx.update).toHaveBeenCalledWith('billing/u1', afterCancel(data, 'worker', billKey('x', 'r1', 'w1')))
  })
})

describe('admin writes', () => {
  const batch = () => { const b = { update: vi.fn(), set: vi.fn(), commit: vi.fn().mockResolvedValue(undefined) }; h.writeBatch.mockReturnValue(b); return b }
  it('commits the change together with an audit entry, then clears the cache', async () => {
    const b = batch()
    await adminWrite('admin1', 'do-thing', 'requests/r1', (x) => x.update('requests/r1' as never, { status: 'closed' }))
    expect(b.update).toHaveBeenCalledWith('requests/r1', { status: 'closed' })
    expect(b.set).toHaveBeenCalledWith('adminLog/new', { adminId: 'admin1', action: 'do-thing', targetPath: 'requests/r1', createdAt: 'TS' })
    expect(b.commit).toHaveBeenCalledTimes(1)
    expect(h.clearCache).toHaveBeenCalled()
  })
  it('does not clear the cache when the commit fails, and passes the error on', async () => {
    const b = batch(); b.commit.mockRejectedValue(new Error('denied'))
    await expect(adminWrite('a', 'x', 'p', () => undefined)).rejects.toThrow('denied')
    expect(h.clearCache).not.toHaveBeenCalled()
  })
  it('suspending a worker also unlists them; a client only gets the status', async () => {
    let b = batch()
    await setUserSuspended('a1', 'u9', 'worker', true)
    expect(b.update).toHaveBeenCalledWith('users/u9', { status: 'suspended' })
    expect(b.update).toHaveBeenCalledWith('workers/u9', { isListed: false })
    expect(b.set.mock.calls[0][1]).toMatchObject({ action: 'suspend-user', targetPath: 'users/u9' })
    b = batch()
    await setUserSuspended('a1', 'u9', 'client', false)
    expect(b.update).toHaveBeenCalledTimes(1)
    expect(b.update).toHaveBeenCalledWith('users/u9', { status: 'active' })
    expect(b.set.mock.calls[0][1]).toMatchObject({ action: 'unsuspend-user' })
    b = batch()
    await setUserSuspended('a1', 'u9', 'worker', false)
    expect(b.update).toHaveBeenCalledWith('workers/u9', { isListed: true })
  })
})

describe('payments', () => {
  it('startCheckout refuses when payments are not configured or nobody is signed in', async () => {
    h.fb.WORKER_URL = ''
    await expect(startCheckout('p1')).rejects.toThrow('not available')
    h.fb.WORKER_URL = 'https://worker.example'; h.fb.auth.currentUser = null
    await expect(startCheckout('p1')).rejects.toThrow('not available')
  })
  it('startCheckout sends only the plan id with the signed-in token and returns the payment url', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ url: 'https://pay.example/x' }) }); vi.stubGlobal('fetch', f)
    expect(await startCheckout('p1')).toEqual({ url: 'https://pay.example/x' })
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://worker.example/billing/checkout')
    expect(init.method).toBe('POST'); expect(init.body).toBe('{"packageId":"p1"}')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok')
  })
  it('startCheckout shows the server\'s message, or a plain one when the answer is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'Plan is off' }) }))
    await expect(startCheckout('p1')).rejects.toThrow('Plan is off')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => { throw new Error('bad json') } }))
    await expect(startCheckout('p1')).rejects.toThrow('could not be opened')
  })
  it('listPlansFor keeps switched-on plans with jobs, ordered by sort then price, and cleans bad fields', async () => {
    h.getDocs.mockResolvedValue(snap([
      { id: 'a', data: { name: 'Big', role: 'worker', jobs: 50, priceCents: 4000, active: true, sort: 2 } },
      { id: 'b', data: { name: 'Off', role: 'worker', jobs: 10, priceCents: 100, active: false, sort: 0 } },
      { id: 'c', data: { name: 'Empty', role: 'worker', jobs: 0, priceCents: 100, active: true, sort: 0 } },
      { id: 'd', data: { name: 'Small', role: 'worker', jobs: 10, priceCents: 1000, active: true, sort: 1 } },
      { id: 'e', data: { name: 'Same sort, cheaper', role: 'weird', jobs: '5', priceCents: '500', active: true, sort: 2 } },
    ]))
    const rows = await listPlansFor('worker')
    expect(rows.map((r) => r.id)).toEqual(['d', 'e', 'a'])
    expect(rows[1]).toMatchObject({ role: 'worker', jobs: 5, priceCents: 500 })
  })
  it('listAllPlans shows every plan, grouped by role', async () => {
    h.getDocs.mockResolvedValue(snap([
      { id: 'w', data: { name: 'W', role: 'worker', jobs: 1, priceCents: 1, active: false, sort: 0 } },
      { id: 'c', data: { name: 'C', role: 'client', jobs: 1, priceCents: 1, active: true, sort: 0 } },
    ]))
    expect((await listAllPlans()).map((r) => r.id)).toEqual(['c', 'w'])
  })
  it('toInvoice and listMyInvoices read safe values and show the newest first', async () => {
    expect(toInvoice('i0', {})).toEqual({ id: 'i0', side: 'worker', packageName: '', jobs: 0, chargeCents: 0, status: 'pending', createdAt: 0, paidAt: 0 })
    h.getDocs.mockResolvedValue(snap([
      { id: 'old', data: { side: 'client', status: 'paid', createdAt: { toMillis: () => 100 }, paidAt: { toMillis: () => 150 } } },
      { id: 'new', data: { createdAt: { toMillis: () => 900 } } },
    ]))
    const rows = await listMyInvoices('u1')
    expect(rows.map((r) => r.id)).toEqual(['new', 'old'])
    expect(rows[1]).toMatchObject({ side: 'client', status: 'paid', paidAt: 150 })
  })
  it('dollars formats cents with two decimals', () => {
    expect(dollars(0)).toBe('$0.00'); expect(dollars(1999)).toBe('$19.99'); expect(dollars(5)).toBe('$0.05')
  })
})

describe('reviews', () => {
  const review = (id: string, rating: number) => ({ id, data: { rating, workerId: 'w1' } })
  it('averages the reviews, returns null with none, and keeps the answer in memory', async () => {
    h.getDocs.mockResolvedValue(snap([review('a', 5), review('b', 4)]))
    const r = await getWorkerReviews('w1')
    expect(r.average).toBe(4.5); expect(r.items.map((i) => i.id)).toEqual(['a', 'b'])
    await getWorkerReviews('w1')
    expect(h.getDocs).toHaveBeenCalledTimes(1)
    h.getDocs.mockResolvedValue(snap([]))
    expect((await getWorkerReviews('w2')).average).toBeNull()
  })
  it('createReview saves under requestId_workerId, refreshes that worker\'s cache and notifies the worker', async () => {
    h.getDocs.mockResolvedValue(snap([review('a', 5)]))
    await getWorkerReviews('w1')
    h.setDoc.mockResolvedValue(undefined); h.sendNotification.mockResolvedValue(undefined)
    await createReview({ requestId: 'r1', workerId: 'w1', clientId: 'c1', punctuality: 5, quality: 4, text: 'Good' })
    expect(h.setDoc).toHaveBeenCalledWith('reviews/r1_w1', { requestId: 'r1', workerId: 'w1', clientId: 'c1', punctuality: 5, quality: 4, rating: 5, text: 'Good', createdAt: 'TS' }) // overall = the two criteria averaged and rounded
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'w1', fromId: 'c1', type: 'reviewed', message: 'You got a new 5-star review.' }))
    expect(h.notifyEvent).toHaveBeenCalledWith('reviewed', 'r1', 'w1')
    await getWorkerReviews('w1')
    expect(h.getDocs).toHaveBeenCalledTimes(2) // the cached list was dropped
  })
  it('getWorkerReviews also averages the two criteria, counting only reviews that have them', async () => {
    h.getDocs.mockResolvedValue(snap([{ id: 'a', data: { rating: 5, punctuality: 5, quality: 4, text: '' } }, { id: 'b', data: { rating: 3, punctuality: 3, quality: 2, text: '' } }, { id: 'c', data: { rating: 5, text: '' } }]))
    const r = await getWorkerReviews('w9'); expect(r.punctuality).toBe(4); expect(r.quality).toBe(3); expect(r.average).toBeCloseTo(13 / 3)
    h.getDocs.mockResolvedValue(snap([{ id: 'c', data: { rating: 5, text: '' } }])); clearCache(); const old = await getWorkerReviews('w9'); expect(old.punctuality).toBeNull(); expect(old.quality).toBeNull()
  })
  it('getMyReview returns the review or null', async () => {
    h.getDoc.mockResolvedValueOnce({ exists: () => true, id: 'r1_w1', data: () => ({ rating: 5 }) })
    expect(await getMyReview('r1', 'w1')).toEqual({ rating: 5, id: 'r1_w1' })
    h.getDoc.mockResolvedValueOnce({ exists: () => false })
    expect(await getMyReview('r1', 'w1')).toBeNull()
  })
  it('getRatings reads each worker once and gives 0 for workers without reviews or when a read fails', async () => {
    h.getDocs.mockImplementation(async () => { throw new Error('x') })
    h.getDocs.mockResolvedValueOnce(snap([review('a', 4), review('b', 2)]))
    const out = await getRatings(['w1', 'w1', 'w9'])
    expect(Object.keys(out).sort()).toEqual(['w1', 'w9'])
    const counts = Object.values(out).map((v) => v.count).sort()
    expect(counts).toEqual([0, 2])
  })
})
