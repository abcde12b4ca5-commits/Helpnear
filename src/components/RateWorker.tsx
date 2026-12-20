import { useEffect, useState } from 'react'
import { createReview, getMyReview } from '../lib/reviews'
import { friendlyError } from '../lib/errors'
import Stars from './Stars'
import { ErrorBox, btn, input } from './ui'

// Shown on a confirmed job: the client rates the worker right there on two things (keeping the appointment time, quality of the work) + an optional comment. One review per job.
export default function RateWorker({ requestId, workerId, clientId, workerName }: { requestId: string; workerId: string; clientId: string; workerName: string }) {
  const [state, setState] = useState<'loading' | 'form' | 'done'>('loading')
  const [punctuality, setPunctuality] = useState(0)
  const [quality, setQuality] = useState(0)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    getMyReview(requestId, workerId).then((r) => { if (r) { setPunctuality(r.punctuality ?? r.rating); setQuality(r.quality ?? r.rating); setState('done') } else setState('form') }).catch(() => setState('form'))
  }, [requestId, workerId])
  if (state === 'loading') return null
  if (state === 'done') return <p className="mt-2 text-sm text-ac" role="status">You rated {workerName}: on time {'★'.repeat(punctuality)}{'☆'.repeat(5 - punctuality)}, quality {'★'.repeat(quality)}{'☆'.repeat(5 - quality)}. Thank you!</p>
  const submit = async () => {
    if (punctuality < 1 || quality < 1) { setError('Tap the stars for both questions first.'); return }
    setBusy(true); setError(null)
    try { await createReview({ requestId, workerId, clientId, punctuality, quality, text: text.trim() }); setState('done') } catch (e) { setError(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-ye p-3">
      <p className="text-sm font-semibold">How was {workerName}? Your rating helps other clients.</p>
      <Stars label="Did the worker keep the appointment time?" value={punctuality} onChange={setPunctuality} />
      <Stars label="How was the quality of the work?" value={quality} onChange={setQuality} />
      <textarea aria-label="Comment (optional)" maxLength={500} rows={2} className={input} placeholder="Comment (optional)" value={text} onChange={(e) => setText(e.target.value)} />
      <ErrorBox message={error} />
      <button type="button" className={btn} disabled={busy} onClick={submit}>{busy ? 'Sending...' : 'Send rating'}</button>
    </div>
  )
}
