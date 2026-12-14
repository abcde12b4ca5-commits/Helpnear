// Same rule as cityAreaMatches in src/lib/geo.ts (the feed), so a worker is pushed exactly the requests that would show in their feed.
import { fsString, fsStrings, type FsFields } from './google'

/**
 * Does a new request in (city, state, area) reach this worker?
 *  - 'radius' workers: the coarse cell match (done by the query) is all there is, as before.
 *  - 'cities' workers: the city must be one of theirs; if they listed neighborhoods for it, the request must be in one of them.
 *    A request for the whole city (no area) always matches.
 */
export function workerWantsRequest(worker: FsFields | undefined, city: string, state: string, area: string): boolean {
  if (fsString(worker, 'workMode') !== 'cities') return true
  const key = `${state}|${city}`
  if (!fsStrings(worker, 'cities').includes(key)) return false
  const chosen = fsStrings(worker, 'areas').filter((a) => a.startsWith(`${key}|`))
  if (chosen.length === 0 || !area) return true
  return chosen.includes(`${key}|${area}`)
}
