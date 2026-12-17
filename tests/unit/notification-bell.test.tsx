// @vitest-environment jsdom
// The bell: shows the unread number, reads only the newest 8 and only when opened, a tap goes to the page the notification is about
// (and marks it read), and the pure rule that picks the page for each kind of notification.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationDoc } from '../../src/lib/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const listNotifications = vi.fn()
const markRead = vi.fn()
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), doc: vi.fn(), getCountFromServer: vi.fn(), getDocs: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), query: vi.fn(), serverTimestamp: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(), where: vi.fn() }))
vi.mock('../../src/lib/notifications', async (orig) => ({ ...(await orig<typeof import('../../src/lib/notifications')>()), listNotifications: (...a: unknown[]) => listNotifications(...a), markRead: (...a: unknown[]) => markRead(...a) }))
import NotificationBell from '../../src/components/NotificationBell'
import { notificationTarget } from '../../src/lib/notifications'

const created = Date.now() - 150_000 // fixed once: re-reading the clock on every call made the "2 min" label flaky by 1 ms
const n = (id: string, type: NotificationDoc['type'], requestId: string, read = false): NotificationDoc => ({ id, type, requestId, fromId: 'x', message: `message ${id}`, read, createdAt: { toMillis: () => created } as NotificationDoc['createdAt'] })

let root: Root | null = null
let host: HTMLDivElement | null = null
const onUnreadChange = vi.fn()
function Where() { return <p id="where">{useLocation().pathname}</p> }
const mount = (role = 'client', unread = 2) => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  act(() => root!.render(<MemoryRouter initialEntries={['/start']}><NotificationBell uid="u1" role={role} unread={unread} onUnreadChange={onUnreadChange} /><Routes><Route path="*" element={<Where />} /></Routes></MemoryRouter>))
}
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
const bell = () => document.querySelector<HTMLButtonElement>('.hn-bell')!
const items = () => [...document.querySelectorAll<HTMLButtonElement>('.hn-bellitem')]
const where = () => document.getElementById('where')!.textContent

beforeEach(() => { listNotifications.mockReset(); markRead.mockReset(); onUnreadChange.mockReset(); markRead.mockResolvedValue(undefined) })
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null })

describe('NotificationBell', () => {
  it('shows the unread number without reading anything, and no number when there is nothing new', () => {
    mount('client', 3)
    expect(bell().textContent).toBe('3')
    expect(bell().getAttribute('aria-label')).toBe('Notifications, 3 unread')
    expect(listNotifications).not.toHaveBeenCalled()
    act(() => root!.unmount()); host!.remove()
    mount('client', 0)
    expect(bell().querySelector('b')).toBeNull()
  })

  it('reads the newest 8 only when opened, and reopening within 30 seconds reads nothing again', async () => {
    listNotifications.mockResolvedValue([n('a', 'claim', 'r1'), n('b', 'done', 'r1', true)])
    mount()
    await click(bell())
    expect(listNotifications).toHaveBeenCalledWith('u1', 8)
    expect(items().map((b) => b.textContent)).toEqual(['message a2 min', 'message b2 min'])
    expect(items()[0].className).toContain('unread')
    expect(items()[1].className).not.toContain('unread')
    await click(bell()); await click(bell())
    expect(listNotifications).toHaveBeenCalledTimes(1)
  })

  it('a tap opens the page the notification is about, marks it read, lowers the number and closes the panel', async () => {
    listNotifications.mockResolvedValue([n('a', 'agreed', 'r1')])
    mount('worker', 2)
    await click(bell())
    await click(items()[0])
    expect(where()).toBe('/dashboard')
    expect(markRead).toHaveBeenCalledWith('u1', 'a')
    expect(onUnreadChange).toHaveBeenCalledWith(1)
    expect(document.querySelector('.hn-bellpanel')).toBeNull()
  })

  it('a notification that is already read does not change the number or write anything', async () => {
    listNotifications.mockResolvedValue([n('a', 'claim', 'r1', true)])
    mount('client', 2)
    await click(bell()); await click(items()[0])
    expect(where()).toBe('/my-requests')
    expect(markRead).not.toHaveBeenCalled()
    expect(onUnreadChange).not.toHaveBeenCalled()
  })

  it('"See all notifications" opens the full page; Escape and a tap outside close the panel', async () => {
    listNotifications.mockResolvedValue([])
    mount()
    await click(bell())
    expect(document.querySelector('.hn-bellpanel')!.textContent).toContain('No notifications yet.')
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(document.querySelector('.hn-bellpanel')).toBeNull()
    await click(bell())
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
    expect(document.querySelector('.hn-bellpanel')).toBeNull()
    await click(bell())
    await click(document.querySelector('.hn-bellall')!)
    expect(where()).toBe('/notifications')
  })

  it('says so when the list cannot be loaded', async () => {
    listNotifications.mockRejectedValue(new Error('offline'))
    mount()
    await click(bell())
    expect(document.querySelector('.hn-bellpanel')!.textContent).toContain('Could not load notifications')
  })
})

describe('notificationTarget', () => {
  it.each([
    ['claim', 'r1', 'client', '/my-requests'], ['done', 'r1', 'client', '/my-requests'], ['cancelled_by_worker', 'r1', 'client', '/my-requests'],
    ['agreed', 'r1', 'worker', '/dashboard'], ['confirmed', 'r1', 'worker', '/dashboard'], ['cancelled_by_client', 'r1', 'worker', '/dashboard'], ['reviewed', 'r1', 'worker', '/dashboard'],
    ['new_request', 'r1', 'worker', '/feed'],
    ['system', 'account', 'worker', '/dashboard'], ['system', 'account', 'client', '/my-requests'],
    ['system', 'r1', 'worker', '/dashboard'], ['system', 'r1', 'client', '/my-requests'],
    ['system', 'article-failed', 'client', '/admin#Articles'],
    ['system', 'article-draft-furniture-assembly-cost', 'client', '/admin#Articles'],
  ] as const)('%s (%s) for a %s goes to %s', (type, requestId, role, to) => {
    expect(notificationTarget(n('x', type, requestId), role)).toEqual({ to, external: false })
  })
  it.each(['article-../../evil', 'article-/evil.com', 'article-a b', 'article-x', 'article-<script>'])('an article id that is not a clean slug (%s) never becomes a blog address', (id) => {
    expect(notificationTarget(n('x', 'system', id), 'client').to.startsWith('/blog/')).toBe(false)
  })
  it('an article leads to the blog, which needs a full page load', () => {
    expect(notificationTarget(n('x', 'system', 'article-my-post'), 'client')).toEqual({ to: '/blog/my-post', external: true })
  })
})
