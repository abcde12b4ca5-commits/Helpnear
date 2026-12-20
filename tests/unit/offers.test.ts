// Price negotiation and the worker's rating of the client: the Firestore-facing helpers with Firebase mocked, and the plain-language labels.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ acceptRequest: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(), where: vi.fn(), orderBy: vi.fn(), sendNotification: vi.fn(), notifyEvent: vi.fn() }))
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, p: string) => p, collection: (_db: unknown, p: string) => p, getDoc: h.getDoc, getDocs: h.getDocs, setDoc: h.setDoc, updateDoc: h.updateDoc,
  query: (...a: unknown[]) => a, where: (...a: unknown[]) => { h.where(...a); return a }, orderBy: (...a: unknown[]) => { h.orderBy(...a); return a }, limit: (n: number) => n, serverTimestamp: () => 'TS',
}))
vi.mock('../../src/lib/notifications', () => ({ sendNotification: h.sendNotification }))
vi.mock('../../src/lib/push', () => ({ notifyEvent: h.notifyEvent }))
vi.mock('../../src/lib/requests', () => ({ acceptRequest: h.acceptRequest }))
vi.mock('../../src/lib/billing', () => ({ BillingPausedError: class BillingPausedError extends Error {} }))

import { approveOffer, counterOffer, declineOffer, getClientOffers, getOfferAvailability, getWorkerOffers, proposeOffer, withdrawOffer } from '../../src/lib/offers'
import { BillingPausedError } from '../../src/lib/billing'
import { MAX_OFFER_ROUNDS, canCounter, offerLabel } from '../../src/lib/offerRules'
import { createClientReview, getClientRating, getMyClientReview } from '../../src/lib/clientReviews'
import { clearCache } from '../../src/lib/cache'
import type { OfferDoc, RequestDoc } from '../../src/lib/types'

const ts = (ms: number) => ({ toMillis: () => ms })
const request = (o = {}) => ({ id: 'r1', clientId: 'c1', title: 'Fix sink', offerCents: 12000, ...o }) as unknown as RequestDoc
const offer = (o = {}) => ({ id: 'r1_w1', requestId: 'r1', workerId: 'w1', clientId: 'c1', workerName: 'Mike', title: 'Fix sink', priceCents: 15000, note: '', lastBy: 'worker', clientOk: false, round: 1, status: 'open', ...o }) as unknown as OfferDoc

beforeEach(() => { for (const f of Object.values(h)) f.mockReset(); clearCache(); h.getDoc.mockResolvedValue({ exists: () => false }); h.setDoc.mockResolvedValue(undefined); h.updateDoc.mockResolvedValue(undefined) })

describe('offerRules', () => {
  it('allows up to three prices, then only agree, confirm or decline', () => {
    expect(MAX_OFFER_ROUNDS).toBe(3)
    expect([1, 2, 3].map((round) => canCounter(offer({ round })))).toEqual([true, true, false])
    expect(canCounter(offer({ status: 'declined' }))).toBe(false)
  })
  it('says in plain words what is happening, to each side', () => {
    const cases: [Partial<OfferDoc>, 'worker' | 'client', RegExp][] = [
      [{}, 'client', /worker suggests another price/], [{}, 'worker', /Waiting for the client to answer your price/],
      [{ lastBy: 'client', clientOk: true }, 'worker', /client sent a price. Accept it to take the service/], [{ lastBy: 'client', clientOk: true }, 'client', /Waiting for the worker to answer your price/],
      [{ clientOk: true }, 'worker', /client agreed to your price. Confirm to take the service/], [{ clientOk: true }, 'client', /You agreed. Waiting for the worker to confirm/],
      [{ status: 'declined' }, 'worker', /client declined your price/], [{ status: 'declined' }, 'client', /You declined this price/],
      [{ status: 'withdrawn' }, 'worker', /You withdrew your price/], [{ status: 'withdrawn' }, 'client', /worker withdrew the price/], [{ status: 'agreed' }, 'client', /Deal made/],
    ]
    for (const [o, who, re] of cases) expect(offerLabel(offer(o), who)).toMatch(re)
  })
})

