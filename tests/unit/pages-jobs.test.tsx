// @vitest-environment jsdom
// The three job pages: the worker's "My services", the client's "My requests" and the worker's "Requests for you" feed.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const fns = ['cancelClaim', 'editQuote', 'getLocation', 'getWorkerClaims', 'getWorkerStats', 'markDone', 'openDispute', 'getMyStrikes', 'agreeClaim', 'cancelRequest', 'closeRequest', 'confirmDone', 'getClientStats', 'getMyRequests', 'getRequestClaims', 'reopenClaim', 'reportNoShow', 'getPhotos', 'acceptRequest', 'declineRequest', 'getClaimedIds', 'getDeclined', 'loadFeed', 'saveClaimedIds'] as const
  const req: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const f of fns) req[f] = vi.fn()
  const offerFns = ['getWorkerOffers', 'getClientOffers', 'proposeOffer', 'approveOffer', 'counterOffer', 'declineOffer', 'withdrawOffer'] as const
  const off: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const f of offerFns) off[f] = vi.fn()
  return { req, off, auth: {} as Record<string, unknown>, getCategories: vi.fn(), getAppConfig: vi.fn(), getRatings: vi.fn(), getClientRating: vi.fn() }
})
vi.mock('../../src/lib/requests', () => ({
  ...h.req, newFeedState: () => ({ cursor: null, step: 0 }), noShowOpensAt: (c: { scheduledAt?: { toMillis: () => number } }, hrs: number) => (c.scheduledAt ? c.scheduledAt.toMillis() + hrs * 3600_000 : null),
}))
vi.mock('../../src/lib/offers', () => ({ ...h.off }))
vi.mock('../../src/lib/clientReviews', () => ({ getClientRating: (...a: unknown[]) => h.getClientRating(...a) }))
vi.mock('../../src/components/RateClient', () => ({ default: ({ workerId, clientId }: { workerId: string; clientId: string }) => <p>RATE CLIENT {clientId} BY {workerId}</p> }))
vi.mock('../../src/lib/auth', () => ({ useAuth: () => h.auth }))
vi.mock('../../src/lib/catalog', () => ({ getCategories: () => h.getCategories(), getAppConfig: () => h.getAppConfig() }))
vi.mock('../../src/lib/reviews', () => ({ getRatings: (...a: unknown[]) => h.getRatings(...a) }))
vi.mock('../../src/components/MapPicker', () => ({ default: ({ label }: { label: string }) => <div data-testid="map">{label}</div> }))
vi.mock('../../src/components/UsageMeter', () => ({ default: ({ side }: { side: string }) => <div data-testid="meter">{side}</div> }))
vi.mock('../../src/components/InviteCard', () => ({ default: () => null }))
vi.mock('../../src/components/PushPrompt', () => ({ default: ({ variant, reason }: { variant?: string; reason?: string }) => <p data-testid="push">{variant}:{reason}</p> }))
vi.mock('../../src/components/WorkerSummary', () => ({ default: () => <p>SUMMARY</p> }))
vi.mock('../../src/components/ReportButton', () => ({ default: ({ targetId }: { targetId: string }) => <i>REPORT {targetId}</i> }))
vi.mock('../../src/components/RateWorker', () => ({ default: ({ workerId }: { workerId: string }) => <p>RATE {workerId}</p> }))

import WorkerDashboard from '../../src/pages/WorkerDashboard'
import MyRequests from '../../src/pages/MyRequests'
import Feed from '../../src/pages/Feed'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async (node: React.ReactNode) => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<MemoryRouter>{node}</MemoryRouter>) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string, within: ParentNode = host!) => [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(label)) ?? null
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event('input', { bubbles: true })) })
}
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
const claim = (o = {}) => ({ requestId: 'r1', workerId: 'w1', clientId: 'c1', workerName: 'Sam', title: 'Fix sink', categoryName: 'Plumbing', status: 'accepted', quotedCents: 5000, note: 'Includes parts', clientAgreed: false, ...o })
const page = <T,>(items: T[], done = true) => ({ items, cursor: done ? null : { id: 'cur' }, done })
const stats = (o = {}) => ({ active: 2, waitingConfirmation: 1, completed: 4, totalCents: 125_000, openCents: 30_000, requests: 7, accepted: 9, ...o })

