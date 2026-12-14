// The two Pages Functions that serve the blog (/blog/*) and its sitemap, with the data layer and the edge cache faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ listPosts: vi.fn(), getPost: vi.fn(), shell: vi.fn() }))
vi.mock('../../functions/_lib/blog', () => ({
  listPosts: h.listPosts, getPost: h.getPost, shellResponse: h.shell,
  renderIndex: (posts: unknown[], _b: string, category: string | undefined) => ({ title: `index:${category ?? 'all'}:${posts.length}`, description: 'd', body: 'b', jsonld: {} }),
  renderPolicy: () => ({ title: 'policy', description: 'd', body: 'b', jsonld: {} }),
  renderPost: (p: { slug: string }) => ({ title: `post:${p.slug}`, description: 'd', body: 'b', jsonld: {}, ogImage: '' }),
}))
import { onRequestGet as blogGet } from '../../functions/blog/[[path]]'
import { onRequestGet as sitemapGet } from '../../functions/sitemap-blog.xml'

const cache = { match: vi.fn(), put: vi.fn() }
const env = {} as never
beforeEach(() => {
  for (const f of [h.listPosts, h.getPost, h.shell, cache.match, cache.put]) f.mockReset()
  cache.match.mockResolvedValue(undefined); cache.put.mockResolvedValue(undefined)
  h.shell.mockImplementation(async (_e: unknown, _o: string, page: { status?: number; title: string }) => new Response(page.title, { status: page.status ?? 200 }))
  vi.stubGlobal('caches', { default: cache })
})
afterEach(() => vi.unstubAllGlobals())

const get = (path: string, parts?: string[]) => {
  const waited: Promise<unknown>[] = []
  const r = blogGet({ request: new Request(`https://site.example${path}`), env, params: { path: parts }, waitUntil: (p) => { waited.push(p) } })
  return r.then(async (res) => { await Promise.all(waited); return res })
}
const page = () => h.shell.mock.calls[0][2] as { title: string; path: string; status?: number; robots?: string }
const post = { slug: 'fix-a-leaky-tap', category: 'handyman' }

describe('/blog/*', () => {
  it('serves the index at /blog', async () => {
    h.listPosts.mockResolvedValue([post])
    const res = await get('/blog')
    expect(res.status).toBe(200); expect(page()).toMatchObject({ title: 'index:all:1', path: '/blog' })
  })
  it('serves a category page, and marks an empty category noindex', async () => {
    h.listPosts.mockResolvedValue([post])
    await get('/blog/category/handyman', ['category', 'handyman'])
    expect(page()).toMatchObject({ path: '/blog/category/handyman' }); expect(page().robots).toBeUndefined()
    h.shell.mockClear()
    await get('/blog/category/house-cleaning', ['category', 'house-cleaning'])
    expect(page().robots).toBe('noindex,follow')
  })
  it('an unknown category is a 404', async () => {
    const res = await get('/blog/category/nope', ['category', 'nope'])
    expect(res.status).toBe(404); expect(page()).toMatchObject({ status: 404, robots: 'noindex' })
  })
  it('serves an article by its slug', async () => {
    h.getPost.mockResolvedValue(post); h.listPosts.mockResolvedValue([post])
    await get('/blog/fix-a-leaky-tap', ['fix-a-leaky-tap'])
    expect(h.getPost).toHaveBeenCalledWith(env, 'fix-a-leaky-tap'); expect(h.listPosts).toHaveBeenCalledWith(env, 60)
    expect(page()).toMatchObject({ title: 'post:fix-a-leaky-tap', path: '/blog/fix-a-leaky-tap' })
  })
  it('a missing article is a noindex 404 with a link back to the blog', async () => {
    h.getPost.mockResolvedValue(null)
    const res = await get('/blog/gone-post', ['gone-post'])
    expect(res.status).toBe(404); expect(page().robots).toBe('noindex')
  })
  it('a slug with bad characters never reaches the database', async () => {
    for (const bad of ['UPPER', 'a b', '../x', 'ab']) { h.shell.mockClear(); expect((await get(`/blog/${bad}`, [bad])).status).toBe(404) }
    expect(h.getPost).not.toHaveBeenCalled()
  })
  it('a deeper path is a 404', async () => { expect((await get('/blog/a/b/c', ['a', 'b', 'c'])).status).toBe(404) })
  it('a data failure answers 503 with retry-after and is never cached', async () => {
    h.listPosts.mockRejectedValue(new Error('firestore down'))
    const res = await get('/blog')
    expect(res.status).toBe(503); expect(res.headers.get('retry-after')).toBe('60'); expect(res.headers.get('cache-control')).toBe('no-store'); expect(cache.put).not.toHaveBeenCalled()
  })
  it('caches a 200 page, but not a 404', async () => {
    h.listPosts.mockResolvedValue([post])
    await get('/blog'); expect(cache.put).toHaveBeenCalledTimes(1)
    cache.put.mockClear()
    await get('/blog/category/nope', ['category', 'nope']); expect(cache.put).not.toHaveBeenCalled()
  })
  it('returns the cached copy without touching the database', async () => {
    cache.match.mockResolvedValue(new Response('cached', { status: 200 }))
    const res = await get('/blog')
    expect(await res.text()).toBe('cached'); expect(h.listPosts).not.toHaveBeenCalled(); expect(h.shell).not.toHaveBeenCalled()
  })
})

