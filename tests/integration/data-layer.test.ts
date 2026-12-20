// INTEGRATION: the site's real data layer (src/lib/requests.ts, notifications.ts, ...) against the real security rules,
// running on the Firestore EMULATOR with a throw-away project ("demo-helpnear"). No production data is ever touched.
// Run:  npm run test:rules   (starts the emulator, needs Java)
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { Timestamp, doc, getDoc, setDoc, waitForPendingWrites, type Firestore } from 'firebase/firestore'

// The data layer imports `db` from ./firebase. Point it at whichever signed-in user the test is acting as.
const state = vi.hoisted(() => ({ db: null as unknown }))
// Keep this list in step with the exports of src/lib/firebase.ts (tests/unit/repo-hygiene.test.ts fails when one is missing).
vi.mock('../../src/lib/firebase', () => ({ get db() { return state.db }, auth: { currentUser: null }, app: {}, WORKER_URL: '', API_URL: '', ensureAppCheck: () => {} }))

import { clearCache } from '../../src/lib/cache'
import { cellsCovering, encodeGeohash, matchKeysFor } from '../../src/lib/geo'
import {
  acceptRequest, agreeClaim, cancelClaim, cancelRequest, confirmDone, createRequests, declineRequest, getClientStats, getDeclined, getLocation,
  getMyRequests, getPostCooldownSeconds, getRequestClaims, getWorkerClaims, getWorkerStats, loadFeed, markDone, newFeedState, openDispute, reopenClaim,
  type NewRequestInput,
} from '../../src/lib/requests'
import { listNotifications } from '../../src/lib/notifications'
import { approveOffer, counterOffer, declineOffer, getClientOffers, getOfferAvailability, getWorkerOffers, proposeOffer, withdrawOffer } from '../../src/lib/offers'
import { createReview, getMyReview } from '../../src/lib/reviews'
import { createClientReview, getClientRating, getMyClientReview } from '../../src/lib/clientReviews'
import type { ClaimDoc, RequestDoc, WorkerDoc } from '../../src/lib/types'

let env: RulesTestEnvironment
const dbs: Firestore[] = []
const as = (uid: string, verified = true) => { state.db = env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: verified }).firestore(); dbs.push(state.db as Firestore) }
// The app sends in-app notifications in the background (it does not make the button wait), so a test that reads them must first wait for those writes to land.
const settle = () => Promise.all(dbs.map((d) => waitForPendingWrites(d)))
const raw = async <T>(path: string) => { let d: T | undefined; await env.withSecurityRulesDisabled(async (c) => { d = (await getDoc(doc(c.firestore(), path))).data() as T }); return d }

const PHOTO = 'data:image/jpeg;base64,AAAA'
// Houston, TX
const LAT = 29.7604, LNG = -95.3698
const CELL = encodeGeohash(LAT, LNG)
const worker = (cats: string[], over: Partial<WorkerDoc> = {}) => ({
  displayName: 'Worker', bio: '', categories: cats, baseZip: '77002', city: 'Houston', state: 'TX', lat: LAT, lng: LNG, radiusMiles: 25, workMode: 'radius', cities: [], areas: [],
  matchKeys: matchKeysFor(cats, cellsCovering(LAT, LNG, 25)), confirmedCategories: cats, licenseNote: '', insuranceNote: '',
  ratingCount: 0, ratingAverage: 0, isListed: true, createdAt: Timestamp.now(), ...over,
})
const workerDoc = (cats: string[], over: Partial<WorkerDoc> = {}) => worker(cats, over) as unknown as WorkerDoc

const input = (over: Partial<NewRequestInput> = {}, workersNeeded = 2): NewRequestInput => ({
  clientId: 'client1', zip: '77002', city: 'Houston', state: 'TX', lat: LAT, lng: LNG, cell: CELL, area: '', urgency: 'asap',
  scheduledAt: new Date(Date.now() + 48 * 3600_000),
  location: { addressDetails: '12 Oak Street, apartment 4', landmark: 'Blue gate next to the pharmacy', pinLat: LAT, pinLng: LNG },
  positions: [{ categoryId: 'cleaning', categoryName: 'Cleaning', workersNeeded, title: 'Deep clean', description: 'Two bedroom apartment deep clean: kitchen, bathroom and all the floors', images: [PHOTO], offerCents: 12000 }],
  ...over,
})

