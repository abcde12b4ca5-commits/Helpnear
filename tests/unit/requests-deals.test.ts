// How a worker takes a request (posted price, negotiated price, old quote flow) and how a cancel is judged (grace window), with Firestore replaced by an in-memory transaction.
// The real security rules for the same writes are tested in tests/rules.test.ts and tests/integration/data-layer.test.ts (they need the emulator).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ store: new Map<string, Record<string, unknown>>(), writes: [] as { op: string; path: string; data: Record<string, unknown> }[], config: {} as Record<string, unknown>, sendNotification: vi.fn(), notifyEvent: vi.fn(), denyOnce: false }))
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', async (orig) => ({
  ...(await orig<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, path: string) => ({ path }), serverTimestamp: () => 'TS',
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
    if (h.denyOnce) { h.denyOnce = false; throw Object.assign(new Error('denied'), { code: 'permission-denied' }) }
    const staged: typeof h.writes = []
    const tx = {
      get: async (ref: { path: string }) => { const d = h.store.get(ref.path); return { exists: () => d !== undefined, data: () => d } },
      set: (ref: { path: string }, data: Record<string, unknown>) => { staged.push({ op: 'set', path: ref.path, data }) },
      update: (ref: { path: string }, data: Record<string, unknown>) => { staged.push({ op: 'update', path: ref.path, data }) },
    }
    await fn(tx); h.writes.push(...staged)
  },
}))
vi.mock('../../src/lib/catalog', async (orig) => ({ ...(await orig<typeof import('../../src/lib/catalog')>()), getAppConfig: async () => ({ feesEnabled: false, clientCancelGraceMinutes: 30, ...h.config }) }))
vi.mock('../../src/lib/notifications', () => ({ sendNotification: h.sendNotification }))
vi.mock('../../src/lib/push', () => ({ notifyEvent: h.notifyEvent, notifyAdmin: vi.fn(), notifyNewRequest: vi.fn() }))

import { acceptRequest, cancelClaim } from '../../src/lib/requests'
import type { ClaimDoc } from '../../src/lib/types'

const ts = (ms: number) => ({ toMillis: () => ms })
const open = (o = {}) => ({ clientId: 'c1', categoryId: 'cleaning', categoryName: 'Cleaning', title: 'Deep clean', status: 'open', claimsCount: 0, workersNeeded: 1, offerCents: 12000, expiresAt: ts(Date.now() + 3_600_000), ...o })
const writeTo = (path: string, op = 'set') => h.writes.find((w) => w.path === path && w.op === op)?.data
const accept = (over: Record<string, unknown> = {}) => acceptRequest({ requestId: 'r1', workerId: 'w1', workerName: 'Sam', note: '', ...over } as Parameters<typeof acceptRequest>[0])

beforeEach(() => { h.store.clear(); h.writes.length = 0; h.config = {}; h.denyOnce = false; h.sendNotification.mockReset(); h.notifyEvent.mockReset(); h.store.set('requests/r1', open()) })

describe('accepting at the posted price', () => {
  it('makes the deal at once at the client\'s price, takes the slot, and tells the client the price is agreed', async () => {
    await accept({ via: 'posted', note: 'Gate code needed' })
    expect(writeTo('requests/r1/claims/w1')).toMatchObject({ status: 'accepted', clientAgreed: true, agreedAt: 'TS', quotedCents: 12000, note: 'Gate code needed', clientId: 'c1', workerName: 'Sam' })
    expect(writeTo('requests/r1', 'update')).toEqual({ claimsCount: 1, status: 'filled' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'c1', fromId: 'w1', type: 'claim', message: 'Sam accepted your request and the price is agreed: Deep clean' })); expect(h.notifyEvent).toHaveBeenCalledWith('accepted', 'r1')
  })
  it('ignores any price the caller sends: it is always the posted one', async () => {
    await accept({ via: 'posted', quotedCents: 99999 }); expect(writeTo('requests/r1/claims/w1')).toMatchObject({ quotedCents: 12000 })
  })
  it('keeps the request open while workers are still needed', async () => {
    h.store.set('requests/r1', open({ workersNeeded: 3, claimsCount: 1 })); await accept({ via: 'posted' }); expect(writeTo('requests/r1', 'update')).toEqual({ claimsCount: 2, status: 'open' })
  })
  it('says another worker took it when the request is full, filled or gone, and does not write', async () => {
    h.store.set('requests/r1', open({ claimsCount: 1 })); await expect(accept({ via: 'posted' })).rejects.toThrow(/Another worker already took this request: it already has all the workers it needs/)
    h.store.set('requests/r1', open({ status: 'filled', claimsCount: 1 })); await expect(accept({ via: 'posted' })).rejects.toThrow(/already took/)
    h.store.set('requests/r1', open({ status: 'closed' })); await expect(accept({ via: 'posted' })).rejects.toThrow(/no longer open/)
    h.store.set('requests/r1', open({ expiresAt: ts(Date.now() - 1) })); await expect(accept({ via: 'posted' })).rejects.toThrow(/no longer open/)
    h.store.delete('requests/r1'); await expect(accept({ via: 'posted' })).rejects.toThrow(/no longer exists/); expect(h.writes).toEqual([])
  })
  it('refuses a second accept by the same worker, and a request with no posted price', async () => {
    h.store.set('requests/r1/claims/w1', { status: 'accepted' }); await expect(accept({ via: 'posted' })).rejects.toThrow(/already responded/)
    h.store.delete('requests/r1/claims/w1'); h.store.set('requests/r1', open({ offerCents: undefined })); await expect(accept({ via: 'posted' })).rejects.toThrow(/no posted price/)
  })
  it('shows a permission error as it is when the commission setting did not change in the meantime', async () => {
    h.denyOnce = true; await expect(accept({ via: 'posted' })).rejects.toMatchObject({ code: 'permission-denied' }) // same setting before and after: the error is shown as it is
  })
})