describe('proposeOffer', () => {
  it('saves the first price under requestId_workerId with round 1, takes no slot, and tells the client', async () => {
    await proposeOffer({ request: request(), workerId: 'w1', workerName: 'Mike', priceCents: 15000, note: 'Parts extra' })
    expect(h.setDoc).toHaveBeenCalledWith('offers/r1_w1', { requestId: 'r1', workerId: 'w1', clientId: 'c1', workerName: 'Mike', title: 'Fix sink', priceCents: 15000, note: 'Parts extra', lastBy: 'worker', clientOk: false, round: 1, status: 'open', createdAt: 'TS', updatedAt: 'TS' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'c1', fromId: 'w1', type: 'offer', requestId: 'r1', message: 'Mike suggests $150.00 instead of $120.00: Fix sink' })); expect(h.notifyEvent).toHaveBeenCalledWith('offer_from_worker', 'r1')
  })
  it('refuses a request without a posted price, the posted price itself, and a second offer', async () => {
    await expect(proposeOffer({ request: request({ offerCents: undefined }), workerId: 'w1', workerName: 'M', priceCents: 15000, note: '' })).rejects.toThrow(/no posted price/)
    await expect(proposeOffer({ request: request(), workerId: 'w1', workerName: 'M', priceCents: 12000, note: '' })).rejects.toThrow(/Accept request/)
    h.getDoc.mockResolvedValue({ exists: () => true }); await expect(proposeOffer({ request: request(), workerId: 'w1', workerName: 'M', priceCents: 15000, note: '' })).rejects.toThrow(/already sent a price/)
    expect(h.setDoc).not.toHaveBeenCalled()
  })
})

describe('answering a price', () => {
  it('the client\'s own price: client agrees to it, round +1, the worker is told', async () => {
    await counterOffer(offer(), 'client', 13000, 'Best I can do')
    expect(h.updateDoc).toHaveBeenCalledWith('offers/r1_w1', { priceCents: 13000, note: 'Best I can do', lastBy: 'client', clientOk: true, round: 2, updatedAt: 'TS' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'w1', fromId: 'c1', type: 'offer_reply', message: 'The client suggests $130.00: Fix sink' })); expect(h.notifyEvent).toHaveBeenCalledWith('offer_counter', 'r1', 'w1')
  })
  it('the worker\'s new price is not agreed by the client yet, and the client is told', async () => {
    await counterOffer(offer({ lastBy: 'client', clientOk: true, round: 2 }), 'worker', 14000, '')
    expect(h.updateDoc).toHaveBeenCalledWith('offers/r1_w1', { priceCents: 14000, note: '', lastBy: 'worker', clientOk: false, round: 3, updatedAt: 'TS' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'c1', fromId: 'w1', type: 'offer' })); expect(h.notifyEvent).toHaveBeenCalledWith('offer_from_worker', 'r1')
  })
  it('refuses a fourth price', async () => {
    await expect(counterOffer(offer({ round: 3 }), 'client', 13000, '')).rejects.toThrow(/No more price changes/); expect(h.updateDoc).not.toHaveBeenCalled()
  })
  it('decline and withdraw each write one small change; decline tells the worker, withdraw tells nobody', async () => {
    await declineOffer(offer()); expect(h.updateDoc).toHaveBeenLastCalledWith('offers/r1_w1', { status: 'declined', updatedAt: 'TS' }); expect(h.notifyEvent).toHaveBeenLastCalledWith('offer_declined', 'r1', 'w1')
    h.sendNotification.mockClear(); await withdrawOffer(offer()); expect(h.updateDoc).toHaveBeenLastCalledWith('offers/r1_w1', { status: 'withdrawn', updatedAt: 'TS' }); expect(h.sendNotification).not.toHaveBeenCalled()
  })
})

describe('the client agrees to the worker\'s price', () => {
  it('makes the deal at once: the service is the worker\'s, nothing else is written here', async () => {
    h.acceptRequest.mockResolvedValue(undefined); expect(await approveOffer(offer())).toBe('deal')
    expect(h.acceptRequest).toHaveBeenCalledWith({ requestId: 'r1', workerId: 'w1', workerName: 'Mike', note: '', via: 'offer', by: 'client' }); expect(h.updateDoc).not.toHaveBeenCalled()
  })
  it('falls back to "the client agrees, the worker confirms" when the one-step deal is refused by the rules', async () => {
    h.acceptRequest.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' })); expect(await approveOffer(offer())).toBe('waiting')
    expect(h.updateDoc).toHaveBeenCalledWith('offers/r1_w1', { clientOk: true, updatedAt: 'TS' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'w1', fromId: 'c1', type: 'offer_reply', message: 'The client agreed to $150.00. Confirm to take the service: Fix sink' })); expect(h.notifyEvent).toHaveBeenCalledWith('offer_agreed', 'r1', 'w1')
  })
  it('says so plainly when the fallback is refused too (the request was taken or closed)', async () => {
    h.acceptRequest.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' })); h.updateDoc.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    await expect(approveOffer(offer())).rejects.toThrow(/no longer open, or this price is no longer available/); expect(h.sendNotification).not.toHaveBeenCalled()
  })
  it('tells the client when the worker has used up their plan, without falling back', async () => {
    h.acceptRequest.mockRejectedValue(new BillingPausedError('worker')); await expect(approveOffer(offer())).rejects.toThrow(/cannot take more services right now/); expect(h.updateDoc).not.toHaveBeenCalled()
  })
  it('shows any other error as it is (the price is gone, or the request has all its workers)', async () => {
    h.acceptRequest.mockRejectedValue(new Error('Your request already has all the workers it needs.')); await expect(approveOffer(offer())).rejects.toThrow(/already has all the workers/); expect(h.updateDoc).not.toHaveBeenCalled()
  })
})

