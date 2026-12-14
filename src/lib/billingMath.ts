// Plans maths. Pure functions (no Firebase), so they are easy to test and the same rules are mirrored in the edge worker.
//
// How it works (see docs/commission.md):
//  - Everyone starts with a free allowance of jobs (Admin > Settings: freeJobsWorker / freeJobsClient). It is once per person, not monthly.
//  - A job is counted when a worker accepts a request: +1 for the worker and +1 for the client. A cancellation takes it back out (never below zero).
//  - When the count reaches the limit (free allowance + jobs bought), that person is paused: a worker cannot accept new requests,
//    a client cannot post new ones. Buying a plan adds its jobs to the limit and lifts the pause.
import type { AppConfig } from './types'

export type Side = 'worker' | 'client'

/** Counters live in billing/{userId}. w* is the person's worker side, c* their client side (a person has one role, the other side stays 0).
 *  Count = jobs counted so far, Bought = jobs bought in plans. Only the edge worker (payments) changes Bought. */
export interface BillingDoc { wCount: number; wBought: number; wKey: string; cCount: number; cBought: number; cKey: string }

export const EMPTY_BILLING: BillingDoc = { wCount: 0, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' }

/** The marker written with every counter change; the rules use it to tie the change to one claim. a = accepted, x = cancelled. */
export const billKey = (kind: 'a' | 'x', requestId: string, workerId: string): string => `${kind}:${requestId}:${workerId}`

export const countOf = (b: BillingDoc | null | undefined, side: Side): number => (side === 'worker' ? (b ?? EMPTY_BILLING).wCount : (b ?? EMPTY_BILLING).cCount)
export const boughtOf = (b: BillingDoc | null | undefined, side: Side): number => (side === 'worker' ? (b ?? EMPTY_BILLING).wBought : (b ?? EMPTY_BILLING).cBought)

/** The free allowance of one side, from the admin settings. */
export const freeJobs = (cfg: AppConfig, side: Side): number => Math.max(0, Math.floor(Number(side === 'worker' ? cfg.freeJobsWorker : cfg.freeJobsClient) || 0))

/** How many jobs this person may have counted in total: the free allowance plus everything bought. */
export const limitOf = (cfg: AppConfig, b: BillingDoc | null | undefined, side: Side): number => freeJobs(cfg, side) + boughtOf(b, side)

/** Jobs left before the pause (never negative). */
export const remaining = (cfg: AppConfig, b: BillingDoc | null | undefined, side: Side): number => Math.max(0, limitOf(cfg, b, side) - countOf(b, side))

/** True when plans are on and this side used up the limit. */
export const isPaused = (cfg: AppConfig, b: BillingDoc | null | undefined, side: Side): boolean => cfg.feesEnabled === true && countOf(b, side) >= limitOf(cfg, b, side)

/** Counter fields after one more job was accepted. */
export function afterAccept(b: BillingDoc | null | undefined, side: Side, key: string): Partial<BillingDoc> {
  return side === 'worker' ? { wCount: countOf(b, side) + 1, wKey: key } : { cCount: countOf(b, side) + 1, cKey: key }
}

/** Counter fields after a counted job was cancelled. Never below zero. */
export function afterCancel(b: BillingDoc | null | undefined, side: Side, key: string): Partial<BillingDoc> {
  const n = countOf(b, side)
  return side === 'worker' ? { wCount: n > 0 ? n - 1 : 0, wKey: key } : { cCount: n > 0 ? n - 1 : 0, cKey: key }
}

/** A full document for the first time someone is counted (the other side starts at zero). */
export function firstBilling(side: Side, key: string): BillingDoc {
  return side === 'worker'
    ? { wCount: 1, wBought: 0, wKey: key, cCount: 0, cBought: 0, cKey: '' }
    : { wCount: 0, wBought: 0, wKey: '', cCount: 1, cBought: 0, cKey: key }
}

/** After a paid plan: the jobs of the plan are added to the limit. */
export function afterPurchase(b: BillingDoc | null | undefined, side: Side, jobs: number): Partial<BillingDoc> {
  const add = Math.max(0, Math.floor(jobs))
  return side === 'worker' ? { wBought: boughtOf(b, side) + add } : { cBought: boughtOf(b, side) + add }
}

/** A plan an admin sells. Stored in packages/{id}. */
export interface PackageDoc { name: string; role: Side; jobs: number; priceCents: number; active: boolean; sort: number }
