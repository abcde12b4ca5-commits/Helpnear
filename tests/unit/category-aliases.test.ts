import { describe, expect, it, vi } from 'vitest'
import { hasMergedCategories, mergeCategoryIds, MERGED_INTO } from '../../src/lib/categoryAliases'

// Only the pure helpers are tested; importing the real Firebase client would need a project key.
vi.mock('../../src/lib/firebase', () => ({ auth: {}, db: {}, ensureAppCheck: () => undefined }))

describe('merged services', () => {
  it('moves old ids to the broader service without duplicates', () => {
    expect(mergeCategoryIds(['window-cleaning', 'house-cleaning', 'dog-walking', 'handyman'])).toEqual(['house-cleaning', 'pet-sitting', 'handyman'])
    expect(hasMergedCategories(['handyman'])).toBe(false)
    expect(hasMergedCategories(['bike-help'])).toBe(true)
  })
  it('matches the seed: every merged service is switched off there, and points at an open service', async () => {
    const { categories } = await import('../../firebase/seed/data.mjs')
    const byId = new Map((categories as { id: string; enabled: boolean; notes: string; name: string }[]).map((c) => [c.id, c]))
    for (const [old, parent] of Object.entries(MERGED_INTO)) {
      expect(byId.get(old)?.enabled, old).toBe(false)
      expect(byId.get(old)?.notes, old).toContain(`Merged into ${byId.get(parent)?.name}`)
      expect(byId.get(parent)?.enabled, parent).toBe(true)
    }
  })
})
