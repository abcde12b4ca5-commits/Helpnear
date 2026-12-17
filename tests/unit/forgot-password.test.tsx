// @vitest-environment jsdom
// Forgot password: the form sends the reset e-mail and gives the same answer for any address.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { FirebaseError } from 'firebase/app'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ resetPassword: vi.fn() }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => ({ resetPassword: h.resetPassword }) }))

import ForgotPassword from '../../src/pages/ForgotPassword'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async () => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter><ForgotPassword /></MemoryRouter>) }) }
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; h.resetPassword.mockReset() })

async function submit(email: string) {
  const input = host!.querySelector<HTMLInputElement>('#email')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, email)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { host!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
}

describe('ForgotPassword', () => {
  it('sends the reset e-mail and shows a neutral confirmation', async () => {
    h.resetPassword.mockResolvedValue(undefined)
    await mount(); await submit('ann@example.com')
    expect(h.resetPassword).toHaveBeenCalledWith('ann@example.com')
    expect(host!.textContent).toContain('If an account exists for')
    expect(host!.textContent).not.toContain('Send reset link')
  })
  it('shows a readable error when sending fails (for example too many attempts)', async () => {
    h.resetPassword.mockRejectedValue(new FirebaseError('auth/too-many-requests', 'x'))
    await mount(); await submit('ann@example.com')
    expect(host!.textContent).toContain('Too many attempts')
  })
  it('points Google users to Google sign-in and links back to the sign-in page', async () => {
    await mount()
    expect(host!.textContent).toContain('Sign in with Google')
    expect(host!.querySelector('a[href="/login"]')).not.toBeNull()
  })
})
