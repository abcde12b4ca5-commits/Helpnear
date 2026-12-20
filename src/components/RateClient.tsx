import { useEffect, useState } from 'react'
import { createClientReview, getMyClientReview } from '../lib/clientReviews'
import { friendlyError } from '../lib/errors'
import Stars from './Stars'
import { ErrorBox, btn, input } from './ui'

// Shown on a confirmed job in the worker's My services: the worker rates how clear the client's request and details were (1 to 5 stars + optional comment). One review per job.
export default function RateClient({ requestId, workerId, clientId }: { requestId: string; workerId: string; clientId: string }) {
  const [state, setState] = useState<'loading' | 'form' | 'done'>('loading')
  const [clarity, setClarity] = useState(0)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    getMyClientReview(requestId, workerId).then((r) => { if (r) { setClarity(r.clarity); setState('done') } else setState('form') }).catch(() => setState('form'))
  }, [requestId, workerId])
  if (state === 'loading') return null
  if (state === 'done') return <p className="mt-2 text-sm text-ac" role="status">You rated the client: {'★'.repeat(clarity)}{'☆'.repeat(5 - clarity)}. Thank you!</p>
  const submit = async () => {
    if (clarity < 1) { setError('Tap the stars first.'); return }
    setBusy(true); setError(null)
    try { await createClientReview({ requestId, workerId, clientId, clarity, text: text.trim() }); setState('done') } catch (e) { setError(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-ye p-3">
      <Stars label="How clear were the request and its details?" value={clarity} onChange={setClarity} />
      <textarea aria-label="Comment (optional)" maxLength={500} rows={2} className={input} placeholder="Comment (optional)" value={text} onChange={(e) => setText(e.target.value)} />
      <ErrorBox message={error} />
      <button type="button" className={btn} disabled={busy} onClick={submit}>{busy ? 'Sending...' : 'Send rating'}</button>
    </div>
  )
}
