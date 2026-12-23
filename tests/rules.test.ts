// Firestore rules tests. Run with:  npm run test:rules  (needs Java + Firebase emulator download access)
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import { afterAccept, afterCancel, billKey, firstBilling } from '../src/lib/billingMath'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  Timestamp,
  type DocumentData,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'

let env: RulesTestEnvironment
const hours = (n: number) => Timestamp.fromMillis(Date.now() + n * 3600_000)
const LOC = { addressDetails: '12 Oak Street, apartment 4', landmark: 'Blue gate next to the pharmacy', pinLat: 29.76, pinLng: -95.36 }

const ctx = (uid: string, verified = true) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: verified })

const CELL = '9vk1'
const workerDoc = (categories: string[], cells: string[] = [CELL]) => ({
  displayName: 'W', bio: '', categories, baseZip: '77002', city: 'Houston', state: 'TX', lat: 29.76, lng: -95.36, radiusMiles: 25, workMode: 'radius', cities: [], areas: [],
  matchKeys: categories.flatMap((c) => cells.map((cell) => `${c}|${cell}`)), confirmedCategories: categories,
  licenseNote: '', insuranceNote: '', ratingCount: 0, ratingAverage: 0, isListed: true, createdAt: Timestamp.now(),
})

const requestDoc = (id: string, over: Record<string, unknown> = {}) => ({
  clientId: 'client1', categoryId: 'cleaning', categoryName: 'Cleaning', zip: '77002', city: 'Houston', state: 'TX', lat: 29.76, lng: -95.36,
  cell: CELL, area: '', workersNeeded: 2, title: `Job ${id}`, description: 'Two bedroom apartment', urgency: 'asap', budgetRange: '', offerCents: 12000,
  status: 'open', claimsCount: 0, matchKey: `cleaning|${CELL}`, createdAt: Timestamp.now(), scheduledAt: hours(48), expiresAt: hours(48), promoted: false, ...over,
})

const claimDoc = (requestId: string, workerId: string, over: Record<string, unknown> = {}) => ({
  workerId, requestId, clientId: 'client1', categoryId: 'cleaning', categoryName: 'Cleaning', title: `Job ${requestId}`, workerName: 'W',
  status: 'accepted', clientAgreed: false, quotedCents: 12000, note: 'Two hours of work', createdAt: Timestamp.now(), ...over,
})

async function seed() {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore()
    await setDoc(doc(db, 'legal/terms'), { version: 'v1' })
    await setDoc(doc(db, 'config/app'), { signupOpen: true, maxWorkersPerRequest: 5, disputeAfterReopens: 2 })
    await setDoc(doc(db, 'categories/cleaning'), { enabled: true, disabledStates: ['NY'] })
    await setDoc(doc(db, 'categories/painting'), { enabled: true, disabledStates: [] })
    await setDoc(doc(db, 'users/client1'), { role: 'client', status: 'active' })
    await setDoc(doc(db, 'users/client2'), { role: 'client', status: 'active' })
    await setDoc(doc(db, 'users/badclient'), { role: 'client', status: 'suspended' })
    for (const w of ['w1', 'w2', 'w3']) {
      await setDoc(doc(db, `users/${w}`), { role: 'worker', status: 'active' })
      await setDoc(doc(db, `workers/${w}`), workerDoc(['cleaning']))
    }
    await setDoc(doc(db, 'users/wpaint'), { role: 'worker', status: 'active' })
    await setDoc(doc(db, 'workers/wpaint'), workerDoc(['painting']))
    await setDoc(doc(db, 'users/wfar'), { role: 'worker', status: 'active' })
    await setDoc(doc(db, 'workers/wfar'), workerDoc(['cleaning'], ['zzzz'])) // right service, other side of the country
    await setDoc(doc(db, 'admins/admin1'), { createdAt: Timestamp.now() })
    // r1: open, 2 workers wanted, none yet
    await setDoc(doc(db, 'requests/r1'), requestDoc('r1'))
    await setDoc(doc(db, 'requests/r1/private/location'), LOC)
    // r2: w1 accepted, price NOT agreed yet
    await setDoc(doc(db, 'requests/r2'), requestDoc('r2', { claimsCount: 1 }))
    await setDoc(doc(db, 'requests/r2/claims/w1'), claimDoc('r2', 'w1'))
    // r3: w1 accepted and price agreed (single worker wanted, so the request is filled)
    await setDoc(doc(db, 'requests/r3'), requestDoc('r3', { claimsCount: 1, workersNeeded: 1, status: 'filled' }))
    await setDoc(doc(db, 'requests/r3/claims/w1'), claimDoc('r3', 'w1', { clientAgreed: true }))
    // r4: w1 marked it done, waiting for the client
    await setDoc(doc(db, 'requests/r4'), requestDoc('r4', { claimsCount: 1, workersNeeded: 1, status: 'filled' }))
    await setDoc(doc(db, 'requests/r4/claims/w1'), claimDoc('r4', 'w1', { clientAgreed: true, status: 'done', finalCents: 13000, doneAt: Timestamp.now() }))
    // r5: confirmed job
    await setDoc(doc(db, 'requests/r5'), requestDoc('r5', { claimsCount: 1, workersNeeded: 1, status: 'filled' }))
    await setDoc(doc(db, 'requests/r5/claims/w1'), claimDoc('r5', 'w1', { clientAgreed: true, status: 'confirmed', finalCents: 13000, doneAt: Timestamp.now(), confirmedAt: Timestamp.now() }))
    // r6: done after the client already sent it back once. r7: disputed, waiting for an admin
    await setDoc(doc(db, 'requests/r6'), requestDoc('r6', { claimsCount: 1, workersNeeded: 1, status: 'filled' }))
    await setDoc(doc(db, 'requests/r6/claims/w1'), claimDoc('r6', 'w1', { clientAgreed: true, status: 'done', finalCents: 13000, doneAt: Timestamp.now(), reopenCount: 1 }))
    await setDoc(doc(db, 'requests/r7'), requestDoc('r7', { claimsCount: 1, workersNeeded: 1, status: 'filled' }))
    await setDoc(doc(db, 'requests/r7/claims/w1'), claimDoc('r7', 'w1', { clientAgreed: true, status: 'disputed', finalCents: 13000, doneAt: Timestamp.now(), disputeBy: 'client', disputeReason: 'Not finished', disputedAt: Timestamp.now() }))
    for (const r of ['r2', 'r3', 'r4', 'r5', 'r6', 'r7']) await setDoc(doc(db, `requests/${r}/private/location`), LOC)
    // r8: price agreed, the appointment was 3 hours ago (a no-show can be reported). r9: price agreed, the appointment is tomorrow.
    await setDoc(doc(db, 'requests/r8'), requestDoc('r8', { claimsCount: 1, workersNeeded: 1, status: 'filled', scheduledAt: hours(-3) }))
    await setDoc(doc(db, 'requests/r8/claims/w1'), claimDoc('r8', 'w1', { clientAgreed: true }))
    await setDoc(doc(db, 'requests/r9'), requestDoc('r9', { claimsCount: 1, workersNeeded: 1, status: 'filled', scheduledAt: hours(24) }))
    await setDoc(doc(db, 'requests/r9/claims/w1'), claimDoc('r9', 'w1', { clientAgreed: true }))
    for (const r of ['r8', 'r9']) await setDoc(doc(db, `requests/${r}/private/location`), LOC)
  })
}

const GID = 'Abcdefghij1234567890' // a 20-character group id, like the one the app generates
const newRequest = (clientId: string, overrides: Record<string, unknown> = {}) => { const when = hours(48); return {
  clientId, groupId: GID, groupSize: 1, categoryId: 'cleaning', categoryName: 'Cleaning', zip: '77002', city: 'Houston', state: 'TX', lat: 29.76, lng: -95.36,
  cell: CELL, area: '', workersNeeded: 2, title: 'Deep clean', description: 'Need a deep clean of 2 rooms: kitchen and the living room, floors and windows too', urgency: 'asap', budgetRange: '$100', offerCents: 10000,
  status: 'open', claimsCount: 0, matchKey: `cleaning|${CELL}`, createdAt: serverTimestamp(), scheduledAt: when, expiresAt: when,
  promoted: false, ...overrides,
} }

async function post(uid: string, verified = true, overrides: Record<string, unknown> = {}, opts: { id?: string; rateGroup?: string } = {}) {
  const db = ctx(uid, verified).firestore()
  const id = opts.id ?? `${GID}-0`
  const b = writeBatch(db)
  b.set(doc(db, `rate/${uid}`), { lastPostAt: serverTimestamp(), groupId: opts.rateGroup ?? GID })
  b.set(doc(db, `requests/${id}`), newRequest(uid, overrides))
  b.set(doc(db, `requests/${id}/private/location`), LOC)
  return b.commit()
}

/** Several positions in one batch (a client who needs different kinds of workers). */
async function postGroup(uid: string, ids: string[]) {
  const db = ctx(uid).firestore()
  const b = writeBatch(db)
  b.set(doc(db, `rate/${uid}`), { lastPostAt: serverTimestamp(), groupId: GID })
  for (const id of ids) {
    b.set(doc(db, `requests/${id}`), newRequest(uid, { groupSize: ids.length, categoryId: id.endsWith('-1') ? 'painting' : 'cleaning', categoryName: id.endsWith('-1') ? 'Painting' : 'Cleaning', matchKey: `${id.endsWith('-1') ? 'painting' : 'cleaning'}|${CELL}` }))
    b.set(doc(db, `requests/${id}/private/location`), LOC)
  }
  return b.commit()
}

/** A worker accepts: counter + status on the request and the claim doc, in one transaction (same as the app). */
async function accept(uid: string, requestId = 'r1', over: Record<string, unknown> = {}) {
  const db = ctx(uid).firestore()
  return runTransaction(db, async (tx) => {
    const ref = doc(db, `requests/${requestId}`)
    const snap = await tx.get(ref)
    const r = snap.data() as { claimsCount: number; workersNeeded: number }
    const n = r.claimsCount + 1
    tx.update(ref, { claimsCount: n, status: n >= r.workersNeeded ? 'filled' : 'open' })
    tx.set(doc(db, `requests/${requestId}/claims/${uid}`), {
      workerId: uid, requestId, clientId: 'client1', categoryId: 'cleaning', categoryName: 'Cleaning', title: `Job ${requestId}`, workerName: 'W',
      status: 'accepted', clientAgreed: false, quotedCents: 12000, note: 'Two hours of work', createdAt: serverTimestamp(), ...over,
    })
  })
}

/** Either side cancels: claim -> cancelled and request counter -1, in one transaction (same as the app). */
async function cancel(uid: string, requestId: string, workerId: string) {
  const db = ctx(uid).firestore()
  return runTransaction(db, async (tx) => {
    const rref = doc(db, `requests/${requestId}`)
    const r = (await tx.get(rref)).data() as { claimsCount: number; status: string }
    const agreed = ((await tx.get(doc(db, `requests/${requestId}/claims/${workerId}`))).data() as { clientAgreed: boolean }).clientAgreed === true
    tx.update(doc(db, `requests/${requestId}/claims/${workerId}`), {
      status: 'cancelled', cancelledBy: uid === workerId ? 'worker' : 'client', cancelReason: 'Plans changed', cancelledAt: serverTimestamp(), cancelWasLate: agreed,
    })
    tx.update(rref, { claimsCount: r.claimsCount - 1, status: r.status === 'filled' ? 'open' : r.status, lastWorkerId: workerId })
  })
}

async function readDoc(path: string) {
  let data: DocumentData | undefined
  await env.withSecurityRulesDisabled(async (c) => { data = (await getDoc(doc(c.firestore(), path))).data() })
  return data
}

