// @vitest-environment jsdom
// "Post a request": the form checks, the groups of workers, photos, the map, and what is sent when it is valid.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, navigate: vi.fn(), getCategories: vi.fn(), getAppConfig: vi.fn(), createRequests: vi.fn(), getPostCooldownSeconds: vi.fn(), compressImage: vi.fn(), diagnose: vi.fn(),
  loadCities: vi.fn(), placeForPin: vi.fn(), areas: [] as { name: string; lat: number; lng: number }[],
  place: { city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, zip: '78701' }, pinNear: { lat: 30.28, lng: -97.75 }, when: '',
}))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/catalog', () => ({
  getCategories: () => h.getCategories(), getAppConfig: () => h.getAppConfig(),
  findBlockedKeyword: (text: string, kws: string[]) => kws.find((k) => new RegExp(`(^|[^a-z0-9])${k.toLowerCase()}([^a-z0-9]|$)`).test(text.toLowerCase())) ?? null,
}))
vi.mock('../../src/lib/requests', () => ({ createRequests: (...a: unknown[]) => h.createRequests(...a), getPostCooldownSeconds: (...a: unknown[]) => h.getPostCooldownSeconds(...a) }))
vi.mock('../../src/lib/photos', async (orig) => ({ ...(await orig<typeof import('../../src/lib/photos')>()), compressImage: (...a: unknown[]) => h.compressImage(...a) }))
vi.mock('../../src/lib/postDiagnosis', () => ({ diagnosePostDenied: (...a: unknown[]) => h.diagnose(...a) }))
vi.mock('../../src/lib/geo', async (orig) => ({ ...(await orig<typeof import('../../src/lib/geo')>()), loadCities: () => h.loadCities(), placeForPin: (...a: unknown[]) => h.placeForPin(...a) }))
vi.mock('../../src/components/PlaceSelect', () => ({ default: ({ onPick, onLocated }: { onPick: (p: unknown) => void; onLocated: (p: unknown, c: unknown) => void }) => <><button type="button" data-pick onClick={() => onPick(h.place)}>pick city</button><button type="button" data-located onClick={() => onLocated(h.place, h.pinNear)}>located</button><button type="button" data-located-far onClick={() => onLocated(h.place, { lat: 40, lng: -80 })}>located far</button></> }))
vi.mock('../../src/components/WhenPicker', () => ({ default: ({ onChange }: { onChange: (v: string) => void }) => <button type="button" data-when onClick={() => onChange(h.when)}>set when</button>, whenWords: (v: string) => `WHEN(${v})` }))
vi.mock('../../src/components/AreaSelect', () => ({
  useAreas: (place: unknown) => (place ? h.areas : []),
  AreaSelect: ({ areas, value, onChange }: { areas: { name: string }[]; value: string | null; onChange: (n: string) => void }) => <div data-area-select={String(value)}>{areas.map((a) => <button key={a.name} type="button" data-area onClick={() => onChange(a.name)}>{a.name}</button>)}<button type="button" data-area-none onClick={() => onChange('')}>My area is not listed</button></div>,
}))
vi.mock('../../src/components/MapPicker', () => ({ default: ({ onChange, selectedArea }: { onChange: (c: unknown) => void; selectedArea?: string }) => <button type="button" data-map data-selected-area={selectedArea} onClick={() => onChange({ lat: 30.28, lng: -97.75 })}>map</button> }))

