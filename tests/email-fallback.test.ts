// E-mail fallback: a person with no phone alerts gets the notification by e-mail; a person with a working device does not.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseServiceAccount, resetAccessTokenCache, type Env } from '../worker/src/google'
import { pushToAdmins, pushToUser } from '../worker/src/push'

let pem = ''
const toPem = (der: ArrayBuffer) => `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----`
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  pem = toPem(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
})
afterEach(() => { vi.unstubAllGlobals(); resetAccessTokenCache() })

const env = (over: Partial<Env> = {}): Env => ({
  FIREBASE_SA_JSON: JSON.stringify({ client_email: 'sa@proj.iam.gserviceaccount.com', private_key: pem }),
  TURNSTILE_SECRET: 's', FIREBASE_PROJECT_ID: 'proj', FIREBASE_APP_ID: '1:1:web:a', ALLOWED_ORIGINS: 'https://site.example', SITE_URL: 'https://site.example',
  ...over,
})
const MAIL = { RESEND_API_KEY: 're_test', EMAIL_FROM: 'Helpnear <alerts@site.example>' }

/** Fake Google/Firestore/Resend. `tokens` = saved devices of the user, `email` = the e-mail on the profile. */
function stub(opts: { tokens?: string[]; email?: string; resendOk?: boolean }) {
  const sent: { url: string; body: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
    if (url.includes('/tokens')) return Response.json({ documents: (opts.tokens ?? []).map((t, i) => ({ name: `projects/proj/databases/(default)/documents/users/u1/tokens/${i}`, fields: { token: { stringValue: t } } })) })
    if (url.includes('fcm.googleapis.com')) return Response.json({ name: 'ok' })
    if (url.includes('/users/u1') && !url.includes('/tokens')) return Response.json({ fields: opts.email === undefined ? {} : { email: { stringValue: opts.email } } })
    if (url.includes('api.resend.com')) { sent.push({ url, body: JSON.parse(String(init?.body)) }); return new Response('{}', { status: opts.resendOk === false ? 500 : 200 }) }
    throw new Error(`unexpected fetch ${url}`)
  }))
  return sent
}
const send = (e: Env) => pushToUser(parseServiceAccount(e), e, 'u1', 'Someone accepted your request', 'A worker sent a price for: Fix a fence', 'https://site.example/my-requests', 2)

describe('e-mail fallback for notifications', () => {
  it('e-mails a person who has no device saved', async () => {
    const mails = stub({ tokens: [], email: 'ann@example.com' })
    expect(await send(env(MAIL))).toBe(1)
    expect(mails).toHaveLength(1)
    expect(mails[0].body).toMatchObject({ from: MAIL.EMAIL_FROM, to: ['ann@example.com'], subject: 'Someone accepted your request' })
    expect(String(mails[0].body.text)).toContain('https://site.example/my-requests')
    expect(String(mails[0].body.text)).toContain('https://site.example/notifications')
  })
  it('does not e-mail a person whose phone was reached', async () => {
    const mails = stub({ tokens: ['tok'], email: 'ann@example.com' })
    expect(await send(env(MAIL))).toBe(1)
    expect(mails).toHaveLength(0)
  })
  it('does nothing when e-mail is not configured', async () => {
    const mails = stub({ tokens: [], email: 'ann@example.com' })
    expect(await send(env())).toBe(0)
    expect(await send(env({ RESEND_API_KEY: 're_test' }))).toBe(0)
    expect(mails).toHaveLength(0)
  })
  it('skips a missing or malformed address and survives a failing mail service', async () => {
    stub({ tokens: [], email: '' })
    expect(await send(env(MAIL))).toBe(0)
    stub({ tokens: [], email: 'not an address' })
    expect(await send(env(MAIL))).toBe(0)
    const mails = stub({ tokens: [], email: 'ann@example.com', resendOk: false })
    expect(await send(env(MAIL))).toBe(0)
    expect(mails).toHaveLength(1)
  })
  it('never e-mails admins', async () => {
    const mails = stub({ tokens: [], email: 'admin@example.com' })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (url.includes('/admins')) return Response.json({ documents: [{ name: 'projects/proj/databases/(default)/documents/admins/u1' }] })
      if (url.includes('/tokens')) return Response.json({ documents: [] })
      if (url.includes('api.resend.com')) { mails.push({ url, body: JSON.parse(String(init?.body)) }); return new Response('{}') }
      throw new Error(`unexpected fetch ${url}`)
    }))
    const e = env(MAIL)
    await pushToAdmins(parseServiceAccount(e), e, 'New member', 'Ann', '/admin')
    expect(mails).toHaveLength(0)
  })
})