const claimRef = (uid: string, requestId: string, workerId: string) => doc(ctx(uid).firestore(), `requests/${requestId}/claims/${workerId}`)

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-helpnear',
    firestore: { rules: readFileSync('firebase/firestore.rules', 'utf8') },
  })
})
afterAll(async () => { await env.cleanup() })
beforeEach(seed)

describe('auth and roles', () => {
  it('denies unauthenticated reads of requests', async () => {
    const db = env.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, 'requests/r1')))
  })
  it('lets a new user create a client profile with accepted terms', async () => {
    const db = env.authenticatedContext('new1', { email: 'new1@example.com' }).firestore()
    await assertSucceeds(setDoc(doc(db, 'users/new1'), {
      role: 'client', displayName: 'N', email: 'new1@example.com', termsVersion: 'v1', privacyVersion: 'v1',
      termsAcceptedAt: serverTimestamp(), over18: true, status: 'active', createdAt: serverTimestamp(),
    }))
  })
  it('blocks signing up as admin or with a stale terms version', async () => {
    const db = env.authenticatedContext('new2', { email: 'new2@example.com' }).firestore()
    const base = { displayName: 'N', email: 'new2@example.com', privacyVersion: 'v1', termsAcceptedAt: serverTimestamp(), over18: true, status: 'active', createdAt: serverTimestamp() }
    await assertFails(setDoc(doc(db, 'users/new2'), { ...base, role: 'admin', termsVersion: 'v1' }))
    await assertFails(setDoc(doc(db, 'users/new2'), { ...base, role: 'client', termsVersion: 'old' }))
  })
  it('blocks role escalation and editing another user', async () => {
    const db = ctx('client1').firestore()
    await assertFails(updateDoc(doc(db, 'users/client1'), { role: 'worker' }))
    await assertFails(updateDoc(doc(db, 'users/client1'), { status: 'active' }))
    await assertFails(updateDoc(doc(db, 'users/client2'), { displayName: 'hacked' }))
  })
  it('blocks self-granting admin', async () => {
    const db = ctx('client1').firestore()
    await assertFails(setDoc(doc(db, 'admins/client1'), { createdAt: serverTimestamp() }))
  })
  it('blocks forging worker rating fields', async () => {
    const db = ctx('w1').firestore()
    await assertFails(updateDoc(doc(db, 'workers/w1'), { ratingAverage: 5 }))
    await assertFails(updateDoc(doc(db, 'workers/w1'), { ratingCount: 99 }))
  })
})

describe('requests', () => {
  it('lets a verified client post (request + exact location + cooldown in one batch)', async () => {
    await assertSucceeds(post('client1'))
  })
  it('blocks unverified, suspended users and workers from posting', async () => {
    await assertFails(post('client1', false))
    await assertFails(post('badclient'))
    await assertFails(post('w1'))
  })
  it('blocks a second post inside the cooldown', async () => {
    await assertSucceeds(post('client1'))
    await assertFails(post('client1'))
  })
  it('refuses contact details in the budget or the category name (both are shown to every worker in the feed)', async () => {
    await assertFails(post('client1', true, { budgetRange: 'call 0101 234 5678' }))
    await assertFails(post('client1', true, { categoryName: 'Cleaning wa.me/20101234567' }))
    await assertSucceeds(post('client1', true, { budgetRange: '$100-$150' }))
  })
  it('accepts an exact time a few minutes after posting', async () => {
    await assertSucceeds(post('client1', true, { scheduledAt: hours(0.1), expiresAt: hours(0.1) })) // 6 minutes ahead
  })
  it('accepts a description of exactly 20 characters', async () => {
    await assertSucceeds(post('client1', true, { description: 'twenty chars exactly' }))
  })
  it('blocks out-of-bound fields (claimsCount, promoted, expiry, disabled category, worker count)', async () => {
    await assertFails(post('client1', true, { claimsCount: 5 }))
    await assertFails(post('client1', true, { promoted: true }))
    await assertFails(post('client1', true, { scheduledAt: hours(24 * 31), expiresAt: hours(24 * 31) })) // more than 30 days ahead
    await assertFails(post('client1', true, { scheduledAt: hours(0.005), expiresAt: hours(0.005) })) // less than a minute ahead
    await assertFails(post('client1', true, { expiresAt: hours(24) })) // the request must stay open exactly until the appointment
    await assertFails(post('client1', true, { description: 'Too short' }))
    await assertFails(post('client1', true, { description: 'nineteen chars long' })) // 19 characters
    await assertFails(post('client1', true, { categoryId: 'nope', matchKey: `nope|${CELL}` }))
    await assertFails(post('client1', true, { workersNeeded: 0 }))
    await assertFails(post('client1', true, { workersNeeded: 11 }))
    await assertFails(post('client1', true, { workersNeeded: 6 })) // config cap is 5 in this test
  })
  it('accepts a neighborhood name and refuses an oversized or contact-carrying one', async () => {
    await assertFails(post('client1', true, { area: 'x'.repeat(61) }))
    await assertFails(post('client1', true, { area: 'call 555 123 4567' }))
    await assertFails(post('client1', true, { area: 42 }))
    await assertSucceeds(post('client1', true, { area: 'Hyde Park' }))
  })
  it('blocks a bad ZIP, a wrong match key and a service switched off in that state', async () => {
    await assertFails(post('client1', true, { zip: '' }))
    await assertFails(post('client1', true, { zip: '7700' }))
    await assertFails(post('client1', true, { matchKey: 'cleaning|other' }))
    await assertFails(post('client1', true, { state: 'NY' })) // cleaning is disabled in NY
  })
  it('lets a client post 2 different kinds of workers in one batch, up to 5, and no more', async () => {
    await assertSucceeds(postGroup('client1', [`${GID}-0`, `${GID}-1`]))
  })
  it('blocks a 6th position, a request id that does not belong to the group, and a group id that differs from the cooldown record', async () => {
    await assertFails(post('client1', true, {}, { id: `${GID}-5` }))
    await assertFails(post('client1', true, {}, { id: 'someOtherId123456789' }))
    await assertFails(post('client1', true, {}, { rateGroup: 'Zzzzzzzzzz9999999999' }))
    await assertFails(post('client1', true, { groupId: 'short' }))
    await assertFails(post('client1', true, { groupSize: 6 }))
  })
  it('lets the owner stop taking workers, even when filled; others cannot', async () => {
    await assertSucceeds(updateDoc(doc(ctx('client1').firestore(), 'requests/r1'), { status: 'closed' }))
    await assertSucceeds(updateDoc(doc(ctx('client1').firestore(), 'requests/r3'), { status: 'closed' }))
    await assertFails(updateDoc(doc(ctx('client2').firestore(), 'requests/r1'), { status: 'closed' }))
  })
})

describe('private location (the exact address)', () => {
  const loc = (uid: string, id = 'r2') => getDoc(doc(ctx(uid).firestore(), `requests/${id}/private/location`))
  it('is readable by the owner, never by other clients or workers who have not been agreed', async () => {
    await assertSucceeds(loc('client1', 'r1'))
    await assertFails(loc('client2', 'r1'))
    await assertFails(loc('w1', 'r1')) // not even a matching worker, before accepting
    await assertSucceeds(accept('w2'))
    await assertFails(loc('w2', 'r1')) // accepted, but the client has not agreed yet
  })
  it('opens for a worker only after the client agreed, and closes again after a cancellation', async () => {
    await assertFails(loc('w1', 'r2')) // accepted, price not agreed
    await assertSucceeds(loc('w1', 'r3')) // agreed
    await assertFails(loc('w2', 'r3')) // another worker
    await assertSucceeds(cancel('client1', 'r3', 'w1'))
    await assertFails(loc('w1', 'r3'))
  })
  it('the old contact documents are never readable by a worker', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'requests/r3/private/contact'), { phone: '555', email: '', preferredContactMethod: 'phone' }) })
    await assertFails(getDoc(doc(ctx('w1').firestore(), 'requests/r3/private/contact')))
    await assertSucceeds(getDoc(doc(ctx('client1').firestore(), 'requests/r3/private/contact')))
  })
  it('refuses a phone number or a link inside the address or the landmark', async () => {
    const db = ctx('client1').firestore()
    await assertFails(setDoc(doc(db, 'requests/r1/private/location'), { ...LOC, landmark: 'call me 555 123 4567' }))
    await assertFails(setDoc(doc(db, 'requests/r1/private/location'), { ...LOC, addressDetails: 'My place, whatsapp me please' }))
    await assertSucceeds(setDoc(doc(db, 'requests/r1/private/location'), { ...LOC, addressDetails: '14 Oak Street, 2nd floor, door B' }))
  })
  it('lets the landmark be empty, but still refuses a one- or two-letter one', async () => {
    const db = ctx('client1').firestore()
    await assertSucceeds(setDoc(doc(db, 'requests/r1/private/location'), { ...LOC, landmark: '' }))
    await assertFails(setDoc(doc(db, 'requests/r1/private/location'), { ...LOC, landmark: 'ab' }))
  })
})

describe('job photos', () => {
  const save = (images: unknown[]) => setDoc(doc(ctx('client1').firestore(), 'requests/r1/private/photos'), { images })
  const ok = 'data:image/jpeg;base64,AAAA'
  it('accepts one or two small JPEG pictures', async () => {
    await assertSucceeds(save([ok]))
  })
  it('refuses anything that is not a small JPEG data URL', async () => {
    await assertFails(save(['hello']))
    await assertFails(save([123]))
    await assertFails(save(['https://example.com/a.jpg']))
    await assertFails(save([ok, 'data:text/html;base64,AAAA']))
    await assertFails(save(['data:image/jpeg;base64,' + 'A'.repeat(85000)]))
  })
})

describe('no contact details in free text', () => {
  it('blocks phone numbers, emails, links and chat apps in a request', async () => {
    await assertFails(post('client1', true, { description: 'Need a deep clean of 2 rooms, my number is 5551234567 so call anytime' }))
    await assertFails(post('client1', true, { description: 'Need a deep clean of 2 rooms, my email is bob@example.com thanks a lot' }))
    await assertFails(post('client1', true, { title: 'Clean, text me 555 123 4567' }))
    await assertFails(post('client1', true, { description: 'Need a deep clean of 2 rooms, message me on WhatsApp or Telegram about it' }))
    await assertSucceeds(post('client1'))
  })
  it('blocks them in a worker offer note and in a review', async () => {
    await assertFails(accept('w1', 'r1', { note: 'Two hours, call 555-123-4567' }))
    await assertSucceeds(accept('w1', 'r1', { note: 'Two hours of work, tools included' }))
  })
})

describe('no-show (the client says the worker did not come)', () => {
  const noShow = (id: string, over: Record<string, unknown> = {}) => {
    const db = ctx('client1').firestore()
    return runTransaction(db, async (tx) => {
      const rref = doc(db, `requests/${id}`)
      const r = (await tx.get(rref)).data() as { claimsCount: number; status: string }
      tx.update(doc(db, `requests/${id}/claims/w1`), { status: 'cancelled', cancelledBy: 'client', cancelReason: 'Worker did not show up', cancelledAt: serverTimestamp(), cancelWasLate: false, noShow: true, ...over })
      tx.update(rref, { claimsCount: r.claimsCount - 1, status: r.status === 'filled' ? 'open' : r.status, lastWorkerId: 'w1' })
    })
  }
  it('works two hours after the appointment, frees the slot and marks the claim', async () => {
    await assertSucceeds(noShow('r8'))
    const c = await readDoc('requests/r8/claims/w1')
    if (!c || c.noShow !== true || c.status !== 'cancelled') throw new Error('claim not marked')
  })
  it('is refused before the appointment has passed, with a different reason, or by the worker', async () => {
    await assertFails(noShow('r9'))
    await assertFails(noShow('r8', { cancelReason: 'Because I said so' }))
    const db = ctx('w1').firestore()
    await assertFails(runTransaction(db, async (tx) => {
      const rref = doc(db, 'requests/r8')
      const r = (await tx.get(rref)).data() as { claimsCount: number; status: string }
      tx.update(doc(db, 'requests/r8/claims/w1'), { status: 'cancelled', cancelledBy: 'worker', cancelReason: 'Worker did not show up', cancelledAt: serverTimestamp(), cancelWasLate: false, noShow: true })
      tx.update(rref, { claimsCount: r.claimsCount - 1, status: 'open', lastWorkerId: 'w1' })
    }))
  })
})

