// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getDocs = vi.fn()
vi.mock('firebase/firestore', () => ({ collection: () => 'categories', doc: () => 'x', getDoc: vi.fn(), getDocs }))
vi.mock('../../src/lib/firebase', () => ({ db: {}, ensureAppCheck: () => undefined, WORKER_URL: 'https://w.example' }))

const row = (id: string, name: string) => ({ id, name, enabled: true, riskLevel: 'low', requiresLicenseCheck: false, allowedServices: [], blockedKeywords: [], notes: '', disabledStates: [] })
const fsDocs = [{ id: 'b', data: () => ({ name: 'B', enabled: true, allowedServices: [], blockedKeywords: [], disabledStates: [] }) }]

beforeEach(() => { localStorage.clear(); getDocs.mockReset(); getDocs.mockResolvedValue({ docs: fsDocs }); vi.resetModules() })
afterEach(() => { vi.unstubAllGlobals() })

describe('getCategories uses the worker first and Firestore only as a fallback', () => {
  it('takes the list from the worker (sorted) and reads nothing from Firestore', async () => {
    const f = vi.fn(async () => Response.json([row('z', 'Zed'), row('a', 'Alpha')]))
    vi.stubGlobal('fetch', f)
    const { getCategories } = await import('../../src/lib/catalog')
    expect((await getCategories()).map((c) => c.id)).toEqual(['a', 'z'])
    expect(f).toHaveBeenCalledWith('https://w.example/categories', { method: 'POST' })
    expect(getDocs).not.toHaveBeenCalled()
  })
  it('falls back to Firestore when the worker is down, refuses, or sends something odd', async () => {
    for (const bad of [() => { throw new Error('offline') }, () => new Response('{}', { status: 502 }), () => Response.json([{ id: 1 }]), () => Response.json([])]) {
      localStorage.clear(); getDocs.mockClear(); vi.resetModules()
      vi.stubGlobal('fetch', vi.fn(async () => bad()))
      const { getCategories } = await import('../../src/lib/catalog')
      expect((await getCategories()).map((c) => c.id)).toEqual(['b'])
      expect(getDocs).toHaveBeenCalledTimes(1)
    }
  })
  it('{ fresh: true } (the admin list) reads Firestore and skips the worker', async () => {
    const f = vi.fn(async () => Response.json([row('a', 'Alpha')]))
    vi.stubGlobal('fetch', f)
    const { getCategories } = await import('../../src/lib/catalog')
    expect((await getCategories({ fresh: true })).map((c) => c.id)).toEqual(['b'])
    expect(f).not.toHaveBeenCalled()
  })
})
