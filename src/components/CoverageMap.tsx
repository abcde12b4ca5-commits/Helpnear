import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MILES_TO_METERS, addMapControls } from './mapKit'
import type { Area, Place } from '../lib/geo'

// Read-only map that shows a worker where their requests come from: a circle around the base point, or the chosen cities
// (a soft circle for a whole city, dots for the neighborhoods picked in a city). Loaded lazily, like MapPicker.
export interface CoverageProps {
  mode: 'radius' | 'cities'
  center: Place | null
  radiusMiles: number
  cities: Place[]
  /** Neighborhoods the worker picked, with the city each one belongs to (a city with at least one of these is not drawn as a whole). */
  picked: { city: Place; area: Area }[]
  label: string
}

const CITY_RADIUS_MILES = 4 // a soft marker for "this whole city" (not an exact border)

export default function CoverageMap({ mode, center, radiusMiles, cities, picked, label }: CoverageProps) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)

  useEffect(() => {
    if (!box.current || map.current) return
    const m = L.map(box.current, { center: [39.5, -98.35], zoom: 4, scrollWheelZoom: false })
    addMapControls(m, box.current)
    m.once('click', () => m.scrollWheelZoom.enable())
    map.current = m
    layer.current = L.layerGroup().addTo(m)
    return () => { m.remove(); map.current = null; layer.current = null }
  }, [])

  useEffect(() => {
    const m = map.current, g = layer.current
    if (!m || !g) return
    g.clearLayers()
    const pts: [number, number][] = []
    const style = { color: '#1b1b1b', weight: 2, fillColor: '#f5b800', fillOpacity: 0.25 }
    if (mode === 'radius' && center) {
      const c = L.circle([center.lat, center.lng], { radius: radiusMiles * MILES_TO_METERS, ...style }).addTo(g)
      L.circleMarker([center.lat, center.lng], { radius: 6, color: '#1b1b1b', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(`${center.city}, ${center.state}`).addTo(g)
      pts.push(...(([c.getBounds().getSouthWest(), c.getBounds().getNorthEast()]).map((p) => [p.lat, p.lng] as [number, number])))
    }
    if (mode === 'cities') {
      const withAreas = new Set(picked.map((p) => `${p.city.state}|${p.city.city}`))
      for (const c of cities) {
        pts.push([c.lat, c.lng])
        if (withAreas.has(`${c.state}|${c.city}`)) continue
        L.circle([c.lat, c.lng], { radius: CITY_RADIUS_MILES * MILES_TO_METERS, ...style }).bindTooltip(`${c.city}, ${c.state} (whole city)`).addTo(g)
      }
      for (const { city, area } of picked) {
        pts.push([area.lat, area.lng])
        L.circleMarker([area.lat, area.lng], { radius: 8, color: '#1b1b1b', weight: 2, fillColor: '#f5b800', fillOpacity: 1 }).bindTooltip(`${area.name}, ${city.city}`, { permanent: true, direction: 'top', offset: [0, -6], className: 'hn-area-tip hn-sel' }).addTo(g)
      }
    }
    if (pts.length > 0) m.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 12 })
  }, [mode, center, radiusMiles, cities, picked])

  return <div ref={box} role="img" aria-label={label} className="hn-map" />
}
