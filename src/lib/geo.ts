// Nationwide matching without a zones list: every ZIP maps to a point, the point maps to a geohash cell (4 chars, about
// 0.35 x 0.18 degrees). A worker covers every cell that touches a circle (base ZIP + radius). A request lives in one cell.
// Feed filtering is exact (haversine distance), cells are only the coarse, indexable first filter.
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz'
export const CELL_PRECISION = 4
export const RADIUS_OPTIONS = [10, 25, 50] as const
export const MAX_MATCH_KEYS = 500 // keep in sync with firestore.rules (workers.matchKeys size cap)

export interface ZipInfo { zip: string; lat: number; lng: number; city: string; state: string }
export interface Bounds { minLat: number; maxLat: number; minLng: number; maxLng: number }

export function encodeGeohash(lat: number, lng: number, precision = CELL_PRECISION): string {
  let minLat = -90, maxLat = 90, minLng = -180, maxLng = 180, bit = 0, ch = 0, even = true, out = ''
  while (out.length < precision) {
    if (even) { const mid = (minLng + maxLng) / 2; if (lng >= mid) { ch = (ch << 1) | 1; minLng = mid } else { ch <<= 1; maxLng = mid } }
    else { const mid = (minLat + maxLat) / 2; if (lat >= mid) { ch = (ch << 1) | 1; minLat = mid } else { ch <<= 1; maxLat = mid } }
    even = !even
    if (++bit === 5) { out += B32[ch]; bit = 0; ch = 0 }
  }
  return out
}

export function geohashBounds(hash: string): Bounds {
  let minLat = -90, maxLat = 90, minLng = -180, maxLng = 180, even = true
  for (const c of hash) {
    const v = B32.indexOf(c)
    for (let b = 4; b >= 0; b--) {
      const on = (v >> b) & 1
      if (even) { const mid = (minLng + maxLng) / 2; if (on) minLng = mid; else maxLng = mid }
      else { const mid = (minLat + maxLat) / 2; if (on) minLat = mid; else maxLat = mid }
      even = !even
    }
  }
  return { minLat, maxLat, minLng, maxLng }
}

