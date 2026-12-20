import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { useAuth } from '../lib/auth'
import { getAppConfig } from '../lib/catalog'
import { boughtOf, countOf, freeJobs, getBilling, isPaused, limitOf, remaining, type BillingDoc } from '../lib/billing'
import { dollars, listMyInvoices, listPlansFor, startCheckout, type InvoiceRow, type PackageRow } from '../lib/payments'
import { friendlyError } from '../lib/errors'
import { Empty, ErrorBox, Spinner, btn, card } from '../components/ui'
import type { AppConfig } from '../lib/types'

export default function Plans() {
  const { user, profile } = useAuth()
  const [params] = useSearchParams()
  const [cfg, setCfg] = useState<AppConfig | null>(null)
  const [bill, setBill] = useState<BillingDoc | null | undefined>(undefined)
  const [plans, setPlans] = useState<PackageRow[] | null>(null)
  const [invoices, setInvoices] = useState<InvoiceRow[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const side = profile?.role === 'worker' ? 'worker' : 'client'
  const returned = params.get('paid') === '1'

  const [tick, setTick] = useState(0) // bumping it reads everything again
  useEffect(() => {
    if (!user) return
    let live = true
    Promise.all([getAppConfig(), getBilling(user.uid), listPlansFor(side), listMyInvoices(user.uid)])
      .then(([c, b, p, inv]) => { if (live) { setCfg(c); setBill(b); setPlans(p); setInvoices(inv) } })
      .catch((e) => { console.error('Plans: loading failed', e); if (live) { setError(friendlyError(e)); setBill(null); setPlans([]); setInvoices([]) } })
    return () => { live = false }
  }, [user, side, tick])

  const paused = cfg ? isPaused(cfg, bill, side) : false
  // Back from the payment page: the confirmation reaches us a few seconds later. Check again until the pause is lifted.
  useEffect(() => {
    if (!returned || !paused) return
    let n = 0
    const timer = window.setInterval(() => { n++; setTick((t) => t + 1); if (n >= 20) window.clearInterval(timer) }, 3000)
    return () => window.clearInterval(timer)
  }, [returned, paused])

  async function buy(id: string) {
    setBusy(id); setError(null)
    try {
      const r = await startCheckout(id)
      // only ever follow a secure link to the payment page (never javascript: or http:)
      if (r.url && /^https:\/\//i.test(r.url)) window.location.assign(r.url)
      else { if (r.url) setError('The payment link was not valid. Please try again.'); setBusy(null) }
    } catch (e) { setError(friendlyError(e)); setBusy(null) }
  }

  // a failed read used to leave the spinner forever with no message: show the error instead
  if (!cfg && error) return <div className="max-w-2xl space-y-4"><PageHeader title="Plans" /><ErrorBox message={error} /></div>
  if (!cfg || bill === undefined || !plans || !invoices) return <Spinner />
  const used = countOf(bill, side)
  const limit = limitOf(cfg, bill, side)
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="Plans" sub={side === 'worker' ? 'Accept requests with a free allowance, then buy a plan to keep going.' : 'Post requests with a free allowance, then buy a plan to keep going.'} />
      <ErrorBox message={error} />
      {!cfg.feesEnabled && <Empty>Everything is free right now. No plan is needed.</Empty>}
      {cfg.feesEnabled && (
        <section className={`${card} space-y-3`} aria-label="Your services">
          <p className="text-sm">
            Services used: <strong>{Math.min(used, limit)} of {limit}</strong>
            <span className="text-mu"> ({freeJobs(cfg, side)} free{boughtOf(bill, side) > 0 ? ` + ${boughtOf(bill, side)} from plans` : ''}) · {remaining(cfg, bill, side)} left</span>
          </p>
          <div className="h-2 w-full overflow-hidden rounded bg-ln" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}>
            <div className="h-full bg-ink" style={{ width: `${limit > 0 ? Math.min(100, (used / limit) * 100) : 100}%` }} />
          </div>
          <p className="text-xs text-mu">A service counts when a worker accepts a request. Cancelled services are given back.</p>
          {paused && (
            <p className="text-sm font-semibold" role="alert">
              {side === 'worker' ? 'You have used all your services: you cannot accept new requests until you buy a plan.' : 'You have used all your services: you cannot post new requests until you buy a plan.'}
            </p>
          )}
          {returned && (paused ? <p className="text-sm" role="status">Thank you. We are confirming your payment; this page updates by itself.</p> : <p className="text-sm" role="status">Payment received. Your services were added.</p>)}
        </section>
      )}
      {cfg.feesEnabled && (
        <section aria-label="Plans" className="space-y-2">
          <h2 className="text-sm font-semibold">Buy a plan</h2>
          {plans.length === 0 && <Empty>No plans are available yet. Please check back soon.</Empty>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {plans.map((p) => (
              <li key={p.id} className={`${card} space-y-2`}>
                <p className="font-semibold">{p.name}</p>
                <p className="text-sm">{p.jobs} services · <strong>{dollars(p.priceCents)}</strong></p>
                <button className={btn} onClick={() => buy(p.id)} disabled={busy !== null}>{busy === p.id ? 'Opening payment page...' : 'Buy'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {invoices.length > 0 && (
        <section aria-label="Past payments" className="space-y-2">
          <h2 className="text-sm font-semibold">Payments</h2>
          <ul className="space-y-2">
            {invoices.map((i) => (
              <li key={i.id} className={`${card} flex items-center justify-between text-sm`}>
                <span>{new Date(i.createdAt).toLocaleDateString()} · {i.packageName || 'Plan'} · {i.jobs} services</span>
                <span>{dollars(i.chargeCents)} · {i.status === 'paid' ? 'Paid' : 'Waiting for payment'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
