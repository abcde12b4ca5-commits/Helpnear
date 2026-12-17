import { collection, getDocs, limit, query, where } from 'firebase/firestore'
import { auth, db, WORKER_URL } from './firebase'
import type { PackageDoc, Side } from './billingMath'

export interface InvoiceRow { id: string; side: Side; packageName: string; jobs: number; chargeCents: number; status: 'pending' | 'paid'; createdAt: number; paidAt: number }
export interface PackageRow extends PackageDoc { id: string }

/** Asks the edge worker for the payment page of a plan. The plan and its price are read on the server, never sent from here. */
export async function startCheckout(packageId: string): Promise<{ url?: string }> {
  if (!WORKER_URL || !auth.currentUser) throw new Error('Payments are not available right now. Please try again later.')
  const idToken = await auth.currentUser.getIdToken()
  const res = await fetch(`${WORKER_URL}/billing/checkout`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: JSON.stringify({ packageId }) })
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
  if (!res.ok) throw new Error(data.error ?? 'The payment page could not be opened. Please try again.')
  return data
}

const toPackage = (id: string, x: Record<string, unknown>): PackageRow => ({
  id, name: String(x.name ?? ''), role: x.role === 'client' ? 'client' : 'worker', jobs: Number(x.jobs) || 0, priceCents: Number(x.priceCents) || 0, active: x.active === true, sort: Number(x.sort) || 0,
})

/** The plans a person can buy (their role, switched on), cheapest first. Filtered here so no index is needed. */
export async function listPlansFor(role: Side): Promise<PackageRow[]> {
  const snap = await getDocs(query(collection(db, 'packages'), where('role', '==', role), limit(30)))
  return snap.docs.map((d) => toPackage(d.id, d.data())).filter((p) => p.active && p.jobs > 0).sort((a, b) => a.sort - b.sort || a.priceCents - b.priceCents)
}

/** Admin: every plan, switched on or off. */
export async function listAllPlans(): Promise<PackageRow[]> {
  const snap = await getDocs(query(collection(db, 'packages'), limit(100)))
  return snap.docs.map((d) => toPackage(d.id, d.data())).sort((a, b) => a.role.localeCompare(b.role) || a.sort - b.sort || a.priceCents - b.priceCents)
}

export const toInvoice = (id: string, x: Record<string, unknown> & { createdAt?: { toMillis?: () => number }; paidAt?: { toMillis?: () => number } }): InvoiceRow => ({
  id, side: x.side === 'client' ? 'client' : 'worker', packageName: String(x.packageName ?? ''), jobs: Number(x.jobs) || 0, chargeCents: Number(x.chargeCents) || 0,
  status: x.status === 'paid' ? 'paid' : 'pending', createdAt: x.createdAt?.toMillis?.() ?? 0, paidAt: x.paidAt?.toMillis?.() ?? 0,
})

/** The person's own invoices, newest first (sorted here so no extra index is needed). */
export async function listMyInvoices(uid: string): Promise<InvoiceRow[]> {
  const snap = await getDocs(query(collection(db, 'invoices'), where('userId', '==', uid), limit(20)))
  return snap.docs.map((d) => toInvoice(d.id, d.data())).sort((a, b) => b.createdAt - a.createdAt)
}

export const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`
