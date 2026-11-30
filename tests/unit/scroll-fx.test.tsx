// @vitest-environment jsdom
// Guards the "How it works shows only the numbers" bug: cards are hidden until an IntersectionObserver reveals them,
// so a card that is already ABOVE the screen (page opened while scrolled down) must be revealed too, and a new page must open at the top.
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Link, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScrollFx, useScrollToTop } from '../../src/lib/useScrollFx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Entry = { target: Element; isIntersecting: boolean; boundingClientRect: { bottom: number } }
let observers: { cb: (e: Entry[]) => void; seen: Set<Element> }[] = []
class FakeIO {
  seen = new Set<Element>()
  constructor(public cb: (e: Entry[]) => void) { observers.push(this) }
  observe(el: Element) { this.seen.add(el) }
  unobserve(el: Element) { this.seen.delete(el) }
  disconnect() { this.seen.clear() }
}
const flush = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))) })

function Page({ path }: { path: string }) {
  useScrollToTop()
  useScrollFx(path)
  return <main id="main"><div className="hn-card" id="card">text</div></main>
}
let go: (to: string) => void = () => undefined
function App() {
  const nav = useNavigate()
  useEffect(() => { go = (to) => nav(to) }, [nav])
  return <><Link to="/x">x</Link><Page path="p" /></>
}

describe('scroll effects', () => {
  let host: HTMLDivElement
  beforeEach(() => {
    observers = []
    vi.stubGlobal('IntersectionObserver', FakeIO)
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    host = document.createElement('div')
    document.body.appendChild(host)
  })
  afterEach(() => { host.remove(); vi.unstubAllGlobals() })

  it('reveals a card that is already above the screen', async () => {
    const root = createRoot(host)
    await act(async () => { root.render(<MemoryRouter initialEntries={['/how']}><App /></MemoryRouter>) })
    await flush()
    const card = document.getElementById('card')!
    expect(card.classList.contains('hn-rv')).toBe(true)
    expect(observers.some((o) => o.seen.has(card))).toBe(true)
    const io = observers.find((o) => o.seen.has(card))!
    io.cb([{ target: card, isIntersecting: false, boundingClientRect: { bottom: -50 } }]) // scrolled past
    expect(card.classList.contains('in')).toBe(true)
    await act(async () => root.unmount())
  })

  it('keeps a card below the screen hidden until it is seen', async () => {
    const root = createRoot(host)
    await act(async () => { root.render(<MemoryRouter><App /></MemoryRouter>) })
    await flush()
    const card = document.getElementById('card')!
    const io = observers.find((o) => o.seen.has(card))!
    io.cb([{ target: card, isIntersecting: false, boundingClientRect: { bottom: 900 } }])
    expect(card.classList.contains('in')).toBe(false)
    io.cb([{ target: card, isIntersecting: true, boundingClientRect: { bottom: 500 } }])
    expect(card.classList.contains('in')).toBe(true)
    await act(async () => root.unmount())
  })

  it('opens a new page at the top, but not on back/forward', async () => {
    const root = createRoot(host)
    await act(async () => { root.render(<MemoryRouter initialEntries={['/a', '/b']} initialIndex={1}><App /></MemoryRouter>) })
    await flush()
    const scroll = window.scrollTo as unknown as ReturnType<typeof vi.fn>
    scroll.mockClear()
    await act(async () => go('/c')) // normal navigation (PUSH)
    expect(scroll).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' })
    scroll.mockClear()
    await act(async () => go(-1 as unknown as string)) // back (POP)
    expect(scroll).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
})
