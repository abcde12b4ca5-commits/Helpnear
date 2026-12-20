import { Suspense, lazy, useCallback, useEffect, useState, type FormEvent } from 'react'
import PageHeader from '../components/PageHeader'
import InviteCard from '../components/InviteCard'
import { useAuth } from '../lib/auth'
import { getCategories } from '../lib/catalog'
import { acceptRequest, cancelClaim, editQuote, getLocation, getWorkerClaims, getWorkerStats, markDone, openDispute, type Cursor, type Stats } from '../lib/requests'
import { counterOffer, getOfferAvailability, getWorkerOffers, withdrawOffer } from '../lib/offers'
import { canCounter, offerLabel } from '../lib/offerRules'
import RateClient from '../components/RateClient'
import { dollarsToCents, formatCents } from '../lib/money'
import { claimLabel } from '../lib/labels'
import { friendlyError } from '../lib/errors'
import ReportButton from '../components/ReportButton'
import WorkerSummary from '../components/WorkerSummary'
import { CancelForm, DisputeForm, StatsGrid, StrikeNotice } from '../components/ClaimBits'
import UsageMeter from '../components/UsageMeter'
import { Empty, ErrorBox, Field, Pill, Spinner, btn, btnGhost, card, input } from '../components/ui'
import { firstContactProblem } from '../lib/contactGuard'
import { formatWhen } from '../components/RequestCard'
import type { ClaimDoc, ClaimStatus, LocationDoc, OfferDoc } from '../lib/types'

const MapPicker = lazy(() => import('../components/MapPicker'))

const TABS: [string, ClaimStatus | null][] = [['All', null], ['In progress', 'accepted'], ['Waiting for client', 'done'], ['Completed', 'confirmed'], ['Disputed', 'disputed'], ['Cancelled', 'cancelled']]

