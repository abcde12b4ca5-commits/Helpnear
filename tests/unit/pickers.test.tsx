// @vitest-environment jsdom
// The menus that replaced typing a city and the browser date box: State -> City -> Area, and Day / Hour / Minute / AM-PM.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PlaceSelect from '../../src/components/PlaceSelect'
import WhenPicker, { whenValue, whenWords } from '../../src/components/WhenPicker'
import { AreaSelect } from '../../src/components/AreaSelect'
import type { Place } from '../../src/lib/geo'

vi.mock('../../src/lib/geo', async (orig) => {
  const real = await orig<typeof import('../../src/lib/geo')>()
  const cities: Place[] = [
    { city: 'Dallas', state: 'TX', lat: 32.78, lng: -96.8, zip: '75201' }, { city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, zip: '78701' },
    { city: 'Boston', state: 'MA', lat: 42.36, lng: -71.06, zip: '02108' }, { city: 'Apo', state: 'AE', lat: 0, lng: 0, zip: '09001' },
  ]
  return { ...real, loadCities: () => Promise.resolve(cities) }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { act(() => root?.unmount()); host?.remove() })
const mount = async (el: React.ReactElement) => { await act(async () => { root!.render(el) }) }
const sel = (id: string) => document.getElementById(id) as HTMLSelectElement
const pick = (el: HTMLSelectElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('change', { bubbles: true }))
})
const options = (el: HTMLSelectElement) => [...el.options].map((o) => o.textContent)

describe('PlaceSelect', () => {
  it('lists the states we have cities for (no military codes), and the cities only after a state is chosen', async () => {
    const onPick = vi.fn()
    await mount(<PlaceSelect id="p" label="Where?" onPick={onPick} locate={false} />)
    expect(options(sel('p-state'))).toEqual(['Choose a state', 'Massachusetts', 'Texas'])
    expect(sel('p-city').disabled).toBe(true)
    pick(sel('p-state'), 'TX')
    expect(sel('p-city').disabled).toBe(false)
    expect(options(sel('p-city'))).toEqual(['Choose a city', 'Austin', 'Dallas']) // alphabetical, only that state
    pick(sel('p-city'), 'TX|Austin')
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ city: 'Austin', state: 'TX' }))
  })
  it('without a value the menus clear after a pick (used to add several cities)', async () => {
    await mount(<PlaceSelect id="p" label="Add" onPick={() => undefined} locate={false} />)
    pick(sel('p-state'), 'MA'); pick(sel('p-city'), 'MA|Boston')
    expect(sel('p-state').value).toBe('')
    expect(sel('p-city').value).toBe('')
  })
  it('follows the parent when the place changes (a tap on the map)', async () => {
    const dallas: Place = { city: 'Dallas', state: 'TX', lat: 32.78, lng: -96.8, zip: '75201' }
    await mount(<PlaceSelect id="p" label="Where?" value={dallas} onPick={() => undefined} locate={false} />)
    expect(sel('p-state').value).toBe('TX')
    expect(sel('p-city').value).toBe('TX|Dallas')
    const boston: Place = { city: 'Boston', state: 'MA', lat: 42.36, lng: -71.06, zip: '02108' }
    await mount(<PlaceSelect id="p" label="Where?" value={boston} onPick={() => undefined} locate={false} />)
    expect(sel('p-state').value).toBe('MA')
    expect(sel('p-city').value).toBe('MA|Boston')
  })
})

