import { doc, getDoc, type DocumentReference, type Transaction } from 'firebase/firestore'
import { db } from './firebase'
import { afterAccept, afterCancel, billKey, firstBilling, type BillingDoc, type Side } from './billingMath'

export * from './billingMath'

export const billingRef = (uid: string): DocumentReference => doc(db, `billing/${uid}`)

/** The signed-in person's own counters (null when they have none yet). One read. */
export async function getBilling(uid: string): Promise<BillingDoc | null> {
  const snap = await getDoc(billingRef(uid))
  return snap.exists() ? ({ ...(snap.data() as BillingDoc) }) : null
}

/** Message shown when a paused account tries to accept (worker) or post (client). */
export class BillingPausedError extends Error {
  constructor(public side: Side) {
    super(side === 'worker'
      ? 'Your account is paused until you pay your commission. Open "My commission" to pay, and you can accept requests again right away.'
      : 'You cannot post new requests until you pay your commission. Open "My commission" to pay, and you can post again right away.')
    this.name = 'BillingPausedError'
  }
}

type Existing = { exists: boolean; data: BillingDoc | null }
export const readBilling = async (tx: Transaction, uid: string): Promise<Existing> => {
  const s = await tx.get(billingRef(uid))
  return { exists: s.exists(), data: s.exists() ? (s.data() as BillingDoc) : null }
}

/** Inside a transaction: count one accepted job for a person (creates their counters the first time). Reads must already be done. */
export function writeAccept(tx: Transaction, uid: string, side: Side, cur: Existing, cents: number, requestId: string, workerId: string): void {
  const key = billKey('a', requestId, workerId)
  if (cur.exists) tx.update(billingRef(uid), afterAccept(cur.data, side, cents, key))
  else tx.set(billingRef(uid), firstBilling(side, cents, key))
}

/** Inside a transaction: take one counted job back out after a cancellation. */
export function writeCancel(tx: Transaction, uid: string, side: Side, cur: Existing, cents: number, requestId: string, workerId: string): void {
  if (!cur.exists) return
  tx.update(billingRef(uid), afterCancel(cur.data, side, cents, billKey('x', requestId, workerId)))
}
