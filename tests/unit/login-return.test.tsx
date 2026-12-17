// @vitest-environment jsdom
// After signing in, the visitor goes back to the page the route guard sent them away from, but only to a page of this site.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ signIn: vi.fn(), auth: {} as Record<string, unknown> }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))

import Login from '../../src/pages/Login'
import { RequireRole } from '../../src/components/Guards'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (entry: string | { pathname: string; state?: unknown }, withGuard = false) => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<p>HOME</p>} />
          <Route path="/post" element={withGuard ? <RequireRole role="client"><p>POST FORM</p></RequireRole> : <p>POST FORM</p>} />
          <Route path="/my-requests" element={<p>MY REQUESTS</p>} />
        </Routes>
      </MemoryRouter>,
    )
  })
}
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; h.signIn.mockReset() })

async function signInNow() {
  const set = (sel: string, v: string) => { const i = host!.querySelector<HTMLInputElement>(sel)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })) }
  await act(async () => { set('#email', 'a@b.co'); set('#password', 'secret12') })
  await act(async () => { host!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
}

describe('sign in returns to the wanted page', () => {
  it('goes back to the page the guard remembered', async () => {
    h.signIn.mockResolvedValue(undefined); h.auth = { signIn: h.signIn, signInWithGoogle: vi.fn() }
    await mount({ pathname: '/login', state: { from: '/my-requests' } }); await signInNow()
    expect(host!.textContent).toBe('MY REQUESTS')
  })
  it('goes home when nothing was remembered', async () => {
    h.signIn.mockResolvedValue(undefined); h.auth = { signIn: h.signIn, signInWithGoogle: vi.fn() }
    await mount('/login'); await signInNow()
    expect(host!.textContent).toBe('HOME')
  })
  it('ignores a remembered address that points outside the site or at a login page', async () => {
    h.signIn.mockResolvedValue(undefined); h.auth = { signIn: h.signIn, signInWithGoogle: vi.fn() }
    for (const from of ['//evil.example/x', 'https://evil.example', '/login', '/signup']) {
      await mount({ pathname: '/login', state: { from } }); await signInNow()
      expect(host!.textContent).toBe('HOME')
      act(() => root?.unmount()); host?.remove()
    }
  })
  it('the route guard sends a signed-out visitor to /login and remembers the page', async () => {
    h.auth = { user: null, profile: null, worker: null, loading: false, signIn: h.signIn, signInWithGoogle: vi.fn() }
    await mount('/post', true)
    expect(host!.querySelector('#email')).not.toBeNull()
    h.signIn.mockResolvedValue(undefined)
    h.auth = { user: { uid: 'u' }, profile: { role: 'client', status: 'active' }, worker: null, loading: false, signIn: h.signIn, signInWithGoogle: vi.fn() }
    await signInNow()
    expect(host!.textContent).toBe('POST FORM')
  })
})