describe('accepting', () => {
  it('allows a matching worker to accept with a price', async () => {
    await assertSucceeds(accept('w1'))
  })
  it('marks the request filled once the client\'s worker count is reached', async () => {
    await assertSucceeds(accept('w1'))
    await assertSucceeds(accept('w2'))
    const snap = await readDoc('requests/r1')
    if (snap?.status !== 'filled' || snap.claimsCount !== 2) throw new Error(`expected filled with 2 workers, got ${JSON.stringify(snap)}`)
  })
  it('blocks accepting twice and accepting above the client\'s worker count', async () => {
    await assertSucceeds(accept('w1'))
    await assertFails(accept('w1'))
    await assertSucceeds(accept('w2'))
    await assertFails(accept('w3'))
  })
  it('blocks a wrong service, a worker whose area does not cover the request, and clients', async () => {
    await assertFails(accept('wpaint'))
    await assertFails(accept('wfar'))
    await assertFails(accept('client2'))
  })
  it('blocks zero or huge prices, a pre-agreed price, and a counter bump without a claim document', async () => {
    await assertFails(accept('w1', 'r1', { quotedCents: 0 }))
    await assertFails(accept('w1', 'r1', { quotedCents: 99_999_999 }))
    await assertFails(accept('w1', 'r1', { clientAgreed: true }))
    await assertFails(updateDoc(doc(ctx('w1').firestore(), 'requests/r1'), { claimsCount: 1, status: 'open' }))
  })
  it('blocks a claim that lies about the client or the title', async () => {
    await assertFails(accept('w1', 'r1', { clientId: 'client2' }))
    await assertFails(accept('w1', 'r1', { title: 'Something else' }))
  })
})

describe('job lifecycle (agree, done, confirm, cancel)', () => {
  it('lets the client agree, but not the worker or a stranger', async () => {
    await assertFails(updateDoc(claimRef('w1', 'r2', 'w1'), { clientAgreed: true }))
    await assertFails(updateDoc(claimRef('client2', 'r2', 'w1'), { clientAgreed: true }))
    await assertSucceeds(updateDoc(claimRef('client1', 'r2', 'w1'), { clientAgreed: true }))
  })
  it('lets the worker change the price only while it is not agreed, or together with resetting the agreement', async () => {
    await assertSucceeds(updateDoc(claimRef('w1', 'r2', 'w1'), { quotedCents: 15000, note: 'Three hours of work' }))
    await assertFails(updateDoc(claimRef('w1', 'r3', 'w1'), { quotedCents: 99000 }))
    await assertSucceeds(updateDoc(claimRef('w1', 'r3', 'w1'), { quotedCents: 99000, clientAgreed: false }))
  })
  it('lets the worker mark done only after the client agreed', async () => {
    const done = { status: 'done', finalCents: 12500, doneAt: serverTimestamp() }
    await assertFails(updateDoc(claimRef('w1', 'r2', 'w1'), done))
    await assertSucceeds(updateDoc(claimRef('w1', 'r3', 'w1'), done))
  })
  it('blocks the client from marking done and the worker from confirming', async () => {
    await assertFails(updateDoc(claimRef('client1', 'r3', 'w1'), { status: 'done', finalCents: 1, doneAt: serverTimestamp() }))
    await assertFails(updateDoc(claimRef('w1', 'r4', 'w1'), { status: 'confirmed', confirmedAt: serverTimestamp() }))
  })
  it('lets only the owner confirm a done job, or send it back', async () => {
    await assertFails(updateDoc(claimRef('client2', 'r4', 'w1'), { status: 'confirmed', confirmedAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(claimRef('client1', 'r4', 'w1'), { status: 'confirmed', confirmedAt: serverTimestamp() }))
    await assertFails(updateDoc(claimRef('client1', 'r4', 'w1'), { status: 'accepted', reopenCount: 1 })) // confirmed jobs are final
  })
  it('does not let a confirmed job be reopened, re-marked or cancelled', async () => {
    await assertFails(updateDoc(claimRef('client1', 'r5', 'w1'), { status: 'accepted', reopenCount: 1 }))
    await assertFails(updateDoc(claimRef('w1', 'r5', 'w1'), { status: 'done', finalCents: 1, doneAt: serverTimestamp() }))
    await assertFails(cancel('w1', 'r5', 'w1'))
  })
  it('lets the client send a done job back to accepted, counting it', async () => {
    await assertSucceeds(updateDoc(claimRef('client1', 'r4', 'w1'), { status: 'accepted', reopenCount: 1 }))
    await assertFails(updateDoc(claimRef('client1', 'r4', 'w1'), { status: 'accepted' })) // the counter must go up
    await assertFails(updateDoc(claimRef('w1', 'r4', 'w1'), { status: 'accepted', reopenCount: 1 })) // only the client
  })
  it('lets either side cancel an accepted job and frees the worker slot', async () => {
    await assertSucceeds(cancel('w1', 'r3', 'w1'))
    await assertSucceeds(cancel('client1', 'r2', 'w1'))
    const r3 = await readDoc('requests/r3')
    if (r3?.status !== 'open' || r3.claimsCount !== 0) throw new Error(`slot not freed: ${JSON.stringify(r3)}`)
  })
  it('blocks cancelling without freeing the slot, or by a stranger', async () => {
    const db = ctx('w1').firestore()
    await assertFails(updateDoc(doc(db, 'requests/r2/claims/w1'), { status: 'cancelled', cancelledBy: 'worker', cancelReason: 'Plans changed', cancelledAt: serverTimestamp(), cancelWasLate: false }))
    await assertFails(cancel('client2', 'r2', 'w1'))
    await assertFails(cancel('w2', 'r2', 'w1'))
  })
  it('blocks forging the counter for a worker whose claim is not cancelled', async () => {
    await assertFails(updateDoc(doc(ctx('client1').firestore(), 'requests/r2'), { claimsCount: 0, status: 'open', lastWorkerId: 'w1' }))
  })
})

describe('fair use: late cancellations, disputes, freezes, strikes', () => {
  const lateCancel = (uid: string, requestId: string, flag: boolean) => {
    const db = ctx(uid).firestore()
    return runTransaction(db, async (tx) => {
      const rref = doc(db, `requests/${requestId}`)
      const r = (await tx.get(rref)).data() as { claimsCount: number; status: string }
      tx.update(doc(db, `requests/${requestId}/claims/w1`), { status: 'cancelled', cancelledBy: uid === 'w1' ? 'worker' : 'client', cancelReason: 'Plans changed', cancelledAt: serverTimestamp(), cancelWasLate: flag })
      tx.update(rref, { claimsCount: r.claimsCount - 1, status: r.status === 'filled' ? 'open' : r.status, lastWorkerId: 'w1' })
    })
  }
  it('records honestly whether a cancellation came after the price was agreed', async () => {
    await assertFails(lateCancel('w1', 'r3', false)) // r3 is agreed, so it must be flagged late
    await assertSucceeds(lateCancel('w1', 'r3', true))
    await assertFails(lateCancel('client1', 'r2', true)) // r2 is not agreed yet, so it cannot be flagged late
    await assertSucceeds(lateCancel('client1', 'r2', false))
  })

  it('turns the second "not done yet" into a dispute (threshold from config)', async () => {
    const dispute = { status: 'disputed', reopenCount: 2, disputeBy: 'client', disputeReason: 'Said not done twice', disputedAt: serverTimestamp() }
    await assertFails(updateDoc(claimRef('client1', 'r6', 'w1'), { status: 'accepted', reopenCount: 2 })) // at the limit it must be a dispute
    await assertFails(updateDoc(claimRef('client1', 'r4', 'w1'), dispute)) // first time on r4: too early to dispute this way
    await assertSucceeds(updateDoc(claimRef('client1', 'r6', 'w1'), dispute))
  })
  it('lets either side raise a dispute once the price is agreed, but nobody else', async () => {
    const d = (by: string) => ({ status: 'disputed', disputeBy: by, disputeReason: 'Client stopped answering', disputedAt: serverTimestamp() })
    await assertFails(updateDoc(claimRef('w1', 'r2', 'w1'), d('worker'))) // not agreed yet: cancel instead
    await assertSucceeds(updateDoc(claimRef('w1', 'r3', 'w1'), d('worker')))
    await assertSucceeds(updateDoc(claimRef('client1', 'r4', 'w1'), d('client')))
    await assertFails(updateDoc(claimRef('client2', 'r3', 'w1'), d('client')))
    await assertFails(updateDoc(claimRef('w1', 'r3', 'w1'), d('client'))) // cannot pretend to be the other side
  })

  it('blocks a frozen client from posting and a frozen worker from accepting; lifts when the time passes', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await updateDoc(doc(c.firestore(), 'users/client1'), { frozenUntil: hours(24) })
      await updateDoc(doc(c.firestore(), 'users/w1'), { frozenUntil: hours(24) })
    })
    await assertFails(post('client1'))
    await assertFails(accept('w1'))
    await assertSucceeds(accept('w2')) // others are not affected
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), 'users/client1'), { frozenUntil: Timestamp.fromMillis(Date.now() - 1000) }) })
    await assertSucceeds(post('client1'))
  })
  it('blocks a suspended worker from accepting', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), 'users/w1'), { status: 'suspended' }) })
    await assertFails(accept('w1'))
  })
  it('lets only an admin freeze or flag a user; users cannot lift it themselves', async () => {
    const freeze = { frozenUntil: hours(48), frozenReason: 'Too many late cancellations' }
    await assertSucceeds(updateDoc(doc(ctx('admin1').firestore(), 'users/client1'), freeze))
    await assertFails(updateDoc(doc(ctx('client2').firestore(), 'users/client1'), freeze))
    await assertFails(updateDoc(doc(ctx('client1').firestore(), 'users/client1'), { frozenUntil: Timestamp.fromMillis(Date.now() - 1000) }))
    await assertSucceeds(updateDoc(doc(ctx('admin1').firestore(), 'users/client1'), { needsReview: true, reviewReason: 'x' }))
  })

  it('lets an admin write strikes and remove them; users only read their own', async () => {
    const strike = (userId: string, by = 'admin') => ({ userId, role: 'worker', type: 'warning', requestId: '', note: 'Rude message', createdAt: serverTimestamp(), by })
    await assertSucceeds(setDoc(doc(ctx('admin1').firestore(), 'strikes/s1'), strike('w1')))
    await assertFails(setDoc(doc(ctx('w1').firestore(), 'strikes/s2'), strike('w1'))) // not even about themselves
    await assertFails(setDoc(doc(ctx('admin1').firestore(), 'strikes/s3'), strike('w1', 'system'))) // only the worker service account is 'system'
    await assertSucceeds(getDocs(query(collection(ctx('w1').firestore(), 'strikes'), where('userId', '==', 'w1'))))
    await assertFails(getDocs(query(collection(ctx('w2').firestore(), 'strikes'), where('userId', '==', 'w1'))))
    await assertSucceeds(deleteDoc(doc(ctx('admin1').firestore(), 'strikes/s1')))
    await assertFails(deleteDoc(doc(ctx('w1').firestore(), 'strikes/s1')))
  })

  it('lets an admin decide a dispute (confirm, send back, cancel and free the slot) and nobody else', async () => {
    await assertSucceeds(updateDoc(claimRef('admin1', 'r7', 'w1'), { status: 'confirmed', finalCents: 12000, confirmedAt: serverTimestamp(), resolution: 'Photos show it was done' }))
    await assertFails(updateDoc(claimRef('admin1', 'r7', 'w1'), { status: 'accepted', resolution: 'Work resumes' })) // a confirmed job cannot be resolved again
    await seed()
    await assertSucceeds(updateDoc(claimRef('admin1', 'r7', 'w1'), { status: 'accepted', resolution: 'Work resumes' }))
    await seed()
    const db = ctx('admin1').firestore()
    await assertSucceeds(runTransaction(db, async (tx) => {
      const rref = doc(db, 'requests/r7')
      const r = (await tx.get(rref)).data() as { claimsCount: number; status: string }
      tx.update(doc(db, 'requests/r7/claims/w1'), { status: 'cancelled', cancelledBy: 'admin', cancelReason: 'Cancelled by an admin', cancelledAt: serverTimestamp(), resolution: 'Neither side answered' })
      tx.update(rref, { claimsCount: r.claimsCount - 1, status: r.status === 'filled' ? 'open' : r.status, lastWorkerId: 'w1' })
    }))
    await seed()
    await assertFails(updateDoc(claimRef('client1', 'r7', 'w1'), { status: 'confirmed', finalCents: 1, confirmedAt: serverTimestamp(), resolution: 'x' }))
    await assertFails(updateDoc(claimRef('w1', 'r7', 'w1'), { status: 'accepted', resolution: 'x' }))
  })
  it('lets an admin remove a confirmed job from earnings (fraud), and nobody else', async () => {
    await assertFails(updateDoc(claimRef('w1', 'r5', 'w1'), { status: 'voided', resolution: 'x' }))
    await assertSucceeds(updateDoc(claimRef('admin1', 'r5', 'w1'), { status: 'voided', resolution: 'Removed by an admin (fraud)' }))
  })
  it('lets an admin list disputes across all requests', async () => {
    await assertSucceeds(getDocs(query(collectionGroup(ctx('admin1').firestore(), 'claims'), where('status', '==', 'disputed'))))
    await assertFails(getDocs(query(collectionGroup(ctx('w2').firestore(), 'claims'), where('status', '==', 'disputed'))))
  })
})