async function seed() {
  clearCache() // the app caches config/categories for 10 minutes
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore()
    await setDoc(doc(db, 'legal/terms'), { version: 'v1' })
    await setDoc(doc(db, 'config/app'), { signupOpen: true, maxWorkersPerRequest: 5, requestExpiryHours: 72, disputeAfterReopens: 2 })
    await setDoc(doc(db, 'categories/cleaning'), { enabled: true, disabledStates: ['NY'] })
    await setDoc(doc(db, 'categories/painting'), { enabled: true, disabledStates: [] })
    for (const c1 of ['client1', 'client2']) await setDoc(doc(db, `users/${c1}`), { role: 'client', status: 'active', displayName: c1 })
    await setDoc(doc(db, 'users/badclient'), { role: 'client', status: 'suspended' })
    for (const w of ['w1', 'w2', 'w3']) { await setDoc(doc(db, `users/${w}`), { role: 'worker', status: 'active', displayName: w }); await setDoc(doc(db, `workers/${w}`), worker(['cleaning'])) }
    await setDoc(doc(db, 'users/wpaint'), { role: 'worker', status: 'active' }); await setDoc(doc(db, 'workers/wpaint'), worker(['painting']))
    await setDoc(doc(db, 'users/wfar'), { role: 'worker', status: 'active' }); await setDoc(doc(db, 'workers/wfar'), worker(['cleaning'], { matchKeys: ['cleaning|zzzz'], lat: 47.6, lng: -122.3 }))
  })
}

beforeAll(async () => { env = await initializeTestEnvironment({ projectId: 'demo-helpnear', firestore: { rules: readFileSync('firebase/firestore.rules', 'utf8') } }) })
afterAll(async () => { await env.cleanup() })
beforeEach(seed)

const accept = (w: string, requestId: string, quotedCents = 12000, note = 'Two hours of work') => { as(w); return acceptRequest({ requestId, workerId: w, workerName: w, quotedCents, note }) }
const claimOf = async (requestId: string, w: string) => (await raw<ClaimDoc>(`requests/${requestId}/claims/${w}`))!

describe('posting a request (createRequests)', () => {
  it('writes the request, the private exact location and the cooldown record, with the right matchKey', async () => {
    as('client1')
    const [id] = await createRequests(input())
    const req = await raw<Record<string, unknown>>(`requests/${id}`)
    expect(req).toMatchObject({ clientId: 'client1', status: 'open', claimsCount: 0, workersNeeded: 2, matchKey: `cleaning|${CELL}`, promoted: false, groupSize: 1 })
    // The exact address lives in a private document (the old private/contact phone document no longer exists).
    expect(await raw(`requests/${id}/private/location`)).toMatchObject({ addressDetails: '12 Oak Street, apartment 4', landmark: 'Blue gate next to the pharmacy', pinLat: LAT, pinLng: LNG })
    expect(await raw(`requests/${id}/private/contact`)).toBeUndefined()
    expect(await raw('rate/client1')).toMatchObject({ groupId: id.split('-')[0] })
  })

  it('posts several positions as one group, ids groupId-0..n', async () => {
    as('client1')
    const ids = await createRequests(input({ positions: [
      { categoryId: 'cleaning', categoryName: 'Cleaning', workersNeeded: 1, title: 'Clean kitchen', description: 'Kitchen deep clean please, including the oven and the fridge', images: [PHOTO], offerCents: 9000 },
      { categoryId: 'painting', categoryName: 'Painting', workersNeeded: 2, title: 'Paint bedroom', description: 'Paint two bedroom walls, white, with a ladder and two coats', images: [PHOTO], offerCents: 20000 },
    ] }))
    expect(ids).toHaveLength(2)
    expect(ids.map((i) => i.split('-')[1])).toEqual(['0', '1'])
    expect(new Set(ids.map((i) => i.split('-')[0])).size).toBe(1)
    expect((await raw<{ groupSize: number }>(`requests/${ids[1]}`))?.groupSize).toBe(2)
  })

  it('enforces the 60-second cooldown and reports the wait time', async () => {
    as('client1')
    expect(await getPostCooldownSeconds('client1')).toBe(0)
    await createRequests(input())
    const wait = await getPostCooldownSeconds('client1')
    expect(wait).toBeGreaterThan(50); expect(wait).toBeLessThanOrEqual(60)
    await expect(createRequests(input())).rejects.toThrow()
  })

  it('rejects suspended users, workers, and a service switched off in that state', async () => {
    as('badclient'); await expect(createRequests(input({ clientId: 'badclient' }))).rejects.toThrow()
    as('w1'); await expect(createRequests(input({ clientId: 'w1' }))).rejects.toThrow()
    as('client2'); await expect(createRequests(input({ clientId: 'client2', state: 'NY' }))).rejects.toThrow() // cleaning is off in NY
  })

  it('rejects a post made in someone else\'s name', async () => {
    as('client2'); await expect(createRequests(input({ clientId: 'client1' }))).rejects.toThrow()
  })

  it('rejects a worker count above the admin limit, and a bad ZIP', async () => {
    as('client1'); await expect(createRequests(input({}, 6))).rejects.toThrow()
    await seed(); as('client1'); await expect(createRequests(input({ zip: '77' }))).rejects.toThrow()
  })

  it('lists my own requests, newest first', async () => {
    as('client1'); await createRequests(input())
    const page = await getMyRequests('client1', null)
    expect(page.items).toHaveLength(1)
    expect(page.done).toBe(true)
    as('client2'); expect((await getMyRequests('client2', null)).items).toHaveLength(0)
  })
})

