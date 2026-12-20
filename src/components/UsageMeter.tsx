import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getAppConfig } from '../lib/catalog'
import { boughtOf, countOf, freeJobs, getBilling, isPaused, limitOf, remaining, type BillingDoc, type Side } from '../lib/billing'
import { formatCents } from '../lib/money'
import type { Stats } from '../lib/requests'
import type { AppConfig } from '../lib/types'
import { btn, card } from './ui'

/** Jobs counter for a worker or a client: jobs counted, jobs left before the pause, prices and earnings.
 *  The plans part shows only while the admin has plans switched on (Admin > Settings > "الباقات مفعّلة"). */
export default function UsageMeter({ side, stats }: { side: Side; stats: Stats | null }) {
  const { user } = useAuth()
  const [cfg, setCfg] = useState<AppConfig | null>(null)
  const [bill, setBill] = useState<BillingDoc | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!user) return
    let live = true
    Promise.all([getAppConfig(), getBilling(user.uid)])
      .then(([c, b]) => { if (live) { setCfg(c); setBill(b) } })
      .catch((e) => { console.error('UsageMeter: loading failed', e); if (live) setFailed(true) })
    return () => { live = false }
  }, [user])

  const dots = failed ? '-' : '...'
  const ready = cfg && bill !== undefined
  const used = ready ? countOf(bill, side) : 0
  const plansOn = ready && cfg.feesEnabled === true
  const limit = ready ? limitOf(cfg, bill, side) : 0
  const left = ready ? remaining(cfg, bill, side) : 0
  const paused = ready ? isPaused(cfg, bill, side) : false
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100
  const near = plansOn && !paused && left <= 2
  const w = side === 'worker'
  const rows: [string, string | number][] = [
    [w ? 'Jobs you accepted' : 'Jobs accepted for you', ready ? used : dots],
    [w ? 'Finished and confirmed' : 'Services completed', stats?.completed ?? dots],
    [w ? 'Price of jobs in progress' : 'Agreed price of open jobs', stats ? formatCents(stats.openCents) : dots],
    [w ? 'Total earned' : 'Total confirmed', stats ? formatCents(stats.totalCents) : dots],
  ]

  return (
    <section className={`${card} space-y-3`} aria-label="Jobs counter">
      <h2 className="text-lg">{w ? 'My jobs counter' : 'My requests counter'}</h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {rows.map(([label, v]) => (
          <div key={label}>
            <dd className="font-display text-2xl font-semibold">{v}</dd>
            <dt className="text-sm text-mu">{label}</dt>
          </div>
        ))}
      </dl>
      {plansOn && (
        <div className="space-y-2">
          <p className="text-sm">
            Jobs used: <strong>{Math.min(used, limit)} of {limit}</strong>
            <span className="text-mu"> ({freeJobs(cfg, side)} free{boughtOf(bill, side) > 0 ? ` + ${boughtOf(bill, side)} from plans` : ''}) · {left} left</span>
          </p>
          <div className="h-2 w-full overflow-hidden rounded bg-ln" role="progressbar" aria-label="Jobs used" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}>
            <div className={`h-full bg-ink hn-w-${Math.round(pct / 5) * 5}`} />
          </div>
          {paused && <p className="text-sm" role="alert">{w ? 'You have used all your jobs. You cannot accept new requests until you buy a plan.' : 'You have used all your jobs. You cannot post new requests until you buy a plan.'}</p>}
          {near && <p className="text-sm text-mu">{left === 1 ? 'You have 1 job left.' : `You have ${left} jobs left.`} Buy a plan to keep going without a pause.</p>}
          {(paused || near) && <Link to="/plans" className={btn}>Buy a plan</Link>}
        </div>
      )}
    </section>
  )
}
