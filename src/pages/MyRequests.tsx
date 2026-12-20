import { useCallback, useEffect, useState } from 'react'
import PageHeader from '../components/PageHeader'
import PushPrompt from '../components/PushPrompt'
import InviteCard from '../components/InviteCard'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getAppConfig } from '../lib/catalog'
import RateWorker from '../components/RateWorker'
import { getRatings } from '../lib/reviews'
import { agreeClaim, cancelClaim, cancelRequest, closeRequest, confirmDone, getClientStats, getMyRequests, getRequestClaims, noShowOpensAt, openDispute, reopenClaim, reportNoShow, type Cursor, type Stats } from '../lib/requests'
import { dollarsToCents, formatCents } from '../lib/money'
import { approveOffer, counterOffer, declineOffer, getClientOffers } from '../lib/offers'
import { canCounter, offerLabel } from '../lib/offerRules'
import { claimLabel } from '../lib/labels'
import { friendlyError } from '../lib/errors'
import RequestCard, { formatWhen } from '../components/RequestCard'
import { CancelForm, DisputeForm, StatsGrid, StrikeNotice } from '../components/ClaimBits'
import UsageMeter from '../components/UsageMeter'
import { Empty, ErrorBox, Field, Spinner, btn, btnGhost, input } from '../components/ui'
import type { ClaimDoc, OfferDoc, RequestDoc } from '../lib/types'

