// @vitest-environment jsdom
// The jobs counter: numbers, the plans bar (only while the admin has plans on), the pause message and the "Buy a plan" link.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppConfig } from '../../src/lib/types'
import type { Stats } from '../../src/lib/requests'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const getAppConfig = vi.fn()
const getBilling = vi.fn()
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../src/lib/catalog', () => ({ getAppConfig: (...a: unknown[]) => getAppConfig(...a) }))
vi.mock('../../src/lib/billing', async (orig) => ({ ...(await orig<typeof import('../../src/lib/billing')>()), getBilling: (...a: unknown[]) => getBilling(...a) }))
import UsageMeter from '../../src/components/UsageMeter'

const cfg = (over: Partial<AppConfig> = {}) => ({ feesEnabled: true, freeJobsWorker: 10, freeJobsClient: 5, ...over }) as AppConfig
const stats: Stats = { active: 2, waitingConfirmation: 1, completed: 4, totalCents: 125_000, openCents: 30_050, accepted: 9 }

let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (side: 'worker' | 'client', s: Stats | null = stats) => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await act(async () => { root!.render(<MemoryRouter><UsageMeter side={side} stats={s} /></MemoryRouter>) })
}
const text = () => host!.textContent ?? ''
const buyLink = () => host!.querySelector<HTMLAnchorElement>('a[href="/plans"]')

beforeEach(() => { getAppConfig.mockReset(); getBilling.mockReset() })
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null })

describe('UsageMeter', () => {
  it('shows the counted jobs, finished jobs, price of open jobs and total earned for a worker', async () => {
    getAppConfig.mockResolvedValue(cfg({ feesEnabled: false })); getBilling.mockResolvedValue({ wCount: 7, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' })
    await mount('worker')
    expect(text()).toContain('My services counter')
    expect(text()).toContain('Services you accepted'); expect(text()).toContain('9') // counted from the services themselves, not from the plan counter (7), so it also works with plans off
    expect(text()).toContain('$300.50'); expect(text()).toContain('$1,250.00')
  })

  it('uses the client wording and the client counter for a client', async () => {
    getAppConfig.mockResolvedValue(cfg({ feesEnabled: false })); getBilling.mockResolvedValue({ wCount: 9, wBought: 0, wKey: '', cCount: 3, cBought: 0, cKey: '' })
    await mount('client')
    expect(text()).toContain('My requests counter'); expect(text()).toContain('Services accepted for you'); expect(text()).toContain('Total confirmed')
    expect(text()).not.toContain('Services you accepted')
  })

  it('hides the plans bar and the buy link while the admin has plans switched off', async () => {
    getAppConfig.mockResolvedValue(cfg({ feesEnabled: false })); getBilling.mockResolvedValue({ wCount: 10, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' })
    await mount('worker')
    expect(host!.querySelector('[role="progressbar"]')).toBeNull(); expect(buyLink()).toBeNull(); expect(host!.querySelector('[role="alert"]')).toBeNull()
  })

  it('with plans on: shows used of limit, services left and the bar, with no buy link while far from the limit', async () => {
    getAppConfig.mockResolvedValue(cfg()); getBilling.mockResolvedValue({ wCount: 3, wBought: 5, wKey: '', cCount: 0, cBought: 0, cKey: '' })
    await mount('worker')
    expect(text()).toContain('3 of 15'); expect(text()).toContain('10 free + 5 from plans'); expect(text()).toContain('12 left')
    const bar = host!.querySelector('[role="progressbar"]')!
    expect(bar.getAttribute('aria-valuenow')).toBe('3'); expect(bar.getAttribute('aria-valuemax')).toBe('15')
    expect(buyLink()).toBeNull()
  })

  it('offers a plan when 2 or fewer jobs are left (1 left uses the singular)', async () => {
    getAppConfig.mockResolvedValue(cfg()); getBilling.mockResolvedValue({ wCount: 9, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' })
    await mount('worker')
    expect(text()).toContain('You have 1 service left.'); expect(buyLink()).not.toBeNull(); expect(host!.querySelector('[role="alert"]')).toBeNull()
  })

  it('at the limit: says what is paused for a worker and offers the plan', async () => {
    getAppConfig.mockResolvedValue(cfg()); getBilling.mockResolvedValue({ wCount: 10, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' })
    await mount('worker')
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('cannot accept new requests'); expect(buyLink()).not.toBeNull()
  })

  it('at the limit: says what is paused for a client', async () => {
    getAppConfig.mockResolvedValue(cfg()); getBilling.mockResolvedValue({ wCount: 0, wBought: 0, wKey: '', cCount: 5, cBought: 0, cKey: '' })
    await mount('client')
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('cannot post new requests')
  })

  it('a person with no counters yet starts at zero of the free allowance', async () => {
    getAppConfig.mockResolvedValue(cfg()); getBilling.mockResolvedValue(null)
    await mount('worker')
    expect(text()).toContain('0 of 10'); expect(text()).toContain('10 left'); expect(buyLink()).toBeNull()
  })

  it('shows dots while the figures are loading and a dash when loading fails, without crashing', async () => {
    getAppConfig.mockResolvedValue(cfg()); getBilling.mockResolvedValue(null)
    await mount('worker', null)
    expect(text()).toContain('...')
    act(() => root!.unmount()); host!.remove()
    getAppConfig.mockRejectedValue(new Error('offline')); getBilling.mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await mount('worker', null)
    expect(text()).toContain('-'); expect(host!.querySelector('[role="progressbar"]')).toBeNull()
  })
})
