import L from 'leaflet'

// Shared pieces of the two maps (MapPicker: mark a home; CoverageMap: show where a worker works).
// Free tiles, no key: OpenStreetMap for streets, Esri World Imagery for satellite. Both hosts are named in scripts/csp.mjs.
// No inline style attributes anywhere (the site's CSP blocks them): looks live in src/index.css.
// maxNativeZoom = the deepest level the tile server really has; deeper zoom levels stretch it, so the person can get right up to one roof.
export const streetsLayer = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '&copy; OpenStreetMap contributors' })
export const satelliteLayer = () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' })
/** Street names and place names drawn over the satellite photo, so the roofs can be matched to a street. Same host as the satellite tiles. */
export const labelsLayer = () => L.layerGroup([
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19 }),
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19 }),
])

export const MILES_TO_METERS = 1609.344

function button(parent: HTMLElement, text: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = L.DomUtil.create('button', 'hn-mapbtn', parent)
  b.type = 'button'; b.textContent = text; b.title = title; b.setAttribute('aria-label', title)
  L.DomEvent.disableClickPropagation(b)
  L.DomEvent.on(b, 'click', (e) => { L.DomEvent.stop(e); onClick() })
  return b
}

/**
 * Adds the street map and a small control: Map / Satellite, Full screen, and (when given) "Back to start".
 * Satellite is the easiest way to spot your own roof, so the person can drop the pin on the right house.
 */
export function addMapControls(m: L.Map, el: HTMLElement, opts: { onRecenter?: () => void; autoSatelliteZoom?: number } = {}): void {
  const streets = streetsLayer().addTo(m)
  const sat = satelliteLayer()
  const labels = labelsLayer()
  let satOn = false
  let chosenByHand = false // once the person presses the Map / Satellite button, zooming no longer switches by itself
  let layerBtn: HTMLButtonElement | null = null
  const setSat = (on: boolean) => {
    if (on === satOn) return
    satOn = on
    if (on) { m.addLayer(sat); m.addLayer(labels); m.removeLayer(streets); sat.bringToBack() } else { m.addLayer(streets); m.removeLayer(sat); m.removeLayer(labels); streets.bringToBack() }
    if (layerBtn) { layerBtn.textContent = on ? 'Map' : 'Satellite'; layerBtn.setAttribute('aria-pressed', String(on)) }
  }
  const ctl = new L.Control({ position: 'topright' })
  ctl.onAdd = () => {
    const box = L.DomUtil.create('div', 'hn-mapctl')
    layerBtn = button(box, 'Satellite', 'Switch between the street map and satellite view', () => { chosenByHand = true; setSat(!satOn) })
    layerBtn.setAttribute('aria-pressed', 'false')
    const fsBtn = button(box, 'Full screen', 'Open the map full screen', () => setFull(!el.classList.contains('hn-map-full')))
    if (opts.onRecenter) button(box, 'Recenter', 'Go back to the marked place', opts.onRecenter)
    const setFull = (on: boolean) => {
      el.classList.toggle('hn-map-full', on)
      fsBtn.textContent = on ? 'Close' : 'Full screen'
      fsBtn.title = fsBtn.ariaLabel = on ? 'Close full screen' : 'Open the map full screen'
      setTimeout(() => m.invalidateSize(), 50)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && el.classList.contains('hn-map-full')) setFull(false) }
    document.addEventListener('keydown', esc)
    m.on('unload', () => document.removeEventListener('keydown', esc))
    return box
  }
  ctl.addTo(m)
  // Labels of neighborhoods only show when zoomed in enough to read them (CSS looks at this class).
  const areaLabels = () => el.classList.toggle('hn-labels', m.getZoom() >= 13)
  m.on('zoomend', areaLabels); areaLabels()
  // Zoomed in close enough to see single houses: the satellite photo shows every roof clearly, so it turns on by itself (and off again when zooming out).
  const { autoSatelliteZoom } = opts
  if (autoSatelliteZoom !== undefined) {
    const auto = () => { if (!chosenByHand) setSat(m.getZoom() >= autoSatelliteZoom) }
    m.on('zoomend', auto); auto()
  }
}