export default function MyRequests() {
  const { user } = useAuth()
  const [items, setItems] = useState<RequestDoc[]>([])
  const [claims, setClaims] = useState<Record<string, ClaimDoc[]>>({})
  const [offers, setOffers] = useState<Record<string, OfferDoc[]>>({}) // open price negotiations, by request id
  const [countering, setCountering] = useState<string | null>(null) // offer whose "send my price" form is open
  const [counterPrice, setCounterPrice] = useState('')
  const [counterNote, setCounterNote] = useState('')
  const [graceMinutes, setGraceMinutes] = useState(30)
  const [cursor, setCursor] = useState<Cursor>(null)
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<Stats | null>(null)
  const [statsFailed, setStatsFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [noShowHours, setNoShowHours] = useState(2)
  const [ratings, setRatings] = useState<Record<string, { average: number; count: number }>>({})
  useEffect(() => { const ids = [...new Set([...Object.values(claims).flat().map((c) => c.workerId), ...Object.values(offers).flat().map((o) => o.workerId)])]; if (ids.length) getRatings(ids).then((r) => setRatings((prev) => ({ ...prev, ...r }))).catch(() => undefined) }, [claims, offers])
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [disputing, setDisputing] = useState<string | null>(null)
  useEffect(() => { getAppConfig().then((c) => { setNoShowHours(c.noShowAfterHours); setGraceMinutes(c.clientCancelGraceMinutes ?? 30) }).catch(() => undefined) }, [])

  const apply = useCallback((page: { items: RequestDoc[]; cursor: Cursor; done: boolean }, lists: Record<string, ClaimDoc[]>, offerList: OfferDoc[], reset: boolean) => {
    setItems((prev) => (reset ? page.items : [...prev, ...page.items]))
    setClaims((prev) => ({ ...prev, ...lists }))
    setOffers(offerList.reduce<Record<string, OfferDoc[]>>((acc, o) => { (acc[o.requestId] ??= []).push(o); return acc }, {}))
    setCursor(page.cursor); setDone(page.done)
  }, [])
  const fetchPage = useCallback(async (after: Cursor) => {
    if (!user) return null
    const page = await getMyRequests(user.uid, after)
    const withClaims = page.items.filter((r) => r.claimsCount > 0)
    const [lists, offerList] = await Promise.all([Promise.all(withClaims.map((r) => getRequestClaims(r.id))), getClientOffers(user.uid).catch(() => [] as OfferDoc[])])
    return { page, lists: Object.fromEntries(withClaims.map((r, i) => [r.id, lists[i]])) as Record<string, ClaimDoc[]>, offerList }
  }, [user])
  const run = useCallback((after: Cursor, reset: boolean) =>
    fetchPage(after).then((r) => { if (r) apply(r.page, r.lists, r.offerList, reset) }).catch((e) => setError(friendlyError(e))).finally(() => setLoading(false)), [fetchPage, apply])
  const load = (after: Cursor, reset: boolean) => { setLoading(true); setError(null); return run(after, reset) }

  const reloadStats = useCallback(() => { if (user) getClientStats(user.uid).then(setStats).catch((e) => { console.error('stats failed', e); setStatsFailed(true) }) }, [user])
  useEffect(() => { void run(null, true) }, [run])
  useEffect(() => { reloadStats() }, [reloadStats])

  async function act(fn: () => Promise<void>) {
    setError(null)
    try { await fn(); setCancelling(null); setCountering(null); await load(null, true); reloadStats() } catch (e) { setError(friendlyError(e)) }
  }

  const dots = statsFailed ? '-' : '...'
  // requests posted together (several kinds of workers) are shown as one job
  const groups: { id: string; reqs: RequestDoc[] }[] = []
  for (const r of items) {
    const id = r.groupId ?? r.id
    const g = groups.find((x) => x.id === id)
    if (g) g.reqs.push(r); else groups.push({ id, reqs: [r] })
  }
  for (const g of groups) g.reqs.sort((a, b) => a.id.localeCompare(b.id))

  const renderRequest = (r: RequestDoc) => (
          <RequestCard key={r.id} r={r}>
            {(r.status === 'open' || r.status === 'filled') && <button className={btnGhost} onClick={() => act(() => closeRequest(r.id))}>Stop taking more workers</button>}
            {(r.status === 'open' || r.status === 'filled') && <button className={btnGhost} onClick={() => setCancelling(`req:${r.id}`)}>Cancel request</button>}
            {cancelling === `req:${r.id}` && (
              <div className="w-full">
                <p className="text-xs text-mu">This cancels the request and every worker who has not finished yet. Workers are told. Please cancel only when you really do not need the work: repeated late cancellations can limit your account.</p>
                <CancelForm onCancel={(reason) => act(() => cancelRequest(r.id, claims[r.id] ?? [], reason))} onClose={() => setCancelling(null)} />
              </div>
            )}
            {r.status === 'open' && (offers[r.id] ?? []).map((o) => (
              <div key={o.id} className="mt-2 w-full rounded-xl border border-ye p-3 text-sm">
                <p><Link className="font-semibold underline" to={`/worker/${o.workerId}?request=${r.id}`}>{o.workerName}</Link> {ratings[o.workerId]?.count ? <span title="Average of the latest reviews">{ratings[o.workerId].average.toFixed(1)} ★ ({ratings[o.workerId].count})</span> : <span className="text-mu">New</span>} &middot; Price: <strong>{formatCents(o.priceCents)}</strong>{r.offerCents ? <span className="text-mu"> (you posted {formatCents(r.offerCents)})</span> : null}</p>
                {o.note && <p className="text-mu">{o.note}</p>}
                <p className="mt-1 font-medium text-ac">{offerLabel(o, 'client')}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {o.lastBy === 'worker' && !o.clientOk && <button className={btn} onClick={() => act(async () => { await approveOffer(o) })}>Agree to {formatCents(o.priceCents)}</button>}
                  {o.lastBy === 'worker' && !o.clientOk && canCounter(o) && <button className={btnGhost} onClick={() => { setCountering(o.id); setCounterPrice(''); setCounterNote('') }}>Send my price</button>}
                  <button className={btnGhost} onClick={() => act(() => declineOffer(o))}>{o.lastBy === 'worker' && !o.clientOk ? 'Decline' : 'Cancel this negotiation'}</button>
                </div>
                {countering === o.id && (
                  <form className="mt-3 space-y-3 rounded-xl border border-ln p-3" onSubmit={(e) => { e.preventDefault(); const cents = dollarsToCents(counterPrice); if (cents == null || cents < 100) { setError('Enter your price in dollars, for example 130 or 130.50.'); return }; void act(() => counterOffer(o, 'client', cents, counterNote.trim())) }}>
                    <div className="max-w-xs"><Field label="Your price (USD)" htmlFor={`cp-${o.id}`}><input id={`cp-${o.id}`} required inputMode="decimal" className={input} value={counterPrice} onChange={(e) => setCounterPrice(e.target.value)} /></Field></div>
                    <Field label="Note for the worker (optional)" htmlFor={`cn-${o.id}`}><textarea id={`cn-${o.id}`} maxLength={500} rows={2} className={input} value={counterNote} onChange={(e) => setCounterNote(e.target.value)} /></Field>
                    <p className="text-xs text-mu">If the worker accepts your price, the service is theirs and your address is shared with them.</p>
                    <div className="flex gap-2"><button className={btn}>Send price</button><button type="button" className={btnGhost} onClick={() => setCountering(null)}>Close</button></div>
                  </form>
                )}
              </div>
            ))}
            {[...(claims[r.id] ?? [])].sort((x, y) => (ratings[y.workerId]?.average ?? 0) - (ratings[x.workerId]?.average ?? 0)).map((c) => {
              const k = `${r.id}_${c.workerId}`
              return (
                <div key={k} className="mt-2 w-full rounded-xl border border-ln p-3 text-sm">
                  <p><Link className="font-semibold underline" to={`/worker/${c.workerId}?request=${r.id}`}>{c.workerName}</Link> {ratings[c.workerId]?.count ? <span title="Average of the latest reviews">{ratings[c.workerId].average.toFixed(1)} ★ ({ratings[c.workerId].count})</span> : <span className="text-mu">New</span>} &middot; Price: <strong>{formatCents(c.quotedCents)}</strong>{(c.status === 'done' || c.status === 'confirmed') && <> &middot; Final: <strong>{formatCents(c.finalCents)}</strong></>}</p>
                  <p className="text-mu">{c.note}</p>
                  <p className="mt-1 font-medium text-ac">{claimLabel(c, 'client')}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {c.status === 'accepted' && !c.clientAgreed && <button className={btn} onClick={() => act(() => agreeClaim(c))}>Agree and share my address with this worker</button>}
                    {c.status === 'done' && <button className={btn} onClick={() => act(() => confirmDone(c))}>Confirm service was done</button>}
                    {c.status === 'done' && <button className={btnGhost} onClick={() => act(async () => { await reopenClaim(c) })}>Not done yet</button>}
                    {c.status === 'accepted' && <button className={btnGhost} onClick={() => setCancelling(k)}>Cancel this worker</button>}
                    {c.status === 'accepted' && c.agreedAt && Date.now() < c.agreedAt.toMillis() + graceMinutes * 60_000 && <span className="self-center text-xs text-mu">You can cancel without a penalty until {formatWhen({ toDate: () => new Date(c.agreedAt!.toMillis() + graceMinutes * 60_000) })}.</span>}
                    {((c.status === 'accepted' && c.clientAgreed) || c.status === 'done') && <button className={btnGhost} onClick={() => setDisputing(k)}>Report a problem</button>}
                    {c.status === 'accepted' && c.clientAgreed && (() => {
                      const opens = noShowOpensAt(c, noShowHours)
                      if (opens == null) return null
                      return Date.now() >= opens
                        ? <button className={btnGhost} onClick={() => { if (window.confirm('Report that this worker did not come? Another worker will be able to accept, and the worker gets a no-show strike.')) void act(() => reportNoShow(c)) }}>Worker did not come</button>
                        : <span className="self-center text-xs text-mu">If the worker does not come, you can report it from {formatWhen({ toDate: () => new Date(opens) })}.</span>
                    })()}
                  </div>
                  {c.status === 'confirmed' && user && <RateWorker requestId={r.id} workerId={c.workerId} clientId={user.uid} workerName={c.workerName} />}
                  {disputing === k && user && <DisputeForm onSubmit={(reason) => act(async () => { await openDispute(c, 'client', reason); setDisputing(null) })} onClose={() => setDisputing(null)} />}
                  {cancelling === k && <CancelForm onCancel={(reason) => act(() => cancelClaim(c, 'client', reason))} onClose={() => setCancelling(null)} />}
                </div>
              )
            })}
          </RequestCard>
  )

  return (
    <div className="space-y-4">
      <PageHeader title="My requests" sub="Compare offers from workers, agree on the price and confirm finished work.">
        <button className={btnGhost} onClick={() => { void load(null, true); reloadStats() }}>Refresh</button><Link to="/post" className={btn}>New request</Link>
      </PageHeader>
      {user && <PushPrompt uid={user.uid} variant="card" reason="Know the moment a worker sends you a price, and when your service is done." />}
      <InviteCard />
      <UsageMeter side="client" stats={stats} />
      <StatsGrid items={[
        ['Requests posted', stats?.requests ?? dots], ['Work in progress', stats ? stats.active + stats.waitingConfirmation : dots],
        ['Services completed', stats?.completed ?? dots], ['Total confirmed', stats ? formatCents(stats.totalCents) : dots],
      ]} />
      {user && <StrikeNotice uid={user.uid} role="client" />}
      <ErrorBox message={error} />
      {items.length === 0 && !loading && <Empty>You have not posted a request yet.</Empty>}
      <ul className="space-y-3">
        {groups.map((g) => (g.reqs.length > 1 || (g.reqs[0].groupSize ?? 1) > 1) ? (
          <li key={g.id} className="space-y-2">
            <p className="text-sm font-semibold">
              Request with {g.reqs.reduce((n, r) => n + r.workersNeeded, 0)} workers in {g.reqs.length} groups
              {' '}&middot; price agreed with {g.reqs.reduce((n, r) => n + (claims[r.id]?.filter((c) => c.clientAgreed && c.status !== 'cancelled').length ?? 0), 0)} of {g.reqs.reduce((n, r) => n + r.workersNeeded, 0)}
            </p>
            <ul className="space-y-3 border-l-2 border-bl pl-3">{g.reqs.map(renderRequest)}</ul>
          </li>
        ) : renderRequest(g.reqs[0]))}
      </ul>
      {loading && <Spinner />}
      {!loading && !done && <button className={btnGhost} onClick={() => void load(cursor, false)}>Load more</button>}
    </div>
  )
}
