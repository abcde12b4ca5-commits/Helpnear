import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { listNotifications, markRead, notificationTarget } from '../lib/notifications'
import type { NotificationDoc } from '../lib/types'

const SHOWN = 8 // newest notifications in the panel: 8 reads, and only when the bell is opened (never on page load)
const FRESH_MS = 30_000 // reopening within 30 seconds shows the same list without reading again

function ago(n: NotificationDoc): string {
  if (!n.createdAt) return ''
  const mins = Math.max(0, Math.floor((Date.now() - n.createdAt.toMillis()) / 60_000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins} min`
  if (mins < 1440) return `${Math.floor(mins / 60)} h`
  return `${Math.floor(mins / 1440)} d`
}

/** The bell in the top bar: a red number for unread, and a panel with the latest notifications. Tapping one opens the page it is about. */
export default function NotificationBell({ uid, role, unread, onUnreadChange }: { uid: string; role: string | undefined; unread: number; onUnreadChange: (n: number) => void }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [openPath, setOpenPath] = useState<string | null>(null)
  const open = openPath === pathname // closes by itself when the page changes
  const [items, setItems] = useState<NotificationDoc[] | null>(null)
  const [failed, setFailed] = useState(false)
  const loadedAt = useRef(0)
  const btn = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open || (items && Date.now() - loadedAt.current < FRESH_MS)) return
    let live = true
    setFailed(false)
    listNotifications(uid, SHOWN).then((l) => { if (live) { setItems(l); loadedAt.current = Date.now() } }).catch(() => { if (live) { setFailed(true); setItems((cur) => cur ?? []) } })
    return () => { live = false }
  }, [open, uid, items])

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpenPath(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpenPath(null); btn.current?.focus() } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  async function go(n: NotificationDoc) {
    setOpenPath(null)
    const t = notificationTarget(n, role)
    if (!n.read) {
      setItems((l) => l?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null)
      onUnreadChange(Math.max(0, unread - 1))
      // A full page load (the blog) would cancel a request still in flight, so it gets a moment to finish.
      const saving = markRead(uid, n.id).catch(() => undefined)
      if (t.external) await Promise.race([saving, new Promise((r) => setTimeout(r, 800))])
    }
    if (t.external) window.location.assign(t.to)
    else navigate(t.to)
  }

  return (<>
    <button
      ref={btn}
      type="button"
      className="hn-bell"
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
      aria-expanded={open}
      aria-controls="bell-panel"
      onClick={() => setOpenPath(open ? null : pathname)}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
      {unread > 0 && <b aria-hidden="true">{unread > 99 ? '99+' : unread}</b>}
    </button>
    {open && (
      <div id="bell-panel" ref={panel} className="hn-bellpanel" role="dialog" aria-label="Notifications">
        {!items && !failed && <p className="hn-bellmsg">Loading...</p>}
        {failed && <p className="hn-bellmsg">Could not load notifications. Try again in a moment.</p>}
        {items && items.length === 0 && !failed && <p className="hn-bellmsg">No notifications yet.</p>}
        {items && items.length > 0 && (
          <ul>
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" className={`hn-bellitem${n.read ? '' : ' unread'}`} onClick={() => void go(n)}>
                  <i aria-hidden="true" />
                  <span>{n.message}</span>
                  <small>{ago(n)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Link to="/notifications" className="hn-bellall" onClick={() => setOpenPath(null)}>See all notifications</Link>
      </div>
    )}
  </>)
}