export default function WorkerDashboard() {
  const { user, worker } = useAuth()
  const [names, setNames] = useState<Record<string, string>>({})
  const [tab, setTab] = useState<ClaimStatus | null>(null)
  const [items, setItems] = useState<ClaimDoc[]>([])
  const [cursor, setCursor] = useState<Cursor>(null)
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<Stats | null>(null)
  const [statsFailed, setStatsFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [places, setPlaces] = useState<Record<string, LocationDoc>>({})
  const [panel, setPanel] = useState<{ key: string; kind: 'quote' | 'done' | 'cancel' | 'dispute' } | null>(null)
  const [price, setPrice] = useState('')
  const [note, setNote] = useState('')
  const [offers, setOffers] = useState<OfferDoc[]>([]) // open price negotiations of this worker
  const [available, setAvailable] = useState<Record<string, boolean>>({}) // request id -> still open? (unknown = assume open)
  const [countering, setCountering] = useState<string | null>(null)

  useEffect(() => { getCategories().then((cs) => setNames(Object.fromEntries(cs.map((c) => [c.id, c.name])))).catch(() => undefined) }, [])

  const apply = useCallback((page: { items: ClaimDoc[]; cursor: Cursor; done: boolean }, reset: boolean) => {
    setItems((prev) => (reset ? page.items : [...prev, ...page.items]))
    setCursor(page.cursor); setDone(page.done)
  }, [])
  const run = useCallback((status: ClaimStatus | null, after: Cursor, reset: boolean) => {
    if (!user) return Promise.resolve()
    return getWorkerClaims(user.uid, status, after).then((p) => apply(p, reset)).catch((e) => setError(friendlyError(e))).finally(() => setLoading(false))
  }, [user, apply])
  const load = (status: ClaimStatus | null, after: Cursor, reset: boolean) => { setLoading(true); setError(null); void run(status, after, reset) }

  const reloadOffers = useCallback(() => { if (user) getWorkerOffers(user.uid).then((list) => { setOffers(list); void getOfferAvailability(list).then(setAvailable).catch(() => undefined) }).catch(() => undefined) }, [user])
  useEffect(() => { reloadOffers() }, [reloadOffers])

  const reloadStats = useCallback(() => { if (user) getWorkerStats(user.uid).then(setStats).catch((e) => { console.error('stats failed', e); setStatsFailed(true) }) }, [user])
  useEffect(() => { void run(tab, null, true) }, [run, tab])
  useEffect(() => { reloadStats() }, [reloadStats])

  const dots = statsFailed ? '-' : '...'
  const key = (c: ClaimDoc) => c.requestId
  const refresh = () => { setPanel(null); setCountering(null); void load(tab, null, true); reloadStats(); reloadOffers() }
  async function act(fn: () => Promise<void>) { setError(null); try { await fn(); refresh() } catch (e) { setError(friendlyError(e)) } }

  function open(c: ClaimDoc, kind: 'quote' | 'done' | 'cancel' | 'dispute') {
    setPanel({ key: key(c), kind }); setNote(c.note)
    setPrice((c.quotedCents / 100).toString())
  }

  async function submitQuote(e: FormEvent, c: ClaimDoc) {
    e.preventDefault()
    const cents = dollarsToCents(price)
    if (cents == null || cents <= 0) { setError('Enter a price in dollars.'); return }
    if (note.trim().length < 5) { setError('Describe what the price includes.'); return }
    const problem = firstContactProblem({ 'What it includes': note })
    if (problem) { setError(problem); return }
    await act(() => editQuote({ requestId: c.requestId, workerId: c.workerId, clientId: c.clientId, quotedCents: cents, note: note.trim() }))
  }
  async function submitDone(e: FormEvent, c: ClaimDoc) {
    e.preventDefault()
    const cents = dollarsToCents(price)
    if (cents == null) { setError('Enter the final amount in dollars.'); return }
    await act(() => markDone(c, cents))
  }
  async function showPlace(id: string) {
    setError(null)
    try { setPlaces({ ...places, [id]: await getLocation(id) }) } catch (e) { setError(friendlyError(e)) }
  }

  const STEP: Record<string, number> = { accepted: 1, done: 3, confirmed: 4 }
  const renderJob = (c: ClaimDoc, i: number) => {
          const p = panel?.key === key(c) ? panel.kind : null
          const place = places[c.requestId]
          const canSeePlace = c.clientAgreed && c.status !== 'cancelled'
          return (
            <li key={key(c)} className={`${card} hn-lift hn-in`} style={{ ['--i' as string]: i }}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg">{c.title}</h3>
                <span className="text-xs text-mu">{c.categoryName}</span>
              </div>
              <p className="mt-1 text-sm">Your price: <strong>{formatCents(c.quotedCents)}</strong>{c.status === 'confirmed' || c.status === 'done' ? <> &middot; Final: <strong>{formatCents(c.finalCents)}</strong></> : null}</p>
              <p className="text-sm text-mu">{c.note}</p>
              {c.scheduledAt && <p className="mt-1 text-sm"><strong>Appointment: {formatWhen(c.scheduledAt)}</strong></p>}
              {!c.clientAgreed && c.status === 'accepted' && <p className="mt-1 text-xs text-mu">The address and map are shared as soon as the client agrees to your price.</p>}
              {place && (
                <div className="mt-3 space-y-2 rounded-xl border border-ln p-3 text-sm">
                  <p><strong>Address:</strong> {place.addressDetails}</p>
                  {place.landmark && <p><strong>How to find them:</strong> {place.landmark}</p>}
                  <Suspense fallback={<div className="hn-map" aria-busy="true" />}>
                    <MapPicker center={{ lat: place.pinLat, lng: place.pinLng }} value={{ lat: place.pinLat, lng: place.pinLng }} readOnly zoom={17} label="Map: the client's home" />
                  </Suspense>
                  <a className="underline" href={`https://www.openstreetmap.org/?mlat=${place.pinLat}&mlon=${place.pinLng}#map=18/${place.pinLat}/${place.pinLng}`} target="_blank" rel="noreferrer noopener">Open in a bigger map</a>
                </div>
              )}
              {STEP[c.status] && <div className="hn-bar mt-3" role="img" aria-label={`Progress ${STEP[c.status]} of 4`}><i style={{ width: `${(STEP[c.status] / 4) * 100}%` }} /></div>}
              <p className="mt-2 text-sm font-medium text-ac">{claimLabel(c, 'worker')}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {canSeePlace && !place && <button className={btn} onClick={() => showPlace(c.requestId)}>Show address and map</button>}
                {c.status === 'accepted' && !c.clientAgreed && <button className={btnGhost} onClick={() => open(c, 'quote')}>Edit price or scope</button>}
                {c.status === 'accepted' && c.clientAgreed && <button className={btn} onClick={() => open(c, 'done')}>Mark service as done</button>}
                {c.status === 'accepted' && <button className={btnGhost} onClick={() => open(c, 'cancel')}>Cancel service</button>}
                {((c.status === 'accepted' && c.clientAgreed) || c.status === 'done') && <button className={btnGhost} onClick={() => open(c, 'dispute')}>Report a problem</button>}
                <ReportButton targetType="request" targetId={c.requestId} />
              </div>
              {p === 'quote' && (
                <form onSubmit={(e) => submitQuote(e, c)} className="mt-3 space-y-3 rounded-xl border border-ln p-3">
                  <Field label="Price (USD)" htmlFor={`q-${c.requestId}`}><input id={`q-${c.requestId}`} required inputMode="decimal" className={input} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
                  <Field label="What it includes" htmlFor={`qn-${c.requestId}`}><textarea id={`qn-${c.requestId}`} required minLength={5} maxLength={500} rows={3} className={input} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                  <p className="text-xs text-mu">The client will be asked to agree again.</p>
                  <div className="flex gap-2"><button className={btn}>Save</button><button type="button" className={btnGhost} onClick={() => setPanel(null)}>Close</button></div>
                </form>
              )}
              {p === 'done' && (
                <form onSubmit={(e) => submitDone(e, c)} className="mt-3 space-y-3 rounded-xl border border-ln p-3">
                  <Field label="Final amount for the work (USD)" htmlFor={`f-${c.requestId}`} hint="The client will be asked to confirm that the service was done."><input id={`f-${c.requestId}`} required inputMode="decimal" className={input} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
                  <div className="flex gap-2"><button className={btn}>Mark as done</button><button type="button" className={btnGhost} onClick={() => setPanel(null)}>Close</button></div>
                </form>
              )}
              {c.status === 'confirmed' && <RateClient requestId={c.requestId} workerId={c.workerId} clientId={c.clientId} />}
              {p === 'dispute' && <DisputeForm onSubmit={(r) => act(() => openDispute(c, 'worker', r))} onClose={() => setPanel(null)} />}
              {p === 'cancel' && <CancelForm onCancel={(r) => act(() => cancelClaim(c, 'worker', r))} onClose={() => setPanel(null)} />}
            </li>
          )
  }
  return (
    <div className="space-y-4">
      <PageHeader title="My services" sub="Requests you accepted, from agreement to finished work." />
      <InviteCard />
      {user && worker && <WorkerSummary uid={user.uid} worker={worker} names={names} compact />}
      <p className="rounded-xl border border-ln p-3 text-sm" role="note"><strong>Better reviews, more services.</strong> Clients see the best-rated workers first, so great work gets you chosen more often.</p>
      <UsageMeter side="worker" stats={stats} />
      <StatsGrid items={[
        ['Services accepted', stats?.accepted ?? dots], ['In progress', stats?.active ?? dots], ['Waiting for client', stats?.waitingConfirmation ?? dots],
        ['Completed services', stats?.completed ?? dots], ['Total earned', stats ? formatCents(stats.totalCents) : dots],
      ]} />
      <p className="text-xs text-mu">Total earned adds up the final amount of every completed service the client confirmed (it starts from the price you agreed on). Payments are arranged directly with the client for now.</p>
      {offers.length > 0 && (
        <section className="space-y-3" aria-label="Your price offers">
          <div className="flex items-center justify-between"><h2 className="text-lg">Price offers</h2><Pill>{offers.length}</Pill></div>
          <p className="text-xs text-mu">Prices you suggested instead of the client's. They do not take the service until the client agrees to your price (then it is yours at once) or you accept the client's price.</p>
          <ul className="grid gap-3 lg:grid-cols-2">
            {offers.map((o) => (
              <li key={o.id} className={`${card} space-y-2`}>
                <h3 className="text-lg">{o.title}</h3>
                <p className="text-sm">{o.lastBy === 'client' ? 'Client\'s price' : 'Your price'}: <strong>{formatCents(o.priceCents)}</strong></p>
                {o.note && <p className="text-sm text-mu">{o.note}</p>}
                {available[o.requestId] === false
                  ? <p className="text-sm font-medium text-danger-tx">Another worker took this request, or it is closed. Nothing more can be done on it.</p>
                  : <p className="text-sm font-medium text-ac">{offerLabel(o, 'worker')}</p>}
                <div className="flex flex-wrap gap-2">
                  {available[o.requestId] !== false && (o.lastBy === 'client' || o.clientOk) && <button className={btn} onClick={() => act(() => acceptRequest({ requestId: o.requestId, workerId: o.workerId, workerName: o.workerName, note: '', via: 'offer' }))}>{o.lastBy === 'client' ? `Accept ${formatCents(o.priceCents)} and take the service` : 'Confirm and take the service'}</button>}
                  {available[o.requestId] !== false && o.lastBy === 'client' && canCounter(o) && <button className={btnGhost} onClick={() => { setCountering(o.id); setPrice(''); setNote('') }}>Send another price</button>}
                  <button className={btnGhost} onClick={() => act(() => withdrawOffer(o))}>{available[o.requestId] === false ? 'Remove' : 'Withdraw'}</button>
                </div>
                {countering === o.id && (
                  <form className="space-y-3 rounded-xl border border-ln p-3" onSubmit={(e) => { e.preventDefault(); const cents = dollarsToCents(price); if (cents == null || cents < 100) { setError('Enter your price in dollars, for example 150 or 150.50.'); return }; const problem = firstContactProblem({ Note: note }); if (problem) { setError(problem); return }; void act(() => counterOffer(o, 'worker', cents, note.trim())) }}>
                    <div className="max-w-xs"><Field label="Your price (USD)" htmlFor={`wp-${o.id}`}><input id={`wp-${o.id}`} required inputMode="decimal" className={input} value={price} onChange={(e) => setPrice(e.target.value)} /></Field></div>
                    <Field label="Note for the client (optional)" htmlFor={`wn-${o.id}`}><textarea id={`wn-${o.id}`} maxLength={500} rows={2} className={input} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                    <div className="flex gap-2"><button className={btn}>Send price</button><button type="button" className={btnGhost} onClick={() => setCountering(null)}>Close</button></div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div role="tablist" aria-label="Service status" className="hn-tabs">
        {TABS.map(([name, st]) => (
          <button key={name} role="tab" aria-selected={tab === st} onClick={() => { setLoading(true); setTab(st) }} className="hn-tab">{name}</button>
        ))}
      </div>
      {user && <StrikeNotice uid={user.uid} role="worker" />}
      <ErrorBox message={error} />
      {items.length === 0 && !loading && <Empty>No services here yet. Accept a request from the Requests page.</Empty>}
      {tab === null ? (
        <div className="grid gap-5 lg:grid-cols-3">
          {([['In progress', 'accepted'], ['Waiting for client', 'done'], ['Completed', 'confirmed']] as const).map(([name, st]) => {
            const col = items.filter((c) => c.status === st)
            return (
              <section key={st} className="space-y-3" aria-label={name}>
                <div className="flex items-center justify-between"><h2 className="text-lg">{name}</h2><Pill>{col.length}</Pill></div>
                <ul className="space-y-3">{col.map(renderJob)}</ul>
              </section>
            )
          })}
          {items.some((c) => !['accepted', 'done', 'confirmed'].includes(c.status)) && (
            <section className="space-y-3 lg:col-span-3" aria-label="Other">
              <h2 className="text-lg">Disputed and cancelled</h2>
              <ul className="grid gap-3 lg:grid-cols-3">{items.filter((c) => !['accepted', 'done', 'confirmed'].includes(c.status)).map(renderJob)}</ul>
            </section>
          )}
        </div>
      ) : (
      <ul className="grid gap-3 lg:grid-cols-2">{items.map(renderJob)}</ul>
      )}
      {loading && <Spinner />}
      {!loading && !done && <button className={btnGhost} onClick={() => void load(tab, cursor, false)}>Load more</button>}
    </div>
  )
}
