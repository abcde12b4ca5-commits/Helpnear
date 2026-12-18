/* eslint-disable @typescript-eslint/no-explicit-any */
// End to end, with fake Firebase and fake AI: what GitHub Actions triggers every hour (POST /api/articles/cron)
// must write and PUBLISH the next article from the admin's title list, 3 per day = one every 8 hours, and never twice in a row.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resetAccessTokenCache } from '../worker/src/google'
import { onRequestPost } from '../functions/api/articles/[action]'

let pem = ''
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))))}\n-----END PRIVATE KEY-----`
})
afterEach(() => { aiBroken = false; shortBody = false; vi.unstubAllGlobals(); vi.useRealTimers(); resetAccessTokenCache() })

const sv = (v: string) => ({ stringValue: v })
const D = 'https://firestore.googleapis.com/v1/projects/helpnear-48ff5/databases/(default)/documents'
const filler = 'The dishwasher hums and a Saturday plan falls apart, and everyone has been there before. '.repeat(14)
const body = `Planning house cleaning cost? Here is the short version. ${filler}\n\n## How to compare house cleaning cost\n\n${filler} See [home cleaning](/services/cleaning/) and [lawn care](/services/lawn-care/).\n\n${[2, 3, 4, 5, 6].map((n) => `## Heading ${n} about the job\n\n${filler}\n`).join('\n')}`

function world(settings: Record<string, any>) {
  const w = { settings, saved: [] as any[], pings: [] as string[], notes: [] as any[], telegram: [] as any[], failAI: false }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const m = init?.method ?? 'GET'
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
    if (url.includes('bing.com/indexnow')) { w.pings.push(url); return new Response('ok') }
    if (url.includes('api.telegram.org')) { w.telegram.push(JSON.parse(String(init!.body))); return Response.json({ ok: true }) }
    if (url.startsWith(`${D}/admins?`)) return Response.json({ documents: [{ name: `${D}/admins/ADMIN1` }] })
    if (url.startsWith(`${D}/notifications/ADMIN1/items?documentId=`)) {
      const id = decodeURIComponent(url.split('documentId=')[1])
      if (w.notes.some((n) => n.id === id)) return new Response('{}', { status: 409 }) // Firestore: already exists
      w.notes.push({ id, ...JSON.parse(String(init!.body)).fields }); return Response.json({})
    }
    if (url.startsWith(`${D}/articleSettings/main`)) {
      if (m === 'PATCH') { Object.assign(w.settings, JSON.parse(String(init!.body)).fields); return Response.json({}) }
      return Response.json({ name: 'x', fields: w.settings })
    }
    if (url.startsWith(`${D}/articles?`)) return Response.json({ documents: w.saved.map((a, i) => ({ name: `${D}/articles/A${i}`, fields: { title: a.title, slug: a.slug } })) })
    if (url.startsWith(`${D}/categories?`)) return Response.json({ documents: [{ name: `${D}/categories/cleaning`, fields: { name: sv('Cleaning'), enabled: { booleanValue: true }, riskLevel: sv('low') } }] })
    if (url === `${D}/articles` && m === 'POST') { w.saved.push(JSON.parse(String(init!.body)).fields); return Response.json({ name: `${D}/articles/NEW${w.saved.length}0000000` }) }
    return new Response('{}', { status: 404 })
  }))
  return w
}
let aiBroken = false
let shortBody = false
const ai = { run: async (_m: string, input: { messages: { content: string }[] }) => {
  const user = input.messages[1].content
  if (aiBroken) return { response: 'garbage' }
  if (user.includes('Answer with exactly one line')) return { response: 'KEYWORD: house cleaning cost' }
  const title = /Title to use or improve slightly: (.+)/.exec(user)?.[1] ?? 'A title'
  return { response: `TITLE: ${title}\nSEO_TITLE: ${title}\nMETA_DESCRIPTION: ${'A plain guide for neighbors. '.repeat(5).slice(0, 140)}\nKEYWORD: house cleaning cost\nEXCERPT: Short.\nIMAGE_QUERY: cleaning\n---\n${shortBody ? body.slice(0, 2200) : body}` }
} }
const env = { AI: ai, FIREBASE_SA_JSON: '', CRON_SECRET: 's3cret-value', INDEXNOW_KEY: 'k', SITE_URL: 'https://helpnear.pages.dev' }
const cron = (e = env, secret = 's3cret-value') => onRequestPost({ request: new Request('https://helpnear.pages.dev/api/articles/cron', { method: 'POST', headers: { 'x-cron-secret': secret } }), env: { ...e, FIREBASE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }) }, params: { action: 'cron' } })
const settings = () => ({ mode: sv('draft'), everyDays: { integerValue: '1' }, perDay: { integerValue: '3' }, perTitle: { integerValue: '1' }, topics: { arrayValue: { values: ['How Much Does House Cleaning Cost in the US? (Complete Price Guide)', 'How Often Should You Mow Your Lawn? (Seasonal Schedule)'].map(sv) } } })