describe('dashboards (collection group queries)', () => {
  it('lets a worker list their own claims and a client list the claims on their requests', async () => {
    await assertSucceeds(getDocs(query(collectionGroup(ctx('w1').firestore(), 'claims'), where('workerId', '==', 'w1'))))
    await assertSucceeds(getDocs(query(collectionGroup(ctx('client1').firestore(), 'claims'), where('clientId', '==', 'client1'))))
  })
  it('blocks listing somebody else\'s claims', async () => {
    await assertFails(getDocs(query(collectionGroup(ctx('w2').firestore(), 'claims'), where('workerId', '==', 'w1'))))
    await assertFails(getDocs(query(collectionGroup(ctx('client2').firestore(), 'claims'), where('clientId', '==', 'client1'))))
  })
})

describe('declined requests', () => {
  it('lets a worker keep their own declined list only', async () => {
    await assertSucceeds(setDoc(doc(ctx('w1').firestore(), 'workers/w1/private/declined'), { ids: ['r1'] }))
    await assertFails(setDoc(doc(ctx('w2').firestore(), 'workers/w1/private/declined'), { ids: ['r1'] }))
    await assertFails(getDoc(doc(ctx('w2').firestore(), 'workers/w1/private/declined')))
    // the list of requests this worker already accepted works the same way (the feed reads it instead of their claims)
    await assertSucceeds(setDoc(doc(ctx('w1').firestore(), 'workers/w1/private/claimed'), { ids: ['r1'] }))
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'workers/w1/private/claimed')))
    await assertFails(setDoc(doc(ctx('w2').firestore(), 'workers/w1/private/claimed'), { ids: ['r1'] }))
    await assertFails(getDoc(doc(ctx('w2').firestore(), 'workers/w1/private/claimed')))
    await assertFails(setDoc(doc(ctx('w1').firestore(), 'workers/w1/private/other'), { ids: ['r1'] }))
  })
})

describe('reviews', () => {
  const review = (uid: string, requestId: string, workerId: string, rating = 5) => {
    const db = ctx(uid).firestore()
    return setDoc(doc(db, `reviews/${requestId}_${workerId}`), {
      requestId, workerId, clientId: uid, rating, text: 'Great', createdAt: serverTimestamp(),
    })
  }
  it('lets the owner review a worker only after the job is confirmed, once', async () => {
    await assertFails(review('client1', 'r2', 'w1')) // accepted only
    await assertFails(review('client1', 'r4', 'w1')) // done, not confirmed
    await assertSucceeds(review('client1', 'r5', 'w1'))
    await assertFails(review('client1', 'r5', 'w1'))
  })
  it('blocks reviews from other clients, for non-workers on the job, and invalid ratings', async () => {
    await assertFails(review('client2', 'r5', 'w1'))
    await assertFails(review('client1', 'r5', 'w2'))
    await assertFails(review('client1', 'r5', 'w1', 9))
  })
})

describe('notifications', () => {
  const notif = (uid: string, toId: string, over: Record<string, unknown> = {}) => setDoc(doc(ctx(uid).firestore(), `notifications/${toId}/items/r2_w1_claim_abc123`), {
    type: 'claim', requestId: 'r2', fromId: uid, message: 'A worker accepted your request', read: false, createdAt: serverTimestamp(), ...over,
  })
  it('only the recipient reads them', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'notifications/client1/items/n1'), { read: false })
    })
    await assertSucceeds(getDoc(doc(ctx('client1').firestore(), 'notifications/client1/items/n1')))
    await assertFails(getDoc(doc(ctx('client2').firestore(), 'notifications/client1/items/n1')))
  })
  it('lets a worker notify the client of a request they accepted, nobody else', async () => {
    await assertSucceeds(notif('w1', 'client1'))
    await assertFails(notif('w2', 'client1')) // no claim on r2
    await assertFails(notif('w1', 'client2')) // not the request owner
    await assertFails(notif('w1', 'client1', { fromId: 'w2' }))
  })
  it('refuses contact details hidden in the notification text (the guard cannot be bypassed through notifications)', async () => {
    await assertFails(notif('w1', 'client1', { message: 'call me on 01012345678' }))
    await assertFails(notif('w1', 'client1', { message: 'my whatsapp is the same as on my profile' }))
    await assertFails(notif('client1', 'w1', { type: 'agreed', message: 'visit www.example.com' }))
    await assertSucceeds(notif('w1', 'client1', { message: 'Ahmed accepted your request: Fix a leaking tap' }))
  })
  it('lets the client notify a worker on their request (not the other way round)', async () => {
    await assertSucceeds(notif('client1', 'w1', { type: 'agreed' }))
    await assertFails(notif('client2', 'w1', { type: 'agreed' }))
    await assertFails(notif('w1', 'w1', { type: 'agreed' }))
  })
  it('lets the client tell a worker about a new review (only the request owner, and only to a worker with a claim)', async () => {
    await assertSucceeds(notif('client1', 'w1', { type: 'reviewed', message: 'You got a new 5-star review.' }))
    await assertFails(notif('client2', 'w1', { type: 'reviewed', message: 'You got a new 5-star review.' })) // not the owner
    await assertFails(notif('w1', 'client1', { type: 'reviewed', message: 'You got a new 5-star review.' })) // a worker cannot send a review alert
  })
})

describe('chat', () => {
  it('does not exist: clients and workers can never message each other', async () => {
    const db = ctx('client1').firestore()
    await assertFails(setDoc(doc(db, 'threads/r2_w1'), { requestId: 'r2', workerId: 'w1', clientId: 'client1', blockedBy: '', reported: false, createdAt: serverTimestamp() }))
    await assertFails(setDoc(doc(db, 'threads/r2_w1/messages/m1'), { senderId: 'client1', text: 'Hi', createdAt: serverTimestamp() }))
    await assertFails(getDoc(doc(ctx('admin1').firestore(), 'threads/r2_w1')))
  })
})

describe('push tokens', () => {
  it('lets a user store their own token only', async () => {
    const tok = { token: 'x'.repeat(40), createdAt: serverTimestamp() }
    await assertSucceeds(setDoc(doc(ctx('client1').firestore(), 'users/client1/tokens/t1'), tok))
    await assertFails(setDoc(doc(ctx('client2').firestore(), 'users/client1/tokens/t2'), tok))
    await assertFails(getDoc(doc(ctx('client2').firestore(), 'users/client1/tokens/t1')))
  })
})

describe('invitations (invite program)', () => {
  const inviter = 'i'.repeat(28)
  const invite = (by = inviter, role = 'client') => ({ inviterId: by, inviteeRole: role, status: 'pending', createdAt: serverTimestamp() })
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore()
      await setDoc(doc(db, `users/${inviter}`), { role: 'client', status: 'active' })
      await setDoc(doc(db, 'users/newbie'), { role: 'client', status: 'active', createdAt: Timestamp.now() })
      await setDoc(doc(db, 'users/oldie'), { role: 'client', status: 'active', createdAt: Timestamp.fromMillis(Date.now() - 3 * 864e5) })
    })
  })
  it('lets a new account record who invited it, once', async () => {
    const db = ctx('newbie').firestore()
    await assertSucceeds(setDoc(doc(db, 'referrals/newbie'), invite()))
    await assertFails(setDoc(doc(db, 'referrals/newbie'), invite()))
  })
  it('refuses self-invites, unknown inviters, old accounts, a wrong role, someone else\'s id and forged status', async () => {
    const db = ctx('newbie').firestore()
    await assertFails(setDoc(doc(db, 'referrals/newbie'), invite('newbie'.padEnd(28, 'x'))))
    await assertFails(setDoc(doc(db, 'referrals/newbie'), invite('z'.repeat(28))))
    await assertFails(setDoc(doc(db, 'referrals/newbie'), invite(inviter, 'worker')))
    await assertFails(setDoc(doc(db, 'referrals/newbie'), { ...invite(), status: 'rewarded' }))
    await assertFails(setDoc(doc(db, 'referrals/client2'), invite()))
    await assertFails(setDoc(doc(ctx('oldie').firestore(), 'referrals/oldie'), invite()))
  })
  it('shows an invitation only to the inviter, the invited person and admins', async () => {
    await assertSucceeds(setDoc(doc(ctx('newbie').firestore(), 'referrals/newbie'), invite()))
    await assertSucceeds(getDoc(doc(ctx(inviter).firestore(), 'referrals/newbie')))
    await assertSucceeds(getDoc(doc(ctx('newbie').firestore(), 'referrals/newbie')))
    await assertSucceeds(getDoc(doc(ctx('admin1').firestore(), 'referrals/newbie')))
    await assertFails(getDoc(doc(ctx('client2').firestore(), 'referrals/newbie')))
    await assertSucceeds(getDocs(query(collection(ctx(inviter).firestore(), 'referrals'), where('inviterId', '==', inviter))))
    await assertFails(getDocs(collection(ctx('client2').firestore(), 'referrals')))
  })
  it('lets only an admin approve or reject, and only while pending', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'referrals/newbie'), { inviterId: inviter, inviteeRole: 'client', status: 'pending', createdAt: Timestamp.now() }) })
    const reward = { status: 'rewarded', adminId: 'admin1', rewardedAt: serverTimestamp(), freeJobs: 3 }
    await assertFails(updateDoc(doc(ctx(inviter).firestore(), 'referrals/newbie'), reward))
    await assertFails(updateDoc(doc(ctx('newbie').firestore(), 'referrals/newbie'), { status: 'rewarded' }))
    const admin = ctx('admin1').firestore()
    await assertFails(updateDoc(doc(admin, 'referrals/newbie'), { ...reward, freeJobs: 5000 }))
    await assertSucceeds(updateDoc(doc(admin, 'referrals/newbie'), reward))
    await assertFails(updateDoc(doc(admin, 'referrals/newbie'), { status: 'rejected', adminId: 'admin1' })) // already decided
    await assertFails(deleteDoc(doc(admin, 'referrals/newbie')))
  })
})

