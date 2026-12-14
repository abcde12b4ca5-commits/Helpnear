import { useEffect, useMemo, useState } from 'react'
import { loadCities, nearestPlace, placeKey, type Place } from '../lib/geo'
import { STATE_NAMES } from '../lib/states'
import { btnGhost, input } from './ui'

/**
 * Pick a place from menus instead of typing: State, then City of that state. "Use my location" fills both in.
 * `value` makes the menus follow the parent (for example when the client taps the map and the city changes); without it the menus
 * clear after each pick (used to add several cities). Calls onPick with the chosen city.
 */
export default function PlaceSelect({ id, label, hint, value, onPick, onLocated, locate = true }: {
  id: string; label: string; hint?: string; value?: Place | null; onPick: (p: Place) => void
  onLocated?: (p: Place, at: { lat: number; lng: number }) => void; locate?: boolean
}) {
  const [cities, setCities] = useState<Place[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [locating, setLocating] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // A state picked from the menu before a city is chosen. It only counts while the parent's place is the one it was picked next to.
  const valueKey = value ? placeKey(value) : ''
  const [draft, setDraft] = useState<{ forKey: string; state: string } | null>(null)
  useEffect(() => { loadCities().then(setCities).catch(() => setFailed(true)) }, [])

  const state = draft && draft.forKey === valueKey ? draft.state : value?.state ?? ''
  const states = useMemo(() => {
    const present = new Set((cities ?? []).map((c) => c.state))
    return Object.keys(STATE_NAMES).filter((s) => present.has(s)).sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b]))
  }, [cities])
  const inState = useMemo(() => (cities && state ? cities.filter((c) => c.state === state).sort((a, b) => a.city.localeCompare(b.city)) : []), [cities, state])

  const choose = (p: Place) => { setDraft(null); setNote(null); onPick(p) }
  const useMyLocation = () => {
    if (!('geolocation' in navigator)) { setNote('Your browser cannot share your location. Choose your state and city instead.'); return }
    setLocating(true); setNote(null)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const list = cities ?? (await loadCities()); setCities(list)
          const p = nearestPlace(list, pos.coords.latitude, pos.coords.longitude)
          if (p) { choose(p); onLocated?.(p, { lat: pos.coords.latitude, lng: pos.coords.longitude }) } else setNote('We could not match your location to a city. Choose your state and city instead.')
        } catch { setFailed(true); setNote('The city list could not load. Check your connection and try again.') } finally { setLocating(false) }
      },
      () => { setLocating(false); setNote('Location is turned off for this site. Allow it in your browser, or choose your state and city instead.') },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    )
  }

  return (
    <div className="space-y-2" role="group" aria-labelledby={`${id}-label`}>
      <p id={`${id}-label`} className="text-sm font-semibold">{label}</p>
      {hint && <p className="text-xs text-mu">{hint}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-state`} className="mb-1 block text-xs text-mu">State</label>
          <select id={`${id}-state`} className={input} value={state} disabled={!cities} onChange={(e) => setDraft({ forKey: valueKey, state: e.target.value })}>
            <option value="">{cities ? 'Choose a state' : 'Loading...'}</option>
            {states.map((s) => <option key={s} value={s}>{STATE_NAMES[s]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-city`} className="mb-1 block text-xs text-mu">City</label>
          <select id={`${id}-city`} className={input} value={value && value.state === state ? valueKey : ''} disabled={!state}
            onChange={(e) => { const p = inState.find((c) => placeKey(c) === e.target.value); if (p) choose(p) }}>
            <option value="">{state ? 'Choose a city' : 'Choose a state first'}</option>
            {inState.map((c) => <option key={placeKey(c)} value={placeKey(c)}>{c.city}</option>)}
          </select>
        </div>
      </div>
      {locate && <button type="button" className={btnGhost} onClick={useMyLocation} disabled={locating}>{locating ? 'Finding you...' : 'Use my location'}</button>}
      {failed && <p className="text-sm text-danger-tx" role="alert">The city list could not load. Check your connection and reload the page.</p>}
      {note && <p className="text-sm text-mu" role="status">{note}</p>}
    </div>
  )
}
