import {
  Timestamp,
  collection,
  collectionGroup,
  count,
  doc,
  getAggregateFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  sum,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { db } from './firebase'
import { getAppConfig } from './catalog'
import { clearCache } from './cache'
import { BillingPausedError, getBilling, isPaused, readBilling, writeAccept, writeCancel } from './billing'
import { cityAreaMatches, haversineMiles } from './geo'
import { sendNotification } from './notifications'
import { notifyAdmin, notifyEvent, notifyNewRequest } from './push'
import type { ClaimDoc, ClaimStatus, LocationDoc, PhotosDoc, RequestDoc, StrikeDoc, Urgency, WorkerDoc } from './types'

const PAGE_SIZE = 20
export type Cursor = QueryDocumentSnapshot<DocumentData> | null

const toRequest = (d: QueryDocumentSnapshot<DocumentData>): RequestDoc => ({ ...(d.data() as Omit<RequestDoc, 'id'>), id: d.id })
const toClaim = (d: QueryDocumentSnapshot<DocumentData>): ClaimDoc => d.data() as ClaimDoc

// ---------------------------------------------------------------- client: create / list / close

export interface PositionInput {
  categoryId: string
  categoryName: string
  workersNeeded: number
  title: string
  description: string
  /** Up to two compressed photos (data URLs), see lib/photos.ts. */
  images: string[]
}

export interface NewRequestInput {
  clientId: string
  zip: string
  city: string
  state: string
  lat: number
  lng: number
  cell: string
  /** Neighborhood inside the city ('' = whole city). */
  area: string
  urgency: Urgency
  budgetRange: string
  /** When the client wants the work done. The request stays open for workers until then. */
  scheduledAt: Date
  /** Exact place (pin + address details + landmark). Kept in a private document, shown only to the client and the worker the client agrees to. */
  location: LocationDoc
  /** 1 to 5 positions. Same job for several people = one position with workersNeeded > 1. Different jobs = several positions. */
  positions: PositionInput[]
}

/** Seconds the client still has to wait before the next post (the rules allow one post per 60 seconds). 0 = can post now. */
export async function getPostCooldownSeconds(clientId: string): Promise<number> {
  try {
    const snap = await getDoc(doc(db, `rate/${clientId}`))
    const last = snap.exists() ? (snap.data().lastPostAt as Timestamp | undefined) : undefined
    return last ? Math.max(0, Math.ceil(60 - (Date.now() - last.toMillis()) / 1000)) : 0
  } catch { return 0 }
}

/** Posts all positions together (one request doc each, ids `${groupId}-${index}`). Returns the request ids. */
export async function createRequests(input: NewRequestInput): Promise<string[]> {
  // The two reads run at the same time (the config is usually already cached): one round trip less before the post is sent.
  const billingRead = getBilling(input.clientId)
  billingRead.catch(() => undefined) // if the config read fails first, this one must not become an unhandled rejection
  const config = await getAppConfig()
  // Plans: a client who used up the free jobs and every plan must buy one first. The rules enforce this too; this gives a clear message.
  if (config.feesEnabled && isPaused(config, await billingRead, 'client')) throw new BillingPausedError('client')
  const groupId = doc(collection(db, 'requests')).id // 20 letters and digits
  const { location, positions, scheduledAt, ...shared } = input
  // The request stays open until the appointment, so workers can accept any time before it.
  const when = Timestamp.fromDate(scheduledAt)
  const batch = writeBatch(db)
  batch.set(doc(db, `rate/${input.clientId}`), { lastPostAt: serverTimestamp(), groupId })
  const ids = positions.map((p, i) => {
    const ref = doc(db, `requests/${groupId}-${i}`)
    const { images, ...position } = p
    batch.set(ref, {
      ...shared, ...position,
      groupId, groupSize: positions.length,
      status: 'open',
      claimsCount: 0,
      matchKey: `${p.categoryId}|${input.cell}`,
      createdAt: serverTimestamp(),
      scheduledAt: when,
      expiresAt: when,
      promoted: false,
    })
    batch.set(doc(db, `requests/${ref.id}/private/location`), location)
    if (images.length > 0) batch.set(doc(db, `requests/${ref.id}/private/photos`), { images })
    return ref.id
  })
  await batch.commit()
  for (const id of ids) void notifyNewRequest(id) // best-effort push to matching workers (needs VITE_WORKER_URL)
  return ids
}

export async function getMyRequests(clientId: string, after: Cursor): Promise<{ items: RequestDoc[]; cursor: Cursor; done: boolean }> {
  const base = [where('clientId', '==', clientId), orderBy('createdAt', 'desc'), limit(PAGE_SIZE)]
  const snap = await getDocs(query(collection(db, 'requests'), ...(after ? [...base, startAfter(after)] : base)))
  return { items: snap.docs.map(toRequest), cursor: snap.docs[snap.docs.length - 1] ?? after, done: snap.size < PAGE_SIZE }
}

/** Stops new workers from accepting. Workers already accepted can still finish the job. */
export async function closeRequest(id: string) {
  await updateDoc(doc(db, `requests/${id}`), { status: 'closed' })
}

/**
 * The client cancels the whole request: every worker who accepted but has not marked the job done is released
 * (each one is notified), then the request is closed. Jobs already marked done stay: confirm or send them back first.
 */
export async function cancelRequest(requestId: string, claims: ClaimDoc[], reason: string): Promise<void> {
  for (const c of claims) if (c.status === 'accepted') await cancelClaim(c, 'client', reason)
  const fresh = await getDoc(doc(db, `requests/${requestId}`))
  const status = fresh.exists() ? (fresh.data() as RequestDoc).status : 'closed'
  if (status === 'open' || status === 'filled') await closeRequest(requestId)
}

/** Every worker who responded to this request (accepted, done, confirmed or cancelled). */
export async function getRequestClaims(requestId: string): Promise<ClaimDoc[]> {
  const snap = await getDocs(collection(db, `requests/${requestId}/claims`))
  return snap.docs.map(toClaim).sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0))
}

