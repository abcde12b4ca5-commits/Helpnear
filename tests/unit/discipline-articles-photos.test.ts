// @vitest-environment jsdom
// Admin fair-use tools, the articles client and the photo shrinker, with Firebase mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  fb: { WORKER_URL: 'https://worker.example' as string, auth: { currentUser: { getIdToken: async () => 'tok' } as { getIdToken: () => Promise<string> } | null } },
  getDocs: vi.fn(), getDoc: vi.fn(), setDoc: vi.fn(), addDoc: vi.fn(), updateDoc: vi.fn(), deleteDoc: vi.fn(),
  adminWrite: vi.fn(), setUserSuspended: vi.fn(), getAppConfig: vi.fn(), getBilling: vi.fn(),
  written: [] as { adminId: string; action: string; path: string; ops: { op: string; args: unknown[] }[] }[],
}))
vi.mock('../../src/lib/firebase', () => ({ db: {}, get WORKER_URL() { return h.fb.WORKER_URL }, get auth() { return h.fb.auth } }))
vi.mock('firebase/firestore', () => ({
  Timestamp: { fromMillis: (n: number) => ({ ms: n }), now: () => ({ ms: 'now' }) },
  doc: (a: unknown, b?: string) => (typeof b === 'string' ? b : `${String(a)}/new`), collection: (_d: unknown, p: string) => p, collectionGroup: (_d: unknown, p: string) => `group:${p}`,
  getDocs: h.getDocs, getDoc: h.getDoc, setDoc: h.setDoc, addDoc: h.addDoc, updateDoc: h.updateDoc, deleteDoc: h.deleteDoc,
  query: (...a: unknown[]) => a, where: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), serverTimestamp: () => 'TS',
}))
vi.mock('../../src/lib/admin', () => ({
  adminWrite: (adminId: string, action: string, path: string, apply: (b: unknown) => void) => {
    const ops: { op: string; args: unknown[] }[] = []
    apply({ set: (...args: unknown[]) => ops.push({ op: 'set', args }), update: (...args: unknown[]) => ops.push({ op: 'update', args }), delete: (...args: unknown[]) => ops.push({ op: 'delete', args }) })
    h.written.push({ adminId, action, path, ops }); return Promise.resolve()
  },
  setUserSuspended: (...a: unknown[]) => h.setUserSuspended(...a),
}))
vi.mock('../../src/lib/catalog', () => ({ getAppConfig: () => h.getAppConfig() }))
vi.mock('../../src/lib/billing', async (orig) => ({ ...(await orig<typeof import('../../src/lib/billing')>()), getBilling: (...a: unknown[]) => h.getBilling(...a) }))

import { addStrike, banAndVoid, escalate, freezeUser, getUserStrikes, listDisputes, removeStrike, resolveDispute, runPolicyNow, unfreezeUser } from '../../src/lib/discipline'
import { DEFAULT_ARTICLE_SETTINGS, callWorker, deleteArticle, getArticleSettings, listArticles, saveArticle, saveArticleSettings } from '../../src/lib/articles'
import { MAX_PHOTOS, compressImage } from '../../src/lib/photos'
import { afterAccept, billKey } from '../../src/lib/billingMath'

