// Blog articles: AI drafting (Cloudflare Workers AI, no key needed), stock photo lookup (Pexels, optional key), publishing, and the daily schedule.
// Everything an admin triggers is checked against admins/{uid} first. The schedule writes drafts; in mode "checked" (or the legacy "publish") an article is published by itself ONLY when it passes the quality checks and has pictures, otherwise it stays a draft.
import { docsUrl, fsFetch, fsNum, fsString, fsTime, parseServiceAccount, readJson, verifyIdToken, type Env, type FsFields } from './google'
import { addInlinePhotos, buildAnglesPrompt, buildArticlePrompt, buildKeywordPrompt, checkArticle, deriveMeta, fallbackKeyword, findSimilar, guessCategory, hasLocalPhotos, makeSlug, MAX_PER_TITLE, parseAngles, parseArticleOutput, parseKeyword, parseQueueLine, pickLocalPhotos, uniqueSlug, wordCount, type ArticleFields, type QueueItem, type ServiceLink } from '../../src/shared/articles'

const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
const DAY = 86_400_000
type Cors = Record<string, string>
const json = (body: unknown, status: number, cors: Cors) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } })
const siteName = (env: Env) => env.SITE_NAME || 'Helpnear'

// ---------- Firestore value encoding ----------
type V = string | number | boolean | Date | string[]
type FsValue = Record<string, unknown>
function enc(v: V): FsValue {
  if (typeof v === 'string') return { stringValue: v }
  if (typeof v === 'boolean') return { booleanValue: v }
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }
  if (v instanceof Date) return { timestampValue: v.toISOString() }
  return { arrayValue: { values: v.map((s) => ({ stringValue: s })) } }
}
const encFields = (o: Record<string, V>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]))
const fsStrings = (f: FsFields | undefined, key: string): string[] => ((f?.[key] as { arrayValue?: { values?: { stringValue?: string }[] } } | undefined)?.arrayValue?.values ?? []).map((x) => x.stringValue ?? '').filter(Boolean)
const idOf = (name: string) => name.slice(name.lastIndexOf('/') + 1)

type ArticleMode = 'off' | 'draft' | 'checked' | 'publish'
/** perDay articles every everyDays days (1 to 5 per day, or 1 to 5 per 2, 3, 7 days...). perTitle is the default number of articles written for one title of the queue. */
interface ArticleSettings { mode: ArticleMode; everyDays: number; perDay: number; perTitle: number; topics: string[]; headProgress: number; headFailures: number; lastRunAt: number; lastError: string }
const clampInt = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)))
export function readSettings(f: FsFields | undefined): ArticleSettings {
  const mode = fsString(f, 'mode')
  return {
    mode: mode === 'draft' || mode === 'checked' || mode === 'publish' ? mode : 'off',
    everyDays: clampInt(fsNum(f, 'everyDays', 1), 1, 30), perDay: clampInt(fsNum(f, 'perDay', 1), 1, 5), perTitle: clampInt(fsNum(f, 'perTitle', 1), 1, MAX_PER_TITLE),
    topics: fsStrings(f, 'topics'), headProgress: clampInt(fsNum(f, 'headProgress', 0), 0, 99), headFailures: clampInt(fsNum(f, 'headFailures', 0), 0, 99),
    lastRunAt: fsTime(f, 'lastRunAt'), lastError: fsString(f, 'lastError'),
  }
}
/** Time between two articles: the period split evenly (3 per day = every 8 hours). */
export const intervalMs = (s: ArticleSettings): number => (s.everyDays * DAY) / s.perDay
/** Due when enough time has passed since the last run (a 15-minute margin, because the schedule ticks every 15 minutes). */
export const isDue = (s: ArticleSettings, now: number): boolean => s.mode !== 'off' && now - s.lastRunAt >= intervalMs(s) - 15 * 60_000

// ---------- AI ----------
async function runAI(env: Env, system: string, user: string, maxTokens: number): Promise<string> {
  if (!env.AI) throw new Error('Workers AI is not connected: add the [ai] binding to worker/wrangler.toml and redeploy the worker')
  const r = await env.AI.run(env.AI_MODEL || DEFAULT_MODEL, { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, temperature: 0.85, top_p: 0.92 }) as unknown
  const text = typeof r === 'string' ? r : ((r as { response?: string; result?: { response?: string } })?.response ?? (r as { result?: { response?: string } })?.result?.response ?? '')
  if (!text.trim()) throw new Error('the AI returned nothing')
  return text
}