// ---------------------------------------------------------------- worker: feed

export interface FeedState {
  chunks: string[][]
  cursors: Cursor[]
  ended: boolean[]
}

/** Firestore `in` takes at most 30 values, so the worker's matchKeys are split into chunks of 30 (one query each). */
export function newFeedState(worker: WorkerDoc): FeedState {
  const chunks: string[][] = []
  for (let i = 0; i < worker.matchKeys.length; i += 30) chunks.push(worker.matchKeys.slice(i, i + 30))
  return { chunks, cursors: chunks.map(() => null), ended: chunks.map(() => false) }
}

/** Next page for every chunk that still has results, merged newest first and filtered by exact distance and expiry. */
export async function loadFeed(worker: WorkerDoc, state: FeedState): Promise<{ items: RequestDoc[]; state: FeedState; done: boolean }> {
  const perChunk = Math.min(PAGE_SIZE, Math.max(4, Math.floor(24 / Math.max(1, state.chunks.length))))
  const next: FeedState = { chunks: state.chunks, cursors: [...state.cursors], ended: [...state.ended] }
  const pages = await Promise.all(state.chunks.map(async (keys, i) => {
    if (state.ended[i]) return []
    const base = [where('matchKey', 'in', keys), where('status', '==', 'open'), orderBy('createdAt', 'desc'), limit(perChunk)]
    const snap = await getDocs(query(collection(db, 'requests'), ...(state.cursors[i] ? [...base, startAfter(state.cursors[i])] : base)))
    next.cursors[i] = snap.docs[snap.docs.length - 1] ?? state.cursors[i]
    next.ended[i] = snap.size < perChunk
    return snap.docs.map(toRequest)
  }))
  const now = Date.now()
  const items = pages.flat()
    .filter((r) => r.expiresAt.toMillis() > now && (worker.workMode === 'cities' ? cityAreaMatches(worker, r) : haversineMiles(worker.lat, worker.lng, r.lat, r.lng) <= worker.radiusMiles))
    .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))
  return { items, state: next, done: next.ended.every(Boolean) }
}

const MAX_DECLINED = 300
/** One small doc per worker (one read per session, one write per decline). Declining only hides the request for this worker. */
export async function getDeclined(workerId: string): Promise<string[]> {
  const snap = await getDoc(doc(db, `workers/${workerId}/private/declined`))
  return snap.exists() ? ((snap.data().ids as string[]) ?? []) : []
}

