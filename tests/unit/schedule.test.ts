import { describe, expect, it } from 'vitest'
import { MIN_LEAD_MINUTES, localInput, scheduleLimits } from '../../src/lib/schedule'

// The field has no step attribute: the browser accepts every whole minute between min and max.
describe('request time field', () => {
  it('min is the next whole minute at least MIN_LEAD_MINUTES ahead, for any clock time', () => {
    for (const t of ['2026-12-04T13:07:00', '2026-12-04T13:07:41', '2026-12-04T23:59:59', '2026-03-29T01:44:10']) {
      const now = new Date(t).getTime(); const { min } = scheduleLimits(now)
      const diff = new Date(min).getTime() - now
      expect(diff, t).toBeGreaterThanOrEqual(MIN_LEAD_MINUTES * 60_000)
      expect(diff, t).toBeLessThan((MIN_LEAD_MINUTES + 1) * 60_000)
    }
  })
  it('an exact time such as 10:00 AM or 10:07 PM is inside the window (the 9:50 / 10:05 bug)', () => {
    const now = new Date('2026-12-04T14:17:00').getTime(); const { min, max } = scheduleLimits(now)
    for (const v of ['2026-12-12T10:00', '2026-12-04T22:07', '2026-12-04T14:20']) expect(v >= min && v <= max, v).toBe(true)
  })
  it('a time before the lead time is outside the window', () => {
    const now = new Date('2026-12-04T14:17:00').getTime(); const { min } = scheduleLimits(now)
    expect(localInput(new Date(now + 60_000)) < min).toBe(true)
  })
  it('max is at most 29 days ahead', () => {
    const now = new Date('2026-12-04T13:07:00').getTime()
    expect(new Date(scheduleLimits(now).max).getTime() - now).toBeLessThanOrEqual(29 * 86_400_000)
  })
})
