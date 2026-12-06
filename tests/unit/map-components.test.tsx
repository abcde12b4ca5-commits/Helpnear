// @vitest-environment jsdom
// The two maps in a browser-like DOM: controls exist, the satellite switch swaps the tiles, tapping a neighborhood dot picks it,
// and the coverage map draws what the worker chose. (Leaflet needs a real layout to measure, so sizes are faked.)
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import MapPicker from '../../src/components/MapPicker'
import CoverageMap from '../../src/components/CoverageMap'
import type { Area, Place } from '../../src/lib/geo'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 600 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 300 })
})

let root: Root | null = null
let host: HTMLDivElement | null = null
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null })
const mount = (el: React.ReactElement) => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); act(() => root!.render(el)) }
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.hn-mapbtn')]
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })

const areas: Area[] = [{ name: 'Hyde Park', lat: 30.305, lng: -97.73 }, { name: 'Zilker', lat: 30.265, lng: -97.77 }]
const austin: Place = { city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, zip: '78701' }

describe('MapPicker', () => {
  it('has the map controls and switches between streets and satellite tiles', () => {
    mount(<MapPicker center={austin} label="Map" />)
    expect(buttons().map((b) => b.textContent)).toEqual(['Satellite', 'Full screen', 'Recenter']) // pin mode also has "Recenter" (back to the marked place)
    const tiles = () => [...document.querySelectorAll<HTMLImageElement>('.leaflet-tile')].map((i) => i.src)
    expect(tiles().every((s) => s.includes('tile.openstreetmap.org'))).toBe(true)
    click(buttons()[0])
    expect(buttons()[0].textContent).toBe('Map')
    expect(buttons()[0].getAttribute('aria-pressed')).toBe('true')
    expect(tiles().some((s) => s.includes('server.arcgisonline.com'))).toBe(true)
    click(buttons()[0])
    expect(buttons()[0].textContent).toBe('Satellite')
  })
  it('switches to the satellite photo (with street names) by itself when opened close to a house', () => {
    mount(<MapPicker center={austin} value={{ lat: 30.3, lng: -97.7 }} label="Map" />) // a marked home opens at street level (zoom 17)
    expect(buttons()[0].textContent).toBe('Map') // satellite is on, so the button offers the street map
    expect([...document.querySelectorAll<HTMLImageElement>('.leaflet-tile')].some((i) => i.src.includes('World_Transportation'))).toBe(true) // street names over the photo
  })
  it('goes full screen and back, and Escape closes it', () => {
    mount(<MapPicker center={austin} label="Map" />)
    const map = document.querySelector('.hn-map')!
    click(buttons()[1])
    expect(map.classList.contains('hn-map-full')).toBe(true)
    expect(buttons()[1].textContent).toBe('Close')
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(map.classList.contains('hn-map-full')).toBe(false)
    expect(buttons()[1].textContent).toBe('Full screen')
  })
  it('draws a dot per neighborhood, marks the chosen one, and tapping a dot picks it', () => {
    const picked = vi.fn()
    mount(<MapPicker center={austin} label="Map" areas={areas} selectedArea="Zilker" onAreaPick={picked} />)
    const dots = [...document.querySelectorAll('path.hn-areadot')]
    expect(dots).toHaveLength(2)
    expect([...document.querySelectorAll('.hn-area-tip')].map((t) => t.textContent)).toEqual(expect.arrayContaining(['Hyde Park', 'Zilker']))
    expect(document.querySelectorAll('.hn-area-tip.hn-sel')).toHaveLength(1)
    click(dots[0])
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ name: 'Hyde Park' }))
  })
  it('read-only mode (a worker looking at a saved pin) has no recenter button and no click handler', () => {
    mount(<MapPicker center={austin} value={{ lat: 30.3, lng: -97.7 }} readOnly label="Map" />)
    expect(buttons().map((b) => b.textContent)).toEqual(['Satellite', 'Full screen'])
    expect(document.querySelectorAll('.hn-pin')).toHaveLength(1)
  })
})

describe('CoverageMap', () => {
  it('draws a circle for a radius worker', () => {
    mount(<CoverageMap mode="radius" center={austin} radiusMiles={25} cities={[]} picked={[]} label="Coverage" />)
    expect(document.querySelectorAll('.leaflet-overlay-pane path').length).toBeGreaterThanOrEqual(2) // the circle and the base point
  })
  it('draws a soft circle for a whole city and dots only for the neighborhoods picked in another', () => {
    const dallas: Place = { city: 'Dallas', state: 'TX', lat: 32.78, lng: -96.8, zip: '75201' }
    mount(<CoverageMap mode="cities" center={null} radiusMiles={25} cities={[austin, dallas]} picked={[{ city: dallas, area: { name: 'Uptown', lat: 32.8, lng: -96.805 } }]} label="Coverage" />)
    expect(document.querySelectorAll('.leaflet-overlay-pane path')).toHaveLength(2) // Austin as a whole city + the Uptown dot (Dallas is not drawn whole)
    expect([...document.querySelectorAll('.hn-area-tip')].map((t) => t.textContent)).toEqual(['Uptown, Dallas'])
  })
})