beforeEach(() => {
  for (const f of [...Object.values(h.req), ...Object.values(h.off)]) f.mockReset(); for (const f of [h.getCategories, h.getAppConfig, h.getRatings, h.getClientRating]) f.mockReset()
  h.off.getWorkerOffers.mockResolvedValue([]); h.off.getClientOffers.mockResolvedValue([]); h.getClientRating.mockResolvedValue({ average: 0, count: 0 })
  h.auth = { user: { uid: 'w1' }, worker: { displayName: 'Sam' }, verified: true }
  h.getCategories.mockResolvedValue([{ id: 'plumbing', name: 'Plumbing' }]); h.getAppConfig.mockResolvedValue({ noShowAfterHours: 2, noShowFreezeAt: 2, noShowFreezeDays: 30, freezeDays: 7, penaltyWindowDays: 30, clientFreezeAt: 3, workerFreezeAt: 5 })
  h.req.getMyStrikes.mockResolvedValue([]); h.req.getWorkerStats.mockResolvedValue(stats()); h.req.getClientStats.mockResolvedValue(stats()); h.getRatings.mockResolvedValue({})
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('WorkerDashboard ("My services")', () => {
  const jobs = () => [claim(), claim({ requestId: 'r2', title: 'Paint', status: 'done', finalCents: 9000, clientAgreed: true }), claim({ requestId: 'r3', title: 'Mow', status: 'confirmed', finalCents: 7000, clientAgreed: true }), claim({ requestId: 'r4', title: 'Old', status: 'cancelled' })]
  beforeEach(() => h.req.getWorkerClaims.mockResolvedValue(page(jobs())))
  it('loads the jobs into one column per stage with counts, plus a section for disputed and cancelled ones', async () => {
    await mount(<WorkerDashboard />)
    expect(h.req.getWorkerClaims).toHaveBeenCalledWith('w1', null, null); expect(qa('section[aria-label="In progress"] h3').map((e) => e.textContent)).toEqual(['Fix sink']); expect(qa('section[aria-label="Waiting for client"] h3').map((e) => e.textContent)).toEqual(['Paint'])
    expect(qa('section[aria-label="Completed"] h3')).toHaveLength(1); expect(q('section[aria-label="Other"]')!.textContent).toContain('Old'); expect(text()).toContain('SUMMARY'); expect(q('[data-testid="meter"]')!.textContent).toBe('worker')
  })
  it('shows the price, the final amount once the work is marked done, and a progress bar per stage', async () => {
    await mount(<WorkerDashboard />); const li = qa('li').find((l) => l.textContent?.includes('Paint'))!
    expect(li.textContent).toContain('Your price: $50.00'); expect(li.textContent).toContain('Final: $90.00')
    expect(qa('[role="img"]').map((e) => e.getAttribute('aria-label'))).toEqual(['Progress 1 of 4', 'Progress 3 of 4', 'Progress 4 of 4'])
  })
  it('shows the figures once loaded, dots while waiting, and a dash when they cannot be read', async () => {
    h.req.getWorkerStats.mockReturnValue(new Promise(() => undefined)); await mount(<WorkerDashboard />); expect(q('.hn-strip')!.textContent).toContain('...'); unmount()
    h.req.getWorkerStats.mockResolvedValue(stats()); await mount(<WorkerDashboard />); expect(text()).toContain('$1,250.00'); expect(text()).toContain('Completed services'); expect(q('.hn-strip')!.textContent).toContain('9Services accepted'); expect(text()).toContain('the price you agreed on'); unmount()
    h.req.getWorkerStats.mockRejectedValueOnce(new Error('x')); await mount(<WorkerDashboard />); expect(q('.hn-strip')!.textContent).toContain('-')
  })
  it('says there are no services, and shows an error when loading fails', async () => {
    h.req.getWorkerClaims.mockResolvedValue(page([])); await mount(<WorkerDashboard />); expect(text()).toContain('No services here yet'); unmount()
    h.req.getWorkerClaims.mockRejectedValueOnce(new Error('denied')); await mount(<WorkerDashboard />); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('a tab loads only that status; "Load more" continues from the last page and disappears at the end', async () => {
    await mount(<WorkerDashboard />); expect(button('Load more')).toBeNull(); h.req.getWorkerClaims.mockResolvedValue(page([claim({ status: 'confirmed', finalCents: 7000 })], false))
    await click(qa('[role="tab"]').find((t) => t.textContent === 'Completed') ?? null); expect(h.req.getWorkerClaims).toHaveBeenLastCalledWith('w1', 'confirmed', null); expect(qa('[role="tab"]').find((t) => t.textContent === 'Completed')!.getAttribute('aria-selected')).toBe('true')
    h.req.getWorkerClaims.mockResolvedValue(page([claim({ requestId: 'r9', status: 'confirmed', finalCents: 1 })])); await click(button('Load more')); expect(h.req.getWorkerClaims).toHaveBeenLastCalledWith('w1', 'confirmed', { id: 'cur' }); expect(qa('li h3')).toHaveLength(2)
  })
  it('before the client agrees: explains the address is shared later, and lets the worker edit price or scope', async () => {
    h.req.getWorkerClaims.mockResolvedValue(page([claim()])); h.req.editQuote.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    expect(text()).toContain('address and map are shared as soon as the client agrees'); expect(button('Show address and map')).toBeNull(); expect(button('Mark service as done')).toBeNull(); await click(button('Edit price or scope'))
    expect(q<HTMLInputElement>('#q-r1')!.value).toBe('50'); await type(q('#q-r1'), 'abc'); await click(button('Save')); expect(q('[role="alert"]')!.textContent).toBe('Enter a price in dollars.')
    await type(q('#q-r1'), '60.50'); await type(q('#qn-r1'), 'abc'); await click(button('Save')); expect(q('[role="alert"]')!.textContent).toBe('Describe what the price includes.')
    await type(q('#qn-r1'), 'call me on 512-555-0199'); await click(button('Save')); expect(q('[role="alert"]')!.textContent).not.toBe('Describe what the price includes.'); expect(h.req.editQuote).not.toHaveBeenCalled()
    await type(q('#qn-r1'), '  New price includes parts  '); await click(button('Save'))
    expect(h.req.editQuote).toHaveBeenCalledWith({ requestId: 'r1', workerId: 'w1', clientId: 'c1', quotedCents: 6050, note: 'New price includes parts' }); expect(h.req.getWorkerClaims).toHaveBeenCalledTimes(2); expect(q('form')).toBeNull()
  })
  it('after the client agrees: shows the address and map on request, or the error', async () => {
    h.req.getWorkerClaims.mockResolvedValue(page([claim({ clientAgreed: true })])); h.req.getLocation.mockResolvedValueOnce({ addressDetails: '12 Oak St', landmark: 'Blue gate', pinLat: 30.2, pinLng: -97.7 }); await mount(<WorkerDashboard />)
    await click(button('Show address and map')); expect(text()).toContain('12 Oak St'); expect(text()).toContain('Blue gate'); expect(q('[data-testid="map"]')!.textContent).toContain('home'); expect(q<HTMLAnchorElement>('a[href*="openstreetmap"]')!.href).toContain('mlat=30.2'); expect(button('Show address and map')).toBeNull()
  })
  it('shows an error when the address cannot be read', async () => {
    h.req.getWorkerClaims.mockResolvedValue(page([claim({ clientAgreed: true })])); h.req.getLocation.mockRejectedValueOnce(new Error('denied')); await mount(<WorkerDashboard />); await click(button('Show address and map')); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('marks the service done with the final amount, and refuses a missing amount', async () => {
    const c = claim({ clientAgreed: true }); h.req.getWorkerClaims.mockResolvedValue(page([c])); h.req.markDone.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    await click(button('Mark service as done')); await type(q('#f-r1'), 'x'); await click(button('Mark as done')); expect(q('[role="alert"]')!.textContent).toBe('Enter the final amount in dollars.')
    await type(q('#f-r1'), '75'); await click(button('Mark as done')); expect(h.req.markDone).toHaveBeenCalledWith(c, 7500)
  })
  it('cancels a job with a reason', async () => {
    const c = claim(); h.req.getWorkerClaims.mockResolvedValue(page([c])); h.req.cancelClaim.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    await click(button('Cancel service')); await type(q('form input'), 'Truck broke down'); await click(button('Confirm cancel')); expect(h.req.cancelClaim).toHaveBeenCalledWith(c, 'worker', 'Truck broke down')
  })
  it('reports a problem on an agreed or finished job', async () => {
    const c = claim({ clientAgreed: true }); h.req.getWorkerClaims.mockResolvedValue(page([c, claim({ requestId: 'r2', status: 'done', clientAgreed: true })])); h.req.openDispute.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    expect(qa('button').filter((b) => b.textContent === 'Report a problem')).toHaveLength(2); await click(button('Report a problem')); await type(q('form textarea'), 'Client is unreachable'); await click(button('Ask an admin to review')); expect(h.req.openDispute).toHaveBeenCalledWith(c, 'worker', 'Client is unreachable')
  })
  it('shows an error and stays on the page when an action fails', async () => {
    h.req.getWorkerClaims.mockResolvedValue(page([claim()])); h.req.cancelClaim.mockRejectedValue(new Error('Too late to cancel.')); await mount(<WorkerDashboard />)
    await click(button('Cancel service')); await type(q('form input'), 'Reason here'); await click(button('Confirm cancel')); expect(q('[role="alert"]')!.textContent).toBe('Too late to cancel.')
  })
})

describe('MyRequests', () => {
  const rq = (o = {}) => ({ id: 'q1', title: 'Fix sink', categoryName: 'Plumbing', city: 'Austin', state: 'TX', area: '', description: 'd', urgency: 'asap', budgetRange: '', status: 'open', claimsCount: 1, workersNeeded: 1, scheduledAt: null, ...o })
  const cl = (o = {}) => claim({ requestId: 'q1', ...o })
  beforeEach(() => { h.auth = { user: { uid: 'c1' } }; h.req.getMyRequests.mockResolvedValue(page([rq()])); h.req.getRequestClaims.mockResolvedValue([cl()]) })
  it('asks the client to turn on phone alerts, with a reason about prices and finished jobs', async () => {
    await mount(<MyRequests />); await vi.waitFor(() => expect(text()).toContain('Fix sink'))
    expect(q('[data-testid="push"]')?.textContent).toContain('card:Know the moment a worker sends you a price')
  })
  it('loads the requests and each one\'s offers, with the worker\'s rating (or "New")', async () => {
    h.getRatings.mockResolvedValue({ w1: { average: 4.66, count: 3 } }); await mount(<MyRequests />)
    expect(h.req.getMyRequests).toHaveBeenCalledWith('c1', null); expect(h.req.getRequestClaims).toHaveBeenCalledWith('q1'); expect(text()).toContain('Fix sink'); expect(text()).toContain('4.7 ★ (3)'); expect(q<HTMLAnchorElement>('a[href="/worker/w1?request=q1"]')!.textContent).toBe('Sam'); expect(text()).toContain('Price: $50.00')
    expect(q('[data-testid="meter"]')!.textContent).toBe('client')
  })
  it('shows "New" for a worker without reviews, lists the best-rated first', async () => {
    h.req.getRequestClaims.mockResolvedValue([cl({ workerId: 'a', workerName: 'Anna' }), cl({ workerId: 'b', workerName: 'Ben' })]); h.getRatings.mockResolvedValue({ b: { average: 5, count: 2 } }); await mount(<MyRequests />)
    expect(qa('a[href^="/worker/"]').map((a) => a.textContent)).toEqual(['Ben', 'Anna']); expect(text()).toContain('New')
  })
  it('says there are no requests, and shows an error when loading fails', async () => {
    h.req.getMyRequests.mockResolvedValue(page([])); await mount(<MyRequests />); expect(text()).toContain('You have not posted a request yet'); unmount()
    h.req.getMyRequests.mockRejectedValue(new Error('denied')); await mount(<MyRequests />); expect(q('[role="alert"]')!.textContent).toBe('denied')
  })
  it('does not read offers for a request that has none', async () => {
    h.req.getMyRequests.mockResolvedValue(page([rq({ claimsCount: 0 })])); await mount(<MyRequests />); expect(h.req.getRequestClaims).not.toHaveBeenCalled()
  })
  it('shows requests posted together as one request with the agreement progress', async () => {
    h.req.getMyRequests.mockResolvedValue(page([rq({ id: 'q2', groupId: 'g', workersNeeded: 2 }), rq({ id: 'q1', groupId: 'g', workersNeeded: 1 })])); h.req.getRequestClaims.mockResolvedValue([cl({ clientAgreed: true }), cl({ workerId: 'x', clientAgreed: true, status: 'cancelled' })]); await mount(<MyRequests />)
    expect(text()).toContain('Request with 3 workers in 2 groups'); expect(text()).toContain('price agreed with 2 of 3')
  })
  it('stops taking more workers, or cancels the whole request with a reason', async () => {
    h.req.closeRequest.mockResolvedValue(undefined); h.req.cancelRequest.mockResolvedValue(undefined); await mount(<MyRequests />)
    await click(button('Stop taking more workers')); expect(h.req.closeRequest).toHaveBeenCalledWith('q1'); await click(button('Cancel request')); expect(text()).toContain('repeated late cancellations can limit your account')
    await type(q('form input'), 'No longer needed'); await click(button('Confirm cancel')); expect(h.req.cancelRequest).toHaveBeenCalledWith('q1', [cl()], 'No longer needed')
  })
  it('hides those actions once the request is closed', async () => {
    h.req.getMyRequests.mockResolvedValue(page([rq({ status: 'closed' })])); await mount(<MyRequests />); expect(button('Stop taking more workers')).toBeNull(); expect(button('Cancel request')).toBeNull()
  })
  it('agrees to a price (which shares the address) only while the worker waits for agreement', async () => {
    const c = cl(); h.req.agreeClaim.mockResolvedValue(undefined); await mount(<MyRequests />); await click(button('Agree and share my address')); expect(h.req.agreeClaim).toHaveBeenCalledWith(c)
  })
  it('when the worker says done: confirm, or send it back as not done yet', async () => {
    const c = cl({ status: 'done', finalCents: 8000, clientAgreed: true }); h.req.getRequestClaims.mockResolvedValue([c]); h.req.confirmDone.mockResolvedValue(undefined); h.req.reopenClaim.mockResolvedValue('reopened'); await mount(<MyRequests />)
    expect(text()).toContain('Final: $80.00'); await click(button('Confirm service was done')); expect(h.req.confirmDone).toHaveBeenCalledWith(c); await click(button('Not done yet')); expect(h.req.reopenClaim).toHaveBeenCalledWith(c)
  })
  it('cancels one worker or reports a problem, with a reason', async () => {
    const c = cl({ clientAgreed: true }); h.req.getRequestClaims.mockResolvedValue([c]); h.req.cancelClaim.mockResolvedValue(undefined); h.req.openDispute.mockResolvedValue(undefined); await mount(<MyRequests />)
    await click(button('Cancel this worker')); await type(qa('form input').at(-1)!, 'Changed plans'); await click(button('Confirm cancel')); expect(h.req.cancelClaim).toHaveBeenCalledWith(c, 'client', 'Changed plans')
    await click(button('Report a problem')); await type(q('form textarea'), 'Worker was rude'); await click(button('Ask an admin to review')); expect(h.req.openDispute).toHaveBeenCalledWith(c, 'client', 'Worker was rude')
  })
  it('no-show: before the time it says when it can be reported; after it a confirmed button reports it', async () => {
    const future = cl({ clientAgreed: true, scheduledAt: ts(Date.now() + 5 * 3600_000) }); h.req.getRequestClaims.mockResolvedValue([future]); await mount(<MyRequests />)
    expect(text()).toContain('If the worker does not come, you can report it from'); expect(button('Worker did not come')).toBeNull(); unmount()
    const past = cl({ clientAgreed: true, scheduledAt: ts(Date.now() - 5 * 3600_000) }); h.req.getRequestClaims.mockResolvedValue([past]); h.req.reportNoShow.mockResolvedValue(undefined); const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false); await mount(<MyRequests />)
    await click(button('Worker did not come')); expect(h.req.reportNoShow).not.toHaveBeenCalled(); confirm.mockReturnValue(true); await click(button('Worker did not come')); expect(h.req.reportNoShow).toHaveBeenCalledWith(past)
  })
  it('no no-show option for a job with no appointment', async () => {
    h.req.getRequestClaims.mockResolvedValue([cl({ clientAgreed: true })]); await mount(<MyRequests />); expect(button('Worker did not come')).toBeNull(); expect(text()).not.toContain('If the worker does not come')
  })
  it('lets the client rate a worker once the job is confirmed', async () => {
    h.req.getRequestClaims.mockResolvedValue([cl({ status: 'confirmed', finalCents: 100, clientAgreed: true })]); await mount(<MyRequests />); expect(text()).toContain('RATE w1')
  })
  it('refreshes, and loads more from the last page', async () => {
    h.req.getMyRequests.mockResolvedValue(page([rq()], false)); await mount(<MyRequests />); await click(button('Refresh')); expect(h.req.getMyRequests).toHaveBeenCalledTimes(2)
    h.req.getMyRequests.mockResolvedValue(page([rq({ id: 'q9', title: 'Another' })])); await click(button('Load more')); expect(h.req.getMyRequests).toHaveBeenLastCalledWith('c1', { id: 'cur' }); expect(text()).toContain('Another'); expect(button('Load more')).toBeNull()
  })
  it('shows an error when an action fails', async () => {
    h.req.agreeClaim.mockRejectedValue(new Error('Already agreed.')); await mount(<MyRequests />); await click(button('Agree and share my address')); expect(q('[role="alert"]')!.textContent).toBe('Already agreed.')
  })
})

describe('Feed ("Requests for you")', () => {
  let n = 0
  const rq = (o = {}) => ({ id: 'a1', title: 'Fix sink', categoryName: 'Plumbing', city: 'Austin', state: 'TX', area: 'Zilker', description: 'Leaks badly', urgency: 'asap', budgetRange: '$100', lat: 30.3, lng: -97.7, claimsCount: 0, workersNeeded: 2, scheduledAt: null, ...o })
  const worker = { displayName: 'Sam', workMode: 'radius', radiusMiles: 25, lat: 30.27, lng: -97.74, cities: [], matchKeys: ['k'] }
  beforeEach(() => { n += 1; h.auth = { user: { uid: `wf${n}` }, worker, verified: true }; h.req.loadFeed.mockResolvedValue({ items: [rq(), rq({ id: 'a2', title: 'Mow lawn', categoryName: 'Lawn', area: '' })], state: { cursor: 'c1' }, done: true }); h.req.getDeclined.mockResolvedValue([]); h.req.getClaimedIds.mockResolvedValue([]); h.req.saveClaimedIds.mockResolvedValue(undefined) })
  const row = (t: string) => qa('ul li button').find((b) => b.textContent?.includes(t)) ?? null
  it('asks the worker to turn on phone alerts so new requests are heard first', async () => {
    await mount(<Feed />)
    expect(q('[data-testid="push"]')?.textContent).toContain('card:Hear about new requests near you')
  })
  it('lists matching requests (state, city and neighborhood, no distance), and shows the first one\'s details', async () => {
    await mount(<Feed />); expect(qa('ul li')).toHaveLength(2); expect(text()).not.toMatch(/\d+ mi\b/); expect(q('section h2')!.textContent).toBe('Fix sink'); expect(text()).toContain('Zilker, Austin, TX'); expect(text()).toContain('Budget $100'); expect(text()).toContain('Workers 0 of 2')
    await click(row('Mow lawn')); expect(q('section h2')!.textContent).toBe('Mow lawn')
  })
  it('no worker sees a distance, whatever the work area', async () => {
    h.auth = { user: { uid: 'wfc' }, worker: { ...worker, workMode: 'cities', cities: ['TX|Austin'] }, verified: true }; await mount(<Feed />); expect(text()).not.toContain(' mi')
  })
  it('hides requests the worker declined, and declining saves it and hides the request', async () => {
    h.req.getDeclined.mockResolvedValue(['a2']); await mount(<Feed />); expect(qa('ul li')).toHaveLength(1); unmount()
    h.auth = { ...h.auth, user: { uid: 'wfd' } }; h.req.getDeclined.mockResolvedValue([]); h.req.declineRequest.mockResolvedValue(['a1']); await mount(<Feed />); await click(button('Decline')); expect(h.req.declineRequest).toHaveBeenCalledWith('wfd', [], 'a1'); expect(qa('ul li')).toHaveLength(1); expect(q('section h2')!.textContent).toBe('Mow lawn')
  })
  it('says nothing matches right now', async () => { h.req.loadFeed.mockResolvedValue({ items: [], state: {}, done: true }); await mount(<Feed />); expect(text()).toContain('No open requests match') })
  it('on the first visit it works out the worker\'s accepted jobs once and remembers them', async () => {
    h.req.getClaimedIds.mockResolvedValue(null); h.req.getWorkerClaims.mockResolvedValue(page([claim({ requestId: 'a1' })])); await mount(<Feed />)
    expect(h.req.saveClaimedIds).toHaveBeenCalledWith(expect.stringMatching(/^wf/), ['a1']); expect(text()).toContain('Accepted'); expect(text()).toContain('You accepted this.'); expect(qa('button').find((b) => b.textContent === 'Accept')).toBeUndefined()
  })
  it('asks the worker to verify first, and shows full requests as "All workers found"', async () => {
    h.auth = { ...h.auth, user: { uid: 'wfv' }, verified: false }; await mount(<Feed />); expect(text()).toContain('Verify your email to accept requests.'); expect(button('Accept')!.disabled).toBe(true); unmount()
    h.auth = { ...h.auth, user: { uid: 'wff' }, verified: true }; h.req.loadFeed.mockResolvedValue({ items: [rq({ claimsCount: 2 })], state: {}, done: true }); await mount(<Feed />); expect(button('All workers found')!.disabled).toBe(true)
  })
  it('accepting: checks the price and what it includes, blocks contact details, then sends the offer', async () => {
    h.req.acceptRequest.mockResolvedValue(undefined); await mount(<Feed />); await click(button('Accept'))
    await type(q('#p-a1'), 'free'); await type(q('#n-a1'), 'Includes parts'); await click(button('Accept this request')); expect(q('[role="alert"]')!.textContent).toContain('Enter your price in dollars')
    await type(q('#p-a1'), '120.50'); await type(q('#n-a1'), 'abcd'); await click(button('Accept this request')); expect(q('[role="alert"]')!.textContent).toContain('Describe in a sentence')
    await type(q('#n-a1'), 'text me at 512-555-0199'); await click(button('Accept this request')); expect(h.req.acceptRequest).not.toHaveBeenCalled()
    await type(q('#n-a1'), '  Includes parts and labor  '); await click(button('Accept this request'))
    expect(h.req.acceptRequest).toHaveBeenCalledWith({ requestId: 'a1', workerId: expect.stringMatching(/^wf/), workerName: 'Sam', quotedCents: 12050, note: 'Includes parts and labor' }); expect(h.req.saveClaimedIds).toHaveBeenCalled(); expect(text()).toContain('You accepted this.'); expect(text()).toContain('Workers 1 of 2')
  })
  it('shows the error from the server when accepting fails, and lets the worker cancel the form', async () => {
    h.req.acceptRequest.mockRejectedValue(new Error('This request is full.')); await mount(<Feed />); await click(button('Accept')); await type(q('#p-a1'), '50'); await type(q('#n-a1'), 'Includes parts'); await click(button('Accept this request'))
    expect(q('[role="alert"]')!.textContent).toBe('This request is full.'); await click(button('Cancel')); expect(q('form')).toBeNull()
  })
  it('an appointment request shows the time and the no-show rule from the settings', async () => {
    h.req.loadFeed.mockResolvedValue({ items: [rq({ scheduledAt: ts(new Date(2026, 11, 20, 14, 30).getTime()) })], state: {}, done: true }); await mount(<Feed />)
    expect(text()).toContain('Appointment:'); await click(button('Accept')); expect(text()).toContain('did not show up 2 times, your account is frozen for 30 days')
  })
  it('refreshes (bypassing the kept copy), and loads more without repeating requests', async () => {
    h.req.loadFeed.mockResolvedValueOnce({ items: [rq()], state: { cursor: 'c1' }, done: false }); await mount(<Feed />); const first = h.req.loadFeed.mock.calls.length
    h.req.loadFeed.mockResolvedValueOnce({ items: [rq(), rq({ id: 'a3', title: 'Third' })], state: { cursor: 'c2' }, done: true }); await click(button('Load more'))
    expect(h.req.loadFeed).toHaveBeenCalledTimes(first + 1); expect(h.req.loadFeed.mock.calls.at(-1)![1]).toEqual({ cursor: 'c1' }); expect(qa('ul li')).toHaveLength(2); expect(button('Load more')).toBeNull()
    h.req.loadFeed.mockResolvedValue({ items: [rq()], state: {}, done: true }); await click(button('Refresh')); expect(h.req.loadFeed).toHaveBeenCalledTimes(first + 2)
  })
  it('keeps the first page for a short while when the worker comes back', async () => {
    await mount(<Feed />); const calls = h.req.loadFeed.mock.calls.length; unmount(); await mount(<Feed />); expect(h.req.loadFeed).toHaveBeenCalledTimes(calls)
  })
  it('shows photos on request: the pictures, or "No photos attached."', async () => {
    h.req.getPhotos.mockResolvedValueOnce(['data:image/jpeg;base64,AAA']); await mount(<Feed />); await click(button('Show photos')); expect(q<HTMLImageElement>('img[alt="Photo of the request 1"]')).not.toBeNull()
    await click(row('Mow lawn')); h.req.getPhotos.mockResolvedValueOnce([]); await click(button('Show photos')); expect(text()).toContain('No photos attached.')
  })
  it('shows an error when the feed cannot be loaded', async () => { h.req.loadFeed.mockRejectedValue(new Error('denied')); await mount(<Feed />); expect(q('[role="alert"]')!.textContent).toBe('denied') })
})

// ---------------------------------------------------------------- posted price, negotiation, ratings
const offer = (o = {}) => ({ id: 'q1_w2', requestId: 'q1', workerId: 'w2', clientId: 'c1', workerName: 'Mike', title: 'Fix sink', priceCents: 15000, note: 'Parts cost more', lastBy: 'worker', clientOk: false, round: 1, status: 'open', createdAt: ts(1), updatedAt: ts(2), ...o })

describe('Feed: a posted price (accept in one tap, negotiate, note)', () => {
  let n = 100
  const rq = (o = {}) => ({ id: 'p1', clientId: 'c9', title: 'Fix sink', categoryName: 'Plumbing', city: 'Austin', state: 'TX', area: '', description: 'Leaks badly', urgency: 'asap', budgetRange: '$150', offerCents: 15000, lat: 30.3, lng: -97.7, claimsCount: 0, workersNeeded: 1, scheduledAt: null, ...o })
  const worker = { displayName: 'Sam', workMode: 'radius', radiusMiles: 25, lat: 30.27, lng: -97.74, cities: [], matchKeys: ['k'] }
  beforeEach(() => { n += 1; h.auth = { user: { uid: `wp${n}` }, worker, verified: true }; h.req.loadFeed.mockResolvedValue({ items: [rq()], state: {}, done: true }); h.req.getDeclined.mockResolvedValue([]); h.req.getClaimedIds.mockResolvedValue([]); h.req.saveClaimedIds.mockResolvedValue(undefined) })

  it('shows the client\'s price, the three actions and the client\'s rating (or that they are new)', async () => {
    await mount(<Feed />)
    expect(text()).toContain("Client's price: $150.00"); for (const b of ['Accept request', 'Negotiate', 'Note', 'Decline']) expect(button(b)).not.toBeNull()
    expect(text()).toContain('Client rating: new client, no ratings yet'); expect(text()).toContain('shared as soon as you accept the client\'s price'); expect(h.getClientRating).toHaveBeenCalledWith('c9'); unmount()
    h.getClientRating.mockResolvedValue({ average: 4.5, count: 2 }); await mount(<Feed />); expect(text()).toContain('Client rating: 4.5 ★ from 2 workers (how clear the requests were)')
  })
  it('says "per worker" when the client needs several workers', async () => {
    h.req.loadFeed.mockResolvedValue({ items: [rq({ workersNeeded: 3 })], state: {}, done: true }); await mount(<Feed />); expect(text()).toContain('$150.00 per worker')
  })
  it('Accept request: one tap, no form, accepts at the posted price and marks the request accepted', async () => {
    h.req.acceptRequest.mockResolvedValue(undefined); await mount(<Feed />); await click(button('Accept request'))
    expect(h.req.acceptRequest).toHaveBeenCalledWith({ requestId: 'p1', workerId: expect.stringMatching(/^wp/), workerName: 'Sam', note: '', via: 'posted' })
    expect(h.req.saveClaimedIds).toHaveBeenCalled(); expect(text()).toContain('You accepted this.'); expect(text()).toContain('Workers 1 of 1'); expect(text()).toContain('Accepted')
  })
  it('the Note button shows an optional box; the note is trimmed and sent, and contact details are blocked', async () => {
    h.req.acceptRequest.mockResolvedValue(undefined); await mount(<Feed />); expect(q('#an-p1')).toBeNull(); await click(button('Note')); expect(q('#an-p1')).not.toBeNull()
    await type(q('#an-p1'), 'text me at 512-555-0199'); await click(button('Accept request')); expect(q('[role="alert"]')!.textContent).not.toBe(''); expect(h.req.acceptRequest).not.toHaveBeenCalled()
    await type(q('#an-p1'), '  Gate code is needed  '); await click(button('Accept request')); expect(h.req.acceptRequest).toHaveBeenCalledWith(expect.objectContaining({ note: 'Gate code is needed', via: 'posted' }))
  })
  it('Negotiate: checks the price, refuses the posted price, sends the offer and shows "Price sent"', async () => {
    h.off.proposeOffer.mockResolvedValue(undefined); await mount(<Feed />); await click(button('Negotiate')); expect(text()).toContain('Suggest another price'); expect(text()).toContain('does not take the service')
    await type(q('#np-p1'), 'abc'); await click(button('Send my price')); expect(q('[role="alert"]')!.textContent).toContain('Enter your price in dollars')
    await type(q('#np-p1'), '150'); await click(button('Send my price')); expect(q('[role="alert"]')!.textContent).toContain('That is the price the client posted')
    await type(q('#np-p1'), '0.50'); await click(button('Send my price')); expect(q('[role="alert"]')!.textContent).toContain('Enter your price in dollars'); expect(h.off.proposeOffer).not.toHaveBeenCalled()
    h.off.getWorkerOffers.mockResolvedValue([offer({ id: 'p1_w', requestId: 'p1', priceCents: 18000 })])
    await type(q('#np-p1'), '180'); await type(q('#nn-p1'), '  Parts are extra  '); await click(button('Send my price'))
    expect(h.off.proposeOffer).toHaveBeenCalledWith({ request: expect.objectContaining({ id: 'p1', offerCents: 15000 }), workerId: expect.stringMatching(/^wp/), workerName: 'Sam', priceCents: 18000, note: 'Parts are extra' })
    expect(text()).toContain('You suggested $180.00'); expect(text()).toContain('Price sent'); expect(button('Negotiate')!.disabled).toBe(true); expect(button('Accept request')!.disabled).toBe(false)
  })
  it('Negotiate can be closed, and a contact detail in its note is blocked', async () => {
    await mount(<Feed />); await click(button('Negotiate')); await type(q('#np-p1'), '180'); await type(q('#nn-p1'), 'call me at 512-555-0199'); await click(button('Send my price')); expect(h.off.proposeOffer).not.toHaveBeenCalled(); expect(q('[role="alert"]')).not.toBeNull()
    await click(button('Cancel')); expect(q('form')).toBeNull(); expect(button('Accept request')).not.toBeNull()
  })
  it('when another worker took the request first: says so and removes it from the list', async () => {
    h.req.acceptRequest.mockRejectedValue(new Error('Another worker already took this request: it already has all the workers it needs.')); await mount(<Feed />); await click(button('Accept request'))
    expect(q('[role="alert"]')!.textContent).toContain('Another worker already took this request'); expect(qa('ul li')).toHaveLength(0)
  })
  it('accepting at the posted price withdraws this worker\'s own open negotiation on the same request', async () => {
    const o = offer({ id: 'p1_w', requestId: 'p1' }); h.off.getWorkerOffers.mockResolvedValue([o]); h.off.withdrawOffer.mockResolvedValue(undefined); h.req.acceptRequest.mockResolvedValue(undefined)
    await mount(<Feed />); expect(text()).toContain('Price sent'); await click(button('Accept request')); expect(h.off.withdrawOffer).toHaveBeenCalledWith(o); expect(text()).not.toContain('Price sent')
  })
  it('an older request without a posted price keeps the old form (quote + what it includes)', async () => {
    h.req.loadFeed.mockResolvedValue({ items: [rq({ offerCents: undefined, id: 'old1' })], state: {}, done: true }); await mount(<Feed />)
    expect(text()).not.toContain("Client's price"); expect(button('Accept request')).toBeNull(); await click(button('Accept')); expect(q('#p-old1')).not.toBeNull()
  })
})

describe('MyRequests: price offers from workers', () => {
  const req = (o = {}) => ({ id: 'q1', clientId: 'c1', title: 'Fix sink', categoryName: 'Plumbing', city: 'Austin', state: 'TX', area: '', description: 'd', urgency: 'asap', budgetRange: '$120', offerCents: 12000, status: 'open', claimsCount: 0, workersNeeded: 1, scheduledAt: null, ...o })
  beforeEach(() => { h.auth = { user: { uid: 'c1' } }; h.req.getMyRequests.mockResolvedValue(page([req()])); h.req.getRequestClaims.mockResolvedValue([]); h.off.getClientOffers.mockResolvedValue([offer()]) })

  it('shows the worker, their price next to the posted one, their note, and Agree / Send my price / Decline', async () => {
    await mount(<MyRequests />)
    expect(text()).toContain('Mike'); expect(text()).toContain('Price: $150.00'); expect(text()).toContain('(you posted $120.00)'); expect(text()).toContain('Parts cost more'); expect(text()).toContain('The worker suggests another price')
    for (const b of ['Agree to $150.00', 'Send my price', 'Decline']) expect(button(b)).not.toBeNull()
  })
  it('Agree sends the answer and reloads the list', async () => {
    h.off.approveOffer.mockResolvedValue(undefined); await mount(<MyRequests />); const calls = h.req.getMyRequests.mock.calls.length; await click(button('Agree to $150.00'))
    expect(h.off.approveOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'q1_w2', priceCents: 15000 })); expect(h.req.getMyRequests.mock.calls.length).toBeGreaterThan(calls)
  })
  it('Decline sends the answer', async () => { h.off.declineOffer.mockResolvedValue(undefined); await mount(<MyRequests />); await click(button('Decline')); expect(h.off.declineOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'q1_w2' })) })
  it('Send my price: checks the price, then sends the client\'s own price and note', async () => {
    h.off.counterOffer.mockResolvedValue(undefined); await mount(<MyRequests />); await click(button('Send my price')); expect(text()).toContain('your address is shared with them')
    await type(q('#cp-q1_w2'), 'x'); await click(button('Send price')); expect(q('[role="alert"]')!.textContent).toContain('Enter your price in dollars'); expect(h.off.counterOffer).not.toHaveBeenCalled()
    await type(q('#cp-q1_w2'), '130.50'); await type(q('#cn-q1_w2'), '  Parts included please  '); await click(button('Send price'))
    expect(h.off.counterOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'q1_w2' }), 'client', 13050, 'Parts included please')
  })
  it('after the last round there is no more "Send my price", only Agree or Decline', async () => {
    h.off.getClientOffers.mockResolvedValue([offer({ round: 3 })]); await mount(<MyRequests />); expect(button('Send my price')).toBeNull(); expect(button('Agree to $150.00')).not.toBeNull()
  })
  it('after the client sent a price, or agreed, it only waits and offers to cancel the negotiation', async () => {
    h.off.getClientOffers.mockResolvedValue([offer({ lastBy: 'client', clientOk: true, priceCents: 13000 })]); await mount(<MyRequests />)
    expect(text()).toContain('Waiting for the worker to answer your price.'); expect(button('Agree to')).toBeNull(); expect(button('Send my price')).toBeNull(); expect(button('Cancel this negotiation')).not.toBeNull(); unmount()
    h.off.getClientOffers.mockResolvedValue([offer({ clientOk: true })]); await mount(<MyRequests />); expect(text()).toContain('You agreed. Waiting for the worker to confirm.')
  })
  it('does not show negotiations on a request that is already filled, and a failed offers query does not break the page', async () => {
    h.req.getMyRequests.mockResolvedValue(page([req({ status: 'filled', claimsCount: 1 })])); await mount(<MyRequests />); expect(text()).not.toContain('Mike'); unmount()
    h.req.getMyRequests.mockResolvedValue(page([req()])); h.off.getClientOffers.mockRejectedValue(new Error('x')); await mount(<MyRequests />); expect(text()).toContain('Fix sink')
  })
  it('tells the client until when a worker who accepted at their price can be cancelled without a penalty', async () => {
    const soon = Date.now() + 10 * 60_000
    h.off.getClientOffers.mockResolvedValue([]); h.req.getMyRequests.mockResolvedValue(page([req({ status: 'filled', claimsCount: 1 })]))
    h.req.getRequestClaims.mockResolvedValue([claim({ clientAgreed: true, agreedAt: ts(Date.now() - 20 * 60_000) })]); await mount(<MyRequests />); expect(text()).toContain('You can cancel without a penalty until'); unmount()
    h.req.getRequestClaims.mockResolvedValue([claim({ clientAgreed: true, agreedAt: ts(soon - 60 * 60_000) })]); await mount(<MyRequests />); expect(text()).not.toContain('without a penalty')
  })
})