describe('/blog/editorial-policy', () => {
  it('is served as its own page and never looked up as an article', async () => {
    const res = await get('/blog/editorial-policy', ['editorial-policy'])
    expect(res.status).toBe(200); expect(page()).toMatchObject({ title: 'policy', path: '/blog/editorial-policy' }); expect(h.getPost).not.toHaveBeenCalled()
  })
})

describe('/sitemap-blog.xml', () => {
  const sm = () => sitemapGet({ request: new Request('https://site.example/sitemap-blog.xml'), env, waitUntil: () => undefined })
  it('lists the blog home and every article with its publish date', async () => {
    h.listPosts.mockResolvedValue([{ slug: 'b-post', publishedAt: '2026-12-01T10:00:00Z' }, { slug: 'a-post', publishedAt: '2026-11-15T10:00:00Z' }])
    const res = await sm(); const xml = await res.text()
    expect(res.headers.get('content-type')).toContain('application/xml'); expect(res.headers.get('cache-control')).toBe('public, max-age=900')
    expect(xml).toContain('<loc>https://site.example/blog</loc><lastmod>2026-12-01</lastmod>')
    expect(xml).toContain('<loc>https://site.example/blog/a-post</loc><lastmod>2026-11-15</lastmod>')
    expect(xml.match(/<url>/g)).toHaveLength(4) // blog home, the editorial policy page and 2 articles
    expect(xml).toContain('<loc>https://site.example/blog/editorial-policy</loc>')
  })
  it('with no articles it still lists /blog, without a date', async () => {
    h.listPosts.mockResolvedValue([])
    const xml = await (await sm()).text()
    expect(xml).toContain('<loc>https://site.example/blog</loc><priority>0.7</priority>'); expect(xml).not.toContain('lastmod')
  })
  it('answers 503 when the posts cannot be read, and uses the cache when it has the page', async () => {
    h.listPosts.mockRejectedValue(new Error('down'))
    const res = await sm(); expect(res.status).toBe(503); expect(res.headers.get('retry-after')).toBe('60')
    cache.match.mockResolvedValue(new Response('cached-sitemap'))
    expect(await (await sm()).text()).toBe('cached-sitemap')
  })
  it('works where no edge cache exists', async () => {
    vi.stubGlobal('caches', undefined)
    h.listPosts.mockResolvedValue([])
    expect((await sm()).status).toBe(200)
  })
})