describe('the worker feed (matching)', () => {
  it('shows a matching open request to a worker whose service and area cover it', async () => {
    as('client1'); const [id] = await createRequests(input())
    as('w1'); const w = workerDoc(['cleaning'])
    const feed = await loadFeed(w, newFeedState(w))
    expect(feed.items.map((r) => r.id)).toContain(id)
  })

  it('does not show it for the wrong service', async () => {
    as('client1'); await createRequests(input())
    as('wpaint'); const w = workerDoc(['painting'])
    expect((await loadFeed(w, newFeedState(w))).items).toHaveLength(0)
  })

  it('does not show a request that is outside the worker\'s exact radius (cell filter is only coarse)', async () => {
    as('client1'); await createRequests(input({ lat: LAT + 0.45, lng: LNG })) // about 31 miles north but the cell can still be inside a 25 mile circle
    as('w1')
    const w = workerDoc(['cleaning'], { radiusMiles: 10, matchKeys: matchKeysFor(['cleaning'], cellsCovering(LAT, LNG, 25)) })
    expect((await loadFeed(w, newFeedState(w))).items).toHaveLength(0)
  })

  it('hides filled requests', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('w2'); const w = workerDoc(['cleaning'])
    expect((await loadFeed(w, newFeedState(w))).items).toHaveLength(0)
  })

  it('lets a worker decline (hide) a request, persisted per worker', async () => {
    as('w1')
    expect(await getDeclined('w1')).toEqual([])
    expect(await declineRequest('w1', [], 'abc')).toEqual(['abc'])
    expect(await getDeclined('w1')).toEqual(['abc'])
    as('w2'); expect(await getDeclined('w2')).toEqual([])
  })

  it('a worker cannot read the feed of a client-only account (clients have no worker profile)', async () => {
    as('client1'); await createRequests(input())
    as('client2'); const w = workerDoc(['cleaning'])
    await expect(loadFeed(w, newFeedState(w))).rejects.toThrow()
  })
})

