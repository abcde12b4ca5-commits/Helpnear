import { useEffect, useState } from 'react'
import { areasOf, loadAreas, type Area } from '../lib/geo'

/** Loads the neighborhoods of a city (an empty list when we have none, or the file could not load: the whole city still works). */
export function useAreas(place: { city: string; state: string } | null): Area[] {
  const [all, setAll] = useState<Record<string, [string, number, number][]> | null>(null)
  useEffect(() => { if (place && !all) loadAreas().then(setAll).catch(() => setAll({})) }, [place, all])
  return place && all ? areasOf(all, place) : []
}

/** Neighborhood lists for several cities at once (a worker can pick up to 10 cities). Empty until loaded; a failed load means "no areas". */
export function useAreaMap(enabled: boolean): Record<string, [string, number, number][]> | null {
  const [all, setAll] = useState<Record<string, [string, number, number][]> | null>(null)
  useEffect(() => { if (enabled && !all) loadAreas().then(setAll).catch(() => setAll({})) }, [enabled, all])
  return all
}

/**
 * Pick ONE neighborhood of the city (a request is in one place). `value`: null = not chosen yet, '' = "the whole city / not listed".
 * Tapping a dot on the map picks the same thing.
 */
export function AreaSelect({ areas, value, onChange, label = 'Which area?', hint }: { areas: Area[]; value: string | null; onChange: (name: string) => void; label?: string; hint?: string }) {
  if (areas.length === 0) return null
  return (
    <div className="space-y-2" role="group" aria-label={label}>
      <p className="text-sm font-semibold">{label}</p>
      {hint && <p className="text-xs text-mu">{hint}</p>}
      <div className="hn-pick">
        {areas.map((a) => <button type="button" key={a.name} className="hn-chipbtn" aria-pressed={value === a.name} onClick={() => onChange(a.name)}>{a.name}</button>)}
        <button type="button" className="hn-chipbtn" aria-pressed={value === ''} onClick={() => onChange('')}>My area is not listed</button>
      </div>
    </div>
  )
}

/** Pick SEVERAL neighborhoods of one city for a worker. None picked = the whole city. `max` is the room left across all cities. */
export function AreaMulti({ city, areas, picked, onToggle, onClear, room }: { city: string; areas: Area[]; picked: string[]; onToggle: (name: string) => void; onClear: () => void; room: number }) {
  if (areas.length === 0) return null
  return (
    <div className="space-y-2 rounded-xl bg-bg p-3" role="group" aria-label={`Areas in ${city}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">{city}: {picked.length === 0 ? 'the whole city' : `${picked.length} area${picked.length === 1 ? '' : 's'}`}</p>
        {picked.length > 0 && <button type="button" className="text-xs underline" onClick={onClear}>Use the whole city</button>}
      </div>
      <p className="text-xs text-mu">Tap the areas you want requests from. Leave all unselected to get every request in {city}.</p>
      <div className="hn-pick">
        {areas.map((a) => {
          const on = picked.includes(a.name)
          return <button type="button" key={a.name} className="hn-chipbtn" aria-pressed={on} disabled={!on && room <= 0} onClick={() => onToggle(a.name)}>{a.name}</button>
        })}
      </div>
    </div>
  )
}