describe('WorkerDashboard: price offers and rating the client', () => {
  beforeEach(() => { h.auth = { user: { uid: 'w1' }, worker: { displayName: 'Sam' }, verified: true }; h.req.getWorkerClaims.mockResolvedValue(page([])) })
  it('a client\'s price: Accept it (makes the deal) or send another price, or withdraw', async () => {
    h.off.getWorkerOffers.mockResolvedValue([offer({ workerId: 'w1', lastBy: 'client', clientOk: true, priceCents: 13000 })]); h.req.acceptRequest.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    expect(text()).toContain('Price offers'); expect(text()).toContain("Client's price: $130.00"); expect(text()).toContain('The client sent a price')
    await click(button('Accept $130.00 and take the service')); expect(h.req.acceptRequest).toHaveBeenCalledWith({ requestId: 'q1', workerId: 'w1', workerName: 'Mike', note: '', via: 'offer' })
  })
  it('after the client agreed to the worker\'s price, the worker confirms to take the job', async () => {
    h.off.getWorkerOffers.mockResolvedValue([offer({ workerId: 'w1', clientOk: true })]); h.req.acceptRequest.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    expect(text()).toContain('The client agreed to your price'); await click(button('Confirm and take the service')); expect(h.req.acceptRequest).toHaveBeenCalledWith(expect.objectContaining({ via: 'offer', requestId: 'q1' }))
  })
  it('while the client has not answered, the worker can only wait or withdraw', async () => {
    h.off.getWorkerOffers.mockResolvedValue([offer({ workerId: 'w1' })]); h.off.withdrawOffer.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    expect(text()).toContain('Waiting for the client to answer your price.'); expect(button('Confirm and take the service')).toBeNull(); expect(button('Send another price')).toBeNull(); await click(button('Withdraw')); expect(h.off.withdrawOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'q1_w2' }))
  })
  it('Send another price: checks the price and the note, then sends it', async () => {
    h.off.getWorkerOffers.mockResolvedValue([offer({ workerId: 'w1', lastBy: 'client', clientOk: true, priceCents: 13000, round: 2 })]); h.off.counterOffer.mockResolvedValue(undefined); await mount(<WorkerDashboard />)
    await click(button('Send another price')); await type(q('#wp-q1_w2'), 'abc'); await click(button('Send price')); expect(q('[role="alert"]')!.textContent).toContain('Enter your price in dollars')
    await type(q('#wp-q1_w2'), '140'); await type(q('#wn-q1_w2'), 'text me at 512-555-0199'); await click(button('Send price')); expect(h.off.counterOffer).not.toHaveBeenCalled()
    await type(q('#wn-q1_w2'), 'Final price'); await click(button('Send price')); expect(h.off.counterOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'q1_w2' }), 'worker', 14000, 'Final price')
  })
  it('no more counters after the last round, and no offers section when there are none', async () => {
    h.off.getWorkerOffers.mockResolvedValue([offer({ workerId: 'w1', lastBy: 'client', clientOk: true, round: 3 })]); await mount(<WorkerDashboard />); expect(button('Send another price')).toBeNull(); unmount()
    h.off.getWorkerOffers.mockResolvedValue([]); await mount(<WorkerDashboard />); expect(text()).not.toContain('Price offers')
  })
  it('a confirmed job asks the worker to rate the client', async () => {
    h.req.getWorkerClaims.mockResolvedValue(page([claim({ status: 'confirmed', clientAgreed: true, finalCents: 5000 })])); await mount(<WorkerDashboard />); expect(text()).toContain('RATE CLIENT c1 BY w1'); unmount()
    h.req.getWorkerClaims.mockResolvedValue(page([claim({ status: 'accepted', clientAgreed: true })])); await mount(<WorkerDashboard />); expect(text()).not.toContain('RATE CLIENT')
  })
})