describe('full job lifecycle (accept, agree, done, confirm)', () => {
  it('goes all the way and counts in earnings, with notifications to the other side each step', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))

    await accept('w1', id, 15000)
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'filled', claimsCount: 1 })
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'accepted', clientAgreed: false, quotedCents: 15000, clientId: 'client1', title: 'Deep clean' })

    as('client1'); const [c1] = await getRequestClaims(id)
    await agreeClaim(c1)
    expect((await claimOf(id, 'w1')).clientAgreed).toBe(true)

    as('w1'); await markDone(await claimOf(id, 'w1'), 14500)
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'done', finalCents: 14500 })

    as('client1'); await confirmDone(await claimOf(id, 'w1'))
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'confirmed', finalCents: 14500 })

    as('w1'); expect(await getWorkerStats('w1')).toMatchObject({ completed: 1, totalCents: 14500, active: 0, waitingConfirmation: 0, accepted: 1 })
    as('client1'); expect(await getClientStats('client1')).toMatchObject({ completed: 1, totalCents: 14500, requests: 1 })

    await settle()
    as('client1'); const toClient = await listNotifications('client1')
    expect(toClient.map((n) => n.type)).toEqual(expect.arrayContaining(['claim', 'done']))
    as('w1'); const toWorker = await listNotifications('w1')
    expect(toWorker.map((n) => n.type)).toEqual(expect.arrayContaining(['agreed', 'confirmed']))
  })

  it('lists a worker\'s jobs by status', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2))
    await accept('w1', id)
    as('w1')
    expect((await getWorkerClaims('w1', 'accepted', null)).items).toHaveLength(1)
    expect((await getWorkerClaims('w1', 'confirmed', null)).items).toHaveLength(0)
    expect((await getWorkerClaims('w1', null, null)).items).toHaveLength(1)
  })

  it('the worker cannot mark done before the client agreed', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id); as('w1')
    await expect(markDone(await claimOf(id, 'w1'), 12000)).rejects.toThrow()
  })

  it('a client cannot confirm a job that is not done, and a stranger cannot confirm anything', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client1'); await expect(confirmDone(await claimOf(id, 'w1'))).rejects.toThrow()
    as('client1'); await agreeClaim(await claimOf(id, 'w1'))
    as('w1'); await markDone(await claimOf(id, 'w1'), 12000)
    as('client2'); await expect(confirmDone(await claimOf(id, 'w1'))).rejects.toThrow()
  })

  it('only the request owner can agree to a price', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client2'); await expect(agreeClaim(await claimOf(id, 'w1'))).rejects.toThrow()
    as('w1'); await expect(agreeClaim(await claimOf(id, 'w1'))).rejects.toThrow()
  })
})

describe('accepting rules (as seen through the app code)', () => {
  it('stops at the number of workers the client asked for, and refuses a second accept by the same worker', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2))
    await accept('w1', id); await accept('w2', id)
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'filled', claimsCount: 2 })
    await expect(accept('w3', id)).rejects.toThrow(/already has all the workers|no longer open/)
    await expect(accept('w1', id)).rejects.toThrow()
  })

  it('refuses the wrong service, a worker from far away, and a client', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2))
    await expect(accept('wpaint', id)).rejects.toThrow()
    await expect(accept('wfar', id)).rejects.toThrow()
    await expect(accept('client2', id)).rejects.toThrow()
  })

  it('refuses a missing request with a readable message', async () => {
    await expect(accept('w1', 'doesNotExist123456789-0')).rejects.toThrow()
  })

  it('hides the exact address until the client agrees to the worker', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2))
    as('w1'); await expect(getLocation(id)).rejects.toThrow()
    await accept('w1', id)
    as('w1'); await expect(getLocation(id)).rejects.toThrow() // accepted, not agreed yet
    as('client1'); await agreeClaim(await claimOf(id, 'w1'))
    as('w1'); expect((await getLocation(id)).landmark).toBe('Blue gate next to the pharmacy')
    as('w2'); await expect(getLocation(id)).rejects.toThrow()
    as('client1'); expect((await getLocation(id)).addressDetails).toContain('Oak Street')
  })
})

describe('cancelling and fair use', () => {
  it('a worker cancelling before agreement frees the slot and is not a "late" cancel', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('w1'); await cancelClaim(await claimOf(id, 'w1'), 'worker', 'Plans changed')
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'open', claimsCount: 0 })
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'cancelled', cancelledBy: 'worker', cancelWasLate: false })
    as('w1'); await expect(getLocation(id)).rejects.toThrow() // address hidden again
  })

  it('cancelling AFTER the client agreed is marked late (the scheduled worker turns it into a strike)', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client1'); await agreeClaim(await claimOf(id, 'w1'))
    as('w1'); await cancelClaim(await claimOf(id, 'w1'), 'worker', 'Sorry')
    expect((await claimOf(id, 'w1')).cancelWasLate).toBe(true)
  })

  it('after a cancel, another worker can take the freed slot', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client1'); await cancelClaim(await claimOf(id, 'w1'), 'client', 'Changed my mind')
    await accept('w2', id)
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'filled', claimsCount: 1 })
  })

  it('a done or confirmed job can no longer be cancelled', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client1'); await agreeClaim(await claimOf(id, 'w1'))
    as('w1'); await markDone(await claimOf(id, 'w1'), 12000)
    as('client1'); await expect(cancelClaim(await claimOf(id, 'w1'), 'client', 'nope')).rejects.toThrow(/can no longer be cancelled/)
  })

  it('cancelling a whole request releases every accepted worker and closes it', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2))
    await accept('w1', id); await accept('w2', id)
    as('client1'); await cancelRequest(id, await getRequestClaims(id), 'No longer needed')
    expect((await claimOf(id, 'w1')).status).toBe('cancelled')
    expect((await claimOf(id, 'w2')).status).toBe('cancelled')
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'closed', claimsCount: 0 })
  })

  it('"not done yet" sends the job back; the 2nd time it becomes a dispute for an admin', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client1'); await agreeClaim(await claimOf(id, 'w1'))
    as('w1'); await markDone(await claimOf(id, 'w1'), 12000)
    as('client1'); expect(await reopenClaim(await claimOf(id, 'w1'))).toBe('reopened')
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'accepted', reopenCount: 1 })
    as('w1'); await markDone(await claimOf(id, 'w1'), 12000)
    as('client1'); expect(await reopenClaim(await claimOf(id, 'w1'))).toBe('disputed')
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'disputed', reopenCount: 2 })
  })

  it('either side can ask an admin to review a job in disagreement', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await accept('w1', id)
    as('client1'); await agreeClaim(await claimOf(id, 'w1'))
    as('w1'); await markDone(await claimOf(id, 'w1'), 12000)
    as('w1'); await openDispute(await claimOf(id, 'w1'), 'worker', 'Client will not confirm')
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'disputed', disputeBy: 'worker' })
  })
})

