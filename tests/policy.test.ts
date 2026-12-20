/* eslint-disable @typescript-eslint/no-explicit-any */
// Fair-use rules run by the scheduled worker. Run with: npm run test:worker (no emulator needed).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resetAccessTokenCache, type Env } from '../worker/src/google'
import { runPolicy } from '../worker/src/policy'

let pem = ''
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const der = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----`
})
afterEach(() => { vi.unstubAllGlobals(); resetAccessTokenCache() })

const env = (): Env => ({ FIREBASE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }), TURNSTILE_SECRET: '', FIREBASE_PROJECT_ID: 'proj', FIREBASE_APP_ID: '', ALLOWED_ORIGINS: '', SITE_URL: 'https://x' })

const NOW = Date.parse('2026-11-10T12:00:00Z')
const D = 'projects/proj/databases/(default)/documents'
const s = (v: string) => ({ stringValue: v })
const b = (v: boolean) => ({ booleanValue: v })
const t = (ms: number) => ({ timestampValue: new Date(ms).toISOString() })
const claim = (r: string, w: string, fields: Record<string, unknown>) => ({ document: { name: `${D}/requests/${r}/claims/${w}`, updateTime: '2026-11-09T00:00:00.5Z', fields: { clientId: s('c1'), title: s('Paint a fence'), ...fields } } })

interface Call { method: string; url: string; body: Record<string, any> }
function fakeFirestore(opts: { config?: Record<string, unknown>; queries?: Record<string, unknown[]>; docs?: Record<string, unknown>; existing?: string[] }) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    if (url.endsWith(':runQuery')) {
      const q = body.structuredQuery
      const coll = q.from[0].collectionId as string
      const first = q.where.compositeFilter ? q.where.compositeFilter.filters[0].fieldFilter : q.where.fieldFilter
      const key = first.field.fieldPath === 'scheduledAt' ? `${coll}:reminders` : `${coll}:${first.value.stringValue}`
      return Response.json((opts.queries?.[key] ?? []).length ? opts.queries![key] : [{ readTime: 'x' }])
    }
    if (method === 'GET') {
      const path = url.split('/documents/')[1]
      if (path === 'config/app') return Response.json({ name: `${D}/config/app`, fields: opts.config ?? {} })
      const found = opts.docs?.[path]
      return found ? Response.json(found) : new Response('{}', { status: 404 })
    }
    if (method === 'POST' && url.includes('documentId=')) return new Response('{}', { status: opts.existing?.some((id) => url.includes(id)) ? 409 : 200 })
    return new Response('{}', { status: 200 })
  }))
  return calls
}
const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET' && !c.url.endsWith(':runQuery'))

describe('fair-use rules (scheduled)', () => {
  it('does nothing when switched off in Admin > Settings', async () => {
    const calls = fakeFirestore({ config: { autoRulesEnabled: b(false) } })
    expect((await runPolicy(env(), NOW)).disabled).toBe(true)
    expect(writes(calls)).toEqual([])
  })

  it('confirms a job automatically after the client stayed silent, guarded by the update time', async () => {
    const old = claim('R1', 'W1', { status: s('done'), doneAt: t(NOW - 8 * 86_400_000) })
    const calls = fakeFirestore({ queries: { 'claims:done': [old] } })
    const res = await runPolicy(env(), NOW)
    expect(res.autoConfirmed).toBe(1)
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.url).toContain('/requests/R1/claims/W1?')
    expect(patch.url).toContain('currentDocument.updateTime=')
    expect(patch.body.fields.status.stringValue).toBe('confirmed')
    expect(patch.body.fields.autoConfirmed.booleanValue).toBe(true)
    expect(calls.some((c) => c.url.includes('notifications/W1/items?documentId=R1_W1_autoconfirm'))).toBe(true)
  })

  it('skips the auto-confirm when the client acted at the same moment (precondition fails)', async () => {
    const old = claim('R1', 'W1', { status: s('done'), doneAt: t(NOW - 8 * 86_400_000) })
    const calls = fakeFirestore({ queries: { 'claims:done': [old] } })
    const original = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (init?.method === 'PATCH' ? new Response('{}', { status: 400 }) : original(url, init))))
    expect((await runPolicy(env(), NOW)).autoConfirmed).toBe(0)
    expect(calls.length).toBeGreaterThan(0)
  })

  it('releasing a counted job gives it back to both people in the same commit', async () => {
    const i = (n: number) => ({ integerValue: String(n) })
    const stale = claim('R1', 'W1', { status: s('accepted'), clientAgreed: b(false), createdAt: t(NOW - 50 * 3_600_000), billCounted: b(true) })
    const bdoc = (uid: string, f: Record<string, unknown>) => ({ name: `${D}/billing/${uid}`, updateTime: '2026-11-09T00:00:01Z', fields: f })
    const calls = fakeFirestore({
      queries: { 'claims:accepted': [stale] },
      docs: {
        'requests/R1': { name: `${D}/requests/R1`, updateTime: '2026-11-09T00:00:00.9Z', fields: { claimsCount: i(1), status: s('filled') } },
        'billing/W1': bdoc('W1', { wCount: i(3), wBought: i(10), wKey: s('a:R1:W1'), cCount: i(0), cBought: i(0), cKey: s('') }),
        'billing/c1': bdoc('c1', { wCount: i(0), wBought: i(0), wKey: s(''), cCount: i(0), cBought: i(0), cKey: s('a:R1:W1') }), // already at zero: stays at zero
      },
    })
    expect((await runPolicy(env(), NOW)).released).toBe(1)
    const commit = calls.find((c) => c.url.endsWith(':commit'))!
    expect(commit.body.writes).toHaveLength(4) // claim, request, worker counters, client counters
    const w = commit.body.writes[2].update
    expect(w.name).toContain('/billing/W1')
    expect(w.fields.wCount.integerValue).toBe('2')
    expect(w.fields.wKey.stringValue).toBe('x:R1:W1')
    expect(w.fields.wBought).toBeUndefined() // what was bought is never touched here
    expect(commit.body.writes[2].currentDocument.updateTime).toBe('2026-11-09T00:00:01Z') // guarded like the other writes
    const c = commit.body.writes[3].update
    expect(c.name).toContain('/billing/c1')
    expect(c.fields.cCount.integerValue).toBe('0') // never below zero
  })

  it('releases a worker with no agreed price in time, frees the slot and records a strike', async () => {
    const stale = claim('R1', 'W1', { status: s('accepted'), clientAgreed: b(false), createdAt: t(NOW - 50 * 3_600_000) })
    const agreed = claim('R2', 'W2', { status: s('accepted'), clientAgreed: b(true), createdAt: t(NOW - 50 * 3_600_000) })
    const calls = fakeFirestore({
      queries: { 'claims:accepted': [stale, agreed] },
      docs: { 'requests/R1': { name: `${D}/requests/R1`, updateTime: '2026-11-09T00:00:00.9Z', fields: { claimsCount: { integerValue: '1' }, status: s('filled') } } },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.released).toBe(1)
    expect(res.strikes).toBe(1)
    const commit = calls.find((c) => c.url.endsWith(':commit'))!
    expect(commit.body.writes).toHaveLength(2)
    expect(commit.body.writes[0].update.fields.cancelledBy.stringValue).toBe('system')
    expect(commit.body.writes[1].update.fields.claimsCount.integerValue).toBe('0')
    expect(commit.body.writes[1].update.fields.status.stringValue).toBe('open')
    expect(commit.body.writes[1].update.fields.lastWorkerId.stringValue).toBe('W1')
    expect(calls.some((c) => c.url.includes('strikes?documentId=R1_W1_noresp'))).toBe(true)
    expect(calls.some((c) => c.url.includes('R2_W2'))).toBe(false) // already agreed: untouched
  })

  it('reminds the worker and the client before an agreed job, stores each reminder once and pushes their phones', async () => {
    const soon = claim('R7', 'W7', { status: s('accepted'), clientAgreed: b(true), scheduledAt: t(NOW + 2 * 3_600_000 - 10 * 60_000) })
    const calls = fakeFirestore({ queries: { 'claims:reminders': [soon] } })
    const res = await runPolicy(env(), NOW)
    expect(res.reminders).toBeGreaterThanOrEqual(2)
    const ask = calls.find((c) => c.url.endsWith(':runQuery') && c.body.structuredQuery.where.compositeFilter.filters[0].fieldFilter.field.fieldPath === 'scheduledAt')!
    const filters = ask.body.structuredQuery.where.compositeFilter.filters.map((f: any) => `${f.fieldFilter.field.fieldPath}:${f.fieldFilter.op}`)
    expect(filters).toEqual(expect.arrayContaining(['status:EQUAL', 'clientAgreed:EQUAL'])) // only jobs the client agreed to
    expect(calls.some((c) => c.url.includes('notifications/W7/items?documentId=R7_W7_remind2'))).toBe(true)
    expect(calls.some((c) => c.url.includes('notifications/c1/items?documentId=R7_c1_remind2'))).toBe(true)
    expect(calls.some((c) => c.url.includes('/users/W7/tokens'))).toBe(true) // the worker's phone is looked up
    expect(calls.some((c) => c.url.includes('/users/c1/tokens'))).toBe(true) // and the client's
  })

  it('reminds a client once, about 24 hours after confirming a job, to rate the worker', async () => {
    const confirmed = claim('R9', 'W9', { status: s('confirmed'), workerName: s('Sam Lee'), confirmedAt: t(NOW - 24 * 3_600_000 - 5 * 60_000) })
    const calls = fakeFirestore({ queries: { 'claims:confirmed': [confirmed] } })
    const res = await runPolicy(env(), NOW)
    expect(res.ratingReminders).toBe(1)
    const ask = calls.find((c) => c.url.endsWith(':runQuery') && c.body.structuredQuery.where.compositeFilter.filters.some((f: any) => f.fieldFilter.field.fieldPath === 'confirmedAt'))!
    expect(ask.body.structuredQuery.where.compositeFilter.filters.map((f: any) => `${f.fieldFilter.field.fieldPath}:${f.fieldFilter.op}`)).toEqual(expect.arrayContaining(['status:EQUAL', 'confirmedAt:LESS_THAN_OR_EQUAL', 'confirmedAt:GREATER_THAN_OR_EQUAL']))
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/documents/reviews/R9_W9'))).toBe(true) // it checks that no review exists yet
    const stored = calls.find((c) => c.url.includes('notifications/c1/items?documentId=R9_c1_ratereminder'))!
    expect(stored.body.fields.message.stringValue).toContain('How did Sam Lee do?'); expect(stored.body.fields.type.stringValue).toBe('system')
    expect(calls.some((c) => c.url.includes('/users/c1/tokens'))).toBe(true) // and the client's phone is pushed
  })

  it('does not remind a client who already rated, or one who was reminded before', async () => {
    const confirmed = claim('R9', 'W9', { status: s('confirmed'), workerName: s('Sam'), confirmedAt: t(NOW - 24 * 3_600_000 - 5 * 60_000) })
    let calls = fakeFirestore({ queries: { 'claims:confirmed': [confirmed] }, docs: { 'reviews/R9_W9': { name: `${D}/reviews/R9_W9`, fields: { rating: { integerValue: '5' } } } } })
    expect((await runPolicy(env(), NOW)).ratingReminders).toBeUndefined(); expect(calls.some((c) => c.url.includes('ratereminder'))).toBe(false)
    calls = fakeFirestore({ queries: { 'claims:confirmed': [confirmed] }, existing: ['R9_c1_ratereminder'] })
    expect((await runPolicy(env(), NOW)).ratingReminders).toBeUndefined(); expect(calls.some((c) => c.url.includes('/users/c1/tokens'))).toBe(false)
  })

  it('does not remind or push again when the reminder already exists (overlapping runs)', async () => {
    const soon = claim('R7', 'W7', { status: s('accepted'), clientAgreed: b(true), scheduledAt: t(NOW + 2 * 3_600_000 - 10 * 60_000) })
    const calls = fakeFirestore({ queries: { 'claims:reminders': [soon] }, existing: ['R7_W7_remind', 'R7_c1_remind'] })
    const res = await runPolicy(env(), NOW)
    expect(res.reminders).toBeUndefined()
    expect(calls.some((c) => c.url.includes('/tokens'))).toBe(false)
  })

  it('does not record a no-response strike when the admin turned that off', async () => {
    const stale = claim('R1', 'W1', { status: s('accepted'), clientAgreed: b(false), createdAt: t(NOW - 50 * 3_600_000) })
    const calls = fakeFirestore({
      config: { noResponseStrikes: b(false) }, queries: { 'claims:accepted': [stale] },
      docs: { 'requests/R1': { name: `${D}/requests/R1`, fields: { claimsCount: { integerValue: '1' }, status: s('open') } } },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.released).toBe(1)
    expect(res.strikes).toBe(0)
    expect(calls.some((c) => c.url.includes('strikes?documentId'))).toBe(false)
  })

  it('turns a late cancellation into a strike and freezes the user at the limit (numbers from settings)', async () => {
    const late = claim('R1', 'W1', { status: s('cancelled'), cancelledBy: s('worker'), cancelWasLate: b(true), cancelledAt: t(NOW - 3_600_000) })
    const early = claim('R3', 'W3', { status: s('cancelled'), cancelledBy: s('worker'), cancelWasLate: b(false), cancelledAt: t(NOW - 3_000_000) })
    const calls = fakeFirestore({
      config: { workerFreezeAt: { integerValue: '2' }, freezeDays: { integerValue: '5' } },
      queries: {
        'claims:cancelled': [late, early],
        'strikes:W1': [
          { document: { name: `${D}/strikes/a`, fields: { type: s('late_cancel'), createdAt: t(NOW - 5 * 86_400_000) } } },
          { document: { name: `${D}/strikes/b`, fields: { type: s('late_cancel'), createdAt: t(NOW) } } },
          { document: { name: `${D}/strikes/c`, fields: { type: s('warning'), createdAt: t(NOW) } } }, // warnings do not count
        ],
      },
      docs: { 'users/W1': { name: `${D}/users/W1`, fields: { status: s('active') } } },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.strikes).toBe(1)
    expect(res.frozen).toBe(1)
    expect(calls.some((c) => c.url.includes('strikes?documentId=R1_W1_late'))).toBe(true)
    expect(calls.some((c) => c.url.includes('R3_W3'))).toBe(false)
    const freeze = calls.find((c) => c.method === 'PATCH' && c.url.includes('/users/W1?'))!
    expect(Date.parse(freeze.body.fields.frozenUntil.timestampValue)).toBe(NOW + 5 * 86_400_000)
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/meta/cron?'))).toBe(true)
  })

  it('flags the account for review at the review limit and does not extend an active freeze', async () => {
    const late = claim('R1', 'W1', { status: s('cancelled'), cancelledBy: s('worker'), cancelWasLate: b(true), cancelledAt: t(NOW - 3_600_000) })
    const four = ['a', 'b', 'c', 'd'].map((id) => ({ document: { name: `${D}/strikes/${id}`, fields: { type: s('late_cancel'), createdAt: t(NOW - 86_400_000) } } }))
    const calls = fakeFirestore({
      queries: { 'claims:cancelled': [late], 'strikes:W1': four },
      docs: { 'users/W1': { name: `${D}/users/W1`, fields: { frozenUntil: t(NOW + 86_400_000) } } },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.flagged).toBe(1)
    expect(res.frozen).toBe(0)
    const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/users/W1?'))!
    expect(patch.body.fields.needsReview.booleanValue).toBe(true)
    expect(patch.body.fields.frozenUntil).toBeUndefined()
  })

  it('records a no-show strike for the worker and freezes the account after two (30 days by default)', async () => {
    const noShow = claim('R1', 'W1', { status: s('cancelled'), cancelledBy: s('client'), cancelWasLate: b(false), noShow: b(true), cancelledAt: t(NOW - 3_600_000) })
    const calls = fakeFirestore({
      queries: {
        'claims:cancelled': [noShow],
        'strikes:W1': [
          { document: { name: `${D}/strikes/a`, fields: { type: s('no_show'), createdAt: t(NOW - 10 * 86_400_000) } } },
          { document: { name: `${D}/strikes/b`, fields: { type: s('no_show'), createdAt: t(NOW) } } },
        ],
      },
      docs: { 'users/W1': { name: `${D}/users/W1`, fields: { status: s('active') } } },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.noShows).toBe(1)
    expect(res.frozen).toBe(1)
    const strike = calls.find((c) => c.url.includes('strikes?documentId=R1_W1_noshow'))!
    expect(strike.body.fields.type.stringValue).toBe('no_show')
    expect(strike.body.fields.role.stringValue).toBe('worker')
    const freeze = calls.find((c) => c.method === 'PATCH' && c.url.includes('/users/W1?'))!
    expect(Date.parse(freeze.body.fields.frozenUntil.timestampValue)).toBe(NOW + 30 * 86_400_000)
  })

  it('one no-show alone does not freeze (the limit is editable in Admin > Settings)', async () => {
    const noShow = claim('R1', 'W1', { status: s('cancelled'), cancelledBy: s('client'), cancelWasLate: b(false), noShow: b(true), cancelledAt: t(NOW - 3_600_000) })
    const calls = fakeFirestore({
      queries: { 'claims:cancelled': [noShow], 'strikes:W1': [{ document: { name: `${D}/strikes/b`, fields: { type: s('no_show'), createdAt: t(NOW) } } }] },
      docs: { 'users/W1': { name: `${D}/users/W1`, fields: { status: s('active') } } },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.noShows).toBe(1)
    expect(res.frozen).toBe(0)
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/users/W1?'))).toBe(false)
  })

  it('gives the inviter free services when the invited client\'s first job is confirmed (one atomic commit)', async () => {
    const i = (n: number) => ({ integerValue: String(n) })
    const referral = { document: { name: `${D}/referrals/C2`, updateTime: '2026-11-09T00:00:00.7Z', fields: { inviterId: s('U1'), inviteeRole: s('client'), status: s('pending') } } }
    const confirmed = claim('R9', 'W9', { status: s('confirmed'), clientId: s('C2') })
    const calls = fakeFirestore({
      config: { referralEnabled: b(true), referralFreeJobs: i(3) },
      queries: { 'referrals:pending': [referral], 'claims:C2': [confirmed] },
      docs: {
        'users/U1': { name: `${D}/users/U1`, fields: { role: s('client') } },
        'billing/U1': { name: `${D}/billing/U1`, updateTime: '2026-11-09T00:00:01Z', fields: { cBought: i(1), cCount: i(0), wBought: i(0), wCount: i(0) } },
      },
    })
    const res = await runPolicy(env(), NOW)
    expect(res.referralsRewarded).toBe(1)
    const commit = calls.find((c) => c.url.endsWith(':commit') && JSON.stringify(c.body).includes('freeJobs'))!
    const [ref, bill] = commit.body.writes
    expect(ref.update.fields.status.stringValue).toBe('rewarded')
    expect(ref.update.fields.freeJobs.integerValue).toBe('3')
    expect(ref.currentDocument.updateTime).toBe('2026-11-09T00:00:00.7Z')
    expect(bill.update.fields.cBought.integerValue).toBe('4')
    expect(calls.some((c) => c.url.includes('notifications/U1/items?documentId='))).toBe(true)
  })

  it('does not reward before the invited client has a confirmed job, or when the program is off', async () => {
    const referral = { document: { name: `${D}/referrals/C2`, updateTime: 'x', fields: { inviterId: s('U1'), inviteeRole: s('client'), status: s('pending') } } }
    const on = fakeFirestore({ config: { referralEnabled: b(true) }, queries: { 'referrals:pending': [referral] } }) // no confirmed claim for C2
    expect((await runPolicy(env(), NOW)).referralsRewarded).toBe(0)
    expect(on.some((c) => c.url.endsWith(':commit'))).toBe(false)
    const off = fakeFirestore({ queries: { 'referrals:pending': [referral], 'claims:C2': [claim('R9', 'W9', { status: s('confirmed') })] } })
    expect((await runPolicy(env(), NOW)).referralsRewarded).toBe(0)
    expect(off.some((c) => c.url.endsWith(':commit'))).toBe(false)
  })

  it('repeating a run does not duplicate strikes (fixed ids answer 409)', async () => {
    const late = claim('R1', 'W1', { status: s('cancelled'), cancelledBy: s('client'), cancelWasLate: b(true), cancelledAt: t(NOW - 3_600_000) })
    fakeFirestore({ queries: { 'claims:cancelled': [late] }, existing: ['R1_W1_late'] })
    const res = await runPolicy(env(), NOW)
    expect(res.strikes).toBe(0)
  })

  it('stops cleanly when the subrequest budget is used up', async () => {
    const olds = [1, 2, 3, 4].map((i) => claim(`R${i}`, `W${i}`, { status: s('done'), doneAt: t(NOW - 9 * 86_400_000) }))
    fakeFirestore({ queries: { 'claims:done': olds } })
    const e = { ...env(), CRON_SUBREQUEST_LIMIT: '5' }
    const res = await runPolicy(e, NOW)
    expect(res.stoppedEarly).toBe(true)
  })
  it('deletes the pictures of a request a week after its date (they live inside Firestore, which has 1 GB on the free plan)', async () => {
    const old = { document: { name: `${D}/requests/req9-0`, fields: { expiresAt: t(NOW - 7 * 86_400_000 - 60_000) } } }
    const calls = fakeFirestore({ queries: { 'requests:undefined': [old] } })
    const r = await runPolicy(env(), NOW)
    expect(r.photosCleared).toBe(1)
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/requests/req9-0/private/photos'))).toBe(true)
  })

})
