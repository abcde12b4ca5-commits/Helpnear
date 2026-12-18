// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ErrorEvent } from '@sentry/browser'
import { initMonitoring, isValidDsn, scrubEvent, scrubText, scrubUrl } from '../../src/lib/monitoring'
import { buildCsp } from '../../scripts/csp.mjs'

const DSN = 'https://5e474527918fce56600b79f990669ed8@o4512622553661440.ingest.de.sentry.io/4512622589837392'

describe('isValidDsn', () => {
  it('accepts a real-looking Sentry DSN', () => expect(isValidDsn(DSN)).toBe(true))
  it('rejects empty, malformed and non-Sentry values', () => {
    for (const bad of [undefined, '', 'nope', 'http://k@o1.ingest.sentry.io/1', 'https://abcdef0123456789@evil.com/1', 'https://abcdef0123456789@o1.ingest.sentry.io.evil.com/1', `${DSN}"><script>`]) expect(isValidDsn(bad)).toBe(false)
  })
})

describe('initMonitoring', () => {
  it('does nothing without a valid DSN', () => {
    expect(initMonitoring(undefined)).toBe(false)
    expect(initMonitoring('')).toBe(false)
    expect(initMonitoring('garbage')).toBe(false)
  })
  it('does nothing on the dev server even with a valid DSN', () => {
    expect(initMonitoring(DSN)).toBe(false) // vitest runs with import.meta.env.DEV === true
  })
})

describe('scrubbing', () => {
  it('removes emails and phone numbers from text', () => {
    expect(scrubText('failed for jo.smith@example.com')).toBe('failed for [email]')
    expect(scrubText('call +1 (555) 123-4567 now')).toBe('call [phone] now')
    expect(scrubText('plain message')).toBe('plain message')
  })
  it('keeps only origin and path of a URL', () => {
    expect(scrubUrl('https://helpnear.com/invite?ref=abc#token=xyz')).toBe('https://helpnear.com/invite')
    expect(scrubUrl('/feed?x=1')).toBe('/feed')
  })
  it('masks user and document ids in paths (Firestore breadcrumbs, page urls) but keeps readable paths', () => {
    expect(scrubUrl('https://firestore.googleapis.com/v1/projects/helpnear-48ff5/databases/(default)/documents/notifications/lZPVfX32hOR6nFTxplBSPIOurzZ2:runAggregationQuery')).toBe('https://firestore.googleapis.com/v1/projects/helpnear-48ff5/databases/(default)/documents/notifications/:id:runAggregationQuery')
    expect(scrubUrl('/request/Ab3dE5gH7jK9mN1pQ3sT')).toBe('/request/:id')
    expect(scrubUrl('/blog/how-to-find-a-reliable-handyman-near-you')).toBe('/blog/how-to-find-a-reliable-handyman-near-you')
  })
  it('cleans a whole event and drops identity, cookies and headers', () => {
    const ev = {
      message: 'bad input a@b.co',
      exception: { values: [{ value: 'oops 555-123-4567' }] },
      request: { url: 'https://helpnear.com/post?phone=5551234567', cookies: { a: 'b' }, headers: { h: 'v' }, query_string: 'phone=5551234567' },
      user: { email: 'a@b.co', ip_address: '1.2.3.4' },
      breadcrumbs: [{ message: 'mail x@y.zz', data: { url: 'https://helpnear.com/a?b=c' } }],
    } as unknown as ErrorEvent
    const out = scrubEvent(ev)
    expect(JSON.stringify(out)).not.toMatch(/a@b\.co|555-123|5551234567|x@y\.zz|ip_address|cookies|query_string/)
    expect(out.request?.url).toBe('https://helpnear.com/post')
    expect(out.breadcrumbs?.[0].data?.url).toBe('https://helpnear.com/a')
  })
})

describe('Content-Security-Policy with Sentry', () => {
  it('allows exactly the DSN host in connect-src, with no wildcard', () => {
    const csp = buildCsp({ sentryDsn: DSN })
    expect(csp).toMatch(/connect-src [^;]*https:\/\/o4512622553661440\.ingest\.de\.sentry\.io(;| )/)
    expect(csp).not.toMatch(/\*/)
  })
  it('adds nothing when there is no DSN or the DSN is not a sentry.io host', () => {
    expect(buildCsp({})).not.toContain('sentry')
    expect(buildCsp({ sentryDsn: 'https://k@evil.example.com/1' })).not.toContain('evil')
    expect(buildCsp({ sentryDsn: 'nonsense' })).not.toContain('sentry')
  })
})
