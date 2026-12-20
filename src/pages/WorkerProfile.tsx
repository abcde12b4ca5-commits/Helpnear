import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { doc, getDoc } from 'firebase/firestore'
import { brand } from '../config/brand'
import { db, ensureAppCheck } from '../lib/firebase'
import { useAuth } from '../lib/auth'
import { getCategories } from '../lib/catalog'
import { cached } from '../lib/cache'
import { getWorkerReviews } from '../lib/reviews'
import { friendlyError } from '../lib/errors'
import ReportButton from '../components/ReportButton'
import RateWorker from '../components/RateWorker'
import { Spinner, card } from '../components/ui'
import type { ReviewDoc, WorkerDoc } from '../lib/types'

export default function WorkerProfile() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const requestId = params.get('request')
  const { user, profile } = useAuth()
  const [worker, setWorker] = useState<WorkerDoc | null | undefined>(undefined)
  const [names, setNames] = useState<{ cats: Record<string, string> }>({ cats: {} })
  const [reviews, setReviews] = useState<{ items: ReviewDoc[]; average: number | null; punctuality: number | null; quality: number | null } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    ensureAppCheck()
    cached(`worker:${id}`, 5 * 60_000, async () => { const s = await getDoc(doc(db, `workers/${id}`)); return s.exists() ? (s.data() as WorkerDoc) : null }).then(setWorker).catch((e) => { setError(friendlyError(e)); setWorker(null) })
    getWorkerReviews(id).then(setReviews).catch(() => setReviews({ items: [], average: null, punctuality: null, quality: null }))
    getCategories().then((c) => setNames({ cats: Object.fromEntries(c.map((x) => [x.id, x.name])) })).catch(() => undefined)
  }, [id])

  if (worker === undefined) return <Spinner />
  if (!worker) return <p className="text-sm text-mu">Profile not found.</p>
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-4xl">{worker.displayName}</h1>
      <p className="text-sm text-mu">
        {reviews?.average != null ? `Rating ${reviews.average.toFixed(1)} from ${reviews.items.length} recent review(s)` : 'No reviews yet'}
        {reviews?.punctuality != null && reviews.quality != null && <> &middot; On time {reviews.punctuality.toFixed(1)} &middot; Quality {reviews.quality.toFixed(1)}</>}
      </p>
      {error && <p role="alert" className="text-sm text-danger-tx">{error}</p>}
      {worker.bio && <p className="whitespace-pre-line text-sm">{worker.bio}</p>}
      <p className="text-sm">Services: {worker.categories.map((c) => names.cats[c] ?? c).join(', ')}</p>
      <p className="text-sm">{worker.workMode === 'cities' ? `Works in: ${(worker.cities ?? []).map((k) => { const picked = (worker.areas ?? []).filter((a) => a.startsWith(`${k}|`)).map((a) => a.slice(k.length + 1)); return `${k.split('|').reverse().join(', ')}${picked.length ? ` (${picked.join(', ')})` : ''}` }).join('; ')}` : `Works around ${worker.city}, ${worker.state} (within ${worker.radiusMiles} miles)`}</p>
      {(worker.licenseNote || worker.insuranceNote) && (
        <div className={`${card} text-sm`}>
          {worker.licenseNote && <p>License: {worker.licenseNote}</p>}
          {worker.insuranceNote && <p>Insurance: {worker.insuranceNote}</p>}
          <p className="mt-1 text-xs text-mu">Self-reported, not verified by {brand.name}.</p>
        </div>
      )}
      <ReportButton targetType="worker" targetId={id} />
      {profile?.role === 'client' && requestId && user && <RateWorker requestId={requestId} workerId={id} clientId={user.uid} workerName={worker.displayName} />}
      <section aria-labelledby="rv">
        <h2 id="rv" className="text-xl">Reviews</h2>
        <ul className="mt-2 space-y-2">
          {reviews?.items.map((r) => <li key={r.id} className={`${card} text-sm`}>{'\u2605'.repeat(r.rating)}{r.punctuality && r.quality ? ` (on time ${r.punctuality}, quality ${r.quality})` : ''} {r.text}</li>)}
        </ul>
      </section>
    </div>
  )
}
