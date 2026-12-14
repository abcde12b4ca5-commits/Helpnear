import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { addMapControls } from './mapKit'

/** From this zoom on, single houses are big enough to tell apart: the satellite photo switches on by itself (pin mode only). */
const HOUSE_ZOOM = 16
import type { Area } from '../lib/geo'

// Free map (OpenStreetMap + satellite, no key). Loaded only on the pages that show a map (React.lazy), so the home page stays light.
// Pin mode: the client taps the map (or drags the pin) to mark the house. Read-only mode: the worker sees the saved pin.
// With `areas` the neighborhoods of the picked city show as dots: tap one to choose it (the map moves there).
const pinIcon = L.divIcon({ className: 'hn-pin', html: '<span></span>', iconSize: [28, 38], iconAnchor: [14, 38] })

export interface LatLng { lat: number; lng: number }

export default function MapPicker({ center, value, onChange, readOnly = false, zoom = 13, label, focus, minPinZoom = 0, areas, selectedArea, onAreaPick }: {
  center: LatLng; value?: LatLng | null; onChange?: (p: LatLng) => void; readOnly?: boolean; zoom?: number; label: string
  /** Move the view here (for example when a city is picked) while no pin is set. */
  focus?: LatLng | null
  /** Below this zoom a tap only zooms in toward the tap: a pin needs a street-level view to mean anything. */
  minPinZoom?: number
  /** Neighborhoods of the picked city, shown as tappable dots. */
  areas?: Area[]
  selectedArea?: string
  onAreaPick?: (a: Area) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const marker = useRef<L.Marker | null>(null)
  const dots = useRef<L.LayerGroup | null>(null)
  const cb = useRef(onChange)
  useEffect(() => { cb.current = onChange }, [onChange])
  const pickArea = useRef(onAreaPick)
  useEffect(() => { pickArea.current = onAreaPick }, [onAreaPick])
  const minZoom = useRef(minPinZoom)
  useEffect(() => { minZoom.current = minPinZoom }, [minPinZoom])
  const pinRef = useRef<LatLng | null>(value ?? null)
  useEffect(() => { pinRef.current = value ?? null }, [value])

  useEffect(() => {
    if (!box.current || map.current) return
    const m = L.map(box.current, { center: [value?.lat ?? center.lat, value?.lng ?? center.lng], zoom: value ? Math.max(zoom, 17) : zoom, scrollWheelZoom: false, attributionControl: true })
    addMapControls(m, box.current, readOnly ? {} : { autoSatelliteZoom: HOUSE_ZOOM, onRecenter: () => { const p = pinRef.current; if (p) m.setView([p.lat, p.lng], Math.max(m.getZoom(), 17)) } })
    // the page scrolls normally until the person clicks the map, then the wheel zooms it
    m.once('click', () => m.scrollWheelZoom.enable())
    map.current = m
    dots.current = L.layerGroup().addTo(m)
    const put = (p: LatLng) => {
      if (marker.current) marker.current.setLatLng([p.lat, p.lng])
      else {
        const mk = L.marker([p.lat, p.lng], { icon: pinIcon, draggable: !readOnly, keyboard: !readOnly, title: label }).addTo(m)
        if (!readOnly) mk.on('dragend', () => { const q = mk.getLatLng(); cb.current?.({ lat: q.lat, lng: q.lng }) })
        marker.current = mk
      }
    }
    if (value) put(value)
    if (!readOnly) m.on('click', (e: L.LeafletMouseEvent) => {
      if (m.getZoom() < minZoom.current) { m.setView(e.latlng, Math.min(m.getZoom() + 3, minZoom.current)); return }
      put({ lat: e.latlng.lat, lng: e.latlng.lng }); cb.current?.({ lat: e.latlng.lat, lng: e.latlng.lng })
    })
    return () => { m.remove(); map.current = null; marker.current = null; dots.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // the parent moved the pin (for example "Use my location"): follow it
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!value) { marker.current?.remove(); marker.current = null; return } // the parent refused the spot: take the pin off the map
    if (marker.current) marker.current.setLatLng([value.lat, value.lng])
    else marker.current = L.marker([value.lat, value.lng], { icon: pinIcon, draggable: !readOnly, title: label }).addTo(m)
    m.setView([value.lat, value.lng], Math.max(m.getZoom(), 17))
  }, [value?.lat, value?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  // a city was picked and there is no pin yet: show that city
  useEffect(() => {
    const m = map.current
    if (m && focus && !value) m.setView([focus.lat, focus.lng], 13)
  }, [focus?.lat, focus?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  // neighborhood dots: the picked one is yellow with its name always shown; the others show their name when zoomed in
  useEffect(() => {
    const m = map.current, g = dots.current
    if (!m || !g) return
    g.clearLayers()
    for (const a of areas ?? []) {
      const on = a.name === selectedArea
      const dot = L.circleMarker([a.lat, a.lng], { radius: on ? 9 : 6, weight: 2, color: '#1b1b1b', fillColor: on ? '#f5b800' : '#ffffff', fillOpacity: 1, className: 'hn-areadot' })
      dot.bindTooltip(a.name, { permanent: true, direction: 'top', offset: [0, -6], className: on ? 'hn-area-tip hn-sel' : 'hn-area-tip' })
      dot.on('click', (e: L.LeafletMouseEvent) => { L.DomEvent.stopPropagation(e); pickArea.current?.(a) })
      dot.addTo(g)
    }
  }, [areas, selectedArea])

  // a new city's neighborhoods arrived and there is no pin yet: show them all
  const areasKey = (areas ?? []).map((a) => a.name).join('|')
  useEffect(() => {
    const m = map.current
    if (!m || value || !areas || areas.length === 0) return
    m.fitBounds(L.latLngBounds(areas.map((a) => [a.lat, a.lng] as [number, number])), { padding: [24, 24], maxZoom: 13 })
  }, [areasKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // the picked neighborhood changed: go there
  useEffect(() => {
    const m = map.current
    const a = areas?.find((x) => x.name === selectedArea)
    if (m && a && !value) m.setView([a.lat, a.lng], Math.max(m.getZoom(), 14))
  }, [selectedArea]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} role="application" aria-label={label} className={readOnly ? 'hn-map' : 'hn-map hn-map-pick'} />
}