export async function declineRequest(workerId: string, current: string[], requestId: string): Promise<string[]> {
  const ids = [...current.filter((x) => x !== requestId), requestId].slice(-MAX_DECLINED)
  await setDoc(doc(db, `workers/${workerId}/private/declined`), { ids })
  return ids
}

/** Ids of the requests this worker already accepted (cancelled ones too). One small document, so opening the feed reads 1 document instead of up to 20 claims.
 *  null = not there yet or not readable: the caller falls back to the claims query and saves the answer. If the rules do not know this document
 *  yet (they have to be published once), it stops trying for the rest of the session instead of failing on every page. */
let claimedDocUsable = true
export async function getClaimedIds(workerId: string): Promise<string[] | null> {
  if (!claimedDocUsable) return null
  try {
    const snap = await getDoc(doc(db, `workers/${workerId}/private/claimed`))
    return snap.exists() ? ((snap.data().ids as string[]) ?? []) : null
  } catch { claimedDocUsable = false; return null }
}
export async function saveClaimedIds(workerId: string, ids: string[]): Promise<void> {
  if (!claimedDocUsable) return
  try { await setDoc(doc(db, `workers/${workerId}/private/claimed`), { ids: ids.slice(-MAX_DECLINED) }) } catch { claimedDocUsable = false }
}

// ---------------------------------------------------------------- claim lifecycle

const claimRef = (requestId: string, workerId: string) => doc(db, `requests/${requestId}/claims/${workerId}`)

/** Worker accepts a request with a price and a short scope note. Takes one of the client's open worker slots.
 *  With commissions on, the same transaction counts the job for the worker and for the client; a worker who reached the admin's number is paused. */
export async function acceptRequest(args: { requestId: string; workerId: string; workerName: string; quotedCents: number; note: string }): Promise<void> {
  const { requestId, workerId, workerName, quotedCents, note } = args
  let r!: RequestDoc
  const attempt = async (counting: boolean, config: Awaited<ReturnType<typeof getAppConfig>>): Promise<void> => {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, `requests/${requestId}`)
      let reqSnap, cSnap
      try { [reqSnap, cSnap] = await Promise.all([tx.get(reqRef), tx.get(claimRef(requestId, workerId))]) } catch (e) {
        // The rules let a worker read a request only while it is open (or once they have answered it), so a request that was just filled, cancelled or expired is refused here.
        // Say that, instead of the generic "Not allowed. Wait a minute between posts" that a permission error would turn into.
        if ((e as { code?: string }).code === 'permission-denied') throw new Error('This request is no longer open.', { cause: e })
        throw e
      }
      if (!reqSnap.exists()) throw new Error('This request no longer exists.')
      r = reqSnap.data() as RequestDoc
      if (cSnap.exists()) throw new Error('You already responded to this request.')
      if (r.status !== 'open' || r.expiresAt.toMillis() <= Date.now()) throw new Error('This request is no longer open.')
      if (r.claimsCount >= r.workersNeeded) throw new Error('This request already has all the workers it needs.')
      // all reads first (a transaction cannot read after it wrote)
      const [wb, cb] = counting ? await Promise.all([readBilling(tx, workerId), readBilling(tx, r.clientId)]) : [null, null]
      if (counting && isPaused(config, wb?.data, 'worker')) throw new BillingPausedError('worker')
      const n = r.claimsCount + 1
      tx.update(reqRef, { claimsCount: n, status: n >= r.workersNeeded ? 'filled' : 'open' })
      tx.set(claimRef(requestId, workerId), {
        workerId, requestId, clientId: r.clientId, categoryId: r.categoryId, categoryName: r.categoryName, title: r.title, workerName,
        status: 'accepted', clientAgreed: false, quotedCents, note, createdAt: serverTimestamp(),
        ...(r.scheduledAt ? { scheduledAt: r.scheduledAt } : {}),
        ...(counting ? { billCounted: true } : {}),
      })
      if (counting && wb && cb) {
        writeAccept(tx, workerId, 'worker', wb, requestId, workerId)
        writeAccept(tx, r.clientId, 'client', cb, requestId, workerId)
      }
    })
  }
  const config = await getAppConfig()
  try {
    await attempt(config.feesEnabled === true, config)
  } catch (e) {
    // The admin may have switched commissions on or off since this browser cached the settings: refresh them once and try again.
    if (e instanceof Error && (e as { code?: string }).code === 'permission-denied') {
      clearCache('config')
      const fresh = await getAppConfig()
      if (fresh.feesEnabled !== config.feesEnabled) await attempt(fresh.feesEnabled === true, fresh)
      else throw e
    } else throw e
  }
  void sendNotification({ toId: r.clientId, fromId: workerId, workerId, requestId, type: 'claim', message: `${workerName} accepted your request: ${r.title}` })
  void notifyEvent('accepted', requestId)
}