const snap = (docs: { id?: string; data: unknown; ref?: unknown }[]) => ({ empty: docs.length === 0, size: docs.length, docs: docs.map((d) => ({ id: d.id ?? 'x', ref: d.ref ?? `ref:${d.id}`, data: () => d.data })) })
beforeEach(() => {
  for (const f of [h.getDocs, h.getDoc, h.setDoc, h.addDoc, h.updateDoc, h.deleteDoc, h.setUserSuspended, h.getAppConfig, h.getBilling]) f.mockReset()
  h.written.length = 0; h.fb.WORKER_URL = 'https://worker.example'; h.fb.auth.currentUser = { getIdToken: async () => 'tok' }
  h.getAppConfig.mockResolvedValue({ freezeDays: 7 })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('strikes and freezes', () => {
  it('lists a user\'s strikes newest first', async () => {
    h.getDocs.mockResolvedValue(snap([{ id: 'old', data: { createdAt: { toMillis: () => 1 } } }, { id: 'new', data: { createdAt: { toMillis: () => 9 } } }, { id: 'none', data: {} }]))
    expect((await getUserStrikes('u1')).map((s) => s.id)).toEqual(['new', 'old', 'none'])
  })
  it('addStrike records the strike with a note cut at 300 characters, and an audit action named after the type', async () => {
    await addStrike('a1', 'u1', 'worker', 'warning', 'n'.repeat(500), 'r1')
    expect(h.written[0]).toMatchObject({ adminId: 'a1', action: 'strike-warning', path: 'users/u1' })
    expect(h.written[0].ops[0].args[1]).toMatchObject({ userId: 'u1', role: 'worker', type: 'warning', requestId: 'r1', by: 'admin' })
    expect((h.written[0].ops[0].args[1] as { note: string }).note).toHaveLength(300)
  })
  it('removeStrike deletes the strike document', async () => {
    await removeStrike('a1', 's9')
    expect(h.written[0]).toMatchObject({ action: 'strike-removed', path: 'strikes/s9' })
    expect(h.written[0].ops[0]).toEqual({ op: 'delete', args: ['strikes/s9'] })
  })
  it('freezeUser freezes for the given days from now, with the reason cut at 200', async () => {
    vi.useFakeTimers(); vi.setSystemTime(1_000_000)
    await freezeUser('a1', 'u1', 2, 'r'.repeat(300))
    const [path, data] = h.written[0].ops[0].args as [string, { frozenUntil: { ms: number }; frozenReason: string }]
    expect(path).toBe('users/u1'); expect(data.frozenUntil.ms).toBe(1_000_000 + 2 * 86_400_000); expect(data.frozenReason).toHaveLength(200)
  })
  it('unfreezeUser sets the date to now (never null) and clears the review flag', async () => {
    await unfreezeUser('a1', 'u1')
    expect(h.written[0].ops[0].args[1]).toEqual({ frozenUntil: { ms: 'now' }, frozenReason: '', needsReview: false, reviewReason: '' })
  })
})

describe('escalate (warning, then freeze, then ban)', () => {
  const strikes = (...types: string[]) => h.getDocs.mockResolvedValue(snap(types.map((t, i) => ({ id: `s${i}`, data: { type: t, createdAt: { toMillis: () => i } } }))))
  it('first confirmed offence is only a warning', async () => {
    strikes()
    expect(await escalate('a1', 'u1', 'client', 'rude')).toContain('إنذار')
    expect(h.written.map((w) => w.action)).toEqual(['strike-warning'])
  })
  it('second offence freezes the account for the configured days', async () => {
    strikes('warning')
    expect(await escalate('a1', 'u1', 'client', 'rude')).toContain('7 يومًا')
    expect(h.written.map((w) => w.action)).toEqual(['strike-conduct', 'freeze-user'])
  })
  it('third offence suspends the account; other strike types do not count toward the ladder', async () => {
    strikes('warning', 'conduct', 'late_cancel')
    expect(await escalate('a1', 'u1', 'worker', 'rude')).toContain('حظر')
    expect(h.setUserSuspended).toHaveBeenCalledWith('a1', 'u1', 'worker', true)
    strikes('late_cancel', 'no_show')
    h.written.length = 0
    await escalate('a1', 'u1', 'worker', 'x')
    expect(h.written.map((w) => w.action)).toEqual(['strike-warning'])
  })
})

describe('banAndVoid', () => {
  it('suspends a client and does nothing else', async () => {
    expect(await banAndVoid('a1', 'u1', 'client')).toBe(0)
    expect(h.setUserSuspended).toHaveBeenCalledWith('a1', 'u1', 'client', true); expect(h.getDocs).not.toHaveBeenCalled()
  })
  it('voids every confirmed job of a banned worker and reports how many', async () => {
    h.getDocs.mockResolvedValue(snap([{ id: 'c1', data: {}, ref: 'ref1' }, { id: 'c2', data: {}, ref: 'ref2' }]))
    expect(await banAndVoid('a1', 'w1', 'worker')).toBe(2)
    expect(h.written[0].action).toBe('void-earnings')
    expect(h.written[0].ops.map((o) => o.args[0])).toEqual(['ref1', 'ref2'])
    expect(h.written[0].ops[0].args[1]).toMatchObject({ status: 'voided' })
  })
  it('a worker with no confirmed jobs writes no void entry', async () => {
    h.getDocs.mockResolvedValue(snap([]))
    expect(await banAndVoid('a1', 'w1', 'worker')).toBe(0); expect(h.written).toHaveLength(0)
  })
})

describe('disputes', () => {
  const claim = { requestId: 'r1', workerId: 'w1', clientId: 'c1', quotedCents: 5000 } as never
  it('lists open disputes', async () => {
    h.getDocs.mockResolvedValue(snap([{ data: { requestId: 'r1' } }]))
    expect(await listDisputes()).toEqual([{ requestId: 'r1' }])
  })
  it('confirm: pays the admin\'s amount, else the agreed final, else the quote', async () => {
    await resolveDispute('a1', claim, 'confirm', { finalCents: 4000, note: 'ok' })
    expect(h.written[0].ops[0].args[1]).toMatchObject({ status: 'confirmed', finalCents: 4000, resolution: 'ok' })
    await resolveDispute('a1', { ...(claim as object), finalCents: 4500 } as never, 'confirm', { note: 'ok' })
    expect(h.written[1].ops[0].args[1]).toMatchObject({ finalCents: 4500 })
    await resolveDispute('a1', claim, 'confirm', { note: 'ok' })
    expect(h.written[2].ops[0].args[1]).toMatchObject({ finalCents: 5000 })
  })
  it('resume: puts the job back in progress', async () => {
    await resolveDispute('a1', claim, 'resume', { note: 'continue' })
    expect(h.written[0].action).toBe('dispute-resume'); expect(h.written[0].ops[0].args[1]).toMatchObject({ status: 'accepted' })
  })
  it('records a strike for the side at fault', async () => {
    await resolveDispute('a1', claim, 'resume', { note: 'n', strikeTo: 'client' })
    const strike = h.written[0].ops.find((o) => o.op === 'set')!.args[1]
    expect(strike).toMatchObject({ userId: 'c1', role: 'client', type: 'dispute', requestId: 'r1' })
    await resolveDispute('a1', claim, 'resume', { note: 'n', strikeTo: 'worker' })
    expect(h.written[1].ops.find((o) => o.op === 'set')!.args[1]).toMatchObject({ userId: 'w1', role: 'worker' })
  })
  it('cancel: fails when the request is gone', async () => {
    h.getDoc.mockResolvedValue({ exists: () => false })
    await expect(resolveDispute('a1', claim, 'cancel', { note: 'x' })).rejects.toThrow('no longer exists')
  })
  it('cancel: frees the slot, reopens a filled request and uses a default reason for a short note', async () => {
    h.getDoc.mockImplementation(async (p: string) => (p.startsWith('requests/r1/claims') ? { exists: () => true, data: () => ({ billCounted: false }) } : { exists: () => true, data: () => ({ claimsCount: 1, status: 'filled' }) }))
    await resolveDispute('a1', claim, 'cancel', { note: 'x' })
    const [c, r] = h.written[0].ops
    expect(c.args[1]).toMatchObject({ status: 'cancelled', cancelledBy: 'admin', cancelReason: 'Cancelled by an admin' })
    expect(r.args[1]).toEqual({ claimsCount: 0, status: 'open', lastWorkerId: 'w1' })
    expect(h.getBilling).not.toHaveBeenCalled()
  })
  it('cancel: a job that was counted is taken out of both counters', async () => {
    const wb = { wCount: 3, wBought: 0, wKey: '', cCount: 0, cBought: 0, cKey: '' }; const cb = { wCount: 0, wBought: 0, wKey: '', cCount: 2, cBought: 0, cKey: '' }
    h.getDoc.mockImplementation(async (p: string) => (p.startsWith('requests/r1/claims') ? { exists: () => true, data: () => ({ billCounted: true }) } : { exists: () => true, data: () => ({ claimsCount: 0, status: 'open' }) }))
    h.getBilling.mockImplementation(async (uid: string) => (uid === 'w1' ? wb : cb))
    await resolveDispute('a1', claim, 'cancel', { note: 'a real reason' })
    const ops = h.written[0].ops
    expect(ops[0].args[1]).toMatchObject({ cancelReason: 'a real reason' })
    expect(ops[1].args[1]).toMatchObject({ claimsCount: 0, status: 'open' }) // never below zero
    expect(ops.find((o) => o.args[0] === 'billing/w1')!.args[1]).toMatchObject({ wCount: 2 })
    expect(ops.find((o) => o.args[0] === 'billing/c1')!.args[1]).toMatchObject({ cCount: 1 })
    void afterAccept; void billKey
  })
  it('runPolicyNow needs the worker and a signed-in admin, and reports a failed run', async () => {
    h.fb.WORKER_URL = ''
    await expect(runPolicyNow()).rejects.toThrow('not configured')
    h.fb.WORKER_URL = 'https://worker.example'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
    await expect(runPolicyNow()).rejects.toThrow('403')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ autoConfirmed: 2, stoppedEarly: false }) }))
    expect(await runPolicyNow()).toMatchObject({ autoConfirmed: 2 })
  })
})

