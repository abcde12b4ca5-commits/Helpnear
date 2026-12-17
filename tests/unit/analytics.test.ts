// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { loadAnalytics } from '../../src/lib/analytics'

afterEach(() => { document.head.innerHTML = '' })

describe('loadAnalytics', () => {
  it('loads nothing without a valid token', () => {
    expect(loadAnalytics(undefined)).toBe(false)
    expect(loadAnalytics('')).toBe(false)
    expect(loadAnalytics('not a token!"><script>')).toBe(false)
    expect(document.querySelector('script')).toBeNull()
  })
  it('adds the Cloudflare beacon once for a valid token', () => {
    const token = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
    expect(loadAnalytics(token)).toBe(true)
    expect(loadAnalytics(token)).toBe(true)
    const tags = document.querySelectorAll('script[data-cf-beacon]')
    expect(tags).toHaveLength(1)
    expect(tags[0].getAttribute('src')).toBe('https://static.cloudflareinsights.com/beacon.min.js')
    expect(JSON.parse(tags[0].getAttribute('data-cf-beacon') ?? '{}')).toEqual({ token })
  })
})