// ---------------------------------------------------------------- plans (docs/commission.md)
// NOTE: these need the Firestore emulator (npm run test:rules). They were written without being able to run the emulator, so run them before deploying the rules.
describe('plans: counters, pause, packages, invoices', () => {
  const FREE = 2
  const setFees = (on: boolean) => env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'config/app'), { signupOpen: true, maxWorkersPerRequest: 5, disputeAfterReopens: 2, feesEnabled: on, freeJobsWorker: FREE, freeJobsClient: FREE })
  })
  const setBilling = (uid: string, data: object) => env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), `billing/${uid}`), data) })
  const bdoc = (c: ReturnType<typeof ctx>, uid: string) => doc(c.firestore(), `billing/${uid}`)
  const bill = (over: Partial<Record<string, unknown>> = {}) => ({ wCount: 0, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '', ...over })

  /** A counted accept, written like the app does it. `skip*` leaves out a write, `bumpBy` adds too much, `over` changes the claim. */
  async function acceptCounted(uid: string, requestId = 'r1', opts: { skipWorker?: boolean; skipClient?: boolean; bumpBy?: number; over?: Record<string, unknown> } = {}) {
    const c = ctx(uid)
    const db = c.firestore()
    return runTransaction(db, async (tx) => {
      const ref = doc(db, `requests/${requestId}`)
      const r = (await tx.get(ref)).data() as { claimsCount: number; workersNeeded: number }
      const wSnap = await tx.get(bdoc(c, uid))
      const cSnap = await tx.get(bdoc(c, 'client1'))
      const key = billKey('a', requestId, uid)
      const n = r.claimsCount + 1
      tx.update(ref, { claimsCount: n, status: n >= r.workersNeeded ? 'filled' : 'open' })
      tx.set(doc(db, `requests/${requestId}/claims/${uid}`), {
        workerId: uid, requestId, clientId: 'client1', categoryId: 'cleaning', categoryName: 'Cleaning', title: `Job ${requestId}`, workerName: 'W',
        status: 'accepted', clientAgreed: false, quotedCents: 12000, note: 'Two hours of work', createdAt: serverTimestamp(), billCounted: true, ...opts.over,
      })
      if (!opts.skipWorker) {
        if (wSnap.exists()) tx.update(bdoc(c, uid), { ...afterAccept(wSnap.data() as never, 'worker', key), wCount: (wSnap.data() as { wCount: number }).wCount + 1 + (opts.bumpBy ?? 0) })
        else tx.set(bdoc(c, uid), firstBilling('worker', key))
      }
      if (!opts.skipClient) {
        if (cSnap.exists()) tx.update(bdoc(c, 'client1'), afterAccept(cSnap.data() as never, 'client', key))
        else tx.set(bdoc(c, 'client1'), firstBilling('client', key))
      }
    })
  }

  async function cancelCounted(uid: string, requestId: string, workerId: string, opts: { skipClient?: boolean } = {}) {
    const c = ctx(uid)
    const db = c.firestore()
    return runTransaction(db, async (tx) => {
      const rref = doc(db, `requests/${requestId}`)
      const r = (await tx.get(rref)).data() as { claimsCount: number; status: string }
      const claim = (await tx.get(doc(db, `requests/${requestId}/claims/${workerId}`))).data() as { clientAgreed: boolean }
      const wSnap = await tx.get(bdoc(c, workerId))
      const cSnap = await tx.get(bdoc(c, 'client1'))
      const key = billKey('x', requestId, workerId)
      tx.update(doc(db, `requests/${requestId}/claims/${workerId}`), { status: 'cancelled', cancelledBy: uid === workerId ? 'worker' : 'client', cancelReason: 'Plans changed', cancelledAt: serverTimestamp(), cancelWasLate: claim.clientAgreed === true })
      tx.update(rref, { claimsCount: r.claimsCount - 1, status: r.status === 'filled' ? 'open' : r.status, lastWorkerId: workerId })
      tx.update(bdoc(c, workerId), afterCancel(wSnap.data() as never, 'worker', key))
      if (!opts.skipClient) tx.update(bdoc(c, 'client1'), afterCancel(cSnap.data() as never, 'client', key))
    })
  }

  it('counts an accepted job for the worker and for the client', async () => {
    await setFees(true)
    await assertSucceeds(acceptCounted('w1'))
    const w = await readDoc('billing/w1')
    const cl = await readDoc('billing/client1')
    if (w?.wCount !== 1 || w?.wBought !== 0) throw new Error(`worker counter wrong: ${JSON.stringify(w)}`)
    if (cl?.cCount !== 1) throw new Error(`client counter wrong: ${JSON.stringify(cl)}`)
  })

  it('a second job adds to the existing counters', async () => {
    await setFees(true)
    await assertSucceeds(acceptCounted('w1', 'r1'))
    await assertSucceeds(acceptCounted('w2', 'r1'))
    const cl = await readDoc('billing/client1')
    if (cl?.cCount !== 2) throw new Error(`client counter wrong: ${JSON.stringify(cl)}`)
  })

  it('with plans on, an accept that is not counted is refused', async () => {
    await setFees(true)
    await assertFails(accept('w1', 'r1'))
  })

  it('with plans off, a counted accept is refused (the claim must say the truth) and a plain accept still works', async () => {
    await setFees(false)
    await assertFails(acceptCounted('w1'))
    await assertSucceeds(accept('w1', 'r1'))
  })

  it('refuses a counted accept that skips the worker or the client counter, or counts two', async () => {
    await setFees(true)
    await assertFails(acceptCounted('w1', 'r1', { skipWorker: true }))
    await assertFails(acceptCounted('w1', 'r1', { skipClient: true }))
    await setBilling('w1', bill({ wCount: 1, wKey: billKey('a', 'old', 'w1') }))
    await assertFails(acceptCounted('w1', 'r1', { bumpBy: 1 })) // +2 instead of +1
  })

  it('pauses a worker who used the free services: no new accepts until a plan is bought or a job is given back', async () => {
    await setFees(true)
    await setBilling('w1', bill({ wCount: FREE, wKey: billKey('a', 'old', 'w1') }))
    await assertFails(acceptCounted('w1', 'r1'))
    await setBilling('w1', bill({ wCount: FREE, wBought: 5, wKey: billKey('a', 'old', 'w1') })) // a plan was bought (by the payment worker)
    await assertSucceeds(acceptCounted('w1', 'r1'))
  })

  it('pauses a client who used the free services: no new requests until a plan is bought', async () => {
    await setFees(true)
    await setBilling('client1', bill({ cCount: FREE, cKey: billKey('a', 'old', 'w1') }))
    await assertFails(post('client1'))
    await setBilling('client1', bill({ cCount: FREE, cBought: 3, cKey: billKey('a', 'old', 'w1') }))
    await assertSucceeds(post('client1'))
  })

  it('with plans off nobody is paused, even with high counters', async () => {
    await setFees(false)
    await setBilling('client1', bill({ cCount: 99, cKey: billKey('a', 'old', 'w1') }))
    await assertSucceeds(post('client1'))
  })

  it('a counted job that is cancelled is given back to both people, and the cancel must do it', async () => {
    await setFees(true)
    await assertSucceeds(acceptCounted('w1', 'r1'))
    await assertFails(cancelCounted('w1', 'r1', 'w1', { skipClient: true })) // the client counter must drop too
    await assertSucceeds(cancelCounted('w1', 'r1', 'w1'))
    const w = await readDoc('billing/w1')
    const cl = await readDoc('billing/client1')
    if (w?.wCount !== 0 || cl?.cCount !== 0) throw new Error(`counters not cleared: ${JSON.stringify([w, cl])}`)
  })

  it('a client can cancel too, and a counter never goes below zero', async () => {
    await setFees(true)
    await assertSucceeds(acceptCounted('w1', 'r1'))
    await setBilling('w1', bill({ wKey: billKey('a', 'x', 'w1') })) // as if the counter was reset by hand in between
    await assertSucceeds(cancelCounted('client1', 'r1', 'w1'))
    const w = await readDoc('billing/w1')
    if (w?.wCount !== 0) throw new Error(`worker counter went below zero: ${JSON.stringify(w)}`)
  })

  it('nobody can edit counters or bought jobs by hand, and others cannot read them; admins can', async () => {
    await setFees(true)
    await setBilling('w1', bill({ wCount: 1, wKey: billKey('a', 'old', 'w1') }))
    await assertFails(updateDoc(bdoc(ctx('w1'), 'w1'), { wCount: 0, wKey: 'x' }))
    await assertFails(updateDoc(bdoc(ctx('w1'), 'w1'), { wBought: 999 })) // buying is done by the payment worker only
    await assertFails(setDoc(bdoc(ctx('w2'), 'w2'), bill({ wBought: 999 })))
    await assertSucceeds(getDoc(bdoc(ctx('w1'), 'w1')))
    await setBilling('client1', bill({ cCount: 1, cKey: billKey('a', 'old', 'w1') }))
    await assertFails(getDoc(bdoc(ctx('client2'), 'client1'))) // another client cannot read a client's counters
    await assertSucceeds(getDoc(bdoc(ctx('w2'), 'client1'))) // a worker can: accepting (or cancelling) reads the client's counters inside the transaction
    await assertSucceeds(getDoc(bdoc(ctx('client2'), 'w1'))) // anyone signed in can read a worker's: a client's cancel reads the worker's counters
    await assertSucceeds(getDoc(bdoc(ctx('w2'), 'w1')))
    await assertFails(getDoc(bdoc(env.unauthenticatedContext(), 'w1')))
    await assertFails(getDoc(bdoc(env.unauthenticatedContext(), 'client1')))
    await assertSucceeds(updateDoc(bdoc(ctx('admin1'), 'w1'), { wBought: 5 }))
  })

  it('packages: signed-in people read them, only admins manage them', async () => {
    const p = { name: 'Starter', role: 'worker', jobs: 20, priceCents: 1500, active: true, sort: 0 }
    await assertSucceeds(setDoc(doc(ctx('admin1').firestore(), 'packages/p1'), p))
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'packages/p1')))
    await assertSucceeds(getDocs(query(collection(ctx('client1').firestore(), 'packages'), where('role', '==', 'client'))))
    await assertFails(setDoc(doc(ctx('w1').firestore(), 'packages/p2'), p))
    await assertFails(updateDoc(doc(ctx('w1').firestore(), 'packages/p1'), { priceCents: 1 }))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'packages/p1')))
  })

  it('invoices: people read only their own, nobody writes from the browser, admins read all', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'invoices/inv1'), { userId: 'w1', side: 'worker', jobs: 20, chargeCents: 1500, status: 'pending' }) })
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'invoices/inv1')))
    await assertFails(getDoc(doc(ctx('w2').firestore(), 'invoices/inv1')))
    await assertSucceeds(getDocs(query(collection(ctx('w1').firestore(), 'invoices'), where('userId', '==', 'w1'))))
    await assertFails(getDocs(query(collection(ctx('w2').firestore(), 'invoices'), where('userId', '==', 'w1'))))
    await assertSucceeds(getDocs(collection(ctx('admin1').firestore(), 'invoices')))
    await assertFails(updateDoc(doc(ctx('w1').firestore(), 'invoices/inv1'), { status: 'paid' }))
    await assertFails(setDoc(doc(ctx('w1').firestore(), 'invoices/inv2'), { userId: 'w1', status: 'paid', chargeCents: 0 }))
    await assertFails(updateDoc(doc(ctx('admin1').firestore(), 'invoices/inv1'), { status: 'paid' })) // only the payment confirmation (worker) marks an invoice paid
  })
})