describe('accepting after a negotiation', () => {
  it('needs the client to be fine with the price, then uses that price and closes the offer in the same transaction', async () => {
    h.store.set('offers/r1_w1', { status: 'open', clientOk: false, priceCents: 15000, note: 'Parts extra' }); await expect(accept({ via: 'offer' })).rejects.toThrow(/has not agreed/)
    h.store.set('offers/r1_w1', { status: 'open', clientOk: true, priceCents: 15000, note: 'Parts extra' }); await accept({ via: 'offer' })
    expect(writeTo('requests/r1/claims/w1')).toMatchObject({ clientAgreed: true, agreedAt: 'TS', quotedCents: 15000, note: 'Parts extra' }); expect(writeTo('offers/r1_w1', 'update')).toEqual({ status: 'agreed', updatedAt: 'TS' })
  })
  it('refuses when there is no offer, it is closed, or the request is already full', async () => {
    await expect(accept({ via: 'offer' })).rejects.toThrow(/has not agreed/)
    h.store.set('offers/r1_w1', { status: 'declined', clientOk: true, priceCents: 15000, note: '' }); await expect(accept({ via: 'offer' })).rejects.toThrow(/has not agreed/)
    h.store.set('offers/r1_w1', { status: 'open', clientOk: true, priceCents: 15000, note: '' }); h.store.set('requests/r1', open({ claimsCount: 1 })); await expect(accept({ via: 'offer' })).rejects.toThrow(/already took/); expect(h.writes).toEqual([])
  })
  it('keeps the note of the offer as it is, even when it is empty', async () => {
    h.store.set('offers/r1_w1', { status: 'open', clientOk: true, priceCents: 15000, note: '' }); await accept({ via: 'offer' }); expect(writeTo('requests/r1/claims/w1')).toMatchObject({ note: '' })
  })
})

describe('the client agrees to the worker\'s price (the deal is made by the client)', () => {
  const offerDoc = (o = {}) => ({ status: 'open', lastBy: 'worker', clientOk: false, priceCents: 15000, note: 'Parts extra', workerName: 'Sam', ...o })
  const agree = () => acceptRequest({ requestId: 'r1', workerId: 'w1', workerName: 'Sam', note: '', via: 'offer', by: 'client' })
  it('creates the claim at the worker\'s price with the deal made, names the worker on the request, closes the offer, and tells the worker', async () => {
    h.store.set('offers/r1_w1', offerDoc()); await agree()
    expect(writeTo('requests/r1/claims/w1')).toMatchObject({ clientAgreed: true, agreedAt: 'TS', quotedCents: 15000, note: 'Parts extra', workerName: 'Sam', clientId: 'c1', status: 'accepted' })
    expect(writeTo('requests/r1', 'update')).toEqual({ claimsCount: 1, status: 'filled', lastWorkerId: 'w1' }); expect(writeTo('offers/r1_w1', 'update')).toEqual({ status: 'agreed', updatedAt: 'TS' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'w1', fromId: 'c1', type: 'offer_reply', message: 'The client agreed to $150.00. The service is yours: Deep clean' })); expect(h.notifyEvent).toHaveBeenCalledWith('offer_agreed', 'r1', 'w1')
    expect(h.sendNotification).toHaveBeenCalledTimes(1) // only the worker is told: the client did it themselves
  })
  it('works with the price the client had already agreed to before (the two-step fallback state)', async () => {
    h.store.set('offers/r1_w1', offerDoc({ clientOk: true })); await agree(); expect(writeTo('requests/r1/claims/w1')).toMatchObject({ quotedCents: 15000 })
  })
  it('refuses a price the client sent themselves, a closed offer, or none', async () => {
    await expect(agree()).rejects.toThrow(/no longer available/)
    h.store.set('offers/r1_w1', offerDoc({ lastBy: 'client' })); await expect(agree()).rejects.toThrow(/no longer available/)
    h.store.set('offers/r1_w1', offerDoc({ status: 'withdrawn' })); await expect(agree()).rejects.toThrow(/no longer available/); expect(h.writes).toEqual([])
  })
  it('tells the client when their request already has all its workers', async () => {
    h.store.set('offers/r1_w1', offerDoc()); h.store.set('requests/r1', open({ claimsCount: 1 })); await expect(agree()).rejects.toThrow(/Your request already has all the workers it needs/); expect(h.writes).toEqual([])
  })
  it('keeps the request open while more workers are needed', async () => {
    h.store.set('offers/r1_w1', offerDoc()); h.store.set('requests/r1', open({ workersNeeded: 2 })); await agree(); expect(writeTo('requests/r1', 'update')).toEqual({ claimsCount: 1, status: 'open', lastWorkerId: 'w1' })
  })
})

