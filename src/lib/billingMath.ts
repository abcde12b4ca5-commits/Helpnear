// Commission maths. Pure functions (no Firebase), so they are easy to test and the same rules can be mirrored in the edge worker.
//
// How it works (see docs/commission.md):
//  - A job is counted when a worker accepts a request: +1 for the worker and +1 for the client, with the price at acceptance.
//  - A cancellation takes that job back out (never below zero).
//  - When a count reaches the admin's number, that person is paused: a worker cannot accept new requests, a client cannot post new ones.
//  - Paying the commission subtracts one cycle (the admin's number of jobs) and the matching amount, so jobs above the limit carry over.
import type { AppConfig } from './types'

export type Side = 'worker' | 'client'

/** Counters live in billing/{userId}. w* are the person's worker side, c* their client side (a person has one role, the other side stays 0). */
export interface BillingDoc { wCount: number; wCents: number; wKey: string; cCount: number; cCents: number; cKey: string }

export const EMPTY_BILLING: BillingDoc = { wCount: 0, wCents: 0, wKey: '', cCount: 0, cCents: 0, cKey: '' }

/** The marker written with every counter change; the rules use it to tie the change to one claim. a = accepted, x = cancelled. */
export const billKey = (kind: 'a' | 'x', requestId: string, workerId: string): string => `${kind}:${requestId}:${workerId}`

export const every = (cfg: AppConfig, side: Side): number => Math.max(1, Math.floor(side === 'worker' ? cfg.billingWorkerEvery : cfg.billingClientEvery))

export function countOf(b: BillingDoc | null | undefined, side: Side): number {
  const d = b ?? EMPTY_BILLING
  return side === 'worker' ? d.wCount : d.cCount
}
export function centsOf(b: BillingDoc | null | undefined, side: Side): number {
  const d = b ?? EMPTY_BILLING
  return side === 'worker' ? d.wCents : d.cCents
}

/** True when commissions are on and this side has reached the admin's number of jobs. */
export function isPaused(cfg: AppConfig, b: BillingDoc | null | undefined, side: Side): boolean {
  return cfg.feesEnabled === true && countOf(b, side) >= every(cfg, side)
}

/** Counter fields after one more job was accepted at `cents`. */
export function afterAccept(b: BillingDoc | null | undefined, side: Side, cents: number, key: string): Partial<BillingDoc> {
  return side === 'worker'
    ? { wCount: countOf(b, side) + 1, wCents: centsOf(b, side) + cents, wKey: key }
    : { cCount: countOf(b, side) + 1, cCents: centsOf(b, side) + cents, cKey: key }
}

/** Counter fields after a counted job was cancelled. Never below zero. */
export function afterCancel(b: BillingDoc | null | undefined, side: Side, cents: number, key: string): Partial<BillingDoc> {
  const n = countOf(b, side)
  const c = centsOf(b, side)
  return side === 'worker'
    ? { wCount: n > 0 ? n - 1 : 0, wCents: c - cents >= 0 ? c - cents : 0, wKey: key }
    : { cCount: n > 0 ? n - 1 : 0, cCents: c - cents >= 0 ? c - cents : 0, cKey: key }
}

/** A full document for the first time someone is counted (the other side starts at zero). */
export function firstBilling(side: Side, cents: number, key: string): BillingDoc {
  return side === 'worker'
    ? { wCount: 1, wCents: cents, wKey: key, cCount: 0, cCents: 0, cKey: '' }
    : { wCount: 0, wCents: 0, wKey: '', cCount: 1, cCents: cents, cKey: key }
}

/** What one cycle costs, in cents of a US dollar. percent: a share of the agreed prices of the counted jobs; fixed: a flat amount. */
export function commissionDueCents(cfg: AppConfig, side: Side, jobsCents: number): number {
  const type = side === 'worker' ? cfg.billingWorkerType : cfg.billingClientType
  const value = Math.max(0, Number(side === 'worker' ? cfg.billingWorkerValue : cfg.billingClientValue) || 0)
  return type === 'fixed' ? Math.round(value * 100) : Math.round((Math.max(0, jobsCents) * Math.min(100, value)) / 100)
}

/** After a successful payment: remove one cycle. `paidCount`/`paidCents` are what the invoice covered (a snapshot taken when it was created),
 *  so jobs accepted while the person was paying are not lost. Never below zero. */
export function afterPayment(b: BillingDoc | null | undefined, side: Side, paidCount: number, paidCents: number): Partial<BillingDoc> {
  const n = countOf(b, side)
  const c = centsOf(b, side)
  const nn = Math.max(0, n - Math.max(0, paidCount))
  const cc = Math.max(0, c - Math.max(0, paidCents))
  return side === 'worker' ? { wCount: nn, wCents: cc } : { cCount: nn, cCents: cc }
}

/** The invoice for the current cycle: the first `every` jobs. The cents are the counted total, scaled down when the count is above the limit. */
export function invoiceFor(cfg: AppConfig, b: BillingDoc | null | undefined, side: Side): { count: number; jobsCents: number; dueCents: number } {
  const n = countOf(b, side)
  const c = centsOf(b, side)
  const e = every(cfg, side)
  const count = Math.min(n, e)
  const jobsCents = n > 0 ? Math.round((c * count) / n) : 0
  return { count, jobsCents, dueCents: commissionDueCents(cfg, side, jobsCents) }
}