describe('articles client', () => {
  it('lists articles with their ids', async () => {
    h.getDocs.mockResolvedValue(snap([{ id: 'a1', data: { title: 'T' } }]))
    expect(await listArticles()).toEqual([{ title: 'T', id: 'a1' }])
  })
  it('saveArticle updates an existing one, or creates a manual draft', async () => {
    const f = { title: 'T', body: 'one two three' } as never
    expect(await saveArticle('a1', f)).toBe('a1')
    expect(h.updateDoc).toHaveBeenCalledWith('articles/a1', expect.objectContaining({ wordCount: 3, updatedAt: 'TS' }))
    h.addDoc.mockResolvedValue({ id: 'new1' })
    expect(await saveArticle(null, f)).toBe('new1')
    expect(h.addDoc.mock.calls[0][1]).toMatchObject({ status: 'draft', source: 'manual', createdAt: 'TS' })
  })
  it('deleteArticle removes the document', async () => { await deleteArticle('a1'); expect(h.deleteDoc).toHaveBeenCalledWith('articles/a1') })
  it('settings: defaults when none are stored, stored values on top of defaults, and an optional progress reset', async () => {
    h.getDoc.mockResolvedValueOnce({ exists: () => false })
    expect(await getArticleSettings()).toEqual(DEFAULT_ARTICLE_SETTINGS)
    h.getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ mode: 'draft', perDay: 3 }) })
    expect(await getArticleSettings()).toEqual({ ...DEFAULT_ARTICLE_SETTINGS, mode: 'draft', perDay: 3 })
    const s = { mode: 'publish', everyDays: 2, perDay: 1, perTitle: 2, topics: ['a'] } as never
    await saveArticleSettings(s)
    expect(h.setDoc.mock.calls[0][1]).not.toHaveProperty('headProgress')
    await saveArticleSettings(s, true)
    expect(h.setDoc.mock.calls[1][1]).toMatchObject({ headProgress: 0, headFailures: 0 }); expect(h.setDoc.mock.calls[1][2]).toEqual({ merge: true })
  })
  it('callWorker needs a sign-in, posts to the site\'s own /api by default, and to the worker when one is set', async () => {
    h.fb.auth.currentUser = null; h.fb.WORKER_URL = ''
    await expect(callWorker('/articles/x', {})).rejects.toThrow('Sign in again')
    h.fb.auth.currentUser = { getIdToken: async () => 'tok' }
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ done: true }) }); vi.stubGlobal('fetch', f)
    expect(await callWorker('/articles/x', { a: 1 })).toEqual({ done: true })
    expect(f.mock.calls[0][0]).toBe('/api/articles/x'); expect((f.mock.calls[0][1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' })
    h.fb.WORKER_URL = 'https://worker.example'
    await callWorker('/articles/x', {})
    expect(f.mock.calls[1][0]).toBe('https://worker.example/articles/x')
  })
  it('callWorker shows the server\'s message or the status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'Out of quota' }) }))
    await expect(callWorker('/p', {})).rejects.toThrow('Out of quota')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('html') } }))
    await expect(callWorker('/p', {})).rejects.toThrow('answered 502')
  })
})