describe('AreaSelect', () => {
  const areas = [{ name: 'Hyde Park', lat: 1, lng: 1 }, { name: 'Zilker', lat: 1, lng: 1 }]
  it('is a menu: nothing chosen, an area, or "my area is not listed" (empty area)', async () => {
    const onChange = vi.fn()
    await mount(<AreaSelect areas={areas} value={null} onChange={onChange} />)
    expect(sel('area').value).toBe('')
    expect(options(sel('area'))).toEqual(['Choose an area', 'Hyde Park', 'Zilker', 'My area is not listed'])
    pick(sel('area'), 'Zilker'); expect(onChange).toHaveBeenLastCalledWith('Zilker')
    pick(sel('area'), '__whole_city__'); expect(onChange).toHaveBeenLastCalledWith('')
  })
  it('shows a stored whole-city choice as "not listed"', async () => {
    await mount(<AreaSelect areas={areas} value="" onChange={() => undefined} />)
    expect(sel('area').selectedOptions[0].textContent).toBe('My area is not listed')
  })
})

describe('WhenPicker', () => {
  it('every box says what it is, and the date is built from Day, Month (a name) and Year', async () => {
    const onChange = vi.fn()
    await mount(<WhenPicker id="w" onChange={onChange} />)
    for (const [id, word] of [['w-day', 'Day'], ['w-month', 'Month'], ['w-year', 'Year'], ['w-hour', 'Hour'], ['w-ampm', 'AM / PM']] as const)
      expect(sel(id).options[0].textContent, id).toBe(word) // the word is written inside the empty box
    const t = new Date(); t.setDate(t.getDate() + 1)
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    pick(sel('w-year'), String(t.getFullYear()))
    expect(options(sel('w-month'))).toContain(MONTHS[t.getMonth()]) // months are names, never numbers
    pick(sel('w-month'), String(t.getMonth() + 1))
    pick(sel('w-day'), String(t.getDate())); expect(onChange).toHaveBeenLastCalledWith('')
    pick(sel('w-hour'), '10'); expect(onChange).toHaveBeenLastCalledWith('')
    const ymd = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
    pick(sel('w-ampm'), 'AM'); expect(onChange).toHaveBeenLastCalledWith(`${ymd}T10:00`)
    pick(sel('w-minute'), '30'); pick(sel('w-ampm'), 'PM'); expect(onChange).toHaveBeenLastCalledWith(`${ymd}T22:30`)
  })
  it('only offers days from today to 29 days ahead, and drops a day that the new month does not have', async () => {
    await mount(<WhenPicker id="w" onChange={() => undefined} />)
    const now = new Date()
    const last = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 29)
    const years = [...new Set([now.getFullYear(), last.getFullYear()])]
    pick(sel('w-year'), String(last.getFullYear()))
    pick(sel('w-month'), String(last.getMonth() + 1))
    const dayNumbers = [...sel('w-day').options].slice(1).map((o) => Number(o.value))
    expect(Math.max(...dayNumbers)).toBe(last.getDate()) // nothing after the last allowed day
    expect(options(sel('w-year')).slice(1)).toEqual(years.map(String))
    pick(sel('w-day'), String(last.getDate()))
    expect(sel('w-day').value).toBe(String(last.getDate()))
    pick(sel('w-month'), String(now.getMonth() + 1)) // back to the first month: if that day is not allowed there, it is cleared
    const allowedNow = [...sel('w-day').options].slice(1).map((o) => o.value)
    expect(allowedNow.includes(sel('w-day').value) || sel('w-day').value === '').toBe(true)
  })
  it('12 AM is midnight and 12 PM is noon', () => {
    expect(whenValue('2026-12-06', '12', '00', 'AM')).toBe('2026-12-06T00:00')
    expect(whenValue('2026-12-06', '12', '00', 'PM')).toBe('2026-12-06T12:00')
    expect(whenValue('2026-12-06', '1', '05', 'PM')).toBe('2026-12-06T13:05')
    expect(whenValue('', '1', '05', 'PM')).toBe('')
  })
  it('reads the choice back in words so day and month can never be mixed up', () => {
    expect(whenWords('2026-12-06T10:00')).toBe('Sunday, December 6, 2026 at 10:00 AM')
    expect(whenWords('2026-06-12T10:00')).toBe('Friday, June 12, 2026 at 10:00 AM')
    expect(whenWords('')).toBe('')
  })
})
