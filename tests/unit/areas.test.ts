import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { areaKey, areasOf, cityAreaMatches, haversineMiles, nearestArea, placeKey } from '../../src/lib/geo'

const areas = JSON.parse(readFileSync('public/areas.json', 'utf8')) as Record<string, [string, number, number][]>
const cities = JSON.parse(readFileSync('public/cities.json', 'utf8')) as [string, string, number, number, string][]

describe('public/areas.json', () => {
  it('only lists cities that exist in cities.json, with every neighborhood close to the city center', () => {
    const byKey = new Map(cities.map(([city, state, lat, lng]) => [`${state}|${city}`, { lat, lng }]))
    for (const [key, list] of Object.entries(areas)) {
      const c = byKey.get(key)
      expect(c, key).toBeDefined()
      expect(list.length, key).toBeGreaterThanOrEqual(5)
      for (const [name, lat, lng] of list) {
        expect(name.length, `${key} ${name}`).toBeLessThanOrEqual(60)
        expect(name, key).not.toContain('|') // the key 'ST|City|Area' must stay unambiguous
        expect(haversineMiles(c!.lat, c!.lng, lat, lng), `${key} ${name}`).toBeLessThanOrEqual(25)
      }
      expect(new Set(list.map((a) => a[0].toLowerCase())).size, `${key} has duplicate names`).toBe(list.length)
    }
  })
  it('keeps New York on Manhattan (the pin must land within 30 miles of the city center)', () => {
    const ny = cities.find((c) => c[0] === 'New York' && c[1] === 'NY')!
    expect(haversineMiles(ny[2], ny[3], 40.758, -73.985)).toBeLessThan(5)
  })
  it('is small enough to load only when a city is picked', () => {
    expect(readFileSync('public/areas.json').length).toBeLessThan(60_000)
  })
})

describe('areasOf / nearestArea', () => {
  it('returns the neighborhoods of a city, or an empty list for a city we have none for', () => {
    expect(areasOf(areas, { city: 'Austin', state: 'TX' }).map((a) => a.name)).toContain('Hyde Park')
    expect(areasOf(areas, { city: 'Smallville', state: 'KS' })).toEqual([])
  })
  it('suggests the closest neighborhood only when one is near', () => {
    const austin = areasOf(areas, { city: 'Austin', state: 'TX' })
    expect(nearestArea(austin, { lat: 30.306, lng: -97.731 })?.name).toBe('Hyde Park')
    expect(nearestArea(austin, { lat: 31.5, lng: -97.7 })).toBeNull()
    expect(nearestArea([], { lat: 30.3, lng: -97.7 })).toBeNull()
  })
})

describe('cityAreaMatches (which requests reach a worker who picked cities)', () => {
  const austin = { city: 'Austin', state: 'TX' }
  const dallas = { city: 'Dallas', state: 'TX' }
  const worker = { cities: [placeKey(austin), placeKey(dallas)], areas: [areaKey(austin, 'Hyde Park'), areaKey(austin, 'Zilker')] }
  it('needs the city to be one of the worker\'s', () => {
    expect(cityAreaMatches(worker, { city: 'Houston', state: 'TX', area: '' })).toBe(false)
    expect(cityAreaMatches({ cities: [], areas: [] }, { ...austin, area: '' })).toBe(false)
  })
  it('a city with no areas picked means the whole city', () => {
    expect(cityAreaMatches(worker, { ...dallas, area: 'Uptown' })).toBe(true)
    expect(cityAreaMatches({ cities: [placeKey(austin)] }, { ...austin, area: 'Mueller' })).toBe(true) // older profile without `areas`
  })
  it('a city with areas picked only matches those areas', () => {
    expect(cityAreaMatches(worker, { ...austin, area: 'Hyde Park' })).toBe(true)
    expect(cityAreaMatches(worker, { ...austin, area: 'Mueller' })).toBe(false)
  })
  it('a request for the whole city (no area, or an older request) reaches everyone in that city', () => {
    expect(cityAreaMatches(worker, { ...austin, area: '' })).toBe(true)
    expect(cityAreaMatches(worker, { ...austin })).toBe(true)
  })
  it('an area of another city never counts', () => {
    expect(cityAreaMatches({ cities: [placeKey(austin)], areas: [areaKey(dallas, 'Uptown')] }, { ...austin, area: 'Mueller' })).toBe(true) // Dallas areas do not limit Austin
  })
})
