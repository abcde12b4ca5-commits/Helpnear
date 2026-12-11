import { beforeEach, describe, expect, it, vi } from 'vitest'

const docs = new Map<string, unknown>()
let refused: string | null = null
vi.mock('../../src/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  Timestamp: class {},
  doc: (_db: unknown, path: string) => path,
  getDoc: async (path: string) => {
    if (refused && path.startsWith(refused)) throw Object.assign(new Error('denied'), { code: 'permission-denied' })
    return { exists: () => docs.has(path), data: () => docs.get(path) }
  },
}))
import { diagnosePostDenied } from '../../src/lib/postDiagnosis'

const healthy = () => {
  docs.clear(); refused = null
  docs.set('config/app', { feesEnabled: false })
  docs.set('users/u1', { role: 'client', status: 'active' })
  docs.set('categories/handyman', { enabled: true, disabledStates: [] })
}
beforeEach(healthy)

describe('diagnosePostDenied', () => {
  it('names a missing config/app', async () => {
    docs.delete('config/app')
    expect((await diagnosePostDenied('u1', 'VA', ['handyman'])).join(' ')).toContain('config/app does not exist')
  })
  it('names a worker account, a missing or disabled service and a state that is switched off', async () => {
    docs.set('users/u1', { role: 'worker', status: 'active' })
    docs.set('categories/handyman', { enabled: false, disabledStates: ['VA'] })
    const out = (await diagnosePostDenied('u1', 'VA', ['handyman', 'ghost'])).join(' ')
    expect(out).toContain('"worker" account')
    expect(out).toContain('"handyman" is not enabled')
    expect(out).toContain('switched off in VA')
    expect(out).toContain('"ghost" does not exist')
  })
  it('points at the published rules only when every document is correct', async () => {
    const out = await diagnosePostDenied('u1', 'VA', ['handyman'])
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('published in Firebase')
  })
  it('reports when even reading is refused (App Check or rules block the site)', async () => {
    refused = 'categories/'
    const out = (await diagnosePostDenied('u1', 'VA', ['handyman'])).join(' ')
    expect(out).toContain('Reading categories/handyman failed (permission-denied)')
    expect(out).toContain('Even reading was refused')
  })
})