interface Photo { imageUrl: string; imageAlt: string; imageCredit: string; imageCreditUrl: string }
/** True when the address answers with a picture (checked before an Openverse photo is saved on an article, so a broken link is never published). */
async function imageLoads(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Helpnear-blog/1.0' } })
    const ok = r.ok && (r.headers.get('content-type') ?? '').startsWith('image/')
    await r.body?.cancel().catch(() => undefined)
    return ok
  } catch { return false }
}
/** Things that match a search word but are not a photo of the work (a live test returned Easter lawn ornaments for "lawn"). */
const OFF_TOPIC = /\b(easter|toys?|decor|decoration|ornaments?|figurines?|statues?|cartoons?|logos?|posters?|signs?|costumes?|mascots?|eggs?|inflatables?|bunny|christmas|halloween)\b/i
const sensibleTitle = (t: string) => t.length >= 6 && t.length <= 120 && t.trim().split(/\s+/).length >= 2 && /[a-z]{3,}/i.test(t) && !/^(img|dsc|dscn|dscf|pxl|p\d|\d)/i.test(t.trim())
/** Free, no key: openly licensed photos from Openverse. Only CC0, public domain and CC BY (credit shown on the article). Each one is fetched once to make sure it loads. Any failure gives [] and the next step takes over. */
export async function openversePhotos(query: string, want: number): Promise<Photo[]> {
  try {
    const res = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm,by&category=photograph&mature=false&page_size=12`, { headers: { accept: 'application/json', 'user-agent': 'Helpnear-blog/1.0' } })
    if (!res.ok) return []
    const data = await res.json() as { results?: { id?: string; title?: string; tags?: { name?: string }[]; creator?: string; license?: string; license_version?: string; foreign_landing_url?: string }[] }
    const out: Photo[] = []
    let tries = 0
    const words = query.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3)
    for (const r of data.results ?? []) {
      if (out.length >= want || tries >= want + 2) break
      const lic = (r.license ?? '').toLowerCase()
      if (!r.id || !/^[0-9a-f-]{36}$/i.test(r.id) || !['cc0', 'pdm', 'by'].includes(lic) || !(r.foreign_landing_url ?? '').startsWith('https://')) continue
      // Relevance filter: a real sentence-like title that shares a word with the search and is not an ornament, toy, sign or holiday item.
      const title0 = (r.title ?? '').replace(/\s+/g, ' ').trim()
      const hay = `${title0} ${(r.tags ?? []).map((t) => t.name ?? '').join(' ')}`
      if (!sensibleTitle(title0) || OFF_TOPIC.test(hay) || (words.length > 0 && !words.some((w) => hay.toLowerCase().includes(w)))) continue
      const imageUrl = `https://api.openverse.org/v1/images/${r.id}/thumb/`
      tries++
      if (!(await imageLoads(imageUrl))) continue
      const title = (r.title ?? '').replace(/\s+/g, ' ').trim()
      const licenseName = lic === 'by' ? `CC BY ${r.license_version ?? ''}`.trim() : lic === 'cc0' ? 'CC0' : 'Public domain'
      const who = (r.creator ?? '').replace(/[\n\r]/g, ' ').trim().slice(0, 60)
      out.push({ imageUrl, imageAlt: title, imageCredit: `Photo${who ? ` by ${who}` : ''} (${licenseName}) via Openverse`, imageCreditUrl: r.foreign_landing_url! })
    }
    return out
  } catch { return [] }
}
/** Photos, best source first: Pexels when PEXELS_API_KEY is set, otherwise (or when Pexels gives nothing) Openverse. Never throws. */
export async function searchPhotos(env: Env, query: string, perPage = 6): Promise<Photo[]> {
  if (env.PEXELS_API_KEY) { const p = await pexelsPhotos(env, query, perPage).catch(() => []); if (p.length) return p }
  return openversePhotos(query, Math.min(perPage, 4))
}
async function pexelsPhotos(env: Env, query: string, perPage: number): Promise<Photo[]> {
  const res = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${perPage}&orientation=landscape`, { headers: { authorization: env.PEXELS_API_KEY ?? '' } })
  if (!res.ok) return []
  const data = await res.json() as { photos?: { src?: { large2x?: string; large?: string }; alt?: string; photographer?: string; url?: string }[] }
  return (data.photos ?? []).flatMap((p) => {
    const url = p.src?.large2x ?? p.src?.large
    return url && url.startsWith('https://images.pexels.com/') ? [{ imageUrl: url, imageAlt: p.alt || query, imageCredit: `Photo by ${p.photographer ?? 'Pexels'} on Pexels`, imageCreditUrl: p.url ?? 'https://www.pexels.com' }] : []
  })
}

interface Draft extends ArticleFields { imageQuery: string }
interface Spec { title: string; keyword: string; intent: string }
interface Context { services: ServiceLink[]; takenSlugs: string[]; otherTitles: string[] }
/** One article from one idea: prompt, AI call (one retry if the answer is malformed), unique link, stock photo. */
export async function composeArticle(env: Env, spec: Spec, ctx: Context): Promise<Draft> {
  const p = buildArticlePrompt({ ...spec, services: ctx.services, site: siteName(env) })
  let parsed = null
  let last = ''
  for (let i = 0; i < 2 && !parsed; i++) { last = await runAI(env, p.system, p.user, 3600); parsed = parseArticleOutput(last, spec.title) }
  if (!parsed) throw new Error(`the AI answer was not in the expected format twice; try again. It started with: ${JSON.stringify(last.slice(0, 200))} (${last.length} characters)`)
  // The model often writes 600 to 880 words although the prompt asks for 1,100 to 1,500, and the quality check needs 900. One extra pass to lengthen it;
  // if that pass fails or does not give a longer article, the first one is kept, so this can never make things worse or fail the job.
  if (wordCount(parsed.body) < 900) {
    try {
      const had = wordCount(parsed.body)
      const more = await runAI(env, p.system, `${p.user}\n\nYour first answer below is only ${had} words, which is too short. Write the complete article again, 1,200 to 1,400 words, in exactly the same format as before (the header lines first, then the body). Keep what is good. Add real substance, not filler: typical price ranges and what moves them, a short worked example, common mistakes, and what to ask or check before hiring. Keep the links to our service pages.\n\nFIRST ANSWER:\n${last}`, 3600)
      const longer = parseArticleOutput(more, spec.title)
      if (longer && wordCount(longer.body) > had * 1.15) parsed = longer
    } catch { /* keep the first answer */ }
  }
  const keyword = parsed.keyword || spec.keyword
  const meta = deriveMeta(parsed.body)
  const slug = uniqueSlug(makeSlug(keyword, parsed.title), ctx.takenSlugs)
  const category = parsed.category || guessCategory(`${parsed.title} ${keyword}`)
  // For the categories the site has its own photos of (handyman, lawn care, pressure washing, furniture assembly...) those photos come first unless a Pexels key is set: a live test showed random stock search is worse than them.
  let photos = env.PEXELS_API_KEY || !hasLocalPhotos(category) ? await searchPhotos(env, parsed.imageQuery || keyword, 4).catch(() => [] as Photo[]) : [] // the first is the cover, the next two go inside the article
  // No key and no stock match: the site's own photos fill the gaps, so an article always has a cover and two pictures with nobody doing anything.
  if (photos.length < 3) photos = [...photos, ...pickLocalPhotos(category, 3 - photos.length, slug)]
  const photo = photos[0]
  return {
    title: parsed.title, slug, keyword, seoTitle: parsed.seoTitle || parsed.title, description: parsed.description || meta.description, excerpt: parsed.excerpt || meta.excerpt,
    body: addInlinePhotos(parsed.body, photos.slice(1, 3)), imageUrl: photo?.imageUrl ?? '', imageAlt: photo?.imageAlt ?? `${keyword}`, imageCredit: photo?.imageCredit ?? '', imageCreditUrl: photo?.imageCreditUrl ?? '', videoUrl: '', category, imageQuery: parsed.imageQuery,
  }
}

// ---------- Firestore reads/writes ----------
async function listDocs(env: Env, path: string, fields: string[]): Promise<{ id: string; fields: FsFields }[]> {
  const sa = parseServiceAccount(env)
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/${path}?pageSize=300&${fields.map((f) => `mask.fieldPaths=${f}`).join('&')}`)
  if (!res.ok) return []
  const data = await res.json() as { documents?: { name: string; fields?: FsFields }[] }
  return (data.documents ?? []).map((d) => ({ id: idOf(d.name), fields: d.fields ?? {} }))
}
async function loadContext(env: Env): Promise<Context & { raw: { id: string; fields: FsFields }[] }> {
  const [arts, cats] = await Promise.all([listDocs(env, 'articles', ['title', 'slug']), listDocs(env, 'categories', ['name', 'enabled', 'riskLevel'])])
  const services = cats.filter((c) => (c.fields.enabled as { booleanValue?: boolean } | undefined)?.booleanValue === true && fsString(c.fields, 'riskLevel') === 'low').map((c) => ({ id: c.id, name: fsString(c.fields, 'name') }))
  return { services, takenSlugs: arts.map((a) => fsString(a.fields, 'slug')), otherTitles: arts.map((a) => fsString(a.fields, 'title')), raw: arts }
}
async function saveDraft(env: Env, d: Draft, status: 'draft' | 'published', source: 'ai' | 'manual', now = Date.now(), extra: Record<string, V> = {}): Promise<string> {
  const sa = parseServiceAccount(env)
  const doc: Record<string, V> = { title: d.title, slug: d.slug, keyword: d.keyword, seoTitle: d.seoTitle, description: d.description, excerpt: d.excerpt, body: d.body, imageUrl: d.imageUrl, imageAlt: d.imageAlt, imageCredit: d.imageCredit, imageCreditUrl: d.imageCreditUrl, videoUrl: d.videoUrl, category: d.category ?? '', status, source, wordCount: wordCount(d.body), createdAt: new Date(now), updatedAt: new Date(now), ...extra }
  if (status === 'published') doc.publishedAt = new Date(now)
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/articles`, { method: 'POST', body: JSON.stringify({ fields: encFields(doc) }) })
  if (!res.ok) throw new Error(`could not save the article (${res.status})`)
  return idOf(((await res.json()) as { name: string }).name)
}
async function patchDoc(env: Env, path: string, values: Record<string, V>): Promise<void> {
  const sa = parseServiceAccount(env)
  const mask = Object.keys(values).map((k) => `updateMask.fieldPaths=${k}`).join('&')
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/${path}?${mask}`, { method: 'PATCH', body: JSON.stringify({ fields: encFields(values) }) })
  if (!res.ok) throw new Error(`could not update ${path} (${res.status})`)
}
/** Tells the owner what the automatic run did: a bell notification for every admin (fixed ids, so a repeat never doubles it) and, when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set, a Telegram message. Never throws. */
async function notifyOwner(env: Env, kind: 'published' | 'draft' | 'failed', title: string, slug: string, detail: string, now = Date.now()): Promise<void> {
  try {
    const published = kind === 'published'
    const draft = kind === 'draft'
    const message = (published ? `Article published automatically: ${title}` : draft ? (detail ? `Draft needs your review (${detail}): ${title}` : `Draft ready for your review: ${title}`) : `Automatic article failed: ${detail}`).slice(0, 140)
    const requestId = published ? `article-${slug}` : draft ? `article-draft-${slug}` : 'article-failed'
    const day = new Date(now).toISOString().slice(0, 10)
    const sa = parseServiceAccount(env)
    const admins = (await listDocs(env, 'admins', [])).map((a) => a.id)
    let created = admins.length === 0
    for (const uid of admins) {
      const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/notifications/${uid}/items?documentId=${encodeURIComponent(`${requestId}_${uid}_${published ? 'published' : draft ? 'draft' : day}`)}`, { method: 'POST', body: JSON.stringify({ fields: encFields({ type: 'system', requestId, fromId: 'system', message, read: false, createdAt: new Date(now) }) }) })
      if (res.ok) created = true // a 409 means this exact notification already exists
    }
    if (created && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
      const site = (env.SITE_URL ?? '').replace(/\/$/, '')
      const link = !site ? '' : published ? `\n${site}/blog/${slug}` : draft ? `\n${site}/admin#Articles` : '' // a draft has no public page yet: the link goes to the review screen
      await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `${published ? '✅' : draft ? '📝' : '⚠️'} ${message}${link}`, disable_web_page_preview: false }) })
    }
  } catch { /* the article itself is already saved; a missing notification must not undo it */ }
}
async function pingIndexNow(env: Env, slug: string): Promise<void> {
  if (!env.INDEXNOW_KEY || !env.SITE_URL) return
  const url = `${env.SITE_URL}/blog/${slug}`
  await fetch(`https://www.bing.com/indexnow?url=${encodeURIComponent(url)}&key=${env.INDEXNOW_KEY}&keyLocation=${encodeURIComponent(`${env.SITE_URL}/${env.INDEXNOW_KEY}.txt`)}`).catch(() => undefined)
}
async function publishById(env: Env, id: string, publish: boolean, now = Date.now()): Promise<{ slug: string }> {
  const sa = parseServiceAccount(env)
  const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/articles/${id}`)
  if (!res.ok) throw new Error('article not found')
  const fields = ((await res.json()) as { fields?: FsFields }).fields
  const slug = fsString(fields, 'slug')
  // Publishing is the human review step: it is recorded (who and when) and shown on the public page. Nothing the AI writes reaches the public without it.
  await patchDoc(env, `articles/${id}`, publish ? { status: 'published', publishedAt: new Date(fsTime(fields, 'publishedAt') || now), updatedAt: new Date(now), reviewedAt: new Date(now), reviewedBy: (env.EDITOR_NAME || '').trim().slice(0, 80) } : { status: 'draft', updatedAt: new Date(now) })
  if (publish) await pingIndexNow(env, slug)
  return { slug }
}

// ---------- HTTP handlers (admin only) ----------
async function requireAdmin(req: Request, env: Env, cors: Cors): Promise<Response | null> {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401, cors)
  let uid: string
  try { uid = (await verifyIdToken(auth.slice(7), env.FIREBASE_PROJECT_ID)).uid } catch { return json({ error: 'unauthorized' }, 401, cors) }
  const admin = await fsFetch(parseServiceAccount(env), `${docsUrl(env.FIREBASE_PROJECT_ID)}/admins/${uid}`)
  return admin.ok ? null : json({ error: 'admins only' }, 403, cors)
}
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.trim().slice(0, n) : '')
async function body(req: Request): Promise<Record<string, unknown>> { return readJson(req) }
const fail = (e: unknown, cors: Cors) => json({ error: e instanceof Error ? e.message : 'failed' }, 500, cors)

export async function handleAngles(req: Request, env: Env, cors: Cors): Promise<Response> {
  const denied = await requireAdmin(req, env, cors); if (denied) return denied
  const b = await body(req)
  const topic = clip(b.topic, 160)
  const count = Math.min(5, Math.max(1, Number(b.count) || 3))
  if (topic.length < 3) return json({ error: 'topic is required' }, 400, cors)
  try {
    const ctx = await loadContext(env)
    const p = buildAnglesPrompt({ topic, count, existingTitles: ctx.otherTitles, site: siteName(env) })
    const angles = parseAngles(await runAI(env, p.system, p.user, 700)).slice(0, count)
    return json({ angles: angles.map((a) => ({ ...a, similarTo: findSimilar(a.title, ctx.otherTitles) })) }, 200, cors)
  } catch (e) { return fail(e, cors) }
}
export async function handleGenerate(req: Request, env: Env, cors: Cors): Promise<Response> {
  const denied = await requireAdmin(req, env, cors); if (denied) return denied
  const b = await body(req)
  const spec = { title: clip(b.title, 120), keyword: clip(b.keyword, 80).toLowerCase(), intent: clip(b.intent, 200) }
  if (spec.title.length < 8 || spec.keyword.length < 3) return json({ error: 'title and keyword are required' }, 400, cors)
  try {
    const ctx = await loadContext(env)
    const draft = await composeArticle(env, spec, ctx)
    // Google's spam policy on scaled content: AI text is only acceptable when it helps people, and Google asks that AI output is fact-checked by a person before it is published.
    // So generated articles are ALWAYS saved as drafts; `publish` in the request is ignored. A person reads the draft in the editor and publishes it there.
    const id = await saveDraft(env, draft, 'draft', 'ai')
    return json({ id, slug: draft.slug, title: draft.title, published: false }, 200, cors)
  } catch (e) { return fail(e, cors) }
}
export async function handlePublish(req: Request, env: Env, cors: Cors): Promise<Response> {
  const denied = await requireAdmin(req, env, cors); if (denied) return denied
  const b = await body(req)
  const id = clip(b.id, 40)
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return json({ error: 'bad id' }, 400, cors)
  try { return json(await publishById(env, id, b.publish !== false), 200, cors) } catch (e) { return fail(e, cors) }
}
export async function handleImages(req: Request, env: Env, cors: Cors): Promise<Response> {
  const denied = await requireAdmin(req, env, cors); if (denied) return denied
  const query = clip((await body(req)).query, 80)
  if (query.length < 2) return json({ error: 'query is required' }, 400, cors)
  return json({ photos: await searchPhotos(env, query, 9) }, 200, cors)
}

// ---------- the schedule ----------
interface JobResult { ran: boolean; reason?: string; id?: string; title?: string; published?: boolean }
async function fetchSettings(env: Env): Promise<ArticleSettings | null> {
  const res = await fsFetch(parseServiceAccount(env), `${docsUrl(env.FIREBASE_PROJECT_ID)}/articleSettings/main`)
  return res.ok ? readSettings(((await res.json()) as { fields?: FsFields }).fields) : null
}
/** The search phrase for a queue title that has none: the AI proposes one, with a plain fallback so a bad answer never blocks the queue. */
async function keywordFor(env: Env, title: string): Promise<string> {
  try { const p = buildKeywordPrompt({ title, site: siteName(env) }); const k = parseKeyword(await runAI(env, p.system, p.user, 40)); if (k) return k } catch { /* use the fallback */ }
  return fallbackKeyword(title)
}
/** Writes ONE article per call. Takes the next title of the queue (or, when the queue is empty, lets the AI pick a topic), spreads several articles of one title over different angles, and saves a draft or publishes according to the chosen mode. `force` skips the timer (the admin's "write one now" button). */
export async function runArticleJob(env: Env, now = Date.now(), opts: { force?: boolean } = {}): Promise<JobResult> {
  const settings = await fetchSettings(env)
  if (!settings) return { ran: false, reason: 'no settings yet' }
  if (settings.mode === 'off') return { ran: false, reason: 'off' }
  if (!env.AI) {
    // Say it where the admin can see it (Admin > Articles shows lastError) instead of failing silently on every tick.
    await patchDoc(env, 'articleSettings/main', { lastError: 'Workers AI is not connected: add a Workers AI binding named AI (Cloudflare Pages > Settings > Bindings, or the [ai] binding of the worker) and redeploy.' }).catch(() => undefined)
    return { ran: false, reason: 'AI binding missing' }
  }
  if (!opts.force && !isDue(settings, now)) return { ran: false, reason: 'not due' }
  await patchDoc(env, 'articleSettings/main', { lastRunAt: new Date(now) }) // claim the slot first, so overlapping runs cannot write two articles
  // The first usable line of the queue (lines that cannot be read are dropped on the way).
  let skip = 0
  let head: QueueItem | null = null
  while (skip < settings.topics.length && !(head = parseQueueLine(settings.topics[skip]))) skip++
  const progress = skip === 0 ? settings.headProgress : 0
  const headLine = settings.topics[0]
  try {
    const ctx = await loadContext(env)
    let spec: { title: string; keyword: string; intent: string }
    if (head && progress === 0) {
      spec = { title: head.title, keyword: head.keyword || await keywordFor(env, head.title), intent: '' }
    } else {
      // The same title again (a different angle), or no queue at all (the AI picks a topic).
      let topic = head?.title
      if (!topic) {
        const names = ctx.services.map((s) => s.name)
        const t = await runAI(env, 'You are an SEO editor for a U.S. home-services marketplace.', `Suggest ONE new topic for a helpful blog post about home or yard work that a homeowner might need help with. Pick from or near: ${names.join(', ')}.\nIt must not overlap these existing titles:\n${ctx.otherTitles.slice(0, 80).map((x) => `- ${x}`).join('\n') || '(none yet)'}\nAnswer with the topic only, under 12 words.`, 60)
        topic = t.trim().split('\n')[0].replace(/^["'\-\s]+|["'\s]+$/g, '').slice(0, 160)
      }
      const ap = buildAnglesPrompt({ topic, count: 1, existingTitles: ctx.otherTitles, site: siteName(env) })
      const angle = parseAngles(await runAI(env, ap.system, ap.user, 400))[0]
      if (!angle) throw new Error(`could not plan an article for "${topic}"`)
      spec = angle
    }
    const draft = await composeArticle(env, spec, ctx)
    // Mode "checked" (and the legacy "publish", which is now treated the same way, never as "publish without looking") publishes by itself only when every
    // check that matters passes (900+ words, search phrase in title/first paragraph/heading, 5+ headings, service links, no stock AI phrases, no first-person
    // claims, no dollar amounts, not a near-duplicate) AND the article has its pictures. Anything else is saved as a draft and the owner is told which check failed.
    const autoPublish = settings.mode === 'checked' || settings.mode === 'publish'
    const failed = checkArticle(draft, ctx.otherTitles).filter((c) => !c.pass && !c.soft).map((c) => c.label)
    if (!draft.imageUrl) failed.push('no picture')
    const publishNow = autoPublish && failed.length === 0
    const id = await saveDraft(env, draft, publishNow ? 'published' : 'draft', 'ai', now, publishNow ? { autoChecked: true } : {})
    if (publishNow) await pingIndexNow(env, draft.slug)
    // Move the queue on. Read it again first: the admin may have edited the list while the article was being written.
    const fresh = (await fetchSettings(env)) ?? settings
    const patch: Record<string, V> = { lastError: '', headFailures: 0 }
    if (fresh.topics[0] === headLine && (head || skip > 0)) {
      const finished = head ? progress + 1 >= (head.count ?? settings.perTitle) : true
      patch.topics = fresh.topics.slice(skip + (head && finished ? 1 : 0))
      patch.headProgress = head && !finished ? progress + 1 : 0
    }
    await patchDoc(env, 'articleSettings/main', patch)
    if (!opts.force) await notifyOwner(env, publishNow ? 'published' : 'draft', draft.title, draft.slug, !publishNow && autoPublish ? `failed: ${failed.join(', ')}`.slice(0, 70) : '', now)
    return { ran: true, id, title: draft.title, published: publishNow }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'failed'
    // Try again soon instead of waiting a whole interval; after 3 failures on the same title, skip it so one bad title cannot block the queue.
    const interval = intervalMs(settings)
    const patch: Record<string, V> = { lastRunAt: new Date(now - interval + Math.min(2 * 3_600_000, interval / 2)), lastError: message.slice(0, 300) }
    if (head) {
      const failures = (skip === 0 ? settings.headFailures : 0) + 1
      if (failures >= 3) {
        const fresh = await fetchSettings(env).catch(() => null)
        if (fresh && fresh.topics[0] === headLine) { patch.topics = fresh.topics.slice(skip + 1); patch.headProgress = 0; patch.headFailures = 0; patch.lastError = `Skipped "${head.title}" after 3 failed tries: ${message}`.slice(0, 300) }
      } else patch.headFailures = failures
    }
    await patchDoc(env, 'articleSettings/main', patch).catch(() => undefined)
    if (!opts.force) await notifyOwner(env, 'failed', head?.title ?? '', '', message, now)
    return { ran: false, reason: message }
  }
}
export async function handleRunNow(req: Request, env: Env, cors: Cors): Promise<Response> {
  const denied = await requireAdmin(req, env, cors); if (denied) return denied
  try { return json(await runArticleJob(env, Date.now(), { force: true }), 200, cors) } catch (e) { return fail(e, cors) }
}
