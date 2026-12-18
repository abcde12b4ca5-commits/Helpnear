// Public blog pages, rendered at the edge from Firestore (published articles only) so search engines get finished HTML and a new article
// is live within minutes of publishing, with no rebuild. The page frame (head, menu, footer, styles) is the same template the static pages use.
import { BLOG_CATEGORIES, categoryOf, escapeHtml, extractFaq, extractToc, fillSiteTokens, isAllowedImageUrl, renderMarkdown, videoEmbed, wordCount, youtubeId } from '../../src/shared/articles'
import CITIES from '../../src/shared/cities.json'
import { DEFAULT_PROJECT } from './project'

export interface PagesEnv { ASSETS: { fetch(req: Request): Promise<Response> }; FIREBASE_PROJECT_ID?: string; /** Optional: the job or credential of the person who reviews articles (shown after their name; write only what is true). */ EDITOR_TITLE?: string; /** Optional: the real address where readers can report an error. The corrections paragraph only names a contact when this is set. */ SUPPORT_EMAIL?: string }
export interface PostCard { slug: string; title: string; excerpt: string; imageUrl: string; imageAlt: string; publishedAt: string; updatedAt?: string; category: string }
export interface Post extends PostCard { description: string; seoTitle: string; body: string; imageCredit: string; imageCreditUrl: string; videoUrl: string; keyword: string; /** The person who read, fact-checked and published the article (empty for articles published before reviews were recorded). */ reviewedBy?: string; reviewedAt?: string; /** Published by the schedule after passing the automatic quality checks, with no person having read it. Shown openly on the page. */ autoChecked?: boolean }

type Fv = Record<string, { stringValue?: string; timestampValue?: string; booleanValue?: boolean }> | undefined
const s = (f: Fv, k: string) => f?.[k]?.stringValue ?? ''
const t = (f: Fv, k: string) => f?.[k]?.timestampValue ?? ''
const base = (env: PagesEnv) => `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT}/databases/(default)/documents`

async function query(env: PagesEnv, filters: object[], limit: number): Promise<Fv[]> {
  const res = await fetch(`${base(env)}:runQuery`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'articles' }], where: { compositeFilter: { op: 'AND', filters: filters.map((f) => ({ fieldFilter: f })) } }, limit } }),
  })
  if (!res.ok) throw new Error(`firestore ${res.status}`)
  return ((await res.json()) as { document?: { fields?: Fv } }[]).flatMap((r) => (r.document?.fields ? [r.document.fields] : []))
}
const published = { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'published' } }
const card = (f: Fv): PostCard => ({ slug: s(f, 'slug'), title: s(f, 'title'), excerpt: s(f, 'excerpt'), imageUrl: s(f, 'imageUrl'), imageAlt: s(f, 'imageAlt'), publishedAt: t(f, 'publishedAt') || t(f, 'createdAt'), updatedAt: t(f, 'updatedAt'), category: s(f, 'category') })
/** The article list is shared by every blog page (index, categories, the "related" box of each article), so it is kept at the edge for 10 minutes:
 *  an article page costs about one Firestore read instead of up to 60, and a crawler visiting hundreds of articles costs almost nothing. */