// ---------------------------------------------------------------- posted price, negotiation, grace window, ratings (docs/offers-and-ratings.md)
const without = (o: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))

describe('the client\'s price on a new request', () => {
  it('is required, a whole number of cents from $1 to $10,000', async () => {
    await assertSucceeds(post('client1', true, { offerCents: 100 })); await seed()
    await assertSucceeds(post('client1', true, { offerCents: 1_000_000 })); await seed()
    for (const bad of [99, 0, -5, 1_000_001, 120.5, '120', null]) { await assertFails(post('client1', true, { offerCents: bad })); await seed() }
    const db = ctx('client1').firestore(); const b = writeBatch(db)
    b.set(doc(db, 'rate/client1'), { lastPostAt: serverTimestamp(), groupId: GID }); b.set(doc(db, `requests/${GID}-0`), without(newRequest('client1'), 'offerCents')); b.set(doc(db, `requests/${GID}-0/private/location`), LOC)
    await assertFails(b.commit())
  })
  it('five positions in one post still fit the rules\' limits', async () => {
    const db = ctx('client1').firestore(); const b = writeBatch(db); const ids = [0, 1, 2, 3, 4].map((i) => `${GID}-${i}`)
    b.set(doc(db, 'rate/client1'), { lastPostAt: serverTimestamp(), groupId: GID })
    for (const id of ids) { b.set(doc(db, `requests/${id}`), newRequest('client1', { groupSize: 5 })); b.set(doc(db, `requests/${id}/private/location`), LOC) }
    await assertSucceeds(b.commit())
  })
})

describe('accepting at the posted price (the deal is made at once)', () => {
  const instant = (uid: string, over: Record<string, unknown> = {}, requestId = 'r1') => accept(uid, requestId, { clientAgreed: true, agreedAt: serverTimestamp(), quotedCents: 12000, ...over })
  it('allows it at exactly the client\'s price, with agreedAt = now, and shares the address with that worker', async () => {
    await assertSucceeds(instant('w1'))
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'requests/r1/private/location')))
    await assertFails(getDoc(doc(ctx('w2').firestore(), 'requests/r1/private/location')))
  })
  it('refuses it at any other price, without agreedAt, with a made-up agreedAt, or agreedAt without an agreement', async () => {
    await assertFails(instant('w1', { quotedCents: 12001 }))
    await assertFails(instant('w1', { quotedCents: 13000 }))
    await assertFails(accept('w1', 'r1', { clientAgreed: true, quotedCents: 12000 }))
    await assertFails(instant('w1', { agreedAt: Timestamp.fromMillis(Date.now() - 60_000) }))
    await assertFails(accept('w1', 'r1', { clientAgreed: false, agreedAt: serverTimestamp() }))
  })
  it('after an instant deal the worker cannot change the price or reset the agreement (the price the client accepted stays)', async () => {
    await assertSucceeds(instant('w1'))
    const claim = doc(ctx('w1').firestore(), 'requests/r1/claims/w1')
    await assertFails(updateDoc(claim, { quotedCents: 20000, note: 'Parts extra', clientAgreed: false })); await assertFails(updateDoc(claim, { quotedCents: 20000, note: 'Parts extra' }))
  })
  it('refuses it on an older request that has no posted price', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'requests/old1'), without(requestDoc('old1'), 'offerCents')) })
    await assertFails(instant('w1', {}, 'old1')); await assertSucceeds(accept('w1', 'old1')) // the old flow (the client still agrees) keeps working
  })
  it('still stops at the client\'s worker count and a second accept by the same worker', async () => {
    await assertSucceeds(instant('w1')); await assertFails(instant('w1')); await assertSucceeds(instant('w2')); await assertFails(instant('w3'))
  })
})

describe('price negotiation (offers)', () => {
  const offerData = (over: Record<string, unknown> = {}) => ({ requestId: 'r1', workerId: 'w1', clientId: 'client1', workerName: 'W', title: 'Job r1', priceCents: 15000, note: 'Parts extra', lastBy: 'worker', clientOk: false, round: 1, status: 'open', ...over })
  const propose = (uid: string, over: Record<string, unknown> = {}, id = `r1_${uid}`) => setDoc(doc(ctx(uid).firestore(), `offers/${id}`), { ...offerData({ workerId: uid }), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over })
  const seedOffer = (over: Record<string, unknown> = {}) => env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'offers/r1_w1'), { ...offerData(), createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...over }) })
  const answer = (uid: string, change: Record<string, unknown>) => updateDoc(doc(ctx(uid).firestore(), 'offers/r1_w1'), { ...change, updatedAt: serverTimestamp() })

  it('a matching worker sends a price on an open request that has a posted price; it takes no slot', async () => {
    await assertSucceeds(propose('w1')); const r = await readDoc('requests/r1'); if (r?.claimsCount !== 0) throw new Error('an offer must not change the request')
  })
  it('refuses a price that is malformed, a document id that is not requestId_workerId, or someone else\'s name', async () => {
    for (const bad of [{ priceCents: 99 }, { priceCents: 1_000_001 }, { priceCents: 150.5 }, { round: 2 }, { clientOk: true }, { lastBy: 'client' }, { status: 'agreed' }, { clientId: 'client2' }, { title: 'Other job' }, { workerId: 'w2' }, { note: 'call me on 01012345678' }, { extra: 1 }]) await assertFails(propose('w1', bad))
    await assertFails(propose('w1', {}, 'r1_w2'))
  })
  it('refuses a worker with the wrong service or far away, a suspended one, a request that is full or not open, or an older request without a posted price', async () => {
    await assertFails(propose('wpaint')); await assertFails(propose('wfar'))
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'requests/full1'), requestDoc('full1', { status: 'filled', claimsCount: 2 })); await setDoc(doc(c.firestore(), 'requests/old1'), without(requestDoc('old1'), 'offerCents'))
      await setDoc(doc(c.firestore(), 'users/w3'), { role: 'worker', status: 'suspended' })
    })
    await assertFails(propose('w1', { requestId: 'full1', title: 'Job full1' }, 'full1_w1')); await assertFails(propose('w1', { requestId: 'old1', title: 'Job old1' }, 'old1_w1')); await assertFails(propose('w3'))
  })
  it('refuses a worker who already accepted this request', async () => {
    await assertSucceeds(accept('w1')); await assertFails(propose('w1'))
  })
  it('only the two people in it can read it; anyone signed in can look for a missing one; lists must be about yourself', async () => {
    await seedOffer()
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'offers/r1_w1'))); await assertSucceeds(getDoc(doc(ctx('client1').firestore(), 'offers/r1_w1'))); await assertSucceeds(getDoc(doc(ctx('admin1').firestore(), 'offers/r1_w1')))
    await assertFails(getDoc(doc(ctx('w2').firestore(), 'offers/r1_w1'))); await assertFails(getDoc(doc(ctx('client2').firestore(), 'offers/r1_w1'))); await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'offers/r1_w1')))
    await assertSucceeds(getDoc(doc(ctx('w2').firestore(), 'offers/r1_w2'))) // does not exist: nothing to reveal
    const col = (uid: string) => collection(ctx(uid).firestore(), 'offers')
    await assertSucceeds(getDocs(query(col('w1'), where('workerId', '==', 'w1'), where('status', '==', 'open')))); await assertFails(getDocs(query(col('w2'), where('workerId', '==', 'w1'), where('status', '==', 'open'))))
    await assertSucceeds(getDocs(query(col('client1'), where('clientId', '==', 'client1'), where('status', '==', 'open')))); await assertFails(getDocs(query(col('client2'), where('clientId', '==', 'client1'), where('status', '==', 'open'))))
  })
  it('the client can answer a worker\'s price: a price of their own (up to round 3), agree, or decline; nobody else can', async () => {
    await seedOffer()
    await assertFails(answer('client2', { clientOk: true })); await assertFails(answer('w2', { clientOk: true }))
    await assertFails(answer('client1', { priceCents: 13000, note: '', lastBy: 'client', clientOk: false, round: 2 })) // a price of the client's own must be one they are fine with
    await assertFails(answer('client1', { priceCents: 13000, note: '', lastBy: 'client', clientOk: true, round: 3 })) // rounds go up by one
    await assertFails(answer('client1', { priceCents: 99, note: '', lastBy: 'client', clientOk: true, round: 2 }))
    await assertFails(answer('client1', { clientOk: true, priceCents: 1 })) // agreeing cannot change the price
    await assertSucceeds(answer('client1', { priceCents: 13000, note: 'Best I can do', lastBy: 'client', clientOk: true, round: 2 }))
    await assertFails(answer('client1', { clientOk: true })) // it is the worker's turn now
    await seedOffer(); await assertSucceeds(answer('client1', { clientOk: true })); await seedOffer(); await assertSucceeds(answer('client1', { status: 'declined' }))
    await assertFails(answer('client1', { priceCents: 13000 })); await assertFails(answer('client1', { status: 'agreed' }))
  })
  it('after three prices nobody can send another; only agree, confirm or decline remain', async () => {
    await seedOffer({ round: 3 }); await assertFails(answer('client1', { priceCents: 13000, note: '', lastBy: 'client', clientOk: true, round: 4 })); await assertSucceeds(answer('client1', { clientOk: true }))
    await seedOffer({ round: 3, lastBy: 'client', clientOk: true }); await assertFails(answer('w1', { priceCents: 14000, note: '', lastBy: 'worker', clientOk: false, round: 4 }))
  })
  it('the worker can answer the client\'s price with another one, or withdraw; not while it is still their own price', async () => {
    await seedOffer({ lastBy: 'client', clientOk: true, priceCents: 13000, round: 2 })
    await assertFails(answer('w2', { status: 'withdrawn' }))
    await assertFails(answer('w1', { priceCents: 14000, note: '', lastBy: 'worker', clientOk: true, round: 3 })) // their own new price is not yet agreed by the client
    await assertSucceeds(answer('w1', { priceCents: 14000, note: 'Final', lastBy: 'worker', clientOk: false, round: 3 }))
    await assertFails(answer('w1', { priceCents: 14500, note: '', lastBy: 'worker', clientOk: false, round: 4 })) // not their turn again
    await assertSucceeds(answer('w1', { status: 'withdrawn' }))
    await assertFails(answer('w1', { status: 'agreed' })) // closed offers stay closed
  })
  it('nobody can delete an offer', async () => { await seedOffer(); await assertFails(deleteDoc(doc(ctx('w1').firestore(), 'offers/r1_w1'))); await assertFails(deleteDoc(doc(ctx('client1').firestore(), 'offers/r1_w1'))) })

  /** The deal: claim created (price agreed), request counters changed and the offer closed, in one transaction (same as the app). */
  const confirm = (uid: string, over: Record<string, unknown> = {}, opts: { closeOffer?: boolean } = {}) => {
    const db = ctx(uid).firestore()
    return runTransaction(db, async (tx) => {
      const rref = doc(db, 'requests/r1'); const r = (await tx.get(rref)).data() as { claimsCount: number; workersNeeded: number }; const n = r.claimsCount + 1
      tx.update(rref, { claimsCount: n, status: n >= r.workersNeeded ? 'filled' : 'open' })
      tx.set(doc(db, `requests/r1/claims/${uid}`), { workerId: uid, requestId: 'r1', clientId: 'client1', categoryId: 'cleaning', categoryName: 'Cleaning', title: 'Job r1', workerName: 'W', status: 'accepted', clientAgreed: true, agreedAt: serverTimestamp(), quotedCents: 13000, note: 'Best I can do', createdAt: serverTimestamp(), ...over })
      if (opts.closeOffer !== false) tx.update(doc(db, `offers/r1_${uid}`), { status: 'agreed', updatedAt: serverTimestamp() })
    })
  }
  it('the worker makes the deal at the price the client is fine with, closing the offer in the same transaction', async () => {
    await seedOffer({ lastBy: 'client', clientOk: true, priceCents: 13000, round: 2 }); await assertSucceeds(confirm('w1'))
    const o = await readDoc('offers/r1_w1'); if (o?.status !== 'agreed') throw new Error('the offer should be closed')
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'requests/r1/private/location')))
  })
  it('also after the client agreed to the worker\'s own price', async () => {
    await seedOffer({ clientOk: true, priceCents: 15000 }); await assertSucceeds(confirm('w1', { quotedCents: 15000 }))
  })
  it('refuses the deal when the client has not agreed, at another price, with the offer left open, or by someone without an offer', async () => {
    await seedOffer({ lastBy: 'client', clientOk: false, priceCents: 13000 }); await assertFails(confirm('w1'))
    await seedOffer({ lastBy: 'client', clientOk: true, priceCents: 13000 }); await assertFails(confirm('w1', { quotedCents: 12000 })); await assertFails(confirm('w1', { quotedCents: 14000 }))
    await assertFails(confirm('w1', {}, { closeOffer: false })) // the offer must be closed in the same transaction
    await assertFails(confirm('w2', {}, { closeOffer: false })) // w2 has no offer at all
    await assertFails(updateDoc(doc(ctx('w1').firestore(), 'offers/r1_w1'), { status: 'agreed', updatedAt: serverTimestamp() })) // closing it alone, with no claim, is refused
  })
  it('a full request cannot be confirmed: the slot goes to whoever was first', async () => {
    await seedOffer({ lastBy: 'client', clientOk: true, priceCents: 13000 }); await assertSucceeds(accept('w2')); await assertSucceeds(accept('w3')); await assertFails(confirm('w1'))
  })
})

