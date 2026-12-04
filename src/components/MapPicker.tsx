import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

// Free map (OpenStreetMap tiles, no key). Loaded only on the pages that show a map (React.lazy), so the home page stays light.
// Pin mode: the client taps the map (or drags the pin) to mark the house. Read-only mode: the worker sees the saved pin.
const pinIcon = L.divIcon({ className: 'hn-pin', html: '<span></span>', iconSize: [28, 38], iconAnchor: [14, 38] })

export interface LatLng { lat: number; lng: number }

export default function MapPicker({ center, value, onChange, readOnly = false, zoom = 13, label, focus, minPinZoom = 0 }: {
  center: LatLng; value?: LatLng | null; onChange?: (p: LatLng) => void; readOnly?: boolean; zoom?: number; label: string
  /** Move the view here (for example when a city is picked) while no pin is set. */
  focus?: LatLng | null
  /** Below this zoom a tap only zooms in toward the tap: a pin needs a street-level view to mean anything. */
  minPinZoom?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const marker = useRef<L.Marker | null>(null)
  const cb = useRef(onChange)
  useEffect(() => { cb.current = onChange }, [onChange])
  const minZoom = useRef(minPinZoom)
  useEffect(() => { minZoom.current = minPinZoom }, [minPinZoom])

  useEffect(() => {
    if (!box.current || map.current) return
    const m = L.map(box.current, { center: [value?.lat ?? center.lat, value?.lng ?? center.lng], zoom: value ? Math.max(zoom, 17) : zoom, scrollWheelZoom: false, attributionControl: true })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m)
    map.current = m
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
    return () => { m.remove(); map.current = null; marker.current = null }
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

  return <div ref={box} role="application" aria-label={label} className="hn-map" />
}