/** Worker changes price or scope while the job is still being agreed. Resets the client's agreement. */
export async function editQuote(args: { requestId: string; workerId: string; clientId: string; quotedCents: number; note: string }): Promise<void> {
  await updateDoc(claimRef(args.requestId, args.workerId), { quotedCents: args.quotedCents, note: args.note, clientAgreed: false })
  void sendNotification({ toId: args.clientId, fromId: args.workerId, workerId: args.workerId, requestId: args.requestId, type: 'claim', message: 'A worker updated the price or scope. Please review it.' })
  void notifyEvent('quote_updated', args.requestId)
}

/** Client agrees to the worker's price and scope. The worker can mark the job done only after this. */
export async function agreeClaim(c: ClaimDoc): Promise<void> {
  await updateDoc(claimRef(c.requestId, c.workerId), { clientAgreed: true })
  void sendNotification({ toId: c.workerId, fromId: c.clientId, workerId: c.workerId, requestId: c.requestId, type: 'agreed', message: `Price agreed for: ${c.title}. You can do the work.` })
  void notifyEvent('agreed', c.requestId, c.workerId)
}

/** Worker says the service was done and states the final amount. The client still has to confirm. */
export async function markDone(c: ClaimDoc, finalCents: number): Promise<void> {
  await updateDoc(claimRef(c.requestId, c.workerId), { status: 'done', finalCents, doneAt: serverTimestamp() })
  void sendNotification({ toId: c.clientId, fromId: c.workerId, workerId: c.workerId, requestId: c.requestId, type: 'done', message: `${c.workerName} marked the service as done: ${c.title}. Please confirm.` })
  void notifyEvent('done', c.requestId)
}

/** Client confirms the service was done. This is what counts in the worker's completed jobs and earnings. */
export async function confirmDone(c: ClaimDoc): Promise<void> {
  await updateDoc(claimRef(c.requestId, c.workerId), { status: 'confirmed', confirmedAt: serverTimestamp() })
  void sendNotification({ toId: c.workerId, fromId: c.clientId, workerId: c.workerId, requestId: c.requestId, type: 'confirmed', message: `The client confirmed the service: ${c.title}.` })
  void notifyEvent('confirmed', c.requestId, c.workerId)
}

/**
 * Client says the work is not done (or the amount is wrong): back to "accepted", the worker can mark it done again.
 * From the Nth time on (Admin > Settings: disputeAfterReopens) the job becomes a dispute that an admin decides.
 */
export async function reopenClaim(c: ClaimDoc): Promise<'reopened' | 'disputed'> {
  const config = await getAppConfig()
  const next = (c.reopenCount ?? 0) + 1
  const dispute = next >= config.disputeAfterReopens
  await updateDoc(claimRef(c.requestId, c.workerId), dispute
    ? { status: 'disputed', reopenCount: next, disputeBy: 'client', disputeReason: `The client said the work was not finished ${next} times.`, disputedAt: serverTimestamp() }
    : { status: 'accepted', reopenCount: next })
  void sendNotification({
    toId: c.workerId, fromId: c.clientId, workerId: c.workerId, requestId: c.requestId, type: 'reopened',
    message: dispute ? `This job is now under admin review: ${c.title}.` : `The client says the work is not finished: ${c.title}.`,
  })
  void notifyEvent('reopened', c.requestId, c.workerId)
  if (dispute) void notifyAdmin('dispute', c.requestId, c.workerId)
  return dispute ? 'disputed' : 'reopened'
}