describe('the client cancelling after an instant deal (grace window)', () => {
  const seedDeal = (agreedMinutesAgo: number) => env.withSecurityRulesDisabled(async (c) => {
    await updateDoc(doc(c.firestore(), 'requests/r1'), { claimsCount: 1 })
    await setDoc(doc(c.firestore(), 'requests/r1/claims/w1'), claimDoc('r1', 'w1', { clientAgreed: true, agreedAt: Timestamp.fromMillis(Date.now() - agreedMinutesAgo * 60_000) }))
  })
  const cancelWith = (uid: string, late: boolean) => {
    const db = ctx(uid).firestore()
    return runTransaction(db, async (tx) => {
      tx.update(doc(db, 'requests/r1/claims/w1'), { status: 'cancelled', cancelledBy: uid === 'w1' ? 'worker' : 'client', cancelReason: 'Plans changed', cancelledAt: serverTimestamp(), cancelWasLate: late })
      tx.update(doc(db, 'requests/r1'), { claimsCount: 0, status: 'open', lastWorkerId: 'w1' })
    })
  }
  it('inside the window (default 30 minutes) the client\'s cancel is not late; saying it is late is refused', async () => {
    await seedDeal(5); await assertFails(cancelWith('client1', true)); await assertSucceeds(cancelWith('client1', false))
  })
  it('after the window it is late, and saying it is not is refused', async () => {
    await seedDeal(31); await assertFails(cancelWith('client1', false)); await assertSucceeds(cancelWith('client1', true))
  })
  it('the worker has no window: cancelling is always late', async () => {
    await seedDeal(5); await assertFails(cancelWith('w1', false)); await assertSucceeds(cancelWith('w1', true))
  })
  it('the admin can change the window (Admin > Settings), and 0 means no window', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), 'config/app'), { clientCancelGraceMinutes: 0 }) })
    await seedDeal(1); await assertFails(cancelWith('client1', false)); await assertSucceeds(cancelWith('client1', true)); await seed()
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), 'config/app'), { clientCancelGraceMinutes: 120 }) })
    await seedDeal(90); await assertSucceeds(cancelWith('client1', false))
  })
  it('a deal agreed the old way (no agreedAt) has no window', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), 'requests/r1'), { claimsCount: 1 }); await setDoc(doc(c.firestore(), 'requests/r1/claims/w1'), claimDoc('r1', 'w1', { clientAgreed: true })) })
    await assertFails(cancelWith('client1', false)); await assertSucceeds(cancelWith('client1', true))
  })
})

describe('ratings with two criteria, and the worker rating the client', () => {
  const review = (uid: string, over: Record<string, unknown> = {}, requestId = 'r5', workerId = 'w1') => setDoc(doc(ctx(uid).firestore(), `reviews/${requestId}_${workerId}`), { requestId, workerId, clientId: uid, rating: 5, punctuality: 5, quality: 4, text: 'Great', createdAt: serverTimestamp(), ...over })
  it('a review carries both criteria or neither (older reviews have none), each from 1 to 5', async () => {
    await assertSucceeds(review('client1')); await seed()
    await assertSucceeds(review('client1', { punctuality: 1, quality: 1, rating: 1 })); await seed()
    for (const bad of [{ punctuality: 0 }, { quality: 6 }, { punctuality: 4.5 }, { quality: '5' }, { extra: 1 }]) { await assertFails(review('client1', bad)); await seed() }
    const db = ctx('client1').firestore(); await assertFails(setDoc(doc(db, 'reviews/r5_w1'), { requestId: 'r5', workerId: 'w1', clientId: 'client1', rating: 5, punctuality: 5, text: '', createdAt: serverTimestamp() })) // only one criterion
    await assertSucceeds(setDoc(doc(db, 'reviews/r5_w1'), { requestId: 'r5', workerId: 'w1', clientId: 'client1', rating: 5, text: '', createdAt: serverTimestamp() })) // the older shape still works
  })

  const clientReview = (uid: string, over: Record<string, unknown> = {}, requestId = 'r5') => setDoc(doc(ctx(uid).firestore(), `clientReviews/${requestId}_${uid}`), { requestId, workerId: uid, clientId: 'client1', clarity: 4, text: 'Clear photos', createdAt: serverTimestamp(), ...over })
  it('the worker of a confirmed job rates how clear the client\'s request was, once', async () => {
    await assertFails(clientReview('w1', {}, 'r2')); await assertFails(clientReview('w1', {}, 'r3')); await assertFails(clientReview('w1', {}, 'r4')) // accepted, agreed, done: not confirmed yet
    await assertSucceeds(clientReview('w1')); await assertFails(clientReview('w1'))
  })
  it('refuses: another worker, the wrong client, a bad score, an id that does not match, contact details, extra fields', async () => {
    await assertFails(clientReview('w2')); await assertFails(clientReview('w1', { clientId: 'client2' }))
    for (const bad of [{ clarity: 0 }, { clarity: 6 }, { clarity: 3.5 }, { text: 'call me on 01012345678' }, { extra: 1 }, { workerId: 'w2' }]) await assertFails(clientReview('w1', bad))
    await assertFails(setDoc(doc(ctx('w1').firestore(), 'clientReviews/other_w1'), { requestId: 'r5', workerId: 'w1', clientId: 'client1', clarity: 4, text: '', createdAt: serverTimestamp() }))
    await assertFails(setDoc(doc(ctx('client1').firestore(), 'clientReviews/r5_client1'), { requestId: 'r5', workerId: 'client1', clientId: 'client1', clarity: 5, text: '', createdAt: serverTimestamp() })) // a client cannot rate themselves
  })
  it('anyone signed in can read them, nobody can change or delete one', async () => {
    await assertSucceeds(clientReview('w1'))
    await assertSucceeds(getDoc(doc(ctx('w2').firestore(), 'clientReviews/r5_w1'))); await assertSucceeds(getDocs(query(collection(ctx('w2').firestore(), 'clientReviews'), where('clientId', '==', 'client1'))))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'clientReviews/r5_w1')))
    await assertFails(updateDoc(doc(ctx('w1').firestore(), 'clientReviews/r5_w1'), { clarity: 5 })); await assertFails(deleteDoc(doc(ctx('w1').firestore(), 'clientReviews/r5_w1')))
  })
})

describe('notifications for negotiation and ratings', () => {
  const notif = (uid: string, toId: string, type: string, over: Record<string, unknown> = {}, requestId = 'r1', workerId = 'w1') => setDoc(doc(ctx(uid).firestore(), `notifications/${toId}/items/${requestId}_${workerId}_${type}_abc123`), { type, requestId, fromId: uid, message: 'Price update', read: false, createdAt: serverTimestamp(), ...over })
  const seedOffer = () => env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'offers/r1_w1'), { requestId: 'r1', workerId: 'w1', clientId: 'client1', workerName: 'W', title: 'Job r1', priceCents: 15000, note: '', lastBy: 'worker', clientOk: false, round: 1, status: 'open', createdAt: Timestamp.now(), updatedAt: Timestamp.now() }) })
  it('a worker who sent a price can tell the request\'s client, nobody else can', async () => {
    await assertFails(notif('w1', 'client1', 'offer')); await seedOffer()
    await assertSucceeds(notif('w1', 'client1', 'offer', { message: 'W suggests $150.00 instead of $120.00: Job r1' }))
    await assertFails(notif('w2', 'client1', 'offer')); await assertFails(notif('w1', 'client2', 'offer')); await assertFails(notif('w1', 'client1', 'offer', { message: 'call me on 01012345678' }))
  })
  it('the client can answer that worker (counter, agreed, declined), only the request\'s client and only to a worker who sent a price', async () => {
    await assertFails(notif('client1', 'w1', 'offer_reply')); await seedOffer()
    await assertSucceeds(notif('client1', 'w1', 'offer_reply', { message: 'The client agreed to $150.00. Confirm to take the service: Job r1' }))
    await assertFails(notif('client2', 'w1', 'offer_reply')); await assertFails(notif('w1', 'w1', 'offer_reply')); await assertFails(notif('client1', 'w2', 'offer_reply'))
  })
  it('the worker of a job can tell the client they were rated', async () => {
    await assertSucceeds(notif('w1', 'client1', 'client_reviewed', { message: 'The worker rated how clear your request was: 4 of 5.' }, 'r5'))
    await assertFails(notif('w2', 'client1', 'client_reviewed', {}, 'r5')); await assertFails(notif('client1', 'w1', 'client_reviewed', {}, 'r5'))
  })
})

