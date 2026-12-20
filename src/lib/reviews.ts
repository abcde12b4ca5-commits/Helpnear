import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { db } from './firebase'
import { cached, clearCache } from './cache'
import { sendNotification } from './notifications'
import { notifyEvent } from './push'
import type { ReviewDoc } from './types'

const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, n) => a + n, 0) / xs.length : null)

/** Aggregates are computed on read (last 20 reviews) so they cannot be forged. Costs up to 20 reads per profile view.
 *  `punctuality` and `quality` average only the reviews that have them (older reviews have just the overall stars). */
export function getWorkerReviews(workerId: string): Promise<{ items: ReviewDoc[]; average: number | null; punctuality: number | null; quality: number | null }> {
  // Kept 5 minutes in memory (cleared when a review is written), so reopening a profile or a request does not re-read the 20 reviews.
  return cached(`reviews:${workerId}`, 5 * 60_000, async () => {
    const snap = await getDocs(query(collection(db, 'reviews'), where('workerId', '==', workerId), orderBy('createdAt', 'desc'), limit(20)))
    const items = snap.docs.map((d) => ({ ...(d.data() as Omit<ReviewDoc, 'id'>), id: d.id }))
    return {
      items, average: avg(items.map((r) => r.rating)),
      punctuality: avg(items.flatMap((r) => (r.punctuality ? [r.punctuality] : []))), quality: avg(items.flatMap((r) => (r.quality ? [r.quality] : []))),
    }
  })
}

/** The client rates the worker on keeping the appointment time and on the quality of the work (1 to 5 each). The overall stars are their rounded average. One review per job. */
export async function createReview(args: { requestId: string; workerId: string; clientId: string; punctuality: number; quality: number; text: string }) {
  const rating = Math.round((args.punctuality + args.quality) / 2)
  await setDoc(doc(db, `reviews/${args.requestId}_${args.workerId}`), { ...args, rating, createdAt: serverTimestamp() })
  clearCache(`reviews:${args.workerId}`) // the new review must show up right away
  // the worker hears about it (best effort, after the review is saved)
  void sendNotification({ toId: args.workerId, fromId: args.clientId, workerId: args.workerId, requestId: args.requestId, type: 'reviewed', message: `You got a new ${rating}-star review.` })
  void notifyEvent('reviewed', args.requestId, args.workerId)
}

/** The review a client already left for this job, or null. */
export async function getMyReview(requestId: string, workerId: string): Promise<ReviewDoc | null> {
  const snap = await getDoc(doc(db, `reviews/${requestId}_${workerId}`))
  return snap.exists() ? ({ ...(snap.data() as Omit<ReviewDoc, 'id'>), id: snap.id }) : null
}

/** Rating of several workers at once (last 20 reviews each, read live so it cannot be forged). Workers without reviews get count 0. */
export async function getRatings(workerIds: string[]): Promise<Record<string, { average: number; count: number }>> {
  const unique = [...new Set(workerIds)]
  const out: Record<string, { average: number; count: number }> = {}
  await Promise.all(unique.map(async (id) => {
    try { const { items, average } = await getWorkerReviews(id); out[id] = { average: average ?? 0, count: items.length } } catch { out[id] = { average: 0, count: 0 } }
  }))
  return out
}