describe('privacy between users', () => {
  it('one client cannot read another client\'s requests or contact', async () => {
    as('client1'); const [id] = await createRequests(input())
    as('client2')
    await expect(getLocation(id)).rejects.toThrow()
    expect((await getMyRequests('client2', null)).items).toHaveLength(0)
    await expect(getMyRequests('client1', null)).rejects.toThrow() // asking for client1's list while signed in as client2
  })

  it('a worker cannot see another worker\'s dashboard numbers', async () => {
    as('w2'); await expect(getWorkerClaims('w1', null, null)).rejects.toThrow()
  })
})

// ---------------------------------------------------------------- posted price, negotiation, grace window, ratings (docs/offers-and-ratings.md)
const acceptPosted = (w: string, requestId: string, note = '') => { as(w); return acceptRequest({ requestId, workerId: w, workerName: w, note, via: 'posted' }) }
const requestOf = async (id: string) => ({ ...(await raw<RequestDoc>(`requests/${id}`))!, id })

describe('accepting at the posted price', () => {
  it('makes the deal at once: price agreed, address shared, the client told', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1))
    await acceptPosted('w1', id, 'Gate code needed')
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'filled', claimsCount: 1 })
    const c = await claimOf(id, 'w1')
    expect(c).toMatchObject({ status: 'accepted', clientAgreed: true, quotedCents: 12000, note: 'Gate code needed' }); expect(c.agreedAt).toBeDefined()
    as('w1'); expect(await getLocation(id)).toMatchObject({ addressDetails: '12 Oak Street, apartment 4' })
    await settle(); as('client1'); expect((await listNotifications('client1')).some((n) => n.type === 'claim' && /price is agreed/.test(n.message))).toBe(true)
  })

  it('takes exactly the number of workers the client asked for: the next worker is told someone else took it', async () => {
    as('client1'); const [one] = await createRequests(input({}, 1))
    await acceptPosted('w1', one)
    await expect(acceptPosted('w2', one)).rejects.toThrow(/already took|no longer open/)
    await seed(); as('client1'); const [two] = await createRequests(input({}, 2))
    await acceptPosted('w1', two); await acceptPosted('w2', two)
    await expect(acceptPosted('w3', two)).rejects.toThrow(/already took|no longer open/)
  })

  it('a worker cannot accept the same request twice', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2))
    await acceptPosted('w1', id); await expect(acceptPosted('w1', id)).rejects.toThrow(/already responded/)
  })
})

