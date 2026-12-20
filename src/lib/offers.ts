import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, type DocumentData, type QueryDocumentSnapshot } from 'firebase/firestore'
import { db } from './firebase'
import { BillingPausedError } from './billing'
import { formatCents } from './money'
import { sendNotification } from './notifications'
import { notifyEvent } from './push'
import { acceptRequest } from './requests'
import { canCounter } from './offerRules'
import type { OfferDoc, RequestDoc } from './types'

const toOffer = (d: QueryDocumentSnapshot<DocumentData>): OfferDoc => ({ ...(d.data() as Omit<OfferDoc, 'id'>), id: d.id })
const ref = (requestId: string, workerId: string) => doc(db, `offers/${requestId}_${workerId}`)
const newestFirst = (list: OfferDoc[]) => list.sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0))

/** The worker asks for a different price than the client posted. It does not take a worker slot, so another worker can still accept the posted price. */
export async function proposeOffer(args: { request: RequestDoc; workerId: string; workerName: string; priceCents: number; note: string }): Promise<void> {
  const { request: r, workerId, workerName, priceCents, note } = args
  if (!r.offerCents) throw new Error('This request has no posted price. Accept it with your price instead.')
  if (priceCents === r.offerCents) throw new Error('That is the price the client posted. Press "Accept request" instead.')
  if ((await getDoc(ref(r.id, workerId))).exists()) throw new Error('You already sent a price for this request.')
  await setDoc(ref(r.id, workerId), {
    requestId: r.id, workerId, clientId: r.clientId, workerName, title: r.title, priceCents, note,
    lastBy: 'worker', clientOk: false, round: 1, status: 'open', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  })
  void sendNotification({ toId: r.clientId, fromId: workerId, workerId, requestId: r.id, type: 'offer', message: `${workerName} suggests ${formatCents(priceCents)} instead of ${formatCents(r.offerCents)}: ${r.title}` })
  void notifyEvent('offer_from_worker', r.id)
}

/** A new price from one side (the client's counter, or the worker's answer to it). */
export async function counterOffer(o: OfferDoc, by: 'worker' | 'client', priceCents: number, note: string): Promise<void> {
  if (!canCounter(o)) throw new Error('No more price changes are possible on this offer. You can agree or decline.')
  await updateDoc(ref(o.requestId, o.workerId), { priceCents, note, lastBy: by, clientOk: by === 'client', round: o.round + 1, updatedAt: serverTimestamp() })
  if (by === 'client') {
    void sendNotification({ toId: o.workerId, fromId: o.clientId, workerId: o.workerId, requestId: o.requestId, type: 'offer_reply', message: `The client suggests ${formatCents(priceCents)}: ${o.title}` })
    void notifyEvent('offer_counter', o.requestId, o.workerId)
  } else {
    void sendNotification({ toId: o.clientId, fromId: o.workerId, workerId: o.workerId, requestId: o.requestId, type: 'offer', message: `${o.workerName} suggests ${formatCents(priceCents)}: ${o.title}` })
    void notifyEvent('offer_from_worker', o.requestId)
  }
}

/** The client agrees to the worker's price: the deal is made at once (the service is the worker's, the address is shared, the agreed price is the service price, and with plans on it is counted for the worker).
 *  If the one-step deal is refused (for example the plan counters could not be written), it falls back to the two-step way: the client agrees, then the worker confirms.
 *  Returns 'deal' or 'waiting' (the worker still has to confirm). */
export async function approveOffer(o: OfferDoc): Promise<'deal' | 'waiting'> {
  try {
    await acceptRequest({ requestId: o.requestId, workerId: o.workerId, workerName: o.workerName, note: '', via: 'offer', by: 'client' })
    return 'deal'
  } catch (e) {
    if (e instanceof BillingPausedError) throw new Error('This worker cannot take more services right now. Send your own price, or choose another worker.', { cause: e })
    if ((e as { code?: string }).code !== 'permission-denied') throw e
  }
  try { await updateDoc(ref(o.requestId, o.workerId), { clientOk: true, updatedAt: serverTimestamp() }) } catch (e) { throw new Error('This request is no longer open, or this price is no longer available.', { cause: e }) }
  void sendNotification({ toId: o.workerId, fromId: o.clientId, workerId: o.workerId, requestId: o.requestId, type: 'offer_reply', message: `The client agreed to ${formatCents(o.priceCents)}. Confirm to take the service: ${o.title}` })
  void notifyEvent('offer_agreed', o.requestId, o.workerId)
  return 'waiting'
}

export async function declineOffer(o: OfferDoc): Promise<void> {
  await updateDoc(ref(o.requestId, o.workerId), { status: 'declined', updatedAt: serverTimestamp() })
  void sendNotification({ toId: o.workerId, fromId: o.clientId, workerId: o.workerId, requestId: o.requestId, type: 'offer_reply', message: `The client declined the price: ${o.title}` })
  void notifyEvent('offer_declined', o.requestId, o.workerId)
}

export async function withdrawOffer(o: OfferDoc): Promise<void> {
  await updateDoc(ref(o.requestId, o.workerId), { status: 'withdrawn', updatedAt: serverTimestamp() })
}

/** The worker's open negotiations (one small query, only open ones). */
export async function getWorkerOffers(workerId: string): Promise<OfferDoc[]> {
  const snap = await getDocs(query(collection(db, 'offers'), where('workerId', '==', workerId), where('status', '==', 'open')))
  return newestFirst(snap.docs.map(toOffer))
}

/** For each open negotiation: is its request still open? (a request another worker took, or one that closed or expired, allows no more negotiating). One read per negotiation. */
export async function getOfferAvailability(list: OfferDoc[]): Promise<Record<string, boolean>> {
  const rows = await Promise.all(list.map(async (o): Promise<[string, boolean]> => {
    try {
      const s = await getDoc(doc(db, `requests/${o.requestId}`))
      const r = s.data() as Pick<RequestDoc, 'status' | 'expiresAt'> | undefined
      return [o.requestId, Boolean(r) && r?.status === 'open' && (r?.expiresAt?.toMillis() ?? 0) > Date.now()]
    } catch { return [o.requestId, false] }
  }))
  return Object.fromEntries(rows)
}

/** The open negotiations on all of a client's requests (one small query). */
export async function getClientOffers(clientId: string): Promise<OfferDoc[]> {
  const snap = await getDocs(query(collection(db, 'offers'), where('clientId', '==', clientId), where('status', '==', 'open')))
  return newestFirst(snap.docs.map(toOffer))
}
