// @vitest-environment jsdom
// Small pages and prompts: Plans, Legal, Login, the Google return page, the auth check page, the terms gate, the phone-alerts bar and the install button.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, getAppConfig: vi.fn(), getLegal: vi.fn(), getBilling: vi.fn(), listPlansFor: vi.fn(), listMyInvoices: vi.fn(), startCheckout: vi.fn(),
  pushStatus: vi.fn(), enablePush: vi.fn(), updateDoc: vi.fn(),
}))
vi.mock('../../src/lib/firebase', () => ({ db: {}, app: { options: { authDomain: 'proj.firebaseapp.com' } } }))
vi.mock('firebase/firestore', () => ({ doc: (_d: unknown, p: string) => p, serverTimestamp: () => 'TS', updateDoc: (...a: unknown[]) => h.updateDoc(...a) }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/catalog', () => ({ getAppConfig: () => h.getAppConfig(), getLegal: (...a: unknown[]) => h.getLegal(...a) }))
vi.mock('../../src/lib/billing', async (orig) => ({ ...(await orig<typeof import('../../src/lib/billing')>()), getBilling: (...a: unknown[]) => h.getBilling(...a) }))
vi.mock('../../src/lib/payments', async (orig) => ({ ...(await orig<typeof import('../../src/lib/payments')>()), listPlansFor: (...a: unknown[]) => h.listPlansFor(...a), listMyInvoices: (...a: unknown[]) => h.listMyInvoices(...a), startCheckout: (...a: unknown[]) => h.startCheckout(...a) }))
vi.mock('../../src/lib/push', () => ({ pushStatus: () => h.pushStatus(), enablePush: (...a: unknown[]) => h.enablePush(...a) }))

import Plans from '../../src/pages/Plans'
import Legal from '../../src/pages/Legal'
import Login from '../../src/pages/Login'
import GoogleReturn from '../../src/pages/GoogleReturn'
import AuthCheck from '../../src/pages/AuthCheck'
import TermsGate from '../../src/components/TermsGate'
import PushPrompt from '../../src/components/PushPrompt'
import InstallButton from '../../src/components/InstallButton'
import GoogleButton, { OrDivider } from '../../src/components/GoogleButton'
import { OwnReturnError } from '../../src/lib/googleFlow'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (node: React.ReactNode, path = '/') => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) ?? null
const type = async (el: Element | null, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event('input', { bubbles: true })) }) }

const cfg = (o = {}) => ({ feesEnabled: true, freeJobsWorker: 10, freeJobsClient: 5, ...o })
const plan = (o = {}) => ({ id: 'p1', name: 'Starter', role: 'worker', jobs: 20, priceCents: 1500, active: true, sort: 0, ...o })
const bill = (wCount = 0, wBought = 0) => ({ wCount, wBought, wKey: '', cCount: 0, cBought: 0, cKey: '' })