import NewRequest from '../../src/pages/NewRequest'
import { CELL_PRECISION, encodeGeohash } from '../../src/lib/geo'
import { MAX_PHOTOS } from '../../src/lib/photos'
import { localInput } from '../../src/lib/schedule'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async () => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter><NewRequest /></MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => qa<HTMLButtonElement>('button').find((b) => b.textContent?.includes(label)) ?? null
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
const submit = async () => { await act(async () => { q('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) }) }
const alertText = () => qa('[role="alert"]').at(-1)?.textContent ?? '' // the error box is the last alert on the page (the date menus have their own live message above it)
const inDays = (d: number) => localInput(new Date(Date.now() + d * 86_400_000))
const cat = (o = {}) => ({ id: 'handyman', name: 'Handyman', enabled: true, riskLevel: 'low', requiresLicenseCheck: false, allowedServices: ['Fix taps', 'Hang shelves'], blockedKeywords: ['gas'], notes: '', disabledStates: ['NY'], ...o })

/** Adds one photo to the nth group (the file input of that group). */
async function addPhoto(n = 0) {
  const input = qa<HTMLInputElement>('input[type="file"]')[n]; Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], configurable: true }); await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
}

/** Fills the whole form correctly (everything checked once), leaving the caller to change one thing. */
async function fillValid() {
  await click(q('[data-pick]')); await click(button('Handyman')); await type(q('#t-1'), 'Fix leaking tap'); await type(q('#d-1'), 'The kitchen tap leaks all day, please bring a new washer.')
  await type(q('#pr-1'), '120'); await addPhoto()
  h.when = inDays(3); await click(q('[data-when]')); await click(q('[data-map]')); await type(q('#addr'), '12 Oak Street, apartment 3'); await type(q('#landmark'), 'blue gate')
}

beforeEach(() => {
  for (const f of [h.navigate, h.getCategories, h.getAppConfig, h.createRequests, h.getPostCooldownSeconds, h.compressImage, h.diagnose, h.loadCities, h.placeForPin]) f.mockReset()
  h.auth = { user: { uid: 'c1' }, verified: true }; h.areas = []; h.when = ''
  h.getCategories.mockResolvedValue([cat(), cat({ id: 'cleaning', name: 'Cleaning', blockedKeywords: [], disabledStates: [] }), cat({ id: 'off', name: 'Switched off', enabled: false })]); h.getAppConfig.mockResolvedValue({ maxWorkersPerRequest: 4 })
  h.createRequests.mockResolvedValue(['g-0']); h.getPostCooldownSeconds.mockResolvedValue(0); h.loadCities.mockResolvedValue([]); h.placeForPin.mockImplementation((_cur: unknown, _list: unknown, pin: { lat: number }) => (pin.lat > 35 ? null : h.place))
  h.compressImage.mockResolvedValue('data:image/jpeg;base64,AAA')
  window.HTMLElement.prototype.scrollIntoView = vi.fn(); vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('NewRequest: loading and layout', () => {
  it('shows only switched-on services, and limits the worker count to the admin\'s maximum', async () => {
    await mount(); expect(qa('[aria-label="Service"] button').map((b) => b.textContent)).toEqual(['Handyman', 'Cleaning']); expect([...q<HTMLSelectElement>('#wn-1')!.options].map((o) => o.value)).toEqual(['1', '2', '3', '4'])
  })
  it('never offers more than 10 workers even if the admin allows more', async () => { h.getAppConfig.mockResolvedValue({ maxWorkersPerRequest: 99 }); await mount(); expect(q<HTMLSelectElement>('#wn-1')!.options).toHaveLength(10) })
  it('shows a spinner first, and only the error when the lists cannot be loaded', async () => {
    h.getCategories.mockRejectedValueOnce(new Error('offline')); await mount(); expect(alertText()).toBe('offline'); expect(q('form')).toBeNull()
  })
  it('lists everything still needed, and clears the list item by item', async () => {
    await mount(); expect(text()).toContain('Still needed to post: service · title (5+ characters) · details (0/20 characters) · price · a photo · date and time · your home on the map · address details (0/10 characters)')
    await click(button('Handyman')); await type(q('#t-1'), 'Fix tap'); expect(text()).not.toContain('service ·'); expect(text()).not.toContain('title (5+')
  })
  it('the summary shows where, groups, workers, when and that it is free', async () => {
    await mount(); const aside = q('aside')!; expect(aside.textContent).toContain('Your request'); expect(aside.textContent).toContain('Free'); expect(aside.textContent).toContain('Workers who cover your city are notified')
    await click(q('[data-pick]')); await type(q('#t-1'), 'Fix leaking tap'); await type(q('#wn-1'), '3'); expect(aside.textContent).toContain('Austin, TX'); expect(aside.textContent).toContain('Fix leaking tap'); expect(aside.textContent).toContain('Total workers3'); expect(aside.textContent).toContain('Workers who cover Austin are notified')
  })
  it('shows what a service allows, and warns when it is not available in the chosen state', async () => {
    await mount(); await click(button('Handyman')); expect(text()).toContain('Allowed: Fix taps; Hang shelves.'); expect(text()).toContain('electrical, plumbing, HVAC, gas'); expect(q('[role="alert"]')).toBeNull()
    h.place = { ...h.place, state: 'NY' }; await click(q('[data-pick]')); expect(alertText()).toContain('Handyman is not available in NY yet.'); h.place = { ...h.place, state: 'TX' }
  })
  it('a regulated service tells the client to check licenses', async () => {
    h.getCategories.mockResolvedValue([cat({ riskLevel: 'regulated', notes: 'Licensed only' })]); await mount(); await click(button('Handyman')); expect(text()).toContain('Licensed only'); expect(text()).toContain('Check any license your state requires')
  })
})

describe('NewRequest: groups of workers', () => {
  it('adds and removes groups (up to 5), and the button says how many groups will be posted', async () => {
    await mount(); expect(button('Post request')).not.toBeNull(); for (let i = 0; i < 4; i++) await click(button('+ Add another kind of worker'))
    expect(qa('h3').filter((h3) => h3.textContent?.startsWith('Worker group'))).toHaveLength(5); expect(button('+ Add another kind of worker')!.disabled).toBe(true); expect(button('Post 5 worker groups')).not.toBeNull()
    await click(qa('button').filter((b) => b.textContent === 'Remove')[0]); expect(qa('h3').filter((h3) => h3.textContent?.startsWith('Worker group'))).toHaveLength(4)
  })
  it('stops adding groups once 10 workers are asked for', async () => {
    h.getAppConfig.mockResolvedValue({ maxWorkersPerRequest: 10 }); await mount(); await type(q('#wn-1'), '10'); expect(button('+ Add another kind of worker')!.disabled).toBe(true)
  })
  it('prefixes the missing-items list with the group number', async () => {
    await mount(); await click(button('+ Add another kind of worker')); expect(text()).toContain('Group 1: service'); expect(text()).toContain('Group 2: service')
  })
})

describe('NewRequest: photos', () => {
  const pick = async (n: number) => { const input = q<HTMLInputElement>('input[type="file"]')!; Object.defineProperty(input, 'files', { value: Array.from({ length: n }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' })), configurable: true }); await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) }) }
  it('adds shrunk photos up to the limit, hides the picker when full, and lets the client remove one', async () => {
    h.compressImage.mockImplementation(async (f: File) => `data:image/jpeg;base64,${f.name}`); await mount(); await pick(3)
    expect(h.compressImage).toHaveBeenCalledTimes(MAX_PHOTOS); expect(qa('img[alt^="Photo of the request"]')).toHaveLength(MAX_PHOTOS); expect(q('input[type="file"]')).toBeNull()
    await click(q('[aria-label="Remove photo 1"]')); expect(qa('img[alt^="Photo of the request"]')).toHaveLength(MAX_PHOTOS - 1); expect(q('input[type="file"]')).not.toBeNull()
  })
  it('shows the reason when a photo cannot be used', async () => { h.compressImage.mockRejectedValue(new Error('Choose a picture file.')); await mount(); await pick(1); expect(alertText()).toBe('Choose a picture file.'); expect(qa('img')).toHaveLength(0) })
})

describe('NewRequest: where', () => {
  it('tapping the map fills the city and pin (and clears an earlier error)', async () => {
    await mount(); await click(q('[data-map]')); expect(text()).toContain('✓ Austin, TX'); expect(text()).toContain('✓ Home marked: Austin, TX'); expect(text()).not.toContain('Not marked yet')
  })
  it('a spot with no covered city within 30 miles gets a clear message and no pin', async () => {
    h.placeForPin.mockReturnValue(null); await mount(); await click(q('[data-map]')); expect(alertText()).toContain('does not cover this spot yet'); expect(text()).toContain('Not marked yet')
  })
  it('a city list that cannot be loaded gets a clear message', async () => { h.placeForPin.mockImplementation(() => { throw new Error('x') }); await mount(); await click(q('[data-map]')); expect(alertText()).toContain('Could not load the city list') })
  it('a located pin near the chosen city is kept; one far away is ignored; picking another city drops a pin that is now too far', async () => {
    await mount(); await click(q('[data-pick]')); await click(q('[data-located]')); expect(text()).toContain('✓ Home marked'); unmount(); await mount(); await click(q('[data-pick]')); await click(q('[data-located-far]')); expect(text()).toContain('Not marked yet'); unmount()
    await mount(); await click(q('[data-map]')); expect(text()).toContain('✓ Home marked'); h.place = { ...h.place, city: 'Dallas', lat: 32.78, lng: -96.8 }; await click(q('[data-pick]')); expect(text()).toContain('Not marked yet'); h.place = { city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, zip: '78701' }
  })
  it('"Use my current location": reports no support, a refusal, or uses the position', async () => {
    await mount(); Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true }); delete (navigator as unknown as Record<string, unknown>).geolocation; await click(button('Use my current location')); expect(alertText()).toContain('cannot share your location')
    const getCurrentPosition = vi.fn(); Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true })
    await click(button('Use my current location')); expect(button('Finding you...')!.disabled).toBe(true); await act(async () => { getCurrentPosition.mock.calls[0][1]() }); expect(alertText()).toContain('Location is turned off for this site'); expect(button('Use my current location')).not.toBeNull()
    await click(button('Use my current location')); await act(async () => { getCurrentPosition.mock.calls[1][0]({ coords: { latitude: 30.28, longitude: -97.75 } }) }); expect(text()).toContain('✓ Home marked')
  })
  it('with neighborhoods: asks for an area, suggests one from the pin, and accepts "not listed"', async () => {
    h.areas = [{ name: 'Zilker', lat: 30.28, lng: -97.75 }, { name: 'Hyde Park', lat: 30.31, lng: -97.73 }]; await mount(); await click(q('[data-pick]')); expect(q('[data-area-select]')).not.toBeNull(); expect(text()).toContain('your area')
    await click(q('[data-map]')); expect(q('[data-area-select]')!.getAttribute('data-area-select')).toBe('Zilker'); expect(text()).toContain('✓ Austin, TX · Zilker'); await click(qa('[data-area]')[1]); expect(q('[data-area-select]')!.getAttribute('data-area-select')).toBe('Hyde Park')
    await click(q('[data-area-none]')); expect(q('[data-area-select]')!.getAttribute('data-area-select')).toBe(''); expect(text()).not.toContain('·  ·')
  })
})

describe('NewRequest: checks before posting', () => {
  const expectError = async (part: string) => { await submit(); expect(alertText()).toContain(part); expect(h.createRequests).not.toHaveBeenCalled() }
  it('asks for the place first', async () => { await mount(); await expectError('Tap your home on the map, or search your city.') })
  it('checks the date: missing, past, too soon, too far', async () => {
    await mount(); await click(q('[data-pick]')); await expectError('Choose the date and time')
    h.when = inDays(-1); await click(q('[data-when]')); await expectError('has already passed'); h.when = localInput(new Date(Date.now() + 90_000)); await click(q('[data-when]')); await expectError('at least 2 minutes from now')
    h.when = inDays(40); await click(q('[data-when]')); await expectError('within the next 4 weeks')
  })
  it('asks for the area when the city has neighborhoods, before anything else about the home', async () => {
    h.areas = [{ name: 'Zilker', lat: 40, lng: -80 }]; await mount(); await click(q('[data-pick]')); h.when = inDays(3); await click(q('[data-when]')); await expectError('Choose your area in Austin')
  })
  it('asks for the pin and the address details, and refuses a landmark that is too short (it is optional)', async () => {
    await mount(); await click(q('[data-pick]')); h.when = inDays(3); await click(q('[data-when]')); await expectError('Tap the map to mark your home')
    await click(q('[data-map]')); await type(q('#addr'), 'short'); await expectError('Write the address details'); await type(q('#addr'), '12 Oak Street, apt 3'); await type(q('#landmark'), 'ab'); await expectError('write a little more')
  })
  it('blocks phone numbers, e-mails and links anywhere in the form', async () => {
    await mount(); await fillValid(); await type(q('#d-1'), 'Call me on 512-555-0199 to talk about the tap'); await submit(); expect(alertText()).not.toBe(''); expect(h.createRequests).not.toHaveBeenCalled()
  })
  it('needs a service for every group, and tells which group', async () => {
    await mount(); await fillValid(); await click(button('+ Add another kind of worker')); await type(q('#t-2'), 'Paint the fence'); await type(q('#d-2'), 'Paint the whole back fence, two coats please.'); await expectError('Worker group 2: choose a service.')
  })
  it('refuses a service that is not open in the chosen state', async () => {
    h.place = { ...h.place, state: 'NY' }; await mount(); await fillValid(); await expectError('Handyman is not available in NY yet'); h.place = { ...h.place, state: 'TX' }
  })
  it('refuses a request that mentions something the service does not cover', async () => {
    await mount(); await fillValid(); await type(q('#d-1'), 'Please fix the gas line and the tap in the kitchen.'); await expectError('mentions "gas"')
  })
  it('asks the client to wait after a recent post', async () => {
    h.getPostCooldownSeconds.mockResolvedValue(1); await mount(); await fillValid(); await submit(); expect(alertText()).toBe('Please wait 1 more second before posting again.'); h.getPostCooldownSeconds.mockResolvedValue(30); await submit(); expect(alertText()).toBe('Please wait 30 more seconds before posting again.'); expect(h.createRequests).not.toHaveBeenCalled()
  })
})

describe('NewRequest: price and photos are required', () => {
  it('refuses to post without a price, with a wrong price, or with a price below $1, and says which group', async () => {
    await mount(); await fillValid()
    for (const bad of ['', 'free', '0.50', '10001']) { await type(q('#pr-1'), bad); await submit(); expect(alertText()).toContain('enter the price you will pay per worker') }
    expect(h.createRequests).not.toHaveBeenCalled()
    await type(q('#pr-1'), '$1,000.25'); await submit(); expect(h.createRequests.mock.calls[0][0].positions[0].offerCents).toBe(100025)
  })
  it('refuses to post without a photo, and the "still needed" list asks for it', async () => {
    await mount(); await click(q('[data-pick]')); await click(button('Handyman')); await type(q('#t-1'), 'Fix leaking tap'); await type(q('#d-1'), 'The kitchen tap leaks all day, please bring a new washer.'); await type(q('#pr-1'), '120')
    expect(text()).toContain('a photo'); expect(text()).toContain('Photos (required, 1 to'); expect(text()).not.toContain('Budget (optional)')
    await click(q('[aria-label="Service"] button')); h.when = inDays(3); await click(q('[data-when]')); await click(q('[data-map]')); await type(q('#addr'), '12 Oak Street, apartment 3')
    await submit(); expect(alertText()).toContain('add at least one photo'); expect(h.createRequests).not.toHaveBeenCalled()
  })
  it('each group needs its own price and photo', async () => {
    await mount(); await fillValid(); await click(button('+ Add another kind of worker')); await click(qa('[aria-label="Service"]')[1].querySelectorAll('button')[1]); await type(q('#t-2'), 'Paint the fence'); await type(q('#d-2'), 'Paint the whole back fence, two coats please.')
    await submit(); expect(alertText()).toContain('Worker group 2: enter the price'); await type(q('#pr-2'), '90'); await submit(); expect(alertText()).toContain('Worker group 2: add at least one photo'); expect(h.createRequests).not.toHaveBeenCalled()
  })
})

describe('NewRequest: posting', () => {
  it('sends everything, once, and goes to "My requests"', async () => {
    await mount(); await fillValid(); await submit()
    expect(h.createRequests).toHaveBeenCalledTimes(1); const arg = h.createRequests.mock.calls[0][0]
    expect(arg).toMatchObject({ clientId: 'c1', zip: '78701', city: 'Austin', state: 'TX', lat: 30.27, lng: -97.74, cell: encodeGeohash(30.27, -97.74, CELL_PRECISION), area: '', urgency: 'this_week' }); expect(arg).not.toHaveProperty('budgetRange')
    expect(arg.scheduledAt).toBeInstanceOf(Date); expect(arg.location).toEqual({ addressDetails: '12 Oak Street, apartment 3', landmark: 'blue gate', pinLat: 30.28, pinLng: -97.75 })
    expect(arg.positions).toEqual([{ categoryId: 'handyman', categoryName: 'Handyman', workersNeeded: 1, title: 'Fix leaking tap', description: 'The kitchen tap leaks all day, please bring a new washer.', images: ['data:image/jpeg;base64,AAA'], offerCents: 12000 }]); expect(h.navigate).toHaveBeenCalledWith('/my-requests')
  })
  it('sets the urgency from how soon the work is wanted', async () => {
    await mount(); await fillValid(); for (const [when, urgency] of [[localInput(new Date(Date.now() + 5 * 3600_000)), 'asap'], [inDays(10), 'flexible']] as const) { h.when = when; await click(q('[data-when]')); await submit(); expect(h.createRequests.mock.calls.at(-1)![0].urgency).toBe(urgency) }
  })
  it('sends the chosen neighborhood', async () => {
    h.areas = [{ name: 'Zilker', lat: 30.28, lng: -97.75 }]; await mount(); await fillValid(); await click(qa('[data-area]')[0]); await submit(); expect(h.createRequests.mock.calls[0][0].area).toBe('Zilker')
  })
  it('posts several groups together, each with its own service, title and worker count', async () => {
    await mount(); await fillValid(); await click(button('+ Add another kind of worker')); await click(qa('[aria-label="Service"]')[1].querySelectorAll('button')[1]); await type(q('#t-2'), 'Paint the fence'); await type(q('#d-2'), 'Paint the whole back fence, two coats please.'); await type(q('#wn-2'), '2'); await type(q('#pr-2'), '85.50'); await addPhoto(1)
    await submit(); const positions = h.createRequests.mock.calls[0][0].positions; expect(positions.map((p: { categoryId: string; workersNeeded: number; offerCents: number }) => [p.categoryId, p.workersNeeded, p.offerCents])).toEqual([['handyman', 1, 12000], ['cleaning', 2, 8550]])
  })
  it('shows "Posting..." while busy and stays on the page when posting fails', async () => {
    let fail!: (e: Error) => void; h.createRequests.mockReturnValue(new Promise((_, rej) => { fail = rej })); await mount(); await fillValid(); await submit(); expect(button('Posting...')!.disabled).toBe(true)
    await act(async () => { fail(new Error('Please try later.')) }); expect(alertText()).toBe('Please try later.'); expect(h.navigate).not.toHaveBeenCalled(); expect(button('Post request')!.disabled).toBe(false)
  })
  it('explains why Firestore refused the post, or gives a generic message when it cannot tell', async () => {
    h.createRequests.mockRejectedValue(Object.assign(new Error('x'), { code: 'permission-denied' })); h.diagnose.mockResolvedValueOnce(['Your account is frozen.', 'Plans used up.']); await mount(); await fillValid(); await submit()
    expect(alertText()).toBe('We could not post your request. Reason: Your account is frozen. Plans used up.'); expect(h.diagnose).toHaveBeenCalledWith('c1', 'TX', ['handyman'])
    h.diagnose.mockResolvedValueOnce([]); await submit(); expect(alertText()).toContain('Please try again in a minute'); h.diagnose.mockRejectedValueOnce(new Error('x')); await submit(); expect(alertText()).toContain('Please try again in a minute')
  })
})