const rad = (d: number) => (d * Math.PI) / 180
export function haversineMiles(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** All cells that touch the circle. Samples the bounding box more densely than the cell size, then keeps cells whose box is within the radius. */
export function cellsCovering(lat: number, lng: number, radiusMiles: number): string[] {
  const dLat = radiusMiles / 69
  const dLng = radiusMiles / (69 * Math.max(0.2, Math.cos(rad(lat))))
  const stepLat = 0.08, stepLng = 0.16 // cells are 0.1758 x 0.3516 degrees, so every cell gets at least one sample
  const found = new Set<string>([encodeGeohash(lat, lng)])
  for (let y = lat - dLat - stepLat; y <= lat + dLat + stepLat; y += stepLat) {
    for (let x = lng - dLng - stepLng; x <= lng + dLng + stepLng; x += stepLng) {
      if (y < -90 || y > 90) continue
      found.add(encodeGeohash(y, ((x + 540) % 360) - 180))
    }
  }
  return [...found].filter((h) => {
    const b = geohashBounds(h)
    const nLat = Math.min(b.maxLat, Math.max(b.minLat, lat)), nLng = Math.min(b.maxLng, Math.max(b.minLng, lng))
    return haversineMiles(lat, lng, nLat, nLng) <= radiusMiles
  }).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

export const matchKeysFor = (categories: string[], cells: string[]): string[] => categories.flatMap((c) => cells.map((cell) => `${c}|${cell}`))

const zipCache = new Map<string, Record<string, [number, number, string, string]> | null>()
/** Looks a ZIP up in the prebuilt file public/zip/<first 3 digits>.json (see scripts/build-zips.mjs). Returns null when unknown. */
export async function lookupZip(zip: string): Promise<ZipInfo | null> {
  if (!/^[0-9]{5}$/.test(zip)) return null
  const prefix = zip.slice(0, 3)
  if (!zipCache.has(prefix)) {
    try {
      const res = await fetch(`/zip/${prefix}.json`)
      zipCache.set(prefix, res.ok && (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : null)
    } catch { zipCache.set(prefix, null) }
  }
  const v = zipCache.get(prefix)?.[zip]
  return v ? { zip, lat: v[0], lng: v[1], city: v[2], state: v[3] } : null
}

// ---- Places: people choose a city or use their location, never a ZIP code ----
/** A place the user picked. `zip` is the ZIP closest to the city centre; it is stored for compatibility only and never shown. */
export interface Place { city: string; state: string; lat: number; lng: number; zip: string }
export const MAX_WORK_CITIES = 10
export const placeKey = (p: { city: string; state: string }): string => `${p.state}|${p.city}`

let citiesCache: Place[] | null = null
let citiesLoading: Promise<Place[]> | null = null
/** Loads the city list once (about 480 KB compressed, only when a picker is opened). */
export function loadCities(): Promise<Place[]> {
  if (citiesCache) return Promise.resolve(citiesCache)
  citiesLoading ??= fetch('/cities.json')
    .then((r) => { if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error('cities unavailable'); return r.json() as Promise<[string, string, number, number, string][]> })
    .then((rows) => (citiesCache = rows.map(([city, state, lat, lng, zip]) => ({ city, state, lat, lng, zip }))))
    .catch((e) => { citiesLoading = null; throw e })
  return citiesLoading
}

/** Matches "austin", "austin, tx" or "austin tx": names that start with the text first, then names that contain it. Up to `limit` results. */
export function searchCities(list: Place[], text: string, limit = 8): Place[] {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ')
  if (t.length < 2) return []
  const m = /^(.*?)[, ]+([a-z]{2})$/.exec(t)
  const name = m ? m[1].trim() : t
  const st = m ? m[2].toUpperCase() : ''
  const starts: Place[] = [], inside: Place[] = []
  for (const p of list) {
    if (st && p.state !== st) continue
    const n = p.city.toLowerCase()
    if (n.startsWith(name)) starts.push(p); else if (!st && n.includes(name)) inside.push(p)
    if (starts.length >= limit * 3) break
  }
  return [...starts.sort((a, b) => a.city.length - b.city.length), ...inside].slice(0, limit)
}

/**
 * Which city a map pin belongs to: the current one while the pin is still within `maxMiles` of it, otherwise the closest listed city
 * if that one is within `maxMiles`, otherwise null (a spot we do not cover). Pure, so it can be tested without a browser.
 */
export function placeForPin(current: Place | null, list: Place[], pin: { lat: number; lng: number }, maxMiles: number): Place | null {
  if (current && haversineMiles(current.lat, current.lng, pin.lat, pin.lng) <= maxMiles) return current
  const near = nearestPlace(list, pin.lat, pin.lng)
  return near && haversineMiles(near.lat, near.lng, pin.lat, pin.lng) <= maxMiles ? near : null
}

/** The listed city closest to a point (brute force over about 30,000 cities, a few milliseconds). Null if the list is empty. */
export function nearestPlace(list: Place[], lat: number, lng: number): Place | null {
  let best: Place | null = null, bestD = Infinity
  const k = Math.cos((lat * Math.PI) / 180)
  for (const p of list) {
    const dy = p.lat - lat, dx = (p.lng - lng) * k, d = dy * dy + dx * dx
    if (d < bestD) { bestD = d; best = p }
  }
  return best
}

// ---- Areas: neighborhoods inside a city (public/areas.json, built from scripts/areas-source.txt) ----
/** A neighborhood. lat/lng are only used to move the map; matching is by name. */
export interface Area { name: string; lat: number; lng: number }
export const MAX_WORK_AREAS = 60 // keep in sync with firestore.rules (workers.areas size cap)
export const areaKey = (p: { city: string; state: string }, area: string): string => `${placeKey(p)}|${area}`

let areasCache: Record<string, [string, number, number][]> | null = null
let areasLoading: Promise<Record<string, [string, number, number][]>> | null = null
/** Loads the neighborhood list once (about 23 KB), only when a city is picked. A failure means "no areas": the whole city still works. */
export function loadAreas(): Promise<Record<string, [string, number, number][]>> {
  if (areasCache) return Promise.resolve(areasCache)
  areasLoading ??= fetch('/areas.json')
    .then((r) => { if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error('areas unavailable'); return r.json() as Promise<Record<string, [string, number, number][]>> })
    .then((rows) => (areasCache = rows))
    .catch((e) => { areasLoading = null; throw e })
  return areasLoading
}

/** The neighborhoods of one city (empty when we have none for it). Pure. */
export function areasOf(all: Record<string, [string, number, number][]>, p: { city: string; state: string }): Area[] {
  return (all[placeKey(p)] ?? []).map(([name, lat, lng]) => ({ name, lat, lng }))
}

/**
 * Does a request in `cities` mode reach this worker? The city must be one of theirs. If the worker listed neighborhoods for that city, the request
 * must be in one of them; a request posted for the whole city (no area) always matches. Pure, so the feed and the tests share it.
 */
export function cityAreaMatches(worker: { cities?: string[]; areas?: string[] }, r: { city: string; state: string; area?: string }): boolean {
  if (!worker.cities?.includes(placeKey(r))) return false
  const prefix = `${placeKey(r)}|`
  const chosen = (worker.areas ?? []).filter((a) => a.startsWith(prefix))
  if (chosen.length === 0 || !r.area) return true
  return chosen.includes(areaKey(r, r.area))
}

/** The neighborhood closest to a point, if one is within `maxMiles`. Used to suggest the area after the client taps the map. Pure. */
export function nearestArea(list: Area[], pin: { lat: number; lng: number }, maxMiles = 3): Area | null {
  let best: Area | null = null, bestD = Infinity
  for (const a of list) {
    const d = haversineMiles(a.lat, a.lng, pin.lat, pin.lng)
    if (d < bestD) { bestD = d; best = a }
  }
  return best && bestD <= maxMiles ? best : null
}
