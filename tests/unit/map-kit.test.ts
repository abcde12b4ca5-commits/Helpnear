// @vitest-environment jsdom
// The map controls shared by both maps (street/satellite switch, full screen, recenter, automatic satellite when zoomed in).
import L from 'leaflet'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MILES_TO_METERS, addMapControls, labelsLayer, satelliteLayer, streetsLayer } from '../../src/components/mapKit'

let el: HTMLDivElement
let map: L.Map
const make = (opts: Parameters<typeof addMapControls>[2] = {}, zoom = 10) => {
  el = document.createElement('div'); document.body.append(el); map = L.map(el, { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([30.27, -97.74], zoom); addMapControls(map, el, opts)
}
const btn = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('button.hn-mapbtn')].find((b) => b.textContent === label) ?? null
const zoom = (z: number) => { map.setZoom(z, { animate: false }) }
const hasTiles = (host: string) => { let found = false; map.eachLayer((l) => { if ((l as L.TileLayer).getTileUrl && (l as L.TileLayer & { _url: string })._url.includes(host)) found = true }); return found }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { try { map?.remove() } catch { /* a test already removed it: Leaflet refuses a second remove */ } el?.remove(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('tile layers', () => {
  it('use the free OpenStreetMap and Esri servers, allow zooming in past the real tiles, and credit the sources', () => {
    const s = streetsLayer(); expect((s as unknown as { _url: string })._url).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png'); expect(s.options).toMatchObject({ maxZoom: 21, maxNativeZoom: 19 }); expect(s.options.attribution).toContain('OpenStreetMap')
    const sat = satelliteLayer(); expect((sat as unknown as { _url: string })._url).toContain('server.arcgisonline.com'); expect(sat.options.attribution).toContain('Esri')
  })
  it('the labels layer is two overlays (streets and places) from the same Esri host', () => {
    const g = labelsLayer(); const layers = g.getLayers() as L.TileLayer[]; expect(layers).toHaveLength(2); expect(layers.every((l) => (l as unknown as { _url: string })._url.includes('server.arcgisonline.com'))).toBe(true)
  })
  it('a mile is 1609.344 meters', () => { expect(MILES_TO_METERS).toBe(1609.344) })
})

describe('addMapControls', () => {
  it('starts on the street map with Satellite and Full screen buttons (and Recenter only when asked)', () => {
    make(); expect(hasTiles('openstreetmap')).toBe(true); expect(hasTiles('arcgisonline')).toBe(false); expect(btn('Satellite')!.getAttribute('aria-pressed')).toBe('false'); expect(btn('Full screen')).not.toBeNull(); expect(btn('Recenter')).toBeNull()
    map.remove(); el.remove(); make({ onRecenter: vi.fn() }); expect(btn('Recenter')!.title).toBe('Go back to the marked place')
  })
  it('every control has an accessible name', () => { make({ onRecenter: vi.fn() }); for (const b of el.querySelectorAll('button.hn-mapbtn')) { expect(b.getAttribute('aria-label')).toBeTruthy(); expect((b as HTMLButtonElement).type).toBe('button') } })
  it('the Satellite button switches to the satellite photo with street names, and back', () => {
    make(); btn('Satellite')!.click(); expect(hasTiles('arcgisonline')).toBe(true); expect(hasTiles('openstreetmap')).toBe(false); expect(btn('Map')!.getAttribute('aria-pressed')).toBe('true')
    btn('Map')!.click(); expect(hasTiles('openstreetmap')).toBe(true); expect(hasTiles('arcgisonline')).toBe(false); expect(btn('Satellite')!.getAttribute('aria-pressed')).toBe('false')
  })
  it('Full screen toggles the full-screen look, relabels the button and re-measures the map', () => {
    make(); const invalidate = vi.spyOn(map, 'invalidateSize'); btn('Full screen')!.click(); expect(el.classList.contains('hn-map-full')).toBe(true); expect(btn('Close')!.title).toBe('Close full screen'); vi.advanceTimersByTime(60); expect(invalidate).toHaveBeenCalled()
    btn('Close')!.click(); expect(el.classList.contains('hn-map-full')).toBe(false); expect(btn('Full screen')!.title).toBe('Open the map full screen')
  })
  it('Escape closes full screen, but only while it is open, and stops listening once the map is gone', () => {
    make(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); expect(el.classList.contains('hn-map-full')).toBe(false)
    btn('Full screen')!.click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })); expect(el.classList.contains('hn-map-full')).toBe(true); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); expect(el.classList.contains('hn-map-full')).toBe(false)
    btn('Full screen')!.click(); map.remove(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); expect(el.classList.contains('hn-map-full')).toBe(true)
  })
  it('Recenter calls the given function', () => { const onRecenter = vi.fn(); make({ onRecenter }); btn('Recenter')!.click(); expect(onRecenter).toHaveBeenCalledTimes(1) })
  it('neighborhood labels show from zoom 13', () => { make({}, 10); expect(el.classList.contains('hn-labels')).toBe(false); zoom(13); expect(el.classList.contains('hn-labels')).toBe(true); zoom(12); expect(el.classList.contains('hn-labels')).toBe(false) })
  it('the satellite photo turns on by itself when zoomed in close, and off again when zooming out', () => {
    make({ autoSatelliteZoom: 16 }, 10); expect(hasTiles('arcgisonline')).toBe(false); zoom(17); expect(hasTiles('arcgisonline')).toBe(true); expect(btn('Map')).not.toBeNull(); zoom(12); expect(hasTiles('openstreetmap')).toBe(true); expect(hasTiles('arcgisonline')).toBe(false)
  })
  it('starts on satellite when the map already opens zoomed in close', () => { make({ autoSatelliteZoom: 16 }, 17); expect(hasTiles('arcgisonline')).toBe(true) })
  it('once the person chooses by hand, zooming no longer switches it', () => {
    make({ autoSatelliteZoom: 16 }, 10); btn('Satellite')!.click(); zoom(12); expect(hasTiles('arcgisonline')).toBe(true); btn('Map')!.click(); zoom(18); expect(hasTiles('openstreetmap')).toBe(true); expect(hasTiles('arcgisonline')).toBe(false)
  })
  it('without the option, zooming never switches the layer', () => { make({}, 10); zoom(19); expect(hasTiles('arcgisonline')).toBe(false) })
})
