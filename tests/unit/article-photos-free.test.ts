import { afterEach, describe, expect, it, vi } from 'vitest'
import { composeArticle, openversePhotos, searchPhotos } from '../../worker/src/articles'
import { addInlinePhotos, isAllowedImageUrl, pickLocalPhotos } from '../../src/shared/articles'
import { renderPost, type Post } from '../../functions/_lib/blog'

afterEach(() => vi.unstubAllGlobals())
const ID = '6a1f7d3e-9c1b-4f0e-8d55-0123456789ab'
const hit = (over: object = {}) => ({ id: ID, title: 'Cleaning a kitchen counter', creator: 'Jo Smith', license: 'by', license_version: '2.0', foreign_landing_url: 'https://example.org/p/1', ...over })
function stub(results: object[], thumbOk = true) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/v1/images/?')) return Response.json({ results })
    if (url.includes('/thumb/')) return thumbOk ? new Response('x', { headers: { 'content-type': 'image/jpeg' } }) : new Response('no', { status: 404 })
    return new Response('{}', { status: 404 })
  }))
}

describe('free photos with no key and no action from the owner', () => {
  it('Openverse: keeps only CC0, public domain and CC BY, builds the thumbnail address, and credits the author', async () => {
    stub([hit(), hit({ id: '11111111-2222-3333-4444-555555555555', license: 'by-nd' }), hit({ id: '22222222-2222-3333-4444-555555555555', license: 'cc0' })])
    const p = await openversePhotos('house cleaning', 4)
    expect(p).toHaveLength(2)
    expect(p[0].imageUrl).toBe(`https://api.openverse.org/v1/images/${ID}/thumb/`)
    expect(p[0].imageCredit).toBe('Photo by Jo Smith (CC BY 2.0) via Openverse')
    expect(p[1].imageCredit).toContain('CC0')
    expect(p.every((x) => isAllowedImageUrl(x.imageUrl))).toBe(true)
  })
  it('skips results that are not a photo of the work: one-word titles, toys, ornaments, holiday items, and titles that share no word with the search', async () => {
    stub([hit({ title: 'lawn' }), hit({ title: 'Giant Lawn Eggs and Easter Bunny Lawn Decor' }), hit({ title: 'A sunset over the harbor today' }), hit({ id: '33333333-2222-3333-4444-555555555555', title: 'Mowing a lawn in summer' })])
    const p = await openversePhotos('lawn mowing', 4)
    expect(p.map((x) => x.imageAlt)).toEqual(['Mowing a lawn in summer'])
  })
  it('for a category the site has its own photos of, the article uses them and does not even search', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 404 })); vi.stubGlobal('fetch', f)
    const ai = { run: async () => ({ response: `TITLE: How Often to Mow Your Lawn\nSEO_TITLE: x\nMETA_DESCRIPTION: y\nKEYWORD: how often to mow lawn\nEXCERPT: z\nCATEGORY: lawn-care\nIMAGE_QUERY: lawn mower\n---\n${'Saturday and the mower coughs. '.repeat(120)}` }) }
    const d = await composeArticle({ AI: ai, FIREBASE_PROJECT_ID: 'p', SITE_URL: 'https://s.example' } as never, { title: 'How Often to Mow Your Lawn', keyword: 'how often to mow lawn', intent: '' }, { services: [], takenSlugs: [], otherTitles: [] })
    expect(d.imageUrl).toBe('/img/lawn.jpg')
    expect(f).not.toHaveBeenCalled()
  })
  it('drops a photo whose thumbnail does not load, and never throws when the service is down', async () => {
    stub([hit()], false)
    expect(await openversePhotos('house cleaning', 4)).toEqual([])
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await openversePhotos('house cleaning', 4)).toEqual([])
    expect(await searchPhotos({} as never, 'lawn mowing')).toEqual([])
  })
  it('falls back to the site\'s own photos, the best fit for the category first, always enough of them', () => {
    expect(pickLocalPhotos('lawn-care', 3, 'x').map((p) => p.imageUrl)).toEqual(['/img/lawn.jpg', '/img/pressure.jpg', '/img/handy.jpg'])
    const generic = pickLocalPhotos('cost-guides', 3, 'a-slug')
    expect(generic).toHaveLength(3)
    expect(new Set(generic.map((p) => p.imageUrl)).size).toBe(3)
    expect(generic.every((p) => p.imageAlt.length > 10 && p.imageCredit === '')).toBe(true)
    expect(pickLocalPhotos('x', 0)).toEqual([])
  })
  it('only the three known kinds of picture address are allowed', () => {
    expect(isAllowedImageUrl('/img/handy.jpg')).toBe(true)
    expect(isAllowedImageUrl(`https://api.openverse.org/v1/images/${ID}/thumb/`)).toBe(true)
    expect(isAllowedImageUrl('https://images.pexels.com/photos/1/a.jpeg')).toBe(true)
    for (const bad of ['//evil.com/a.jpg', 'https://evil.com/a.jpg', 'https://api.openverse.org/v1/images/x/thumb/', 'javascript:alert(1)', '/a\\b']) expect(isAllowedImageUrl(bad)).toBe(false)
  })
  it('inline pictures accept the site\'s own photos', () => {
    const body = 'Intro.\n\n## One\n\nText a.\n\n## Two\n\nText b.\n\n## Three\n\nText c.'
    expect(addInlinePhotos(body, pickLocalPhotos('handyman', 2)).match(/!\[/g)).toHaveLength(2)
  })
})

describe('an automatically published article', () => {
  const post: Post = { slug: 'a-b', title: 'A title', excerpt: 'x', imageUrl: '/img/handy.jpg', imageAlt: 'Handyman fitting a kitchen cabinet', publishedAt: '2026-12-01T00:00:00Z', category: 'handyman', description: 'd', seoTitle: 'A title', body: 'Hello world.', imageCredit: '', imageCreditUrl: '', videoUrl: '', keyword: 'a b', autoChecked: true }
  it('says openly that it was drafted with AI and checked automatically, and never claims a person reviewed it', () => {
    const r = renderPost(post, [], 'Helpnear', 'https://site.example')
    expect(r.body).toContain('Drafted with AI tools and published after automatic quality checks')
    expect(r.body).not.toContain('Reviewed and edited by')
    expect(r.body).toContain('src="/img/handy.jpg"') // the cover is shown
  })
  it('gives search engines and social cards the full address of the site\'s own picture', () => {
    const r = renderPost(post, [], 'Helpnear', 'https://site.example') as { ogImage?: string; jsonld: unknown }
    expect(r.ogImage).toBe('https://site.example/img/handy.jpg')
    expect(JSON.stringify(r.jsonld)).toContain('"image":["https://site.example/img/handy.jpg"]')
  })
})
