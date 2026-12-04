import { describe, expect, it } from 'vitest'
import { placeForPin, type Place } from '../../src/lib/geo'

const austin: Place = { city: 'Austin', state: 'TX', lat: 30.2672, lng: -97.7431, zip: '78701' }
const dallas: Place = { city: 'Dallas', state: 'TX', lat: 32.7767, lng: -96.797, zip: '75201' }
const list = [austin, dallas]

describe('map pin -> city', () => {
  it('a pin in Austin picks Austin when no city is chosen yet', () => {
    expect(placeForPin(null, list, { lat: 30.28, lng: -97.75 }, 30)).toBe(austin)
  })
  it('keeps the chosen city while the pin stays near it', () => {
    expect(placeForPin(austin, list, { lat: 30.4, lng: -97.7 }, 30)).toBe(austin)
  })
  it('moving the pin to another city switches the city', () => {
    expect(placeForPin(austin, list, { lat: 32.78, lng: -96.8 }, 30)).toBe(dallas)
  })
  it('a spot with no listed city within the limit is refused (null)', () => {
    expect(placeForPin(null, list, { lat: 31.5, lng: -99.0 }, 30)).toBeNull()
    expect(placeForPin(austin, list, { lat: 30.0444, lng: 31.2357 }, 30)).toBeNull() // Cairo is not covered
  })
  it('an empty city list refuses everything', () => {
    expect(placeForPin(null, [], { lat: 30.28, lng: -97.75 }, 30)).toBeNull()
  })
})