/** Either side asks an admin to decide (price agreed, but work or payment is in disagreement). */
export async function openDispute(c: ClaimDoc, by: 'worker' | 'client', reason: string): Promise<void> {
  await updateDoc(claimRef(c.requestId, c.workerId), { status: 'disputed', disputeBy: by, disputeReason: reason, disputedAt: serverTimestamp() })
  void notifyAdmin('dispute', c.requestId, c.workerId)
  const toWorker = by === 'client'
  void sendNotification({
    toId: toWorker ? c.workerId : c.clientId, fromId: toWorker ? c.clientId : c.workerId, workerId: c.workerId, requestId: c.requestId,
    type: 'reopened', message: `The ${by} asked an admin to review: ${c.title}.`,
  })
  void notifyEvent(by === 'client' ? 'disputed_by_client' : 'disputed_by_worker', c.requestId, by === 'client' ? c.workerId : undefined) // the other person's phone hears about it too
}

/** Either side cancels before the job is marked done. Frees the worker slot so another worker can accept.
 *  A counted job is taken back out of both people's commission counters in the same transaction. */
export async function cancelClaim(c: ClaimDoc, by: 'worker' | 'client', reason: string, noShow = false): Promise<void> {
  await runTransaction(db, async (tx) => {
    const reqRef = doc(db, `requests/${c.requestId}`)
    const [reqSnap, cSnap] = await Promise.all([tx.get(reqRef), tx.get(claimRef(c.requestId, c.workerId))])
    if (!reqSnap.exists() || !cSnap.exists()) throw new Error('This job no longer exists.')
    const cur = cSnap.data() as ClaimDoc
    if (cur.status !== 'accepted') throw new Error('This job can no longer be cancelled.')
    const r = reqSnap.data() as RequestDoc
    const counted = cur.billCounted === true
    const [wb, cb] = counted ? await Promise.all([readBilling(tx, cur.workerId), readBilling(tx, cur.clientId)]) : [null, null]
    // cancelWasLate: the client had already agreed, so this cancellation counts as a strike (applied by the scheduled worker)
    tx.update(claimRef(c.requestId, c.workerId), noShow
      ? { status: 'cancelled', cancelledBy: by, cancelReason: reason, cancelledAt: serverTimestamp(), cancelWasLate: false, noShow: true }
      : { status: 'cancelled', cancelledBy: by, cancelReason: reason, cancelledAt: serverTimestamp(), cancelWasLate: cur.clientAgreed === true })
    tx.update(reqRef, { claimsCount: Math.max(0, r.claimsCount - 1), status: r.status === 'filled' ? 'open' : r.status, lastWorkerId: c.workerId })
    if (counted && wb && cb) {
      writeCancel(tx, cur.workerId, 'worker', wb, c.requestId, c.workerId)
      writeCancel(tx, cur.clientId, 'client', cb, c.requestId, c.workerId)
    }
  })
  const toWorker = by === 'client'
  void sendNotification({
    toId: toWorker ? c.workerId : c.clientId, fromId: toWorker ? c.clientId : c.workerId, workerId: c.workerId, requestId: c.requestId,
    type: toWorker ? 'cancelled_by_client' : 'cancelled_by_worker', message: noShow ? `The client reported that you did not show up: ${c.title}.` : `The ${by} cancelled: ${c.title}.`,
  })
  void notifyEvent(toWorker ? 'cancelled_by_client' : 'cancelled_by_worker', c.requestId, toWorker ? c.workerId : undefined)
}

// ---------------------------------------------------------------- dashboards

export async function getWorkerClaims(workerId: string, status: ClaimStatus | null, after: Cursor): Promise<{ items: ClaimDoc[]; cursor: Cursor; done: boolean }> {
  const base = [where('workerId', '==', workerId), ...(status ? [where('status', '==', status)] : []), orderBy('createdAt', 'desc'), limit(PAGE_SIZE)]
  const snap = await getDocs(query(collectionGroup(db, 'claims'), ...(after ? [...base, startAfter(after)] : base)))
  return { items: snap.docs.map(toClaim), cursor: snap.docs[snap.docs.length - 1] ?? after, done: snap.size < PAGE_SIZE }
}

export interface Stats { active: number; waitingConfirmation: number; completed: number; totalCents: number; requests?: number; openCents: number }

