import { useEffect, useState } from 'react'
import PageHeader from '../components/PageHeader'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { listNotifications, markRead } from '../lib/notifications'
import { friendlyError } from '../lib/errors'
import { enablePush, pushConfigIssues, pushStatus, sendTestPush, type PushStatus } from '../lib/push'
import { playChime, setSound, soundOn } from '../lib/sound'
import { Empty, ErrorBox, Spinner, btnGhost, card } from '../components/ui'
import type { NotificationDoc } from '../lib/types'

/** Where a notification leads: the client's requests or the worker's jobs, by who is looking at it. */
function hrefFor(n: NotificationDoc, role: string | undefined): string {
  if (n.requestId === 'account') return role === 'worker' ? '/dashboard' : '/my-requests'
  if (n.type === 'new_request') return '/feed'
  if (n.type === 'claim' || n.type === 'done' || n.type === 'cancelled_by_worker') return '/my-requests'
  if (n.type === 'agreed' || n.type === 'confirmed' || n.type === 'cancelled_by_client' || n.type === 'reviewed') return '/dashboard'
  return role === 'worker' ? '/dashboard' : '/my-requests'
}

export default function Notifications() {
  const { user, profile } = useAuth()
  const [items, setItems] = useState<NotificationDoc[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<PushStatus>('unsupported')
  const [pushMsg, setPushMsg] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const issues = pushConfigIssues()
  const [sound, setSoundState] = useState(soundOn())
  useEffect(() => { pushStatus().then(setStatus).catch(() => setStatus('unsupported')) }, [])

  useEffect(() => {
    if (!user) return
    listNotifications(user.uid).then(setItems).catch((e) => { setError(friendlyError(e)); setItems([]) })
  }, [user])

  async function open(n: NotificationDoc) {
    if (!user || n.read) return
    try { await markRead(user.uid, n.id); setItems((l) => l?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null) } catch (e) { setError(friendlyError(e)) }
  }
  if (!items) return <Spinner />
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="Notifications" sub="Updates about your requests, jobs and messages." />
      <ErrorBox message={error} />
      {status === 'ask' && (
        <p className="text-sm">
          <button className={btnGhost} onClick={async () => { try { const r = await enablePush(user!.uid); setStatus(r === 'enabled' ? 'on' : 'blocked'); setPushMsg(r === 'enabled' ? '' : 'Permission was not granted.') } catch (e) { setError(friendlyError(e)) } }}>Turn on phone alerts</button>
          {pushMsg && <span className="ml-2" role="status">{pushMsg}</span>}
        </p>
      )}
      {status === 'on' && <p className="text-sm text-mu" role="status">✓ Phone alerts are on for this device. To get them on another phone, open Helpnear there and turn them on.</p>}
      {(status === 'on' || status === 'ask') && (
        <div className="space-y-1 text-sm">
          <button className={btnGhost} disabled={testing} onClick={async () => { setTesting(true); setTestResult(null); setTestResult(await sendTestPush()); setTesting(false) }}>{testing ? 'Sending...' : 'Send a test alert to my phone'}</button>
          {testResult && <p role="status" className={testResult.ok ? 'text-ok' : 'text-danger-tx'}>{testResult.message}</p>}
        </div>
      )}
      {status === 'unsupported' && (
        <p className="text-sm text-mu" role="status">
          {issues.length > 0
            ? `Phone alerts are not set up on this site yet. Missing build settings: ${issues.join(', ')}. Add them in Cloudflare Pages > Settings > Variables, then deploy again.`
            : 'This browser cannot receive phone alerts. Try Chrome, Edge or Firefox, or on an iPhone add the site to the Home Screen first.'}
        </p>
      )}
      {status === 'blocked' && <p className="text-sm text-mu" role="status">Phone alerts are blocked for this site. To turn them on, allow notifications for this site in your browser or phone settings, then reload this page.</p>}
      {status === 'install-first' && <p className="text-sm text-mu" role="status">To get alerts on an iPhone or iPad: tap the Share button, choose Add to Home Screen, open Helpnear from your Home Screen, then come back here and turn on alerts.</p>}
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <button className={btnGhost} onClick={() => { setSound(!sound); setSoundState(!sound); if (!sound) playChime(true) }} aria-pressed={sound}>Notification sound: {sound ? 'On' : 'Off'}</button>
        <button className={btnGhost} onClick={() => playChime(true)}>Test sound</button>
      </p>
      {items.length === 0 && <Empty>No notifications yet.</Empty>}
      <ul className="space-y-2">
        {items.map((n) => (
          <li key={n.id} className={`${card} flex items-center justify-between text-sm ${n.read ? 'opacity-70' : 'font-semibold'}`}>
            <span>{n.message}</span>
            {n.requestId.startsWith('article-') && n.requestId !== 'article-failed'
              ? <a href={`/blog/${n.requestId.slice(8)}`} className="underline" onClick={() => open(n)}>{n.read ? 'View' : 'View and mark read'}</a>
              : <Link to={n.requestId === 'article-failed' ? '/admin' : hrefFor(n, profile?.role)} className="underline" onClick={() => open(n)}>{n.read ? 'View' : 'View and mark read'}</Link>}
          </li>
        ))}
      </ul>
    </div>
  )
}