describe('is the request of a negotiation still open?', () => {
  const snapOf = (status: string, expiresInMs: number) => ({ data: () => ({ status, expiresAt: { toMillis: () => Date.now() + expiresInMs } }) })
  it('open and in the future: yes. Filled, closed, expired, missing or unreadable: no', async () => {
    const list = [offer({ requestId: 'a' }), offer({ requestId: 'b' }), offer({ requestId: 'c' }), offer({ requestId: 'd' }), offer({ requestId: 'e' })]
    h.getDoc.mockImplementation(async (p: string) => {
      if (p === 'requests/a') return snapOf('open', 60_000); if (p === 'requests/b') return snapOf('filled', 60_000); if (p === 'requests/c') return snapOf('open', -1000)
      if (p === 'requests/d') return { data: () => undefined }; throw Object.assign(new Error('denied'), { code: 'permission-denied' })
    })
    expect(await getOfferAvailability(list)).toEqual({ a: true, b: false, c: false, d: false, e: false })
  })
})

describe('listing negotiations', () => {
  const docs = (list: OfferDoc[]) => ({ docs: list.map((o) => ({ id: o.id, data: () => ({ ...o, id: undefined }) })) })
  it('the worker\'s open ones, newest first', async () => {
    h.getDocs.mockResolvedValue(docs([offer({ id: 'a', updatedAt: ts(1) }), offer({ id: 'b', updatedAt: ts(5) })])); expect((await getWorkerOffers('w1')).map((o) => o.id)).toEqual(['b', 'a'])
    expect(h.where).toHaveBeenCalledWith('workerId', '==', 'w1'); expect(h.where).toHaveBeenCalledWith('status', '==', 'open')
  })
  it('all the client\'s open ones across their requests', async () => {
    h.getDocs.mockResolvedValue(docs([offer({ id: 'a', updatedAt: ts(1) })])); expect(await getClientOffers('c1')).toHaveLength(1); expect(h.where).toHaveBeenCalledWith('clientId', '==', 'c1'); expect(h.where).toHaveBeenCalledWith('status', '==', 'open')
  })
})

describe('the worker rates the client', () => {
  it('saves one review per job under requestId_workerId, forgets the cached rating, and tells the client', async () => {
    h.getDocs.mockResolvedValue({ docs: [{ data: () => ({ clarity: 5 }) }] }); expect(await getClientRating('c1')).toEqual({ average: 5, count: 1 })
    await createClientReview({ requestId: 'r1', workerId: 'w1', clientId: 'c1', clarity: 3, text: 'ok' })
    expect(h.setDoc).toHaveBeenCalledWith('clientReviews/r1_w1', { requestId: 'r1', workerId: 'w1', clientId: 'c1', clarity: 3, text: 'ok', createdAt: 'TS' })
    expect(h.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ toId: 'c1', fromId: 'w1', type: 'client_reviewed', message: 'The worker rated how clear your request was: 3 of 5.' }))
    h.getDocs.mockResolvedValue({ docs: [{ data: () => ({ clarity: 5 }) }, { data: () => ({ clarity: 3 }) }] }); expect(await getClientRating('c1')).toEqual({ average: 4, count: 2 }) // the cached value was dropped
  })
  it('the rating is the average of the latest reviews, and zero for a new client; the cache keeps it for a while', async () => {
    h.getDocs.mockResolvedValue({ docs: [] }); expect(await getClientRating('c9')).toEqual({ average: 0, count: 0 }); await getClientRating('c9'); expect(h.getDocs).toHaveBeenCalledTimes(1)
    expect(h.where).toHaveBeenCalledWith('clientId', '==', 'c9')
  })
  it('getMyClientReview returns the review or null', async () => {
    h.getDoc.mockResolvedValueOnce({ exists: () => true, id: 'r1_w1', data: () => ({ clarity: 4 }) }); expect(await getMyClientReview('r1', 'w1')).toMatchObject({ id: 'r1_w1', clarity: 4 })
    h.getDoc.mockResolvedValueOnce({ exists: () => false }); expect(await getMyClientReview('r1', 'w1')).toBeNull()
  })
})