describe('automatic publishing, end to end through POST /api/articles/cron', () => {
  it('saves the first title as a DRAFT (the schedule never publishes), tells nobody at Bing, and removes it from the list', async () => {
    const w = world(settings())
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-11-22T10:00:00Z'))
    const res = await cron()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ran: true })
    expect(w.saved).toHaveLength(1)
    expect(w.saved[0].status.stringValue).toBe('draft')
    expect(w.saved[0].title.stringValue).toContain('House Cleaning Cost')
    expect(w.saved[0].publishedAt).toBeUndefined()
    expect(w.pings).toHaveLength(0)
    expect(w.settings.topics.arrayValue.values.map((v: any) => v.stringValue)).toEqual(['How Often Should You Mow Your Lawn? (Seasonal Schedule)'])
  })
  it('runs every hour but writes only one article per 8 hours (3 a day)', async () => {
    const w = world(settings())
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-11-22T10:00:00Z'))
    await cron()
    for (const h of [11, 12, 17]) { vi.setSystemTime(Date.parse(`2026-11-22T${h}:00:00Z`)); expect(await (await cron()).json()).toMatchObject({ ran: false, reason: 'not due' }) }
    expect(w.saved).toHaveLength(1)
    vi.setSystemTime(Date.parse('2026-11-22T18:07:00Z'))
    expect(await (await cron()).json()).toMatchObject({ ran: true })
    expect(w.saved).toHaveLength(2)
    expect(w.saved.every((a) => a.status.stringValue === 'draft')).toBe(true)
  })
  it('refuses a wrong or missing secret and writes nothing', async () => {
    const w = world(settings())
    expect((await cron(env, 'wrong')).status).toBe(401)
    expect((await cron({ ...env, CRON_SECRET: '' }, '')).status).toBe(401)
    expect(w.saved).toHaveLength(0)
  })
  it('writes nothing while the mode is Off', async () => {
    const w = world({ ...settings(), mode: sv('off') })
    expect(await (await cron()).json()).toMatchObject({ ran: false, reason: 'off' })
    expect(w.saved).toHaveLength(0)
  })

  it('tells the owner about every new draft that waits for review: a bell notification and a Telegram message, and never claims anything was published', async () => {
    const w = world(settings())
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-11-22T10:00:00Z'))
    await cron({ ...env, TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42' } as typeof env)
    expect(w.notes).toHaveLength(1)
    expect(w.notes[0].message.stringValue).toContain('Draft ready for your review: How Much Does House Cleaning Cost')
    expect(w.notes[0].requestId.stringValue).toMatch(/^article-draft-/)
    expect(w.notes[0].read.booleanValue).toBe(false)
    expect(w.telegram).toHaveLength(1)
    expect(w.telegram[0].chat_id).toBe('42')
    expect(w.telegram[0].text).toContain('Draft ready for your review')
    expect(w.telegram[0].text).not.toContain('/blog/') // a draft has no public page yet
    expect(w.settings.lastPublishedSlug).toBeUndefined()
  })
  it('sends no Telegram message when it is not set up, and never fails the run because of a notification', async () => {
    const w = world(settings())
    expect((await cron()).status).toBe(200)
    expect(w.telegram).toHaveLength(0)
    expect(w.notes).toHaveLength(1)
  })
  it('mode "draft" never publishes, whatever the article looks like', async () => {
    const w = world({ ...settings(), mode: sv('draft') })
    await cron()
    expect(w.saved[0].status.stringValue).toBe('draft')
    expect(w.saved[0].autoChecked).toBeUndefined()
    expect(w.pings).toHaveLength(0)
  })
  it('modes "checked" and "publish" (the old name, never unchecked) publish an article that passes every check, with pictures, and tell Bing', async () => {
    for (const mode of ['checked', 'publish']) {
      const w = world({ ...settings(), mode: sv(mode) })
      await cron()
      expect(w.saved[0].status.stringValue).toBe('published')
      expect(w.saved[0].autoChecked.booleanValue).toBe(true)
      expect(w.saved[0].reviewedBy).toBeUndefined() // nobody read it, so nobody is named
      expect(w.saved[0].publishedAt).toBeDefined()
      expect(w.saved[0].imageUrl.stringValue).toMatch(/^\/img\//) // no Pexels key and no network in this test: the site's own photos fill in
      expect(w.pings).toHaveLength(1)
      expect(w.notes[0].message.stringValue).toContain('Article published automatically')
    }
  })
  it('an article that fails a check stays a draft, is not pinged, and the owner is told which check failed', async () => {
    const w = world({ ...settings(), mode: sv('checked') })
    shortBody = true
    await cron()
    expect(w.saved[0].status.stringValue).toBe('draft')
    expect(w.saved[0].publishedAt).toBeUndefined()
    expect(w.pings).toHaveLength(0)
    expect(w.notes[0].message.stringValue).toContain('Draft needs your review (failed: Length of 900 words or more')
  })
  it('warns the owner once a day when the automatic run fails', async () => {
    const w = world(settings())
    aiBroken = true
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-11-22T10:00:00Z'))
    const r = await (await cron({ ...env, TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42' } as typeof env)).json() as { ran: boolean }
    expect(r.ran).toBe(false)
    expect(w.notes).toHaveLength(1)
    expect(w.notes[0].message.stringValue).toContain('Automatic article failed')
    expect(w.notes[0].requestId.stringValue).toBe('article-failed')
    expect(w.telegram).toHaveLength(1)
    // the retry a couple of hours later fails again the same day: no second message
    vi.setSystemTime(Date.parse('2026-11-22T13:00:00Z'))
    await cron({ ...env, TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42' } as typeof env)
    expect(w.notes).toHaveLength(1)
    expect(w.telegram).toHaveLength(1)
  })
})