describe('accepting the old way (a quote the client still has to agree)', () => {
  it('keeps the price the worker typed and waits for the client: no agreedAt', async () => {
    await accept({ quotedCents: 13000, note: 'Includes parts' })
    const c = writeTo('requests/r1/claims/w1')!; expect(c).toMatchObject({ clientAgreed: false, quotedCents: 13000, note: 'Includes parts' }); expect(c).not.toHaveProperty('agreedAt')
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ message: 'Sam accepted your request: Deep clean' }))
  })
})

describe('cancelling and the grace window', () => {
  const claim = (over = {}) => ({ workerId: 'w1', requestId: 'r1', clientId: 'c1', title: 'Deep clean', status: 'accepted', clientAgreed: true, ...over })
  const cancel = (c: Record<string, unknown>, by: 'worker' | 'client', noShow = false) => { h.store.set('requests/r1/claims/w1', c); h.store.set('requests/r1', open({ status: 'filled', claimsCount: 1 })); return cancelClaim(c as unknown as ClaimDoc, by, 'Plans changed', noShow) }
  const late = () => writeTo('requests/r1/claims/w1', 'update')?.cancelWasLate

  it('the client cancelling inside the window is not late', async () => { await cancel(claim({ agreedAt: ts(Date.now() - 5 * 60_000) }), 'client'); expect(late()).toBe(false); expect(writeTo('requests/r1', 'update')).toMatchObject({ claimsCount: 0, status: 'open', lastWorkerId: 'w1' }) })
  it('after the window it is late', async () => { await cancel(claim({ agreedAt: ts(Date.now() - 31 * 60_000) }), 'client'); expect(late()).toBe(true) })
  it('the worker has no window', async () => { await cancel(claim({ agreedAt: ts(Date.now() - 1 * 60_000) }), 'worker'); expect(late()).toBe(true) })
  it('an old-style agreement (no agreedAt) has no window', async () => { await cancel(claim(), 'client'); expect(late()).toBe(true) })
  it('a job the client never agreed to is never late', async () => { await cancel(claim({ clientAgreed: false }), 'client'); expect(late()).toBe(false) })
  it('the window comes from Admin > Settings, and 0 turns it off', async () => {
    h.config = { clientCancelGraceMinutes: 120 }; await cancel(claim({ agreedAt: ts(Date.now() - 90 * 60_000) }), 'client'); expect(late()).toBe(false); h.writes.length = 0
    h.config = { clientCancelGraceMinutes: 0 }; await cancel(claim({ agreedAt: ts(Date.now() - 1000) }), 'client'); expect(late()).toBe(true)
  })
  it('a no-show report is never a late cancel', async () => { await cancel(claim({ agreedAt: ts(Date.now() - 99 * 60_000) }), 'client', true); expect(writeTo('requests/r1/claims/w1', 'update')).toMatchObject({ cancelWasLate: false, noShow: true }) })
  it('at the very edge of the window, when the browser and server clocks disagree, it retries once with the other answer', async () => {
    h.denyOnce = true; await cancel(claim({ agreedAt: ts(Date.now() - 29 * 60_000 - 59_500) }), 'client'); expect(late()).toBe(true) // the first try (not late) was refused, the second (late) was accepted
  })
  it('does not retry for a worker or for an old-style agreement: the error is shown', async () => {
    h.denyOnce = true; await expect(cancel(claim({ agreedAt: ts(Date.now()) }), 'worker')).rejects.toMatchObject({ code: 'permission-denied' })
    h.denyOnce = true; await expect(cancel(claim(), 'client')).rejects.toMatchObject({ code: 'permission-denied' })
  })
  it('refuses a job that is not accepted any more', async () => { await expect(cancel(claim({ status: 'done' }), 'client')).rejects.toThrow(/can no longer be cancelled/) })
})
