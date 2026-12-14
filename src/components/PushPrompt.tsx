import { useEffect, useState } from 'react'
import { enablePush, pushStatus, type PushStatus } from '../lib/push'
import { friendlyError } from '../lib/errors'
import { btn, btnGhost } from './ui'

const KEY = 'hn:push-prompt-hidden'
const HIDE_DAYS = 7

const hiddenNow = (): boolean => {
  try { const at = Number(localStorage.getItem(KEY)); return Number.isFinite(at) && at > 0 && Date.now() - at < HIDE_DAYS * 86_400_000 } catch { return false }
}

/**
 * A small bar for signed-in people who have not turned phone alerts on. The browser only shows its permission question after a tap,
 * so the bar has the button. On an iPhone or iPad in Safari, alerts need the site on the Home Screen first: the bar says how.
 * "Not now" hides it for a week. People who blocked alerts in the browser are not nagged (the Notifications page explains how to undo it).
 */
export default function PushPrompt({ uid }: { uid: string }) {
  const [status, setStatus] = useState<PushStatus>('unsupported')
  const [hidden, setHidden] = useState(hiddenNow)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { pushStatus().then(setStatus).catch(() => setStatus('unsupported')) }, [])
  if (hidden || (status !== 'ask' && status !== 'install-first')) return null
  const hide = () => { try { localStorage.setItem(KEY, String(Date.now())) } catch { /* no storage */ } setHidden(true) }
  async function turnOn() {
    setBusy(true); setError(null)
    try { const r = await enablePush(uid); if (r === 'enabled') setStatus('on'); else { setStatus('blocked'); setError('Alerts were not allowed. You can change this in your browser settings.') } } catch (e) { setError(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <div className="bg-sf px-4 py-3 pt-20 text-center text-sm" role="region" aria-label="Phone alerts">
      {status === 'ask' ? (
        <p className="flex flex-wrap items-center justify-center gap-3">
          <span><b>Get alerts on your phone.</b> New requests, offers and job updates, even when the site is closed.</span>
          <button type="button" className={btn} onClick={() => void turnOn()} disabled={busy}>{busy ? 'Turning on...' : 'Turn on alerts'}</button>
          <button type="button" className={btnGhost} onClick={hide}>Not now</button>
        </p>
      ) : (
        <p className="flex flex-wrap items-center justify-center gap-3">
          <span><b>Get alerts on your iPhone.</b> Tap the Share button, choose <b>Add to Home Screen</b>, then open Helpnear from your Home Screen and turn on alerts.</span>
          <button type="button" className={btnGhost} onClick={hide}>Got it</button>
        </p>
      )}
      {error && <p className="mt-2 text-danger-tx" role="alert">{error}</p>}
    </div>
  )
}
