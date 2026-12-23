import { Suspense, lazy, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import PageHeader from '../components/PageHeader'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { findBlockedKeyword, getAppConfig, getCategories } from '../lib/catalog'
import { CELL_PRECISION, encodeGeohash, haversineMiles, loadCities, nearestArea, placeForPin } from '../lib/geo'
import { firstContactProblem } from '../lib/contactGuard'
import { MAX_PHOTOS, compressImage } from '../lib/photos'
import { dollarsToCents } from '../lib/money'
import PlaceSelect from '../components/PlaceSelect'
import WhenPicker, { whenWords } from '../components/WhenPicker'
import { AreaSelect, useAreas } from '../components/AreaSelect'
import type { Place } from '../lib/geo'
import { createRequests, getPostCooldownSeconds } from '../lib/requests'
import { friendlyError } from '../lib/errors'
import { diagnosePostDenied } from '../lib/postDiagnosis'
import { MIN_LEAD_MINUTES } from '../lib/schedule'
import { ErrorBox, Field, Pill, Spinner, btn, btnGhost, card, input } from '../components/ui'
import type { Category, Urgency } from '../lib/types'

const MapPicker = lazy(() => import('../components/MapPicker'))
const HOUSE_ZOOM = 16 // keep in sync with MapPicker: from here single houses can be told apart and a pin means one house
const MAX_PIN_MILES = 30 // the pin must be near the chosen city
const US_CENTER = { lat: 39.5, lng: -98.35 } // the map starts on the whole country until a city is picked or the person taps

const isPermissionDenied = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'permission-denied'

const MAX_POSITIONS = 5 // keep in sync with firestore.rules (request ids groupId-0 .. groupId-4)
const MAX_TOTAL_WORKERS = 10

interface Position { key: number; categoryId: string; workersNeeded: number; title: string; description: string; images: string[]; price: string }
const blankPosition = (key: number): Position => ({ key, categoryId: '', workersNeeded: 1, title: '', description: '', images: [], price: '' })
/** The price a position offers per worker, in cents, or null when it is empty or not a valid amount from $1 to $10,000. */
const offerOf = (p: Position): number | null => { const c = dollarsToCents(p.price); return c != null && c >= 100 ? c : null }

const urgencyFor = (when: Date): Urgency => { const h = (when.getTime() - Date.now()) / 3_600_000; return h <= 24 ? 'asap' : h <= 168 ? 'this_week' : 'flexible' }

export default function NewRequest() {
  const { user, verified } = useAuth()
  const nav = useNavigate()
  const [cats, setCats] = useState<Category[] | null>(null)
  const [maxWorkers, setMaxWorkers] = useState(5)
  const [positions, setPositions] = useState<Position[]>([blankPosition(1)])
  const [nextKey, setNextKey] = useState(2)
  const [place, setPlace] = useState<Place | null>(null)
  const [area, setArea] = useState<string | null>(null) // null = not chosen yet, '' = whole city / not listed
  const areaList = useAreas(place)
  const [when, setWhen] = useState('')
  const [openedAt] = useState(() => Date.now()) // for the live message under the date menus
  const errRef = useRef<HTMLDivElement>(null)
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null)
  // tapping the map suggests the closest neighborhood until the client picks one themselves (no effect needed: it is derived)
  const suggested = area === null && pin && areaList.length > 0 ? nearestArea(areaList, pin)?.name ?? null : null
  const chosenArea = area ?? suggested
  const [addressDetails, setAddressDetails] = useState('')
  const [landmark, setLandmark] = useState('')
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([getCategories(), getAppConfig()])
      .then(([cs, cfg]) => { setCats(cs.filter((c) => c.enabled)); setMaxWorkers(Math.min(cfg.maxWorkersPerRequest, MAX_TOTAL_WORKERS)) })
      .catch((e) => setError(friendlyError(e)))
  }, [])

  // a message at the bottom is easy to miss on a long form: bring it into view
  useEffect(() => { if (error) errRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }) }, [error])

  const total = positions.reduce((n, p) => n + p.workersNeeded, 0)
  const catOf = (id: string) => cats?.find((c) => c.id === id)
  const off = (p: Position) => Boolean(place && catOf(p.categoryId)?.disabledStates?.includes(place.state))
  const patch = (key: number, over: Partial<Position>) => setPositions((list) => list.map((p) => (p.key === key ? { ...p, ...over } : p)))
  const addPosition = () => { setPositions((l) => [...l, blankPosition(nextKey)]); setNextKey(nextKey + 1) }

  async function addPhotos(key: number, e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []); e.target.value = ''
    const cur = positions.find((p) => p.key === key); if (!cur) return
    try {
      const room = MAX_PHOTOS - cur.images.length
      const added: string[] = []
      for (const f of files.slice(0, room)) added.push(await compressImage(f))
      patch(key, { images: [...cur.images, ...added] })
    } catch (err) { setError(err instanceof Error ? err.message : friendlyError(err)) }
  }
  // The map is the main way to say where the work is: the pin decides the city, state and zip (nearest listed city). Nothing leaves the browser.
  useEffect(() => { loadCities().catch(() => undefined) }, []) // warm the city list so the first tap answers at once
  async function onMapPick(c: { lat: number; lng: number }) {
    try {
      const found = placeForPin(place, await loadCities(), c, MAX_PIN_MILES)
      if (found) { if (!place || found.city !== place.city || found.state !== place.state) setArea(null); setPlace(found); setPin(c); setError(''); return }
      setPin(null); setError('Helpnear does not cover this spot yet (no city within 30 miles). Search your city above, or move the pin.')
    } catch { setPin(null); setError('Could not load the city list. Check your connection and try again.') }
  }
  function pickCity(p: Place) {
    if (!place || p.city !== place.city || p.state !== place.state) setArea(null) // another city has other neighborhoods
    setPlace(p)
    setPin((cur) => (cur && haversineMiles(p.lat, p.lng, cur.lat, cur.lng) <= MAX_PIN_MILES ? cur : null)) // a pin left in another city would be refused
  }
  function useMyPin() {
    if (!('geolocation' in navigator)) { setError('Your browser cannot share your location. Tap the map instead.'); return }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); void onMapPick({ lat: pos.coords.latitude, lng: pos.coords.longitude }) },
      () => { setLocating(false); setError('Location is turned off for this site. Tap the map to mark your home instead.') },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    )
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!user) return
    if (!verified) { setError('Please verify your email first. Use the link we sent you, then press "I have verified" at the top of the page.'); return }
    if (!place) { setError('Tap your home on the map, or search your city.'); return }
    const at = new Date(when)
    if (!when || Number.isNaN(at.getTime())) { setError('Choose the date and time you want the work done.'); return }
    if (at.getTime() < Date.now()) { setError(`${whenWords(when)} has already passed. Choose a later day or time.`); return }
    if (at.getTime() < Date.now() + MIN_LEAD_MINUTES * 60_000) { setError(`Choose a time at least ${MIN_LEAD_MINUTES} minutes from now.`); return }
    if (at.getTime() > Date.now() + 29 * 86_400_000) { setError('Choose a date within the next 4 weeks.'); return }
    if (areaList.length > 0 && chosenArea === null) { setError(`Choose your area in ${place.city}, or tap "My area is not listed".`); return }
    if (!pin) { setError('Tap the map to mark your home. Only the worker you agree with will see it.'); return }
    if (haversineMiles(place.lat, place.lng, pin.lat, pin.lng) > MAX_PIN_MILES) { setError(`The pin is too far from ${place.city}. Move it to your home, or choose the right city.`); return }
    if (addressDetails.trim().length < 10) { setError('Write the address details (street, building, floor, gate or apartment).'); return }
    if (landmark.trim() && landmark.trim().length < 3) { setError('Please write a little more in the "how to find you" box, or leave it empty.'); return }
    const contactProblem = firstContactProblem({ 'Address details': addressDetails, Landmark: landmark, ...Object.fromEntries(positions.flatMap((p, i) => [[`Title ${i + 1}`, p.title], [`Details ${i + 1}`, p.description]])) })
    if (contactProblem) { setError(contactProblem); return }
    if (total > MAX_TOTAL_WORKERS) { setError(`You can ask for at most ${MAX_TOTAL_WORKERS} workers in one post.`); return }
    for (const [i, p] of positions.entries()) {
      const c = catOf(p.categoryId)
      const label = positions.length > 1 ? `Worker group ${i + 1}: ` : ''
      if (!c) { setError(`${label}choose a service.`); return }
      if (off(p)) { setError(`${label}${c.name} is not available in ${place.state} yet.`); return }
      const blocked = findBlockedKeyword(`${p.title} ${p.description}`, c.blockedKeywords)
      if (blocked) { setError(`${label}this request mentions "${blocked}", which is not part of this service. If it has its own service in the list, choose that one instead.`); return }
    }
    for (const [i, p] of positions.entries()) {
      const label = positions.length > 1 ? `Worker group ${i + 1}: ` : ''
      if (offerOf(p) == null) { setError(`${label}enter the price you will pay per worker, in dollars (from $1 to $10,000), for example 120 or 120.50.`); return }
      if (p.images.length < 1) { setError(`${label}add at least one photo of the service. It helps workers see exactly what is needed.`); return }
    }
    setBusy(true); setError(null)
    try {
      const wait = await getPostCooldownSeconds(user.uid)
      if (wait > 0) { setError(`Please wait ${wait} more second${wait === 1 ? '' : 's'} before posting again.`); return }
      await createRequests({
        clientId: user.uid, zip: place.zip, city: place.city, state: place.state, lat: place.lat, lng: place.lng,
        cell: encodeGeohash(place.lat, place.lng, CELL_PRECISION), area: chosenArea ?? '', urgency: urgencyFor(at),
        scheduledAt: at,
        location: { addressDetails: addressDetails.trim(), landmark: landmark.trim(), pinLat: pin.lat, pinLng: pin.lng },
        positions: positions.map((p) => ({ categoryId: p.categoryId, categoryName: catOf(p.categoryId)?.name ?? '', workersNeeded: p.workersNeeded, title: p.title.trim(), description: p.description.trim(), images: p.images, offerCents: offerOf(p) ?? 0 })),
      })
      nav('/my-requests')
    } catch (err) {
      console.error('post failed', err)
      if (isPermissionDenied(err)) {
        const why = await diagnosePostDenied(user.uid, place.state, positions.map((p) => p.categoryId)).catch(() => [] as string[])
        console.error('post refused because:', why)
        setError(`We could not post your request. ${why.length ? `Reason: ${why.join(' ')}` : 'Please try again in a minute. If it keeps happening, contact support.'}`)
      } else setError(friendlyError(err))
    } finally { setBusy(false) }
  }

  if (!cats) return error ? <ErrorBox message={error} /> : <Spinner />
  const whenDate = when ? new Date(when) : null
  const whenLabel = whenDate && !Number.isNaN(whenDate.getTime()) ? whenDate.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-'
  const missing: string[] = []
  positions.forEach((p, i) => {
    const pre = positions.length > 1 ? `Group ${i + 1}: ` : ''
    if (!p.categoryId) missing.push(`${pre}service`)
    if (p.title.trim().length < 5) missing.push(`${pre}title (5+ characters)`)
    if (p.description.trim().length < 20) missing.push(`${pre}details (${p.description.trim().length}/20 characters)`)
    if (offerOf(p) == null) missing.push(`${pre}price`)
    if (p.images.length < 1) missing.push(`${pre}a photo`)
  })
  if (areaList.length > 0 && chosenArea === null) missing.push('your area')
  if (!when) missing.push('date and time')
  if (!pin) missing.push('your home on the map')
  if (addressDetails.trim().length < 10) missing.push(`address details (${addressDetails.trim().length}/10 characters)`)
  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1fr_20rem]">
    <form onSubmit={submit} className="space-y-5">
      <PageHeader eyebrow="New request" title="Post a request" sub="Tell us what, where and when. Workers who cover your city are notified." />
      <div className="hn-in max-w-xl" style={{ ['--i' as string]: 1 }}>
        <PlaceSelect id="place" value={place} label="Where is the work?" hint="Choose your state, then your city, then your area. Or tap your home on the map below and they fill in by themselves. Workers only see the area. Your exact home is shared only with the worker you agree with." onPick={pickCity} onLocated={(p, c) => { if (haversineMiles(p.lat, p.lng, c.lat, c.lng) <= MAX_PIN_MILES) setPin(c) }} />
        {place && <p className="mt-1 text-sm text-ok" style={{ color: 'var(--ok)' }} role="status">✓ {place.city}, {place.state}{chosenArea ? ` · ${chosenArea}` : ''}</p>}
      </div>
      {areaList.length > 0 && place && (
        <div className="hn-in max-w-xl" style={{ ['--i' as string]: 2 }}>
          <AreaSelect areas={areaList} value={chosenArea} onChange={setArea} label={`Which area of ${place.city}?`} hint="Workers see the area, never your street. You can also tap an area on the map below." />
        </div>
      )}

      <section aria-labelledby="who" className="space-y-3">
        <h2 id="who" className="text-2xl">Who do you need?</h2>
        <p className="text-sm text-mu">
          Need two people for the same service? Set the number of workers to 2 on one group. Need different services done (for example a cleaner and a painter)? Add another group.
          You set the price you will pay per worker. A worker can accept it in one tap, or suggest a different price that you can accept, change or decline. Up to {MAX_POSITIONS} groups and {MAX_TOTAL_WORKERS} workers in total.
        </p>
        {positions.map((p, i) => {
          const c = catOf(p.categoryId)
          return (
            <div key={p.key} className={`${card} hn-in space-y-4`} style={{ ['--i' as string]: i + 2 }}>
              <div className="flex items-center justify-between">
                <h3 className="text-lg">{positions.length > 1 ? `Worker group ${i + 1}` : 'Your request'}</h3>
                {positions.length > 1 && <button type="button" className={btnGhost} onClick={() => setPositions((l) => l.filter((x) => x.key !== p.key))}>Remove</button>}
              </div>
              <div role="group" aria-label="Service" className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                {cats.map((x) => <button type="button" key={x.id} className="hn-tile" aria-pressed={p.categoryId === x.id} onClick={() => patch(p.key, { categoryId: x.id })}>{x.name}</button>)}
              </div>
              {c && <p className="rounded-xl bg-bg p-3 text-xs text-mu">Allowed: {c.allowedServices.join('; ')}.{c.notes ? ` ${c.notes}` : ''} {c.riskLevel === 'low' ? ' Work that needs a license (electrical, plumbing, HVAC, gas) is not part of this service.' : ' Check any license your state requires before you hire.'}</p>}
              {c && off(p) && place && <p role="alert" className="text-sm text-danger-tx">{c.name} is not available in {place.state} yet.</p>}
              <Field label="How many workers for this request?" htmlFor={`wn-${p.key}`}>
                <select id={`wn-${p.key}`} className={`${input} max-w-[8rem]`} value={p.workersNeeded} onChange={(e) => patch(p.key, { workersNeeded: Number(e.target.value) })}>
                  {Array.from({ length: maxWorkers }, (_, n) => n + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </Field>
              <Field label="Title" htmlFor={`t-${p.key}`}><input id={`t-${p.key}`} required minLength={5} maxLength={100} className={input} value={p.title} onChange={(e) => patch(p.key, { title: e.target.value })} /></Field>
              <Field label="Everything the worker needs to do" htmlFor={`d-${p.key}`} hint="Be specific: what, how big, tools or materials, anything tricky (pets, gate, parking). At least 20 characters. No phone numbers, emails or links: everything is arranged inside Helpnear.">
                <textarea id={`d-${p.key}`} required minLength={20} maxLength={2000} rows={6} className={input} value={p.description} onChange={(e) => patch(p.key, { description: e.target.value })} />
              </Field>
              <div className="max-w-xs">
                <Field label={p.workersNeeded > 1 ? 'Your price per worker (USD)' : 'Your price (USD)'} htmlFor={`pr-${p.key}`} hint="Required. Workers see it before they accept. Accepting means they agree to this price.">
                  <input id={`pr-${p.key}`} required inputMode="decimal" placeholder="e.g. 120" maxLength={9} className={input} value={p.price} onChange={(e) => patch(p.key, { price: e.target.value })} />
                </Field>
              </div>
              <div>
                <p className="mb-1.5 text-sm font-semibold">Photos (required, 1 to {MAX_PHOTOS})</p>
                <p className="mb-2 text-xs text-mu">A picture helps workers give an accurate price. Do not include a house number, a face or a license plate.</p>
                <div className="flex flex-wrap items-center gap-3">
                  {p.images.map((src, n) => (
                    <div key={n} className="relative">
                      <img src={src} alt={`Photo of the request ${n + 1}`} width={96} height={96} className="h-24 w-24 rounded-xl border border-ln object-cover" />
                      <button type="button" className="absolute -right-2 -top-2 rounded-full border border-ln bg-sf px-2 text-sm" aria-label={`Remove photo ${n + 1}`} onClick={() => patch(p.key, { images: p.images.filter((_, j) => j !== n) })}>×</button>
                    </div>
                  ))}
                  {p.images.length < MAX_PHOTOS && (
                    <label className={`${btnGhost} cursor-pointer`}>Add a photo<input type="file" accept="image/*" className="sr-only" onChange={(e) => void addPhotos(p.key, e)} /></label>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        <button type="button" className={btnGhost} disabled={positions.length >= MAX_POSITIONS || total >= MAX_TOTAL_WORKERS} onClick={addPosition}>+ Add another kind of worker</button>
      </section>

      <section className={`${card} space-y-4`} aria-labelledby="when">
        <h2 id="when" className="text-2xl">When do you want it done?</h2>
        <div className="space-y-2">
          <p className="text-sm font-semibold">Date and time</p>
          <p className="text-xs text-mu">Workers see this time before they accept, and only accept if they can be there. If the worker does not come, you can report it 2 hours after this time.</p>
          <WhenPicker id="when-at" onChange={setWhen} />
          {when && (whenDate && whenDate.getTime() < openedAt + MIN_LEAD_MINUTES * 60_000
            ? <p className="text-sm text-danger-tx" role="alert">{whenWords(when)} has already passed. Choose a later day or time.</p>
            : <p className="text-sm" role="status" style={{ color: 'var(--ok)' }}>✓ {whenWords(when)}</p>)}
        </div>

      </section>
      <section className={`${card} space-y-4`} aria-labelledby="where">
        <div>
          <h2 id="where" className="text-2xl">Where exactly?</h2>
          <p className="text-xs text-mu">Private. Shown only to the worker you agree with, after you agree. Never shown to other workers or on the site.</p>
        </div>
        <div className="space-y-2">
          <p className="text-sm">Zoom in until you can see the roofs of the houses (the satellite photo turns on by itself), then tap your house, or drag the pin onto it. The city fills in by itself.</p>
          <Suspense fallback={<div className="hn-map" aria-busy="true" />}>
            <MapPicker center={place ?? US_CENTER} zoom={place ? 13 : 4} minPinZoom={HOUSE_ZOOM} focus={place} value={pin} onChange={(c) => void onMapPick(c)} label="Map: mark your home" areas={areaList} selectedArea={chosenArea ?? undefined} onAreaPick={(a) => setArea(a.name)} />
          </Suspense>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btnGhost} onClick={useMyPin} disabled={locating}>{locating ? 'Finding you...' : 'Use my current location'}</button>
            <span className="text-sm" role="status" style={{ color: pin ? 'var(--ok)' : undefined }}>{pin && place ? `✓ Home marked: ${place.city}, ${place.state}` : 'Not marked yet'}</span>
          </div>
        </div>
        <Field label="Address details" htmlFor="addr" hint="Street, building, floor, apartment, gate or entrance. At least 10 characters.">
          <textarea id="addr" required minLength={10} maxLength={300} rows={3} className={input} value={addressDetails} onChange={(e) => setAddressDetails(e.target.value)} />
        </Field>
        <Field label="How to find you (optional)" htmlFor="landmark" hint='Only if it helps, for example: "side gate, ring the bell" or "building B, parking behind".'>
          <input id="landmark" minLength={3} maxLength={150} className={input} value={landmark} onChange={(e) => setLandmark(e.target.value)} />
        </Field>
      </section>
      {missing.length > 0 && <p role="status" className="max-w-xl rounded-xl bg-bg p-3 text-sm text-mu"><b>Still needed to post:</b> {missing.join(' · ')}</p>}
      <div ref={errRef}><ErrorBox message={error} /></div>
      <button className={`${btn} hn-btn-lg`} disabled={busy}>{busy ? 'Posting...' : positions.length > 1 ? `Post ${positions.length} worker groups` : 'Post request'}</button>
      <p className="max-w-xl text-xs text-mu">By posting you agree to be at the address at the chosen time. Helpnear does not share phone numbers or emails: you and the worker agree the price and the details here in the app, and the worker comes to the address.</p>
    </form>
    <aside className={`${card} hn-in h-max space-y-3 lg:sticky lg:top-24`} style={{ ['--i' as string]: 3 }} aria-label="Summary">
      <Pill tone="y">Summary</Pill>
      <h3 className="text-xl">{positions[0]?.title.trim() || 'Your request'}</h3>
      {([['Where', place ? `${chosenArea ? `${chosenArea}, ` : ''}${place.city}, ${place.state}` : '-'], ['Groups', String(positions.length)], ['Total workers', String(total)], ['When', whenLabel], ['Fee', 'Free']] as const).map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 text-sm"><span className="text-mu">{k}</span><b className="text-right">{v}</b></div>
      ))}
      <p className="flex items-center gap-2 pt-2 text-sm text-mu"><span className="hn-dot" aria-hidden="true" />{place ? `Workers who cover ${place.city} are notified` : 'Workers who cover your city are notified'}</p>
    </aside>
    </div>
  )
}
