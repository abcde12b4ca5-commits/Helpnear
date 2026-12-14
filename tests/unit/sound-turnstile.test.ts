// @vitest-environment jsdom
// Browser helpers: the notification chime (Web Audio) and the Cloudflare Turnstile challenge.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules(); localStorage.clear(); document.head.innerHTML = ''; document.body.innerHTML = '' })
afterEach(() => { vi.unstubAllGlobals(); delete (window as { turnstile?: unknown }).turnstile; vi.restoreAllMocks() })

function fakeAudio(state: 'running' | 'suspended' = 'running') {
  const made = { ctx: 0, osc: [] as { frequency: { value: number }; start: ReturnType<typeof vi.fn> }[], resumed: 0 }
  class FakeCtx {
    currentTime = 1; state = state; destination = {}
    constructor() { made.ctx++ }
    resume() { made.resumed++; return Promise.resolve() }
    createGain() { const g = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (d: unknown) => d }; return g }
    createOscillator() { const o = { type: '', frequency: { value: 0 }, connect(g: unknown) { return g }, start: vi.fn(), stop: vi.fn() }; made.osc.push(o); return o }
  }
  vi.stubGlobal('AudioContext', FakeCtx); (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx
  return made
}

describe('sound', () => {
  it('is on by default and remembers the choice', async () => {
    const s = await import('../../src/lib/sound')
    expect(s.soundOn()).toBe(true)
    s.setSound(false); expect(s.soundOn()).toBe(false); expect(localStorage.getItem('hn_sound')).toBe('off')
    s.setSound(true); expect(s.soundOn()).toBe(true)
  })
  it('still works when storage is blocked (private mode)', async () => {
    const s = await import('../../src/lib/sound')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(s.soundOn()).toBe(true)
    expect(() => s.setSound(false)).not.toThrow()
  })
  it('plays the three rising notes E5, B5, E6', async () => {
    const made = fakeAudio()
    const s = await import('../../src/lib/sound')
    s.playChime()
    expect(made.osc.map((o) => o.frequency.value)).toEqual([659.25, 987.77, 1318.51])
    expect(made.osc.every((o) => o.start.mock.calls.length === 1)).toBe(true)
  })
  it('stays silent when muted, unless the test button forces it', async () => {
    const made = fakeAudio()
    const s = await import('../../src/lib/sound')
    s.setSound(false)
    s.playChime(); expect(made.osc).toHaveLength(0)
    s.playChime(true); expect(made.osc).toHaveLength(3)
  })
  it('creates the audio context once and wakes it up when the browser suspended it', async () => {
    const made = fakeAudio('suspended')
    const s = await import('../../src/lib/sound')
    s.unlockAudio(); s.unlockAudio(); s.playChime()
    expect(made.ctx).toBe(1); expect(made.resumed).toBeGreaterThan(0)
  })
  it('does nothing, without errors, on a device with no Web Audio', async () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext
    const s = await import('../../src/lib/sound')
    expect(() => { s.unlockAudio(); s.playChime(true) }).not.toThrow()
  })
  it('never throws when the audio engine itself fails', async () => {
    class Broken { state = 'running'; get currentTime(): number { throw new Error('boom') } resume() { return Promise.resolve() } }
    ;(window as unknown as { AudioContext: unknown }).AudioContext = Broken
    const s = await import('../../src/lib/sound')
    expect(() => s.playChime(true)).not.toThrow()
  })
})

describe('turnstile', () => {
  const api = () => {
    const calls = { render: [] as Record<string, unknown>[], execute: 0, removed: [] as string[] }
    const t = { render: (_el: HTMLElement, o: Record<string, unknown>) => { calls.render.push(o); return 'widget-1' }, execute: () => { calls.execute++ }, remove: (id: string) => { calls.removed.push(id) } }
    return { calls, t }
  }
  const scriptEl = () => document.head.querySelector<HTMLScriptElement>('script[src*="challenges.cloudflare.com"]')!

  it('loads the script, runs the challenge and returns the token, then cleans up', async () => {
    const { getTurnstileToken } = await import('../../src/lib/turnstile')
    const { calls, t } = api()
    const p = getTurnstileToken('site-key')
    expect(scriptEl().src).toContain('render=explicit')
    ;(window as unknown as { turnstile: unknown }).turnstile = t
    scriptEl().onload?.(new Event('load'))
    await vi.waitFor(() => expect(calls.render).toHaveLength(1))
    expect(calls.render[0]).toMatchObject({ sitekey: 'site-key', execution: 'execute', appearance: 'interaction-only' })
    expect(calls.execute).toBe(1)
    ;(calls.render[0].callback as (t: string) => void)('TOKEN')
    expect(await p).toBe('TOKEN')
    expect(calls.removed).toEqual(['widget-1'])
    expect(document.body.children).toHaveLength(0)
  })
  it('rejects with a readable message on a failed or timed-out challenge', async () => {
    const { getTurnstileToken } = await import('../../src/lib/turnstile')
    const { calls, t } = api()
    ;(window as unknown as { turnstile: unknown }).turnstile = t
    const p1 = getTurnstileToken('k')
    await vi.waitFor(() => expect(calls.render).toHaveLength(1))
    ;(calls.render[0]['error-callback'] as () => void)()
    await expect(p1).rejects.toThrow('Verification failed')
    const p2 = getTurnstileToken('k')
    await vi.waitFor(() => expect(calls.render).toHaveLength(2))
    ;(calls.render[1]['timeout-callback'] as () => void)()
    await expect(p2).rejects.toThrow('timed out')
  })
  it('reports a script that cannot load, and lets a later try download it again', async () => {
    const { getTurnstileToken } = await import('../../src/lib/turnstile')
    const p = getTurnstileToken('k')
    scriptEl().onerror?.(new Event('error'))
    await expect(p).rejects.toThrow('Could not load')
    document.head.innerHTML = ''
    void getTurnstileToken('k').catch(() => undefined)
    expect(scriptEl()).not.toBeNull()
  })
  it('says verification is unavailable when the script loads but gives no API', async () => {
    const { getTurnstileToken } = await import('../../src/lib/turnstile')
    const p = getTurnstileToken('k')
    scriptEl().onload?.(new Event('load'))
    await expect(p).rejects.toThrow('unavailable')
  })
})