describe('price negotiation', () => {
  it('does not take a slot; when the client agrees to the price the deal is made at once, at that price', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 15000, note: 'Parts extra' })
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'open', claimsCount: 0 })
    expect(await getWorkerOffers('w1')).toHaveLength(1)
    await expect(acceptRequest({ requestId: id, workerId: 'w1', workerName: 'w1', note: '', via: 'offer' })).rejects.toThrow(/not agreed/) // the worker cannot take it before the client agrees
    as('client1'); const [o] = await getClientOffers('client1')
    expect(o).toMatchObject({ workerId: 'w1', priceCents: 15000, lastBy: 'worker', clientOk: false, round: 1 })
    expect(await approveOffer(o)).toBe('deal')
    expect(await claimOf(id, 'w1')).toMatchObject({ clientAgreed: true, quotedCents: 15000, note: 'Parts extra', status: 'accepted' }); expect((await claimOf(id, 'w1')).agreedAt).toBeDefined()
    expect(await raw(`offers/${id}_w1`)).toMatchObject({ status: 'agreed' }); expect(await raw(`requests/${id}`)).toMatchObject({ status: 'filled', claimsCount: 1 })
    as('w1'); expect(await getWorkerOffers('w1')).toHaveLength(0); expect(await getLocation(id)).toMatchObject({ addressDetails: '12 Oak Street, apartment 4' }) // the address is shared
    await settle(); expect((await listNotifications('w1')).some((n) => n.type === 'offer_reply' && /service is yours/.test(n.message))).toBe(true)
  })

  it('a price from the client: the worker accepts it and the deal is at the client\'s price', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 16000, note: '' })
    as('client1'); const [o] = await getClientOffers('client1'); await counterOffer(o, 'client', 13000, 'Best I can do')
    expect(await raw(`offers/${id}_w1`)).toMatchObject({ priceCents: 13000, lastBy: 'client', clientOk: true, round: 2 })
    as('w1'); await acceptRequest({ requestId: id, workerId: 'w1', workerName: 'w1', note: '', via: 'offer' })
    expect(await claimOf(id, 'w1')).toMatchObject({ quotedCents: 13000, clientAgreed: true, note: 'Best I can do' })
  })

  it('at most three prices go back and forth', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 16000, note: '' })
    as('client1'); await counterOffer((await getClientOffers('client1'))[0], 'client', 14000, '')
    as('w1'); await counterOffer((await getWorkerOffers('w1'))[0], 'worker', 15000, '')
    as('client1'); const [last] = await getClientOffers('client1'); expect(last.round).toBe(3)
    await expect(counterOffer(last, 'client', 14500, '')).rejects.toThrow(/No more price changes/)
  })

  it('one negotiation per worker per request, and not for a worker who already accepted', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 15000, note: '' })
    await expect(proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 16000, note: '' })).rejects.toThrow(/already sent a price/)
    await acceptPosted('w2', id)
    as('w2'); await expect(proposeOffer({ request: await requestOf(id), workerId: 'w2', workerName: 'w2', priceCents: 15000, note: '' })).rejects.toThrow()
  })

  it('while one worker negotiates another can take the service at the posted price; then nothing more can be done on the request', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 15000, note: '' })
    await acceptPosted('w2', id)
    as('client1'); const [o] = await getClientOffers('client1')
    await expect(approveOffer(o)).rejects.toThrow(/already has all the workers/) // the client cannot book a second worker for a one-worker request
    await expect(counterOffer(o, 'client', 13000, '')).rejects.toThrow() // and cannot negotiate on a request that is taken
    as('w1'); expect(await getOfferAvailability(await getWorkerOffers('w1'))).toEqual({ [id]: false }) // the worker sees that it was taken
    await expect(acceptRequest({ requestId: id, workerId: 'w1', workerName: 'w1', note: '', via: 'posted' })).rejects.toThrow(/already took|no longer open/)
    expect(await raw(`requests/${id}`)).toMatchObject({ status: 'filled', claimsCount: 1 }); expect((await claimOf(id, 'w1'))).toBeUndefined()
    await withdrawOffer((await getWorkerOffers('w1'))[0]); expect(await getWorkerOffers('w1')).toHaveLength(0) // and can clear it away
  })

  it('the client can decline and the worker can withdraw; both end the negotiation', async () => {
    as('client1'); const [id] = await createRequests(input({}, 2)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 15000, note: '' })
    as('w2'); await proposeOffer({ request: r, workerId: 'w2', workerName: 'w2', priceCents: 16000, note: '' })
    as('client1'); await declineOffer((await getClientOffers('client1')).find((o) => o.workerId === 'w1')!)
    as('w2'); await withdrawOffer((await getWorkerOffers('w2'))[0])
    expect(await raw(`offers/${id}_w1`)).toMatchObject({ status: 'declined' }); expect(await raw(`offers/${id}_w2`)).toMatchObject({ status: 'withdrawn' })
    as('client1'); expect(await getClientOffers('client1')).toHaveLength(0)
  })

  it('nobody else can read or change a negotiation', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); const r = await requestOf(id)
    as('w1'); await proposeOffer({ request: r, workerId: 'w1', workerName: 'w1', priceCents: 15000, note: '' })
    as('w2'); await expect(getWorkerOffers('w1')).rejects.toThrow()
    as('client2'); await expect(getClientOffers('client1')).rejects.toThrow()
  })
})

