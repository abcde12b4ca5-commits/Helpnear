import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { db } from './firebase'
import { cached, clearCache } from './cache'
import { sendNotification } from './notifications'
import type { ClientReviewDoc } from './types'

/** Average of a client's latest 20 reviews from workers (clarity of the request and its details). Computed on read, so it cannot be forged.
 *  Kept 5 minutes in memory, and cleared when a review is written. */
export function getClientRating(clientId: string): Promise<{ average: number; count: number }> {
  return cached(`clientRating:${clientId}`, 5 * 60_000, async () => {
    const snap = await getDocs(query(collection(db, 'clientReviews'), where('clientId', '==', clientId), orderBy('createdAt', 'desc'), limit(20)))
    const items = snap.docs.map((d) => d.data() as ClientReviewDoc)
    return { average: items.length ? items.reduce((a, r) => a + r.clarity, 0) / items.length : 0, count: items.length }
  })
}

export async function createClientReview(args: { requestId: string; workerId: string; clientId: string; clarity: number; text: string }): Promise<void> {
  await setDoc(doc(db, `clientReviews/${args.requestId}_${args.workerId}`), { ...args, createdAt: serverTimestamp() })
  clearCache(`clientRating:${args.clientId}`)
  void sendNotification({ toId: args.clientId, fromId: args.workerId, workerId: args.workerId, requestId: args.requestId, type: 'client_reviewed', message: `The worker rated how clear your request was: ${args.clarity} of 5.` })
}

/** The review this worker already left for this job, or null. */
export async function getMyClientReview(requestId: string, workerId: string): Promise<ClientReviewDoc | null> {
  const snap = await getDoc(doc(db, `clientReviews/${requestId}_${workerId}`))
  return snap.exists() ? ({ ...(snap.data() as Omit<ClientReviewDoc, 'id'>), id: snap.id }) : null
}
