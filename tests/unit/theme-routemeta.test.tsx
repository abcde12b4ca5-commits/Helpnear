// @vitest-environment jsdom
// Night/day switch and the per-route <title>, description, canonical and robots tags.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTheme } from '../../src/lib/useTheme'
import { useRouteMeta } from '../../src/lib/useRouteMeta'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const render = async (node: React.ReactNode) => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(node) }) }
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks() })

let listeners: (() => void)[] = []
let dark = false
beforeEach(() => {
  localStorage.clear(); delete document.documentElement.dataset.theme; document.head.innerHTML = ''; listeners = []; dark = false
  window.matchMedia = ((q: string) => ({ get matches() { return dark }, media: q, addEventListener: (_: string, f: () => void) => listeners.push(f), removeEventListener: (_: string, f: () => void) => { listeners = listeners.filter((x) => x !== f) } })) as unknown as typeof window.matchMedia
})

function ThemeProbe() { const [theme, toggle] = useTheme(); return <button onClick={toggle} data-theme-now={theme}>{theme}</button> }
const probe = () => host!.querySelector('button')!

describe('useTheme', () => {
  it('starts from the page\'s current theme and flips it, remembering the choice', async () => {
    document.documentElement.dataset.theme = 'dark'
    await render(<ThemeProbe />)
    expect(probe().textContent).toBe('dark')
    await act(async () => { probe().click() })
    expect(probe().textContent).toBe('light'); expect(document.documentElement.dataset.theme).toBe('light'); expect(localStorage.getItem('hn-theme')).toBe('light')
    await act(async () => { probe().click() })
    expect(document.documentElement.dataset.theme).toBe('dark'); expect(localStorage.getItem('hn-theme')).toBe('dark')
  })
  it('follows the device setting until the visitor picks one', async () => {
    await render(<ThemeProbe />)
    dark = true
    await act(async () => { listeners.forEach((f) => f()) })
    expect(document.documentElement.dataset.theme).toBe('dark')
    localStorage.setItem('hn-theme', 'light'); dark = true
    document.documentElement.dataset.theme = 'light'
    await act(async () => { listeners.forEach((f) => f()) })
    expect(document.documentElement.dataset.theme).toBe('light') // the saved choice wins
  })
  it('works when storage is blocked and stops listening when removed', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    await render(<ThemeProbe />)
    await act(async () => { probe().click() })
    expect(probe().textContent).toBe('dark')
    expect(listeners).toHaveLength(1)
    act(() => root!.unmount()); root = null
    expect(listeners).toHaveLength(0)
  })
})

function Meta() { useRouteMeta(); return null }
const at = async (path: string) => render(<MemoryRouter initialEntries={[path]}><Meta /></MemoryRouter>)
const tag = (sel: string, attr: string) => document.head.querySelector(sel)?.getAttribute(attr)

describe('useRouteMeta', () => {
  it('home: own title and description, indexable, canonical without a trailing slash change', async () => {
    await at('/')
    expect(document.title).toContain('Find work. Find help. Next door.')
    expect(tag('meta[name="description"]', 'content')).toContain('Free to use')
    expect(tag('meta[name="robots"]', 'content')).toBe('index,follow')
    expect(tag('link[rel="canonical"]', 'href')).toBe(`${window.location.origin}/`)
  })
  it('how-it-works: canonical is the address WITH the slash, with or without it in the URL', async () => {
    await at('/how-it-works')
    expect(tag('link[rel="canonical"]', 'href')).toBe(`${window.location.origin}/how-it-works/`)
    expect(tag('meta[name="robots"]', 'content')).toBe('index,follow')
  })
  it('legal pages are indexable and have their own title', async () => {
    await at('/legal/privacy')
    expect(document.title).toContain('Privacy Policy'); expect(tag('meta[name="robots"]', 'content')).toBe('index,follow')
    expect(tag('link[rel="canonical"]', 'href')).toBe(`${window.location.origin}/legal/privacy`)
  })
  it('an unknown legal page is still indexable (by prefix) but keeps the page title', async () => {
    document.title = 'Before'
    await at('/legal/other')
    expect(document.title).toBe('Before'); expect(tag('meta[name="robots"]', 'content')).toBe('index,follow')
  })
  it('app pages and worker profiles are noindex', async () => {
    await at('/worker/abc')
    expect(tag('meta[name="robots"]', 'content')).toBe('noindex,nofollow')
  })
  it('the admin area gets the "notranslate" tag, and other pages do not keep it', async () => {
    await at('/admin/users')
    expect(document.head.querySelector('meta[name="google"][content="notranslate"]')).not.toBeNull()
    act(() => root!.unmount()); host!.remove()
    await at('/feed')
    expect(document.head.querySelector('meta[name="google"][content="notranslate"]')).toBeNull()
  })
})
