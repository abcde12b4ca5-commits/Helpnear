/* eslint-disable @typescript-eslint/no-explicit-any */
// The human-review rule behind Google's guidance on AI content: the AI writer can only save DRAFTS, and publishing (which a person does in the editor) records who reviewed it.
// Run with: npm run test:worker (no emulator needed).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('../worker/src/google', async (orig) => ({ ...(await orig<typeof import('../worker/src/google')>()), verifyIdToken: async () => ({ uid: 'admin1' }) }))
import { resetAccessTokenCache, type Env } from '../worker/src/google'
import { handleGenerate, handlePublish } from '../worker/src/articles'

let pem = ''
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))))}\n-----END PRIVATE KEY-----`
})
afterEach(() => { vi.unstubAllGlobals(); resetAccessTokenCache() })

const sv = (v: string) => ({ stringValue: v })
const D = 'https://firestore.googleapis.com/v1/projects/proj/databases/(default)/documents'
const body = `Thinking about a lawn mowing service? ${'The mower coughs on a Saturday. '.repeat(30)}\n\n## How to pick a lawn mowing service\n\n${'Ask what the quote includes. '.repeat(40)}`
function world(extra: Partial<Env> = {}) {
  const w = { saved: [] as any[], patches: [] as { url: string; fields: any }[], pings: [] as string[] }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
    if (url.includes('indexnow')) { w.pings.push(url); return new Response('ok') }
    if (url.startsWith(`${D}/admins/admin1`)) return Response.json({ name: 'x', fields: {} })
    if (url.startsWith(`${D}/articles/ABCDEFGHIJ`)) {
      if (method === 'PATCH') { w.patches.push({ url, fields: JSON.parse(String(init!.body)).fields }); return Response.json({}) }
      return Response.json({ name: 'x', fields: { slug: sv('lawn-mowing-service') } })
    }
    if (url.startsWith(`${D}/articles?`) || url.startsWith(`${D}/categories?`)) return Response.json({ documents: [] })
    if (url === `${D}/articles` && method === 'POST') { w.saved.push(JSON.parse(String(init!.body)).fields); return Response.json({ name: `${D}/articles/NEW0000000000` }) }
    return new Response('{}', { status: 404 })
  }))
  const ai = { run: async () => ({ response: `TITLE: Lawn Mowing Service Guide\nSEO_TITLE: Lawn Mowing Service Guide\nMETA_DESCRIPTION: ${'A plain guide. '.repeat(9).slice(0, 140)}\nKEYWORD: lawn mowing service\nEXCERPT: Short.\nIMAGE_QUERY: lawn mower\n---\n${body}` }) }
  const env = { AI: ai, FIREBASE_SA_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: pem }), TURNSTILE_SECRET: '', FIREBASE_PROJECT_ID: 'proj', FIREBASE_APP_ID: '', ALLOWED_ORIGINS: '', SITE_URL: 'https://x', INDEXNOW_KEY: 'k', ...extra } as unknown as Env
  return { w, env }
}
const call = (fn: typeof handleGenerate, env: Env, payload: unknown) => fn(new Request('https://x/api', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(payload) }), env, {})

describe('the AI writer can only save drafts', () => {
  it('ignores publish:true: the article is saved as a draft, nothing is announced to Bing', async () => {
    const { w, env } = world()
    const res = await call(handleGenerate, env, { title: 'Lawn Mowing Service Guide', keyword: 'lawn mowing service', publish: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ published: false })
    expect(w.saved[0].status.stringValue).toBe('draft')
    expect(w.saved[0].publishedAt).toBeUndefined()
    expect(w.pings).toHaveLength(0)
  })
})

describe('publishing is the human review', () => {
  it('records when and by whom the article was reviewed, and tells Bing', async () => {
    const { w, env } = world({ EDITOR_NAME: '  Dana Lee ' })
    const res = await call(handlePublish, env, { id: 'ABCDEFGHIJ', publish: true })
    expect(res.status).toBe(200)
    const f = w.patches[0].fields
    expect(f.status.stringValue).toBe('published')
    expect(f.reviewedBy.stringValue).toBe('Dana Lee')
    expect(f.reviewedAt.timestampValue).toBeTruthy()
    expect(w.pings).toHaveLength(1)
  })
  it('without EDITOR_NAME the review time is still recorded, with no invented name', async () => {
    const { w, env } = world()
    await call(handlePublish, env, { id: 'ABCDEFGHIJ', publish: true })
    expect(w.patches[0].fields.reviewedBy.stringValue).toBe('')
    expect(w.patches[0].fields.reviewedAt.timestampValue).toBeTruthy()
  })
  it('moving an article back to drafts does not record a review', async () => {
    const { w, env } = world({ EDITOR_NAME: 'Dana Lee' })
    await call(handlePublish, env, { id: 'ABCDEFGHIJ', publish: false })
    expect(w.patches[0].fields.status.stringValue).toBe('draft'); expect(w.patches[0].fields.reviewedAt).toBeUndefined()
  })
})