const POSTS_TTL_SECONDS = 600
export async function listPosts(env: PagesEnv, limit = 100): Promise<PostCard[]> {
  const load = async (): Promise<PostCard[]> => (await query(env, [published], limit)).map(card).filter((p) => p.slug).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  const store = typeof caches === 'undefined' ? undefined : (caches as unknown as { default?: Cache }).default
  if (!store) return load()
  const key = new Request(`https://cache.internal/helpnear/posts/${limit}`)
  try { const hit = await store.match(key); if (hit) return (await hit.json()) as PostCard[] } catch { /* a cache problem must never break the page */ }
  const posts = await load()
  try { await store.put(key, new Response(JSON.stringify(posts), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${POSTS_TTL_SECONDS}` } })) } catch { /* same */ }
  return posts
}
export async function getPost(env: PagesEnv, slug: string): Promise<Post | null> {
  const [f] = await query(env, [published, { field: { fieldPath: 'slug' }, op: 'EQUAL', value: { stringValue: slug } }], 1)
  if (!f) return null
  return { ...card(f), description: s(f, 'description'), seoTitle: s(f, 'seoTitle'), body: s(f, 'body'), imageCredit: s(f, 'imageCredit'), imageCreditUrl: s(f, 'imageCreditUrl'), videoUrl: s(f, 'videoUrl'), keyword: s(f, 'keyword'), reviewedBy: s(f, 'reviewedBy'), reviewedAt: t(f, 'reviewedAt'), autoChecked: f?.autoChecked?.booleanValue === true }
}

const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '')
/** The picture as a full address (the site's own pictures are stored as /img/x.jpg); empty when it is not an allowed picture. Search results and social cards need the full address. */
const absImage = (u: string, origin: string): string => (!isAllowedImageUrl(u) ? '' : u.startsWith('/') ? `${origin}${u}` : u)
const imgTag = (p: { imageUrl: string; imageAlt: string }, cls = '') => (isAllowedImageUrl(p.imageUrl) ? `<img class="${cls}" src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.imageAlt)}" loading="lazy" width="800" height="533">` : '')

const POPULAR_CITIES = CITIES.slice(0, 8)
const cityList = () => `<ul class="cities">${POPULAR_CITIES.map((c) => `<li><a href="/locations/${c.slug}/">${escapeHtml(c.name)}, ${c.state}</a></li>`).join('')}</ul>`
const serviceName = (id: string) => id.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
const catLink = (id: string) => { const c = categoryOf(id); return c ? `<a href="/blog/category/${c.id}">${escapeHtml(c.name)}</a>` : '' }
export function renderIndex(posts: PostCard[], brand: string, category: string | undefined, origin: string): { title: string; description: string; body: string; jsonld: unknown } {
  const cat = categoryOf(category)
  const shown = cat ? posts.filter((p) => p.category === cat.id) : posts
  const counts = new Map<string, number>()
  posts.forEach((p) => counts.set(p.category, (counts.get(p.category) ?? 0) + 1))
  const chips = `<nav class="chips" aria-label="Filter articles by category"><a href="/blog"${cat ? '' : ' aria-current="page"'}>All</a>${BLOG_CATEGORIES.filter((c) => counts.get(c.id) || c.id === cat?.id).map((c) => `<a href="/blog/category/${c.id}"${c.id === cat?.id ? ' aria-current="page"' : ''}>${escapeHtml(c.name)}</a>`).join('')}</nav>`
  const items = shown.map((p) => `<article class="pc"><a href="/blog/${escapeHtml(p.slug)}">${imgTag(p, 'pc-i')}<h2>${escapeHtml(p.title)}</h2></a><p>${escapeHtml(p.excerpt)}</p><p class="meta">${categoryOf(p.category)?.name ? `${escapeHtml(categoryOf(p.category)!.name)} · ` : ''}${fmtDate(p.publishedAt)}</p></article>`).join('\n')
  const heading = cat ? `${cat.name} guides` : `The ${brand} blog`
  const path = cat ? `/blog/category/${cat.id}` : '/blog'
  return {
    title: cat ? `${cat.name} guides and tips | ${brand} Blog` : `Home service guides and tips | ${brand} Blog`,
    description: cat
      ? `Plain-English ${cat.name.toLowerCase()} guides from ${brand}: what the job involves, what changes the price and how to get it done well.`
      : `Plain-English guides for clients and local workers: what a job involves, what changes the price, and how to get it done well. From ${brand}.`,
    body: `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / ${cat ? `<a href="/blog">Blog</a> / ${escapeHtml(cat.name)}` : 'Blog'}</nav><h1>${escapeHtml(heading)}</h1><p>Straight answers about home and yard jobs, for the clients who need them done and the workers who do them.</p>${chips}<div class="pcs">${items || '<p>The first guides are on their way.</p>'}</div><section><h2>Popular cities</h2>${cityList()}</section><p><a class="cta" href="/signup?role=worker">Join as a worker</a> <a class="cta y" href="/signup">Post a job</a></p>`,
    jsonld: { '@context': 'https://schema.org', '@graph': [
      { '@type': 'CollectionPage', name: heading, url: `${origin}${path}` },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` }, { '@type': 'ListItem', position: 2, name: 'Blog', item: `${origin}/blog` }, ...(cat ? [{ '@type': 'ListItem', position: 3, name: cat.name, item: `${origin}${path}` }] : [])] },
    ] },
  }
}
export const POLICY_PATH = '/blog/editorial-policy'
/** Who stands behind the article. The reviewer is only named when one was recorded at publishing time: no invented authors. */
function byline(p: Post, editorTitle: string): string {
  const who = p.reviewedBy ? `Reviewed and edited by <strong>${escapeHtml(p.reviewedBy)}</strong>${editorTitle ? `, ${escapeHtml(editorTitle)}` : ''} · ` : p.autoChecked ? 'Drafted with AI tools and published after automatic quality checks · ' : ''
  return `<p class="meta byline">${who}<a href="${POLICY_PATH}">How we write and review articles</a></p>`
}
/** The page that explains, honestly, how articles are made. Google asks sites to give readers this context (who made it, how, why). */
export function renderPolicy(brand: string, origin: string, contactEmail = ''): { title: string; description: string; body: string; jsonld: unknown } {
  const b = escapeHtml(brand)
  return {
    title: `How ${brand} writes and reviews articles`,
    description: `How articles on the ${brand} blog are researched, drafted, reviewed and corrected, including how we use AI tools and what we will not publish.`,
    body: `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/blog">Blog</a> / Editorial policy</nav><h1>How ${b} writes and reviews articles</h1>
<p>The ${b} blog explains home and yard jobs in plain English: what a job involves, what changes the price and what to ask before you hire someone. This page says how those articles are made.</p>
<h2>Why we publish them</h2><p>To help people decide and prepare. Every article is written for the reader first. We do not publish pages only to rank for a search phrase.</p>
<h2>How an article is made</h2><ol><li>We pick a question real people have about a home or yard job.</li><li>A first draft is prepared with AI writing tools. We tell you this openly.</li><li>Every draft goes through automatic quality checks: minimum length, a clear structure, no invented prices, no claims of personal experience, no stock filler phrases and no near-copy of another article. A draft that fails any check is not published by itself.</li><li>An article that passes can be published automatically. It says so in its byline ("Drafted with AI tools and published after automatic quality checks"). Articles that a person has read, fact-checked and edited show the reviewer's name instead.</li><li>We correct confirmed errors and show an "Updated" date when an article changes.</li></ol>
<h2>What we will not do</h2><ul><li>Invent statistics, prices, studies, quotes or customer stories.</li><li>Claim that ${b} checks, insures or guarantees any worker. Clients choose and pay workers directly.</li><li>Present an example as a real event. Examples are labeled as examples.</li></ul>
<h2>Prices and advice</h2><p>Prices vary by area and by job. Articles explain what moves a price, not what your job will cost. Some trades, such as electrical, plumbing and HVAC, may need a license in your state. Check it before you hire. Articles are general information, not legal, financial or professional advice.</p>
<h2>Photos</h2><p>Photos are free stock images with an open license, credited to the photographer where the license asks for it, or pictures taken for this site.</p>
<h2>Corrections and updates</h2><p>${/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(contactEmail) ? `If you find a mistake, write to <a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a>. ` : 'If you find a mistake, please tell us. '}We fix confirmed errors and show an "Updated" date when an article changes.</p>
<p><a href="/blog">Back to the blog</a></p>`,
    jsonld: { '@context': 'https://schema.org', '@graph': [
      { '@type': 'AboutPage', name: `How ${brand} writes and reviews articles`, url: `${origin}${POLICY_PATH}`, inLanguage: 'en-US' },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` }, { '@type': 'ListItem', position: 2, name: 'Blog', item: `${origin}/blog` }, { '@type': 'ListItem', position: 3, name: 'Editorial policy', item: `${origin}${POLICY_PATH}` }] },
    ] },
  }
}
/** Related articles: the same category first, then the newest of the rest. */
function relatedPosts(p: Post, others: PostCard[]): PostCard[] {
  const rest = others.filter((o) => o.slug !== p.slug)
  const same = p.category ? rest.filter((o) => o.category === p.category) : []
  return [...same, ...rest.filter((o) => !same.includes(o))].slice(0, 3)
}
/** The service page the article's calls to action point to: the first service it already links to, else the category's own, else the hub. */
function ctaService(p: Post): string {
  const first = /\]\(\/services\/([a-z0-9-]+)\/?\)/.exec(p.body)?.[1]
  return first ?? categoryOf(p.category)?.service ?? ''
}
export function renderPost(p: Post, others: PostCard[], brand: string, origin: string, editorTitle = ''): { title: string; description: string; body: string; jsonld: unknown; ogImage: string } {
  const url = `${origin}/blog/${p.slug}`
  const cat = categoryOf(p.category)
  const svc = ctaService(p)
  const svcHref = svc ? `/services/${svc}/` : '/services/'
  const svcLabel = svc ? `${serviceName(svc)} on ${brand}` : `All services on ${brand}`
  const video = youtubeId(p.videoUrl) ? videoEmbed(youtubeId(p.videoUrl)!) : ''
  const minutes = Math.max(1, Math.round(wordCount(p.body) / 220))
  const related = relatedPosts(p, others).map((o) => `<li><a href="/blog/${escapeHtml(o.slug)}">${escapeHtml(o.title)}</a></li>`).join('')
  const credit = p.imageCredit ? `<figcaption>${p.imageCreditUrl.startsWith('https://') ? `<a href="${escapeHtml(p.imageCreditUrl)}" rel="noopener nofollow" target="_blank">${escapeHtml(p.imageCredit)}</a>` : escapeHtml(p.imageCredit)}</figcaption>` : ''
  const hero = imgTag(p, 'hero')
  const toc = extractToc(p.body)
  const tocHtml = toc.length >= 3 ? `<nav class="toc" aria-label="Table of contents"><p class="toc-t">In this article</p><ol>${toc.map((h) => `<li><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`).join('')}</ol></nav>` : ''
  const midCta = `<aside class="cta-inline" aria-label="Get help"><p><strong>Want someone to handle this?</strong> Post your job free and local workers send you prices. See <a href="${svcHref}">${escapeHtml(svcLabel)}</a>.</p><a class="cta sm y" href="/signup">Post a job</a></aside>`
  let host = origin
  try { host = new URL(origin).host } catch { /* keep the raw value */ }
  let html = renderMarkdown(fillSiteTokens(p.body, origin, brand))
  const h2s = [...html.matchAll(/<h2[ >]/g)]
  if (h2s.length >= 3) { const at = h2s[2].index!; html = `${html.slice(0, at)}${midCta}\n${html.slice(at)}` }
  const published = p.publishedAt.slice(0, 10), updated = (p.updatedAt || '').slice(0, 10)
  const showUpdated = updated && updated > published
  const faq = extractFaq(p.body)
  const crumbItems = [['Home', `${origin}/`], ['Blog', `${origin}/blog`], ...(cat ? [[cat.name, `${origin}/blog/category/${cat.id}`]] : []), [p.title, url]]
  return {
    title: p.seoTitle || p.title,
    description: p.description || p.excerpt,
    ogImage: absImage(p.imageUrl, origin),
    body: `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/blog">Blog</a>${cat ? ` / ${catLink(cat.id)}` : ''}</nav><article class="post"><h1>${escapeHtml(p.title)}</h1><p class="meta">${cat ? `${catLink(cat.id)} · ` : ''}Published ${fmtDate(p.publishedAt)}${showUpdated ? ` · Updated ${fmtDate(p.updatedAt ?? '')}` : ''} · ${minutes} min read</p>${byline(p, editorTitle)}<p class="site-link top">${escapeHtml(brand)}: <a href="${escapeHtml(origin)}/">${escapeHtml(host)}</a></p>${hero ? `<figure>${hero}${credit}</figure>` : ''}${video}${tocHtml}${html}<aside class="cta-box"><h2>Ready to get it done?</h2><p>Post your home job for free and local workers near you send a price, with no platform fee and direct payment to the worker. Or join as a worker and find home service jobs near you.</p><p><a class="cta y" href="/signup?role=worker">Join as a worker</a> <a class="cta" href="/signup">Post a job</a> <a class="cta" href="${svcHref}">${escapeHtml(svcLabel)}</a></p><p class="site-link">${escapeHtml(brand)}: <a href="${escapeHtml(origin)}/">${escapeHtml(host)}</a></p></aside></article>${related ? `<section><h2>Related articles</h2><ul>${related}</ul></section>` : ''}<section><h2>Popular cities</h2><p>See what homes in these cities need through the year.</p>${cityList()}</section>${/^@calc$/m.test(p.body) ? '<script src="/blog-calc.js" defer></script>' : ''}`,
    jsonld: {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Article', headline: p.title, description: p.description || p.excerpt, image: absImage(p.imageUrl, origin) ? [absImage(p.imageUrl, origin)] : undefined, datePublished: p.publishedAt, dateModified: p.updatedAt || p.publishedAt, mainEntityOfPage: url, articleSection: cat?.name, inLanguage: 'en-US', wordCount: wordCount(p.body), author: { '@type': 'Organization', name: brand, url: origin }, ...(p.reviewedBy ? { editor: { '@type': 'Person', name: p.reviewedBy, ...(editorTitle ? { jobTitle: editorTitle } : {}) } } : {}), publishingPrinciples: `${origin}${POLICY_PATH}`, publisher: { '@type': 'Organization', name: brand, url: origin } },
        { '@type': 'BreadcrumbList', itemListElement: crumbItems.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) },
        ...(faq.length ? [{ '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : []),
      ],
    },
  }
}

const KEEP = ['content-security-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy']
/** Fills the static page template (written by the build) and returns it with the site's security headers. */
export async function shellResponse(env: PagesEnv, origin: string, page: { title: string; description: string; body: string; jsonld: unknown; path: string; ogImage?: string; status?: number; robots?: string }): Promise<Response> {
  const shell = await env.ASSETS.fetch(new Request(`${origin}/_blog-shell.tpl`))
  if (!shell.ok) return new Response('Blog template missing: run a full build.', { status: 500 })
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': page.status && page.status !== 200 ? 'no-store' : 'public, max-age=300, s-maxage=300' })
  KEEP.forEach((k) => { const v = shell.headers.get(k); if (v) headers.set(k, v) })
  let html = (await shell.text())
    .replace('"%%JSONLD%%"', () => JSON.stringify(page.jsonld).replace(/</g, '\\u003c'))
    .replace(/%%TITLE%%/g, () => escapeHtml(page.title))
    .replace(/%%DESC%%/g, () => escapeHtml(page.description))
    .replace(/%%PATH%%/g, () => page.path)
    .replace('%%BODY%%', () => page.body)
  if (page.ogImage) html = html.replace(/(<meta property="og:image" content=")[^"]*(")/, (_m, a: string, b: string) => `${a}${escapeHtml(page.ogImage!)}${b}`)
  if (page.robots) html = html.replace(/<meta name="robots" content="[^"]*">/, `<meta name="robots" content="${page.robots}">`)
  return new Response(html, { status: page.status ?? 200, headers })
}
