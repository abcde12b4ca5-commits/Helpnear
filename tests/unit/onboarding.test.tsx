// @vitest-environment jsdom
// Worker onboarding / edit profile: services, where they work (radius or chosen cities), checks, and what is saved.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, navigate: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(), getCategories: vi.fn(), getAppConfig: vi.fn(), loadCities: vi.fn(),
  areaMap: null as Record<string, [string, number, number][]> | null, maxKeys: 500,
  home: { city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, zip: '78701' }, dallas: { city: 'Dallas', state: 'TX', lat: 32.78, lng: -96.8, zip: '75201' }, nyc: { city: 'New York', state: 'NY', lat: 40.71, lng: -74, zip: '10001' },
  nextCity: null as unknown, refresh: vi.fn(),
}))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }))
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({ doc: (_d: unknown, p: string) => p, serverTimestamp: () => 'TS', setDoc: (...a: unknown[]) => h.setDoc(...a), updateDoc: (...a: unknown[]) => h.updateDoc(...a) }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/catalog', () => ({ getCategories: () => h.getCategories(), getAppConfig: () => h.getAppConfig(), DEFAULT_CONFIG: { maxCategoriesPerWorker: 3 } }))
vi.mock('../../src/lib/geo', async (orig) => ({ ...(await orig<typeof import('../../src/lib/geo')>()), loadCities: () => h.loadCities(), get MAX_MATCH_KEYS() { return h.maxKeys } }))
vi.mock('../../src/components/PlaceSelect', () => ({ default: ({ id, onPick }: { id: string; onPick: (p: unknown) => void }) => <button type="button" data-place={id} onClick={() => onPick(h.nextCity)}>place {id}</button> }))
vi.mock('../../src/components/AreaSelect', () => ({
  useAreaMap: () => h.areaMap,
  AreaMulti: ({ city, picked, onToggle, onClear }: { city: string; picked: string[]; onToggle: (n: string) => void; onClear: () => void }) => <div data-areas={city}><span data-picked>{picked.join(',')}</span><button type="button" data-toggle onClick={() => onToggle('Zilker')}>toggle</button><button type="button" data-clear onClick={onClear}>clear</button></div>,
}))
vi.mock('../../src/components/CoverageMap', () => ({ default: ({ mode }: { mode: string }) => <div data-testid="coverage">{mode}</div> }))

import Onboarding from '../../src/pages/Onboarding'
import { cellsCovering, matchKeysFor } from '../../src/lib/geo'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async () => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter><Onboarding /></MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => qa<HTMLButtonElement>('button').find((b) => b.textContent?.includes(label)) ?? null
const chip = (name: string) => qa<HTMLButtonElement>('.hn-chipbtn').find((b) => b.textContent === name) ?? null
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
const submit = async () => { await act(async () => { q('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) }) }
const alertText = () => q('[role="alert"]')?.textContent ?? ''
const cat = (id: string, o = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), enabled: true, riskLevel: 'low', allowedServices: [`${id} work`], blockedKeywords: [], disabledStates: [], ...o })
const existingWorker = (o = {}) => ({ displayName: 'Sam', bio: 'About', categories: ['handyman'], confirmedCategories: ['handyman'], workMode: 'radius', radiusMiles: 10, city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, baseZip: '78701', licenseNote: 'TX-1', insuranceNote: 'Acme', cities: [], areas: [], ...o })
const nameField = () => q<HTMLInputElement>('#wname')!

beforeEach(() => {
  for (const f of [h.navigate, h.setDoc, h.updateDoc, h.getCategories, h.getAppConfig, h.loadCities, h.refresh]) f.mockReset()
  h.auth = { user: { uid: 'w1' }, profile: { displayName: 'Sam Lee' }, worker: null, refresh: h.refresh }; h.areaMap = null; h.maxKeys = 500; h.nextCity = h.home
  h.getCategories.mockResolvedValue([cat('handyman', { allowedServices: ['Fix taps', 'Hang shelves'] }), cat('cleaning', { allowedServices: ['Deep clean'] }), cat('lawn', { allowedServices: ['Mowing'], disabledStates: ['NY'] }), cat('paint'), cat('moving'), cat('off', { enabled: false })]); h.getAppConfig.mockResolvedValue({ maxCategoriesPerWorker: 3 })
  h.setDoc.mockResolvedValue(undefined); h.updateDoc.mockResolvedValue(undefined); h.refresh.mockResolvedValue(undefined); h.loadCities.mockResolvedValue([h.home, h.dallas])
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

/** A valid new radius profile: one service confirmed, a base city. */
async function fillRadius() { await click(chip('Handyman')); await click(q('input[type="checkbox"]')); await click(q('[data-place="base-place"]')) }

describe('Onboarding: services', () => {
  it('shows only switched-on services, starts with the person\'s name, and says how many may be chosen', async () => {
    await mount(); expect(qa('.hn-chipbtn').map((b) => b.textContent)).toEqual(['Handyman', 'Cleaning', 'Lawn', 'Paint', 'Moving']); expect(nameField().value).toBe('Sam Lee'); expect(text()).toContain('0 of 3 chosen'); expect(q('h1')!.textContent).toBe('Your worker profile')
  })
  it('never allows more than the admin\'s limit (and never more than 5)', async () => {
    await mount(); for (const n of ['Handyman', 'Cleaning', 'Lawn']) await click(chip(n)); expect(text()).toContain('3 of 3 chosen'); expect(chip('Paint')!.disabled).toBe(true); expect(chip('Handyman')!.disabled).toBe(false)
    await click(chip('Lawn')); expect(chip('Paint')!.disabled).toBe(false); unmount(); h.getAppConfig.mockResolvedValue({ maxCategoriesPerWorker: 20 }); await mount(); expect(text()).toContain('0 of 5 chosen')
  })
  it('searches by service name or by what it allows, and says when nothing matches', async () => {
    await mount(); const search = q('[aria-label="Search services"]'); await type(search, 'mow'); expect(qa('.hn-chipbtn').map((b) => b.textContent)).toEqual(['Lawn']); await type(search, 'zzz'); expect(text()).toContain('No service matches “zzz”.')
  })
  it('asks the worker to confirm the allowed services of each chosen category, and forgets the confirmation when a service is dropped', async () => {
    await mount(); await click(chip('Handyman')); expect(text()).toContain('Allowed: Fix taps; Hang shelves'); const box = q<HTMLInputElement>('input[type="checkbox"]')!; await click(box); expect(box.checked).toBe(true)
    await click(chip('Handyman')); expect(q('input[type="checkbox"]')).toBeNull(); await click(chip('Handyman')); expect(q<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false)
  })
  it('shows a spinner while loading and only an error if the lists cannot be loaded', async () => {
    h.getCategories.mockRejectedValueOnce(new Error('offline')); await mount(); expect(alertText()).toBe('offline'); expect(q('form')).toBeNull()
  })
  it('hides services that are not open in the chosen state', async () => {
    await mount(); h.nextCity = h.nyc; await click(q('[data-place="base-place"]')); expect(chip('Lawn')).toBeNull(); expect(chip('Handyman')).not.toBeNull()
  })
})

describe('Onboarding: where they work', () => {
  it('starts in "around my location" with the radius choices, and shows the base city once picked', async () => {
    await mount(); expect([...q<HTMLSelectElement>('#radius')!.options].map((o) => o.value)).toEqual(['10', '25', '50']); expect(q('[data-place="base-place"]')).not.toBeNull(); expect(q('[data-testid="coverage"]')).toBeNull()
    await click(q('[data-place="base-place"]')); expect(text()).toContain('Based in Austin, TX'); expect(q('[data-testid="coverage"]')!.textContent).toBe('radius')
  })
  it('switches to cities mode, adds cities without repeating one, and removes them', async () => {
    await mount(); await click(button('Cities I choose')); expect(q('[data-place="add-city"]')).not.toBeNull(); expect(text()).toContain('0 of 10 cities')
    await click(q('[data-place="add-city"]')); await click(q('[data-place="add-city"]')); h.nextCity = h.dallas; await click(q('[data-place="add-city"]')); expect(text()).toContain('2 of 10 cities'); expect(q('[data-testid="coverage"]')!.textContent).toBe('cities')
    await click(q('[aria-label="Remove Austin, TX"]')); expect(text()).toContain('1 of 10 cities'); expect(qa('[aria-label="Your cities"] li')).toHaveLength(1)
  })
  it('stops adding at 10 cities', async () => {
    await mount(); await click(button('Cities I choose'))
    for (let i = 0; i < 10; i++) { h.nextCity = { city: `City${i}`, state: 'TX', lat: 30 + i / 10, lng: -97, zip: `7000${i}` }; await click(q('[data-place="add-city"]')) }
    expect(text()).toContain('10 of 10 cities'); expect(q('[data-place="add-city"]')).toBeNull()
  })
  it('lets the worker pick neighborhoods for a chosen city, and removing the city drops its neighborhoods', async () => {
    h.areaMap = { 'TX|Austin': [['Zilker', 30.26, -97.77]] }; await mount(); await click(button('Cities I choose')); await click(q('[data-place="add-city"]'))
    expect(q('[data-areas="Austin"]')).not.toBeNull(); await click(q('[data-toggle]')); expect(q('[data-picked]')!.textContent).toBe('Zilker'); await click(q('[data-toggle]')); expect(q('[data-picked]')!.textContent).toBe('')
    await click(q('[data-toggle]')); await click(q('[data-clear]')); expect(q('[data-picked]')!.textContent).toBe(''); await click(q('[data-toggle]')); await click(q('[aria-label="Remove Austin, TX"]')); expect(q('[data-areas]')).toBeNull()
  })
})

describe('Onboarding: checks', () => {
  it('needs a service, a base place (or a city), and a confirmation', async () => {
    await mount(); await submit(); expect(alertText()).toBe('Choose at least one service.')
    await click(chip('Handyman')); await submit(); expect(alertText()).toContain('Choose where you are based')
    await click(button('Cities I choose')); await submit(); expect(alertText()).toBe('Add at least one city you want to work in.')
    await click(button('Around my location')); await click(q('[data-place="base-place"]')); await submit(); expect(alertText()).toContain('confirm the allowed services'); expect(h.setDoc).not.toHaveBeenCalled()
  })
  it('refuses an area that is too big for the number of services', async () => {
    h.maxKeys = 1; await mount(); await fillRadius(); await submit(); expect(alertText()).toContain('too much area'); expect(h.setDoc).not.toHaveBeenCalled()
  })
  it('refuses a name that is only spaces, and does not leave the Save button stuck', async () => {
    await mount(); await fillRadius(); await type(nameField(), '   '); await submit(); expect(alertText()).toBe('Please enter your name.'); expect(button('Save profile')!.disabled).toBe(false); expect(button('Saving...')).toBeNull()
  })
})

describe('Onboarding: saving', () => {
  it('a new worker: creates the profile (listed, no reviews yet), refreshes, and goes to the feed', async () => {
    await mount(); await fillRadius(); await type(nameField(), ' Sam L '); await type(q('#bio'), ' I fix things '); await type(q('#lic'), ' TX-9 '); await type(q('#ins'), ' Acme '); await type(q('#radius'), '25'); await submit()
    const [path, data] = h.setDoc.mock.calls[0] as [string, Record<string, unknown>]; expect(path).toBe('workers/w1')
    expect(data).toMatchObject({ displayName: 'Sam L', bio: 'I fix things', categories: ['handyman'], baseZip: '78701', city: 'Austin', state: 'TX', radiusMiles: 25, workMode: 'radius', cities: [], areas: [], confirmedCategories: ['handyman'], licenseNote: 'TX-9', insuranceNote: 'Acme', ratingCount: 0, ratingAverage: 0, isListed: true, createdAt: 'TS' })
    expect(data.matchKeys).toEqual(matchKeysFor(['handyman'], cellsCovering(30.27, -97.74, 25))); expect(h.updateDoc).toHaveBeenCalledWith('users/w1', { displayName: 'Sam L' }); expect(h.refresh).toHaveBeenCalled(); expect(h.navigate).toHaveBeenCalledWith('/feed')
  })
  it('does not touch the account name when it did not change', async () => {
    await mount(); await fillRadius(); await submit(); expect(h.updateDoc).not.toHaveBeenCalled(); expect(h.setDoc).toHaveBeenCalled()
  })
  it('a worker in cities mode saves the city keys, one cell per city, and only the neighborhoods of chosen cities', async () => {
    h.areaMap = { 'TX|Austin': [['Zilker', 30.26, -97.77]], 'TX|Dallas': [['Uptown', 32.8, -96.8]] }; await mount(); await click(chip('Handyman')); await click(q('input[type="checkbox"]')); await click(button('Cities I choose'))
    await click(q('[data-place="add-city"]')); h.nextCity = h.dallas; await click(q('[data-place="add-city"]')); await click(qa('[data-toggle]')[0]); await submit()
    const data = h.setDoc.mock.calls[0][1] as { cities: string[]; areas: string[]; workMode: string; city: string; radiusMiles: number; matchKeys: string[] }
    expect(data).toMatchObject({ workMode: 'cities', cities: ['TX|Austin', 'TX|Dallas'], areas: ['TX|Austin|Zilker'], city: 'Austin', radiusMiles: 25 }); expect(data.matchKeys).toHaveLength(2); expect(data.matchKeys.every((k) => k.startsWith('handyman|'))).toBe(true); expect(h.navigate).toHaveBeenCalledWith('/feed')
  })
  it('only saves the services that are open in the chosen state', async () => {
    await mount(); await click(chip('Lawn')); await click(chip('Handyman')); for (const b of qa<HTMLInputElement>('input[type="checkbox"]')) await click(b); await click(q('[data-place="base-place"]')); h.nextCity = h.nyc; await click(q('[data-place="base-place"]')); await submit()
    expect((h.setDoc.mock.calls[0][1] as { categories: string[] }).categories).toEqual(['handyman'])
  })
  it('an existing worker: starts from their saved profile, updates it (no new reviews data) and returns to the profile', async () => {
    h.auth = { ...h.auth, worker: existingWorker() }; await mount(); expect(q('h1')!.textContent).toBe('Edit your profile'); expect(nameField().value).toBe('Sam'); expect(q<HTMLTextAreaElement>('#bio')!.value).toBe('About'); expect(text()).toContain('Based in Austin, TX'); expect(q<HTMLSelectElement>('#radius')!.value).toBe('10'); expect(q('a[href="/profile"]')).not.toBeNull()
    await type(q('#bio'), 'New bio'); await submit(); expect(h.updateDoc.mock.calls[0][0]).toBe('workers/w1'); expect(h.updateDoc.mock.calls[0][1]).toMatchObject({ bio: 'New bio', categories: ['handyman'] }); expect(h.updateDoc.mock.calls[0][1]).not.toHaveProperty('ratingCount'); expect(h.setDoc).not.toHaveBeenCalled(); expect(h.navigate).toHaveBeenCalledWith('/profile')
  })
  it('an existing cities-mode worker gets their cities back from the city list', async () => {
    h.auth = { ...h.auth, worker: existingWorker({ workMode: 'cities', cities: ['TX|Austin', 'TX|Dallas'], areas: [] }) }; await mount(); await vi.waitFor(() => expect(text()).toContain('2 of 10 cities')); expect(qa('[aria-label="Your cities"] li')).toHaveLength(2)
  })
  it('shows the error and lets the worker try again when saving fails', async () => {
    h.setDoc.mockRejectedValue(new Error('denied')); await mount(); await fillRadius(); await submit(); expect(alertText()).toBe('denied'); expect(button('Save profile')!.disabled).toBe(false); expect(h.navigate).not.toHaveBeenCalled()
  })
  it('does nothing when nobody is signed in', async () => { h.auth = { user: null, profile: null, worker: null, refresh: h.refresh }; await mount(); await submit(); expect(h.setDoc).not.toHaveBeenCalled() })
})
