import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { enablePush, pushStatus, type PushStatus } from '../lib/push'
import { friendlyError } from '../lib/errors'
import { btn, btnGhost, card } from './ui'
import InstallButton from './InstallButton'

const KEY = 'hn:push-prompt-hidden'
const HIDE_DAYS = 3 // the top bar comes back after 3 days (it was 7): an alert that is off means people miss the offer or the request
const CARD_KEY = 'hn:push-card-hidden'

const hiddenNow = (): boolean => {
  try { const at = Number(localStorage.getItem(KEY)); return Number.isFinite(at) && at > 0 && Date.now() - at < HIDE_DAYS * 86_400_000 } catch { return false }
}

/**
 * A small bar for signed-in people who have not turned phone alerts on. The browser only shows its permission question after a tap,
 * so the bar has the button. On an iPhone or iPad in Safari, alerts need the site on the Home Screen first: the bar says how.
 * "Not now" hides it for a week. People who blocked alerts in the browser are not nagged (the Notifications page explains how to undo it).
 */
/** `bar` (default): the thin bar under the menu on every page. `card`: a bigger box inside a page, with a reason that fits that page
 *  (for example "so you know the moment a worker sends a price"). The card comes back on every visit of its page and is hidden only for the
 *  current browser session, because the moments it is shown at (right after posting a request, or when new requests are waiting) are the best time to ask. */
export default function PushPrompt({ uid, variant = 'bar', reason }: { uid: string; variant?: 'bar' | 'card'; reason?: string }) {
  const [status, setStatus] = useState<PushStatus>('unsupported')
  const isCard = variant === 'card'
  const [hidden, setHidden] = useState(() => {
    if (!isCard) return hiddenNow()
    try { return sessionStorage.getItem(CARD_KEY) === '1' } catch { return false }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { pushStatus().then(setStatus).catch(() => setStatus('unsupported')) }, [])
  if (hidden || (status !== 'ask' && status !== 'install-first' && !(isCard && status === 'blocked'))) return null
  const hide = () => {
    try { if (isCard) sessionStorage.setItem(CARD_KEY, '1'); else localStorage.setItem(KEY, String(Date.now())) } catch { /* no storage */ }
    setHidden(true)
  }
  async function turnOn() {
    setBusy(true); setError(null)
    try { const r = await enablePush(uid); if (r === 'enabled') setStatus('on'); else { setStatus('blocked'); setError('Alerts were not allowed. You can change this in your browser settings.') } } catch (e) { setError(friendlyError(e)) } finally { setBusy(false) }
  }
  const why = reason ?? 'New requests, offers and service updates, even when the site is closed.'
  const shell = isCard ? `${card} text-sm` : 'bg-sf px-4 py-3 pt-20 text-center text-sm'
  return (
    <div className={shell} role="region" aria-label="Phone alerts">
      {status === 'ask' ? (
        <p className="flex flex-wrap items-center justify-center gap-3">
          <span><b>Get alerts on your phone.</b> {why}</span>
          <button type="button" className={btn} onClick={() => void turnOn()} disabled={busy}>{busy ? 'Turning on...' : 'Turn on alerts'}</button>
          <button type="button" className={btnGhost} onClick={hide}>Not now</button>
        </p>
      ) : status === 'blocked' ? (
        <p className="flex flex-wrap items-center justify-center gap-3">
          <span><b>Alerts are blocked in your browser.</b> You will miss {isCard ? 'offers and updates' : 'alerts'} until you allow them. <Link to="/notifications" className="font-semibold underline">Show me how</Link></span>
          <button type="button" className={btnGhost} onClick={hide}>Got it</button>
        </p>
      ) : (
        <p className="flex flex-wrap items-center justify-center gap-3">
          <span><b>Get alerts on your iPhone.</b> {why} Tap the Share button, choose <b>Add to Home Screen</b>, then open Helpnear from your Home Screen and turn on alerts.</span>
          <InstallButton variant="pill" />
          <button type="button" className={btnGhost} onClick={hide}>Got it</button>
        </p>
      )}
      {error && <p className="mt-2 text-danger-tx" role="alert">{error}</p>}
    </div>
  )
}
