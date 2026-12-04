// Date and time helpers for the "when" field of a request.
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** Earliest appointment the app accepts, counted from the moment of posting. Firestore rules refuse anything within 1 minute, so this leaves 1 minute for clock differences. */
export const MIN_LEAD_MINUTES = 2

/** Value for <input type="datetime-local"> in the browser's own time zone. */
export const localInput = (d: Date): string => new Date(d.getTime() - d.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16)

const ceilMinute = (ms: number) => Math.ceil(ms / MINUTE) * MINUTE
const floorMinute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE

/** min/max for the date field. The field has no step attribute (one minute), so the person can type any exact minute inside this window. */
export function scheduleLimits(nowMs: number): { min: string; max: string } {
  return { min: localInput(new Date(ceilMinute(nowMs + MIN_LEAD_MINUTES * MINUTE))), max: localInput(new Date(floorMinute(nowMs + 29 * DAY))) }
}
