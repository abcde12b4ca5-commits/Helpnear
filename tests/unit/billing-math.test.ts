import { describe, expect, it } from 'vitest'
import { afterAccept, afterCancel, afterPurchase, billKey, EMPTY_BILLING, firstBilling, freeJobs, isPaused, limitOf, remaining } from '../../src/lib/billingMath'
import type { AppConfig } from '../../src/lib/types'

// only the plan fields matter here (importing the full default config would pull in Firebase)
const cfg = (over: Partial<AppConfig> = {}): AppConfig => ({ feesEnabled: true, freeJobsWorker: 3, freeJobsClient: 2, ...over } as AppConfig)

describe('plan counters', () => {
  it('counts accepted jobs and pauses exactly when the free services are used up', () => {
    const c = cfg()
    let b = { ...EMPTY_BILLING }
    for (let i = 1; i <= 3; i++) {
      expect(isPaused(c, b, 'worker')).toBe(false) // jobs 1..3 can all be accepted
      b = { ...b, ...afterAccept(b, 'worker', billKey('a', `r${i}`, 'w')) }
    }
    expect(b.wCount).toBe(3)
    expect(isPaused(c, b, 'worker')).toBe(true) // the 4th is refused
    expect(isPaused(c, b, 'client')).toBe(false) // the other side is separate
    expect(remaining(c, b, 'worker')).toBe(0)
  })

  it('the free allowance can differ for workers and clients', () => {
    expect(freeJobs(cfg(), 'worker')).toBe(3)
    expect(freeJobs(cfg(), 'client')).toBe(2)
    expect(limitOf(cfg(), null, 'client')).toBe(2)
  })

  it('never pauses while plans are off', () => {
    expect(isPaused(cfg({ feesEnabled: false }), { ...EMPTY_BILLING, wCount: 99, cCount: 99 }, 'worker')).toBe(false)
    expect(isPaused(cfg({ feesEnabled: false }), { ...EMPTY_BILLING, wCount: 99, cCount: 99 }, 'client')).toBe(false)
  })

  it('buying a plan raises the limit and lifts the pause; plans stack', () => {
    const c = cfg()
    let b = { ...EMPTY_BILLING, wCount: 3 }
    expect(isPaused(c, b, 'worker')).toBe(true)
    b = { ...b, ...afterPurchase(b, 'worker', 20) }
    expect(b.wBought).toBe(20)
    expect(limitOf(c, b, 'worker')).toBe(23)
    expect(isPaused(c, b, 'worker')).toBe(false)
    expect(remaining(c, b, 'worker')).toBe(20)
    b = { ...b, ...afterPurchase(b, 'worker', 10) }
    expect(limitOf(c, b, 'worker')).toBe(33)
    expect(b.wCount).toBe(3) // buying never changes what was used
  })

  it('a cancellation gives the job back and never goes below zero', () => {
    let b = { ...EMPTY_BILLING, ...firstBilling('worker', billKey('a', 'r1', 'w')) }
    b = { ...b, ...afterCancel(b, 'worker', billKey('x', 'r1', 'w')) }
    expect(b.wCount).toBe(0)
    b = { ...b, ...afterCancel(b, 'worker', billKey('x', 'r2', 'w')) }
    expect(b.wCount).toBe(0)
  })

  it('a cancellation unpauses an account that was at the limit', () => {
    const c = cfg()
    const full = { ...EMPTY_BILLING, wCount: 3 }
    expect(isPaused(c, full, 'worker')).toBe(true)
    expect(isPaused(c, { ...full, ...afterCancel(full, 'worker', 'x:r:w') }, 'worker')).toBe(false)
  })

  it('first counters start the other side at zero', () => {
    expect(firstBilling('client', 'a:r:w')).toEqual({ wCount: 0, wBought: 0, wKey: '', cCount: 1, cBought: 0, cKey: 'a:r:w' })
  })
})
