import { describe, expect, it } from 'vitest'
import { afterAccept, afterCancel, afterPayment, billKey, commissionDueCents, EMPTY_BILLING, firstBilling, invoiceFor, isPaused } from '../../src/lib/billingMath'
import type { AppConfig } from '../../src/lib/types'

// only the commission fields matter here (importing the full default config would pull in Firebase)
const cfg = (over: Partial<AppConfig> = {}): AppConfig => ({
  feesEnabled: true, billingWorkerEvery: 3, billingClientEvery: 3,
  billingWorkerType: 'percent', billingClientType: 'percent', billingWorkerValue: 5, billingClientValue: 5, ...over,
} as AppConfig)

describe('commission counters', () => {
  it('counts accepted jobs and pauses exactly at the admin number', () => {
    const c = cfg()
    let b = { ...EMPTY_BILLING }
    for (let i = 1; i <= 3; i++) {
      expect(isPaused(c, b, 'worker')).toBe(false) // jobs 1..3 can all be accepted
      b = { ...b, ...afterAccept(b, 'worker', 10000, billKey('a', `r${i}`, 'w')) }
    }
    expect(b.wCount).toBe(3)
    expect(b.wCents).toBe(30000)
    expect(isPaused(c, b, 'worker')).toBe(true) // the 4th is refused
    expect(isPaused(c, b, 'client')).toBe(false) // the other side is separate
  })

  it('never pauses while commissions are off', () => {
    expect(isPaused(cfg({ feesEnabled: false }), { ...EMPTY_BILLING, wCount: 99, cCount: 99 }, 'worker')).toBe(false)
    expect(isPaused(cfg({ feesEnabled: false }), { ...EMPTY_BILLING, wCount: 99, cCount: 99 }, 'client')).toBe(false)
  })

  it('a cancellation takes the job back out and never goes below zero', () => {
    let b = { ...EMPTY_BILLING, ...firstBilling('worker', 10000, billKey('a', 'r1', 'w')) }
    b = { ...b, ...afterCancel(b, 'worker', 10000, billKey('x', 'r1', 'w')) }
    expect(b.wCount).toBe(0)
    expect(b.wCents).toBe(0)
    b = { ...b, ...afterCancel(b, 'worker', 10000, billKey('x', 'r2', 'w')) } // already zero (for example after a payment)
    expect(b.wCount).toBe(0)
    expect(b.wCents).toBe(0)
  })

  it('a cancellation unpauses an account that was at the limit', () => {
    const c = cfg()
    const full = { ...EMPTY_BILLING, wCount: 3, wCents: 30000 }
    expect(isPaused(c, full, 'worker')).toBe(true)
    expect(isPaused(c, { ...full, ...afterCancel(full, 'worker', 10000, 'x:r:w') }, 'worker')).toBe(false)
  })

  it('computes the amount: percent of the agreed prices, or a fixed dollar amount', () => {
    expect(commissionDueCents(cfg({ billingWorkerType: 'percent', billingWorkerValue: 5 }), 'worker', 30000)).toBe(1500) // 5% of $300 = $15
    expect(commissionDueCents(cfg({ billingWorkerType: 'fixed', billingWorkerValue: 7.5 }), 'worker', 30000)).toBe(750) // $7.50, whatever the prices
    expect(commissionDueCents(cfg({ billingClientType: 'percent', billingClientValue: 2.5 }), 'client', 10000)).toBe(250)
    expect(commissionDueCents(cfg({ billingWorkerType: 'percent', billingWorkerValue: 250 }), 'worker', 10000)).toBe(10000) // a share above 100% is capped at 100%
    expect(commissionDueCents(cfg({ billingWorkerType: 'percent', billingWorkerValue: -5 }), 'worker', 10000)).toBe(0)
  })

  it('the invoice covers one cycle; jobs above the limit carry over after payment', () => {
    const c = cfg({ billingClientType: 'percent', billingClientValue: 10 })
    const b = { ...EMPTY_BILLING, cCount: 5, cCents: 50000 } // 5 jobs of $100 although the limit is 3
    const inv = invoiceFor(c, b, 'client')
    expect(inv.count).toBe(3)
    expect(inv.jobsCents).toBe(30000)
    expect(inv.dueCents).toBe(3000) // 10% of $300
    const after = { ...b, ...afterPayment(b, 'client', inv.count, inv.jobsCents) }
    expect(after.cCount).toBe(2) // two jobs carry into the next cycle
    expect(after.cCents).toBe(20000)
    expect(isPaused(c, after, 'client')).toBe(false)
  })

  it('a payment never takes a counter below zero', () => {
    const after = afterPayment({ ...EMPTY_BILLING, wCount: 1, wCents: 500 }, 'worker', 3, 30000)
    expect(after).toEqual({ wCount: 0, wCents: 0 })
  })

  it('an empty account owes nothing', () => {
    expect(invoiceFor(cfg(), null, 'worker')).toEqual({ count: 0, jobsCents: 0, dueCents: 0 })
  })
})