/** Counts and sums are computed by Firestore aggregation queries (about 1 read per 1000 matching docs), so they cannot be forged.
 *  Each figure is read on its own: if an aggregation fails (for example an index is still building), that figure falls back to a plain query
 *  (capped at 500 jobs) instead of blanking the whole dashboard. */
async function claimStats(field: 'workerId' | 'clientId', uid: string): Promise<Stats> {
  const q = (status: ClaimStatus) => query(collectionGroup(db, 'claims'), where(field, '==', uid), where('status', '==', status))
  const countOf = async (status: ClaimStatus): Promise<number> => {
    try { return (await getAggregateFromServer(q(status), { n: count() })).data().n } catch (e) {
      console.warn('count aggregation failed, using a plain query', status, e)
      return (await getDocs(query(q(status), limit(500)))).size
    }
  }
  const confirmed = async (): Promise<{ n: number; total: number }> => {
    try { const d = (await getAggregateFromServer(q('confirmed'), { n: count(), total: sum('finalCents') })).data(); return { n: d.n, total: d.total ?? 0 } } catch (e) {
      console.warn('sum aggregation failed, using a plain query', e)
      const snap = await getDocs(query(q('confirmed'), limit(500)))
      return { n: snap.size, total: snap.docs.reduce((acc, d) => acc + (Number(d.data().finalCents) || 0), 0) }
    }
  }
  // Price of the jobs still open (in progress + waiting for the client): a plain small query on the existing index, so no new index is needed.
  const openSum = async (status: ClaimStatus): Promise<number> => {
    try { return (await getDocs(query(q(status), limit(200)))).docs.reduce((acc, d) => acc + (Number(d.data().quotedCents) || 0), 0) } catch (e) { console.warn('open price failed', status, e); return 0 }
  }
  const [active, waiting, done, openA, openD] = await Promise.all([countOf('accepted'), countOf('done'), confirmed(), openSum('accepted'), openSum('done')])
  return { active, waitingConfirmation: waiting, completed: done.n, totalCents: done.total, openCents: openA + openD }
}

export const getWorkerStats = (uid: string) => claimStats('workerId', uid)

/** The user's own strikes (fair-use ledger), newest first. Only the owner and admins can read them. */
export async function getMyStrikes(uid: string): Promise<StrikeDoc[]> {
  const snap = await getDocs(query(collection(db, 'strikes'), where('userId', '==', uid), limit(50)))
  return snap.docs.map((d) => ({ ...(d.data() as Omit<StrikeDoc, 'id'>), id: d.id })).sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))
}

export async function getClientStats(uid: string): Promise<Stats> {
  const [s, r] = await Promise.all([
    claimStats('clientId', uid),
    getAggregateFromServer(query(collection(db, 'requests'), where('clientId', '==', uid)), { n: count() }),
  ])
  return { ...s, requests: r.data().n }
}

/** Hours after the appointment before the client may press "the worker did not come". */
const NO_SHOW_REASON = 'Worker did not show up'
export const noShowOpensAt = (c: ClaimDoc, afterHours: number): number | null => (c.scheduledAt ? c.scheduledAt.toMillis() + afterHours * 3600_000 : null)

/** The client says the agreed worker did not come. Only possible after the appointment plus the waiting time (the rules check it too).
 *  The slot is freed so another worker can accept, and the worker gets a no-show strike (two of them freeze the account, see Admin > Settings). */
export async function reportNoShow(c: ClaimDoc): Promise<void> {
  await cancelClaim(c, 'client', NO_SHOW_REASON, true)
}

/** Exact place of the work. Allowed for the client, admins, and a worker only after the client agreed to that worker. */
export async function getLocation(requestId: string): Promise<LocationDoc> {
  const snap = await getDoc(doc(db, `requests/${requestId}/private/location`))
  if (!snap.exists()) throw new Error('The address is not available yet. It is shared after the client agrees to your price.')
  return snap.data() as LocationDoc
}

/** Photos the client attached to a position (empty when there are none). */
export async function getPhotos(requestId: string): Promise<string[]> {
  try {
    const snap = await getDoc(doc(db, `requests/${requestId}/private/photos`))
    return snap.exists() ? ((snap.data() as PhotosDoc).images ?? []) : []
  } catch { return [] }
}