describe('compressImage', () => {
  const img = (type = 'image/png') => new File(['x'], 'a.png', { type })
  const bitmap = (w: number, hgt: number) => ({ width: w, height: hgt, close: vi.fn() })
  const canvas = (sizeFor: (w: number, q: number) => number, ctx = true) => {
    const seen: { w: number; q: number }[] = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => (ctx ? { drawImage: vi.fn() } : null)) as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement, _t?: string, q?: number) { seen.push({ w: this.width, q: q as number }); return 'x'.repeat(sizeFor(this.width, q as number)) })
    return seen
  }
  it('only two photos are allowed per request', () => { expect(MAX_PHOTOS).toBe(2) })
  it('rejects files that are not pictures, and pictures the browser cannot read', async () => {
    await expect(compressImage(img('application/pdf'))).rejects.toThrow('Choose a picture')
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')))
    await expect(compressImage(img())).rejects.toThrow('could not be read')
  })
  it('shrinks a large picture to 800 pixels on its longest side and keeps the first quality that fits', async () => {
    const b = bitmap(3200, 1600); vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(b))
    const seen = canvas((_w, q) => (q > 0.7 ? 200_000 : 50_000))
    const out = await compressImage(img())
    expect(out.length).toBe(50_000); expect(seen[0].w).toBe(800); expect(seen.map((s) => s.q)).toEqual([0.78, 0.64]); expect(b.close).toHaveBeenCalled()
  })
  it('never enlarges a small picture', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(400, 300)))
    const seen = canvas(() => 10)
    await compressImage(img()); expect(seen[0].w).toBe(400)
  })
  it('tries smaller sizes when even the lowest quality is too big, and gives up after 6 tries', async () => {
    const b = bitmap(800, 800); vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(b))
    const seen = canvas((w) => (w <= 600 ? 10 : 999_999))
    expect((await compressImage(img())).length).toBe(10); expect(seen.some((s) => s.w === 600)).toBe(true)
    canvas(() => 999_999)
    await expect(compressImage(img())).rejects.toThrow('too detailed')
    expect(b.close).toHaveBeenCalledTimes(2)
  })
  it('explains a browser without canvas support', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(100, 100))); canvas(() => 1, false)
    await expect(compressImage(img())).rejects.toThrow('cannot prepare')
  })
})