describe('cancelling after a deal made at the posted price (grace window)', () => {
  it('the client cancels inside the window: no late-cancel flag', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); await acceptPosted('w1', id)
    as('client1'); const [c] = await getRequestClaims(id); await cancelClaim(c, 'client', 'Changed my mind')
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'cancelled', cancelledBy: 'client', cancelWasLate: false }); expect(await raw(`requests/${id}`)).toMatchObject({ status: 'open', claimsCount: 0 })
  })

  it('the worker cancelling is always late: they promised the job', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); await acceptPosted('w1', id)
    as('w1'); await cancelClaim(await claimOf(id, 'w1'), 'worker', 'Cannot make it')
    expect(await claimOf(id, 'w1')).toMatchObject({ status: 'cancelled', cancelledBy: 'worker', cancelWasLate: true })
  })

  it('with the window set to 0 minutes (Admin > Settings) the client\'s cancel is late too', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'config/app'), { signupOpen: true, maxWorkersPerRequest: 5, requestExpiryHours: 72, disputeAfterReopens: 2, clientCancelGraceMinutes: 0 }) }); clearCache()
    as('client1'); const [id] = await createRequests(input({}, 1)); await acceptPosted('w1', id)
    as('client1'); const [c] = await getRequestClaims(id); await cancelClaim(c, 'client', 'Changed my mind')
    expect(await claimOf(id, 'w1')).toMatchObject({ cancelWasLate: true })
  })

  it('a deal agreed the old way (the client pressed agree) has no window: the cancel is late', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); await accept('w1', id, 12000)
    as('client1'); await agreeClaim((await getRequestClaims(id))[0]); await cancelClaim((await getRequestClaims(id))[0], 'client', 'Changed my mind')
    expect(await claimOf(id, 'w1')).toMatchObject({ cancelWasLate: true })
  })
})

describe('ratings', () => {
  async function confirmedJob() {
    as('client1'); const [id] = await createRequests(input({}, 1)); await acceptPosted('w1', id)
    as('w1'); await markDone(await claimOf(id, 'w1'), 12000); as('client1'); await confirmDone(await claimOf(id, 'w1')); return id
  }

  it('the client rates punctuality and quality; the overall stars are their rounded average; one review per job', async () => {
    const id = await confirmedJob(); as('client1')
    await createReview({ requestId: id, workerId: 'w1', clientId: 'client1', punctuality: 5, quality: 4, text: 'Great' })
    expect(await raw(`reviews/${id}_w1`)).toMatchObject({ punctuality: 5, quality: 4, rating: 5, text: 'Great' }); expect(await getMyReview(id, 'w1')).not.toBeNull()
    await expect(createReview({ requestId: id, workerId: 'w1', clientId: 'client1', punctuality: 1, quality: 1, text: '' })).rejects.toThrow()
  })

  it('the worker rates how clear the client\'s request was; one per job; shows in the client\'s rating', async () => {
    const id = await confirmedJob(); as('w1')
    await createClientReview({ requestId: id, workerId: 'w1', clientId: 'client1', clarity: 4, text: 'Clear photos' })
    expect(await getMyClientReview(id, 'w1')).toMatchObject({ clarity: 4 }); expect(await getClientRating('client1')).toEqual({ average: 4, count: 1 })
    await expect(createClientReview({ requestId: id, workerId: 'w1', clientId: 'client1', clarity: 1, text: '' })).rejects.toThrow()
  })

  it('a worker cannot rate the client before the job is confirmed, or for a job they did not do', async () => {
    as('client1'); const [id] = await createRequests(input({}, 1)); await acceptPosted('w1', id)
    as('w1'); await expect(createClientReview({ requestId: id, workerId: 'w1', clientId: 'client1', clarity: 5, text: '' })).rejects.toThrow()
    as('w2'); await expect(createClientReview({ requestId: id, workerId: 'w2', clientId: 'client1', clarity: 5, text: '' })).rejects.toThrow()
  })
})