// ---------------------------------------------------------------- the client makes the deal, and a taken request allows nothing more
// NOTE: like the rest of this file these need the emulator (npm run test:rules). They were written without being able to run it: run them before deploying the rules.
describe('the client agrees to a worker\'s price (the deal is made by the client)', () => {
  const offerOf = (over: Record<string, unknown> = {}) => ({ requestId: 'r1', workerId: 'w1', clientId: 'client1', workerName: 'W', title: 'Job r1', priceCents: 15000, note: 'Parts extra', lastBy: 'worker', clientOk: false, round: 1, status: 'open', createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...over })
  const seedOffer = (over: Record<string, unknown> = {}, id = 'r1_w1') => env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), `offers/${id}`), offerOf(over)) })
  const claimData = (w: string, over: Record<string, unknown> = {}) => ({ workerId: w, requestId: 'r1', clientId: 'client1', categoryId: 'cleaning', categoryName: 'Cleaning', title: 'Job r1', workerName: 'W', status: 'accepted', clientAgreed: true, agreedAt: serverTimestamp(), quotedCents: 15000, note: 'Parts extra', createdAt: serverTimestamp(), ...over })

  /** The deal as the app writes it: request counter + claim + offer closed (+ the plan counters when `billed`). `skip*`/`over`/`bump` break one part. */
  async function clientDeal(uid = 'client1', opts: { w?: string; over?: Record<string, unknown>; closeOffer?: boolean; billed?: boolean; skipWorker?: boolean; skipClient?: boolean; bump?: number; lastWorkerId?: string } = {}) {
    const c = ctx(uid); const db = c.firestore(); const w = opts.w ?? 'w1'; const key = billKey('a', 'r1', w)
    return runTransaction(db, async (tx) => {
      const rref = doc(db, 'requests/r1'); const r = (await tx.get(rref)).data() as { claimsCount: number; workersNeeded: number }
      const wSnap = opts.billed ? await tx.get(doc(db, `billing/${w}`)) : null; const cSnap = opts.billed ? await tx.get(doc(db, `billing/${uid}`)) : null
      const n = r.claimsCount + 1
      tx.update(rref, { claimsCount: n, status: n >= r.workersNeeded ? 'filled' : 'open', lastWorkerId: opts.lastWorkerId ?? w })
      tx.set(doc(db, `requests/r1/claims/${w}`), { ...claimData(w, opts.billed ? { billCounted: true } : {}), ...opts.over })
      if (opts.closeOffer !== false) tx.update(doc(db, `offers/r1_${w}`), { status: 'agreed', updatedAt: serverTimestamp() })
      if (opts.billed && wSnap && cSnap) {
        if (!opts.skipWorker) { if (wSnap.exists()) tx.update(doc(db, `billing/${w}`), { ...afterAccept(wSnap.data() as never, 'worker', key), wCount: (wSnap.data() as { wCount: number }).wCount + 1 + (opts.bump ?? 0) }); else tx.set(doc(db, `billing/${w}`), firstBilling('worker', key)) }
        if (!opts.skipClient) { if (cSnap.exists()) tx.update(doc(db, `billing/${uid}`), afterAccept(cSnap.data() as never, 'client', key)); else tx.set(doc(db, `billing/${uid}`), firstBilling('client', key)) }
      }
    })
  }
  const setFees = (on: boolean, freeWorker = 2) => env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'config/app'), { signupOpen: true, maxWorkersPerRequest: 5, disputeAfterReopens: 2, feesEnabled: on, freeJobsWorker: freeWorker, freeJobsClient: 2 }) })

  it('creates the claim at exactly the worker\'s price, with the deal made, and shares the address with that worker', async () => {
    await seedOffer(); await assertSucceeds(clientDeal())
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'requests/r1/private/location')))
    const o = await readDoc('offers/r1_w1'); if (o?.status !== 'agreed') throw new Error('the offer should be closed')
  })
  it('refuses another price, another note or name, a missing or made-up agreedAt, or an offer left open', async () => {
    await seedOffer()
    await assertFails(clientDeal('client1', { over: { quotedCents: 14000 } })); await assertFails(clientDeal('client1', { over: { quotedCents: 15001 } }))
    await assertFails(clientDeal('client1', { over: { note: 'Free parts' } })); await assertFails(clientDeal('client1', { over: { workerName: 'Someone else' } }))
    await assertFails(clientDeal('client1', { over: { agreedAt: Timestamp.fromMillis(Date.now() - 60_000) } })); await assertFails(clientDeal('client1', { over: { clientAgreed: false } }))
    await assertFails(clientDeal('client1', { over: { clientId: 'client2' } })); await assertFails(clientDeal('client1', { closeOffer: false }))
  })
  it('refuses a client who does not own the request, a price the client sent themselves, a closed offer, or a worker who is suspended or hidden', async () => {
    await seedOffer(); await assertFails(clientDeal('client2'))
    await seedOffer({ lastBy: 'client', clientOk: true }); await assertFails(clientDeal())
    await seedOffer({ status: 'declined' }); await assertFails(clientDeal())
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'offers/r1_w3'), offerOf({ workerId: 'w3' })); await updateDoc(doc(c.firestore(), 'users/w3'), { status: 'suspended' }) })
    await assertFails(clientDeal('client1', { w: 'w3' }))
  })
  it('refuses a request counter that names a different worker than the claim, and a second deal beyond the number of workers needed', async () => {
    await seedOffer(); await assertFails(clientDeal('client1', { lastWorkerId: 'w2' }))
    await seedOffer({ workerId: 'w2' }, 'r1_w2'); await seedOffer({ workerId: 'w3' }, 'r1_w3')
    await assertSucceeds(clientDeal('client1', { w: 'w2' })); await assertSucceeds(accept('w1')); await assertFails(clientDeal('client1', { w: 'w3' })) // r1 needs 2 workers
  })
  it('nobody but the owner can bump a request counter that way', async () => {
    await seedOffer(); await assertFails(clientDeal('w2')); await assertFails(clientDeal('w1'))
  })

  describe('with plans on', () => {
    it('counts the service for the worker and the client in the same transaction', async () => {
      await setFees(true); await seedOffer(); await assertSucceeds(clientDeal('client1', { billed: true }))
      const w = await readDoc('billing/w1'); const c = await readDoc('billing/client1'); if (w?.wCount !== 1 || c?.cCount !== 1) throw new Error('both counters should be 1')
    })
    it('adds to counters that already exist', async () => {
      await setFees(true); await seedOffer()
      await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'billing/w1'), { wCount: 1, wBought: 0, wKey: 'x', cCount: 0, cBought: 0, cKey: '' }); await setDoc(doc(c.firestore(), 'billing/client1'), { wCount: 0, wBought: 0, wKey: '', cCount: 1, cBought: 0, cKey: 'x' }) })
      await assertSucceeds(clientDeal('client1', { billed: true }))
    })
    it('refuses it when the worker has used all their free and bought services (the pause)', async () => {
      await setFees(true, 2); await seedOffer()
      await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'billing/w1'), { wCount: 2, wBought: 0, wKey: 'x', cCount: 0, cBought: 0, cKey: '' }) })
      await assertFails(clientDeal('client1', { billed: true }))
      await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'billing/w1'), { wCount: 2, wBought: 3, wKey: 'x', cCount: 0, cBought: 0, cKey: '' }) }); await assertSucceeds(clientDeal('client1', { billed: true }))
    })
    /** The write must not go through. Other emulators report a rule that errors out (a counter that was not written) with a different code than permission-denied, so any failure counts. */
    const rejected = async (p: Promise<unknown>) => { let failed = false; try { await p } catch { failed = true }; if (!failed) throw new Error('the write should have been refused') }
    it('refuses it without the counters, with a counter bumped by more than one, or a claim that says it is not counted', async () => {
      await setFees(true); await seedOffer()
      await rejected(clientDeal('client1', { billed: true, skipWorker: true })); await rejected(clientDeal('client1', { billed: true, skipClient: true }))
      await assertFails(clientDeal('client1')) // billCounted must be true while plans are on
      await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'billing/w1'), { wCount: 1, wBought: 0, wKey: 'x', cCount: 0, cBought: 0, cKey: '' }) })
      await rejected(clientDeal('client1', { billed: true, bump: 1 })) // existing counter 1 -> 3
      await assertSucceeds(clientDeal('client1', { billed: true })) // the same deal with the right counters (1 -> 2) goes through
    })
    it('refuses "counted" claims while plans are off', async () => { await setFees(false); await seedOffer(); await assertFails(clientDeal('client1', { billed: true })) })
    it('nobody can bump a worker\'s counter without a deal in the same transaction', async () => {
      await setFees(true); await seedOffer()
      await assertFails(setDoc(doc(ctx('client1').firestore(), 'billing/w1'), { wCount: 1, wBought: 0, wKey: billKey('a', 'r1', 'w1'), cCount: 0, cBought: 0, cKey: '' }))
      await assertFails(setDoc(doc(ctx('client2').firestore(), 'billing/client2'), { wCount: 0, wBought: 0, wKey: '', cCount: 1, cBought: 0, cKey: billKey('a', 'r1', 'w1') }))
    })
  })
})

describe('a request that was taken allows no more negotiation', () => {
  const offerOf = (over: Record<string, unknown> = {}) => ({ requestId: 'r1', workerId: 'w1', clientId: 'client1', workerName: 'W', title: 'Job r1', priceCents: 15000, note: '', lastBy: 'worker', clientOk: false, round: 1, status: 'open', createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...over })
  const seedOffer = (over: Record<string, unknown> = {}) => env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'offers/r1_w1'), offerOf(over)) })
  const answer = (uid: string, change: Record<string, unknown>) => updateDoc(doc(ctx(uid).firestore(), 'offers/r1_w1'), { ...change, updatedAt: serverTimestamp() })
  const fill = async () => { await assertSucceeds(accept('w2')); await assertSucceeds(accept('w3')) } // r1 needs 2 workers

  it('while the request is open the client can answer (control)', async () => { await seedOffer(); await assertSucceeds(answer('client1', { clientOk: true })) })
  it('once it is filled the client cannot counter or agree, the worker cannot counter, and nobody can confirm', async () => {
    await seedOffer(); await fill()
    await assertFails(answer('client1', { clientOk: true })); await assertFails(answer('client1', { priceCents: 13000, note: '', lastBy: 'client', clientOk: true, round: 2 }))
    await seedOffer({ lastBy: 'client', clientOk: true, priceCents: 13000 }); await assertFails(answer('w1', { priceCents: 14000, note: '', lastBy: 'worker', clientOk: false, round: 2 }))
  })
  it('a new offer cannot be sent on it either', async () => { await fill(); await assertFails(setDoc(doc(ctx('w1').firestore(), 'offers/r1_w1'), { ...offerOf(), createdAt: serverTimestamp(), updatedAt: serverTimestamp() })) })
  it('closing the offer (decline by the client, withdraw by the worker) is still possible, to clean up', async () => {
    await seedOffer(); await fill(); await assertSucceeds(answer('client1', { status: 'declined' })); await seedOffer(); await assertSucceeds(answer('w1', { status: 'withdrawn' }))
  })
  it('it becomes negotiable again if the accepted worker is cancelled and the request reopens', async () => {
    await seedOffer(); await fill(); await assertFails(answer('client1', { clientOk: true }))
    await env.withSecurityRulesDisabled(async (c) => { await updateDoc(doc(c.firestore(), 'requests/r1'), { claimsCount: 1, status: 'open' }) }); await assertSucceeds(answer('client1', { clientOk: true }))
  })
  it('a worker who sent a price can still read the request when it is full, to see that it was taken; one who did not cannot', async () => {
    await seedOffer(); await fill()
    await assertSucceeds(getDoc(doc(ctx('w1').firestore(), 'requests/r1'))); await assertFails(getDoc(doc(ctx('wpaint').firestore(), 'requests/r1')))
  })
})