beforeEach(() => {
  for (const f of [h.getAppConfig, h.getLegal, h.getBilling, h.listPlansFor, h.listMyInvoices, h.startCheckout, h.pushStatus, h.enablePush, h.updateDoc]) f.mockReset()
  h.auth = { user: { uid: 'u1' }, profile: { role: 'worker', termsVersion: '1' }, loading: false }
  h.getAppConfig.mockResolvedValue(cfg()); h.getBilling.mockResolvedValue(bill(3)); h.listPlansFor.mockResolvedValue([plan()]); h.listMyInvoices.mockResolvedValue([])
  localStorage.clear(); sessionStorage.clear()
})
afterEach(() => { unmount(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('Plans page', () => {
  it('shows usage, the plans to buy, and the right wording for the role', async () => {
    await mount(<Plans />)
    expect(text()).toContain('Accept requests with a free allowance'); expect(text()).toContain('3 of 10'); expect(text()).toContain('7 left')
    expect(text()).toContain('Starter'); expect(text()).toContain('20 services'); expect(text()).toContain('$15.00')
    expect(q('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('3')
  })
  it('a client sees the client wording and the client plans', async () => {
    h.auth = { user: { uid: 'u1' }, profile: { role: 'client' } }
    await mount(<Plans />)
    expect(h.listPlansFor).toHaveBeenCalledWith('client'); expect(text()).toContain('Post requests with a free allowance')
  })
  it('says everything is free while plans are switched off, and hides plans and the usage bar', async () => {
    h.getAppConfig.mockResolvedValue(cfg({ feesEnabled: false }))
    await mount(<Plans />)
    expect(text()).toContain('Everything is free right now'); expect(q('[role="progressbar"]')).toBeNull(); expect(text()).not.toContain('Buy a plan')
  })
  it('explains the pause and says when no plan exists yet', async () => {
    h.getBilling.mockResolvedValue(bill(10)); h.listPlansFor.mockResolvedValue([])
    await mount(<Plans />)
    expect(q('[role="alert"]')!.textContent).toContain('cannot accept new requests'); expect(text()).toContain('No plans are available yet')
  })
  it('lists past payments with their status', async () => {
    h.listMyInvoices.mockResolvedValue([{ id: 'i1', packageName: 'Starter', jobs: 20, chargeCents: 1500, status: 'paid', createdAt: 1_700_000_000_000 }, { id: 'i2', packageName: '', jobs: 5, chargeCents: 500, status: 'pending', createdAt: 1_700_000_000_000 }])
    await mount(<Plans />)
    expect(text()).toContain('Paid'); expect(text()).toContain('Waiting for payment'); expect(text()).toContain('Plan · 5 services')
  })
  it('shows the error (not an endless spinner) when loading fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined); h.getAppConfig.mockRejectedValue(new Error('offline'))
    await mount(<Plans />)
    expect(q('[role="alert"]')).not.toBeNull(); expect(text()).not.toContain('Loading')
  })
  it('refuses a payment link that is not https, and shows start-up errors', async () => {
    await mount(<Plans />)
    h.startCheckout.mockResolvedValueOnce({ url: 'javascript:alert(1)' }); await click(button('Buy'))
    expect(h.startCheckout).toHaveBeenCalledWith('p1'); expect(text()).toContain('payment link was not valid'); expect(button('Buy')!.disabled).toBe(false)
    h.startCheckout.mockRejectedValueOnce(new Error('Plan is off')); await click(button('Buy')); expect(q('[role="alert"]')!.textContent).not.toBe('')
  })
  it('after paying, tells the person and keeps checking until the pause is lifted', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    h.getBilling.mockResolvedValue(bill(10))
    await mount(<Plans />, '/plans?paid=1')
    expect(text()).toContain('confirming your payment'); const before = h.getBilling.mock.calls.length
    h.getBilling.mockResolvedValue(bill(10, 20))
    await act(async () => { vi.advanceTimersByTime(3000) })
    expect(h.getBilling.mock.calls.length).toBeGreaterThan(before); expect(text()).toContain('Payment received')
  })
})

describe('Legal page', () => {
  const at = (id: string) => mount(<Routes><Route path="/legal/:id" element={<Legal />} /></Routes>, `/legal/${id}`)
  it('shows the title, version and text of a document', async () => {
    h.getLegal.mockResolvedValue({ title: 'Terms', version: '4', body: 'Line one\nLine two' })
    await at('terms'); expect(h.getLegal).toHaveBeenCalledWith('terms'); expect(q('h1')!.textContent).toBe('Terms'); expect(text()).toContain('Version 4'); expect(text()).toContain('Line one')
  })
  it('says the document is not available when it is missing or cannot be read', async () => {
    h.getLegal.mockResolvedValue(null); await at('nope'); expect(text()).toContain('not available')
    unmount(); h.getLegal.mockRejectedValue(new Error('x')); await at('terms'); expect(text()).toContain('not available')
  })
})

describe('Login page', () => {
  const signIn = vi.fn(); const signInWithGoogle = vi.fn()
  const page = () => mount(<Routes><Route path="/login" element={<Login />} /><Route path="/" element={<p>HOME</p>} /><Route path="/signup" element={<p>SIGNUP</p>} /></Routes>, '/login')
  const fill = async () => { await type(q('#email'), '  a@b.co '); await type(q('#password'), 'secret12') }
  beforeEach(() => { signIn.mockReset(); signInWithGoogle.mockReset(); h.auth = { signIn, signInWithGoogle } })
  it('signs in with the trimmed email and goes home', async () => {
    signIn.mockResolvedValue(undefined); await page(); await fill(); await click(button('Sign in'))
    expect(signIn).toHaveBeenCalledWith('a@b.co', 'secret12'); expect(text()).toBe('HOME')
  })
  it('shows a readable error and stays on the form when sign-in fails', async () => {
    signIn.mockRejectedValue(Object.assign(new Error('x'), { code: 'auth/invalid-credential' })); await page(); await fill(); await click(button('Sign in'))
    expect(q('[role="alert"]')!.textContent).not.toBe(''); expect(button('Sign in')!.disabled).toBe(false)
  })
  it('Google sign-in goes home, or shows the error', async () => {
    signInWithGoogle.mockResolvedValue(undefined); await page(); await click(button('Sign in with Google')); expect(text()).toBe('HOME')
    unmount(); signInWithGoogle.mockRejectedValue(new Error('popup closed')); await page(); await click(button('Sign in with Google')); expect(q('[role="alert"]')).not.toBeNull()
  })
  it('shows the message a failed Google redirect left behind, once', async () => {
    sessionStorage.setItem('hn-google-error', 'Google said no'); await page(); expect(q('[role="alert"]')!.textContent).toBe('Google said no'); expect(sessionStorage.getItem('hn-google-error')).toBeNull()
  })
  it('links to sign-up', async () => { await page(); await click(q('a[href="/signup"]')); expect(text()).toBe('SIGNUP') })
})

describe('GoogleReturn page', () => {
  const finish = vi.fn()
  beforeEach(() => { finish.mockReset(); h.auth = { finishOwnGoogleReturn: finish } })
  it('shows the step while finishing, once even if rendered twice', async () => {
    finish.mockImplementation((_hash: string, step: (s: string) => void) => { step('Signing you in…'); return new Promise(() => undefined) })
    await mount(<GoogleReturn />); expect(text()).toContain('Signing you in'); expect(finish).toHaveBeenCalledTimes(1)
  })
  it('on a known failure shows the plain message and the step-by-step technical line', async () => {
    finish.mockRejectedValue(new OwnReturnError('This sign-in link expired.', { savedRequest: true, hasHash: true, stateMatches: false, hasToken: false, googleError: 'access_denied' }))
    await mount(<GoogleReturn />)
    expect(q('[role="alert"]')).not.toBeNull(); expect(text()).toContain('Google sign-in did not finish')
    expect(text()).toContain('saved request: yes · answer in address: yes · state matches: NO · token received: NO · google error: access_denied'); expect(q('a[href="/login"]')).not.toBeNull()
  })
  it('on any other failure shows the code and message, cut at 300 characters', async () => {
    finish.mockRejectedValue(Object.assign(new Error('m'.repeat(400)), { code: 'auth/boom' }))
    await mount(<GoogleReturn />)
    const detail = q('.ad-ltr')!.textContent!; expect(detail.startsWith('auth/boom · Error · ')).toBe(true); expect(detail.length).toBe(300)
  })
})

describe('AuthCheck page', () => {
  it('shows this site\'s addresses for Google Cloud and the sign-in method on this device', async () => {
    await mount(<AuthCheck />)
    expect(text()).toContain(`${location.origin}/auth/google`); expect(text()).toContain('proj.firebaseapp.com'); expect(text()).toContain('Authorized redirect URIs')
  })
  it('copies an address and confirms, or stays quiet when the browser blocks copying', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await mount(<AuthCheck />); await click(button('نسخ')); expect(text()).toContain('تم النسخ')
    writeText.mockRejectedValue(new Error('denied')); await click([...host!.querySelectorAll('button')][1]); expect(text()).not.toContain('تم النسخ')
  })
})

describe('TermsGate', () => {
  const gate = () => mount(<TermsGate><p>APP</p></TermsGate>)
  beforeEach(() => { h.auth = { user: { uid: 'u1' }, profile: { termsVersion: '1' }, refresh: vi.fn().mockResolvedValue(undefined) }; h.getLegal.mockImplementation(async (id: string) => ({ version: id === 'terms' ? '2' : '5' })) })
  it('lets people through while they have accepted the current terms, are signed out, or the versions cannot be read', async () => {
    h.auth = { ...h.auth, profile: { termsVersion: '2' } }; await gate(); expect(text()).toBe('APP')
    unmount(); h.auth = { user: null, profile: null }; await gate(); expect(text()).toBe('APP')
    unmount(); h.auth = { user: { uid: 'u1' }, profile: { termsVersion: '1' } }; h.getLegal.mockRejectedValue(new Error('x')); await gate(); expect(text()).toBe('APP')
  })
  it('blocks the app until the new terms are accepted, then records the versions and refreshes', async () => {
    await gate()
    expect(text()).toContain('Updated Terms'); expect(text()).not.toContain('APP'); expect(button('Continue')!.disabled).toBe(true)
    await click(q('input[type="checkbox"]')); expect(button('Continue')!.disabled).toBe(false); await click(button('Continue'))
    expect(h.updateDoc).toHaveBeenCalledWith('users/u1', { termsVersion: '2', privacyVersion: '5', termsAcceptedAt: 'TS' }); expect((h.auth.refresh as ReturnType<typeof vi.fn>)).toHaveBeenCalled()
  })
  it('shows an error when saving the acceptance fails', async () => {
    h.updateDoc.mockRejectedValue(new Error('denied')); await gate(); await click(q('input[type="checkbox"]')); await click(button('Continue'))
    expect(q('[role="alert"]')).not.toBeNull()
  })
})

describe('PushPrompt as a page card', () => {
  const card = (reason = 'so you hear first') => <PushPrompt uid="u1" variant="card" reason={reason} />
  it('shows the reason of the page, and asking again is allowed on every visit', async () => {
    sessionStorage.clear(); h.pushStatus.mockResolvedValue('ask'); localStorage.setItem('hn:push-prompt-hidden', String(Date.now()))
    await mount(card('so you hear first')); expect(text()).toContain('so you hear first'); expect(text()).toContain('Turn on alerts')
  })
  it('"Not now" hides the card for this browser session only, not for days', async () => {
    sessionStorage.clear(); localStorage.clear(); h.pushStatus.mockResolvedValue('ask')
    await mount(card()); await click(button('Not now')); expect(text()).toBe('')
    expect(localStorage.getItem('hn:push-prompt-hidden')).toBeNull(); expect(sessionStorage.getItem('hn:push-card-hidden')).toBe('1')
    unmount(); sessionStorage.clear(); await mount(card()); expect(text()).toContain('Turn on alerts')
  })
  it('tells a person who blocked alerts how to allow them, but the thin bar never nags them', async () => {
    sessionStorage.clear(); h.pushStatus.mockResolvedValue('blocked')
    await mount(card()); expect(text()).toContain('Alerts are blocked in your browser'); expect(q('a[href="/notifications"]')).not.toBeNull()
    unmount(); await mount(<PushPrompt uid="u1" />); expect(text()).toBe('')
  })
  it('the thin bar now comes back after 3 days (it hid for a week before)', async () => {
    h.pushStatus.mockResolvedValue('ask'); localStorage.setItem('hn:push-prompt-hidden', String(Date.now() - 2 * 86_400_000)); await mount(<PushPrompt uid="u1" />); expect(text()).toBe('')
    unmount(); localStorage.setItem('hn:push-prompt-hidden', String(Date.now() - 4 * 86_400_000)); await mount(<PushPrompt uid="u1" />); expect(text()).toContain('Get alerts on your phone')
  })
})

describe('PushPrompt', () => {
  it('stays hidden when alerts are on, blocked, unsupported, or the bar was hidden this week', async () => {
    for (const s of ['on', 'blocked', 'unsupported']) { h.pushStatus.mockResolvedValue(s); await mount(<PushPrompt uid="u1" />); expect(text()).toBe(''); unmount() }
    h.pushStatus.mockResolvedValue('ask'); localStorage.setItem('hn:push-prompt-hidden', String(Date.now() - 86_400_000)); await mount(<PushPrompt uid="u1" />); expect(text()).toBe('')
  })
  it('comes back after the week is over, and a failed status check hides it', async () => {
    h.pushStatus.mockResolvedValue('ask'); localStorage.setItem('hn:push-prompt-hidden', String(Date.now() - 8 * 86_400_000)); await mount(<PushPrompt uid="u1" />); expect(text()).toContain('Get alerts on your phone')
    unmount(); h.pushStatus.mockRejectedValue(new Error('x')); await mount(<PushPrompt uid="u1" />); expect(text()).toBe('')
  })
  it('turns alerts on for the person and then disappears', async () => {
    h.pushStatus.mockResolvedValue('ask'); h.enablePush.mockResolvedValue('enabled'); await mount(<PushPrompt uid="u1" />)
    await click(button('Turn on alerts')); expect(h.enablePush).toHaveBeenCalledWith('u1'); expect(text()).toBe('')
  })
  it('when the person says no the bar goes away (people who blocked alerts are not nagged), and a failure shows its error', async () => {
    h.pushStatus.mockResolvedValue('ask'); h.enablePush.mockResolvedValue('denied'); await mount(<PushPrompt uid="u1" />)
    await click(button('Turn on alerts')); expect(text()).toBe('')
    unmount(); h.pushStatus.mockResolvedValue('ask'); h.enablePush.mockRejectedValue(new Error('x')); await mount(<PushPrompt uid="u1" />)
    await click(button('Turn on alerts')); expect(q('[role="alert"]')).not.toBeNull()
  })
  it('"Not now" hides it for a week; the iPhone bar explains Add to Home Screen', async () => {
    h.pushStatus.mockResolvedValue('ask'); await mount(<PushPrompt uid="u1" />); await click(button('Not now'))
    expect(text()).toBe(''); expect(Number(localStorage.getItem('hn:push-prompt-hidden'))).toBeGreaterThan(0)
    unmount(); localStorage.clear(); h.pushStatus.mockResolvedValue('install-first'); await mount(<PushPrompt uid="u1" />)
    expect(text()).toContain('Add to Home Screen'); await click(button('Got it')); expect(text()).toBe('')
  })
})

describe('InstallButton', () => {
  const install = (can: boolean) => { const prompt = vi.fn(); (window as unknown as { hnInstall: unknown }).hnInstall = { canInstall: () => can, hasNativePrompt: () => false, prompt }; return prompt }
  afterEach(() => { delete (window as unknown as { hnInstall?: unknown }).hnInstall })
  it('is hidden when the browser offers no install, and appears when the install script says it is ready', async () => {
    await mount(<InstallButton />); expect(text()).toBe('')
    install(true); await act(async () => { window.dispatchEvent(new Event('hn-install-ready')) }); expect(text()).toContain('Install app')
  })
  it('every variant starts the install when tapped', async () => {
    for (const [variant, label] of [['pill', 'Install app'], ['icon', ''], ['menu', 'Install the app'], ['footer', 'Install the app']] as const) {
      const prompt = install(true); await mount(<InstallButton variant={variant} />)
      expect(text()).toContain(label); await click(q('button')); expect(prompt).toHaveBeenCalledTimes(1); unmount()
    }
  })
  it('the icon variant has an accessible name', async () => { install(true); await mount(<InstallButton variant="icon" />); expect(q('button')!.getAttribute('aria-label')).toContain('Install the Helpnear app') })
})

describe('GoogleButton', () => {
  it('shows its label, becomes "Please wait..." while busy, and does not click while disabled', async () => {
    const onClick = vi.fn(); await mount(<><GoogleButton label="Sign up with Google" onClick={onClick} /><GoogleButton label="X" busy onClick={onClick} /><GoogleButton label="Y" disabled onClick={onClick} /></>)
    const [a, b, c] = [...host!.querySelectorAll('button')]
    expect(a.textContent).toBe('Sign up with Google'); expect(b.textContent).toBe('Please wait...'); expect(b.disabled).toBe(true); expect(c.disabled).toBe(true)
    await click(a); expect(onClick).toHaveBeenCalledTimes(1)
  })
  it('OrDivider is a labelled separator', async () => { await mount(<OrDivider />); expect(q('[role="separator"]')!.textContent).toContain('or') })
})
