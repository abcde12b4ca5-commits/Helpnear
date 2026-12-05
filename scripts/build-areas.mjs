// Turns scripts/areas-source.txt into public/areas.json: { "ST|City": [[name, lat, lng], ...] }.
// Every city must exist in public/cities.json and every area must sit near that city, so a typo cannot ship.
// Run: npm run areas  (the app loads areas.json only when a city with areas is picked)
import { readFileSync, writeFileSync } from 'node:fs'

const MAX_MILES = 25
const rad = (d) => (d * Math.PI) / 180
const miles = (aLat, aLng, bLat, bLng) => {
  const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

const cities = JSON.parse(readFileSync('public/cities.json', 'utf8'))
const byKey = new Map(cities.map(([city, state, lat, lng]) => [`${state}|${city}`, { lat, lng }]))
const out = {}
const problems = []
let current = null

for (const [i, raw] of readFileSync('scripts/areas-source.txt', 'utf8').split(/\r?\n/).entries()) {
  const line = raw.trim()
  if (!line || line.startsWith('#')) continue
  const at = `line ${i + 1}`
  if (line.startsWith('==')) {
    current = line.slice(2).trim()
    if (!byKey.has(current)) { problems.push(`${at}: city "${current}" is not in public/cities.json`); current = null; continue }
    if (out[current]) { problems.push(`${at}: city "${current}" appears twice`); current = null; continue }
    out[current] = []
    continue
  }
  if (!current) { problems.push(`${at}: area outside a known city`); continue }
  const [name, lat, lng] = line.split('|').map((s) => s.trim())
  const la = Number(lat), ln = Number(lng)
  if (!name || name.length > 60 || !Number.isFinite(la) || !Number.isFinite(ln)) { problems.push(`${at}: bad area "${line}"`); continue }
  if (out[current].some((a) => a[0].toLowerCase() === name.toLowerCase())) { problems.push(`${at}: "${name}" twice in ${current}`); continue }
  const c = byKey.get(current)
  const d = miles(c.lat, c.lng, la, ln)
  if (d > MAX_MILES) problems.push(`${at}: "${name}" is ${d.toFixed(0)} miles from the ${current} center in cities.json`)
  out[current].push([name, la, ln])
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
writeFileSync('public/areas.json', JSON.stringify(out))
console.log(`areas.json: ${Object.keys(out).length} cities, ${Object.values(out).reduce((n, l) => n + l.length, 0)} areas`)
