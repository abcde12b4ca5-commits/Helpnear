import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { esc, homeSections } from '../../scripts/home-static.mjs'
import homeCities from '../../src/config/home-cities.json'
import homeSteps from '../../src/config/home-steps.json'
import starter from '../../src/config/starter-categories.json'
import cities from '../../src/shared/cities.json'

const html: string = homeSections()
const links = (prefix: string) => [...html.matchAll(new RegExp(`href="(${prefix}[a-z0-9-]+/)"`, 'g'))].map((m) => m[1])

describe('the crawlable home sections written into the page HTML', () => {
  it('link to every open service, once each', () => {
    const open = (starter as { id: string; enabled: boolean }[]).filter((c) => c.enabled).map((c) => `/services/${c.id}/`)
    expect(open.length).toBeGreaterThan(20)
    expect(links('/services/').sort()).toEqual([...open].sort())
  })
  it('link to the biggest cities, and every one of them has a city page', () => {
    expect(homeCities).toHaveLength(12)
    expect(links('/locations/').sort()).toEqual(homeCities.map((c) => `/locations/${c.slug}/`).sort())
    for (const c of homeCities) {
      const real = (cities as { slug: string; name: string; state: string }[]).find((x) => x.slug === c.slug)
      expect(real, c.slug).toBeDefined()
      expect({ name: real!.name, state: real!.state }).toEqual({ name: c.name, state: c.state })
    }
    expect(html).toContain('href="/locations/"')
  })
  it('have real headings and the three steps from the shared file', () => {
    expect([...html.matchAll(/<h2 /g)]).toHaveLength(3)
    for (const s of homeSteps) { expect(html).toContain(`<h3>${esc(s.title)}</h3>`); expect(html).toContain(esc(s.text)) }
  })
  it('carry no style="" attribute (the Content-Security-Policy would block it)', () => {
    expect(html).not.toMatch(/\sstyle=/)
  })
  it('escape what they print', () => {
    expect(esc('Tom & "Jerry" <b>')).toBe('Tom &amp; &quot;Jerry&quot; &lt;b&gt;')
  })
})

describe('index.html', () => {
  const page = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  it('takes the sections from the build and links the site pages in the footer and menu with the address that really serves them', () => {
    expect(page).toContain('%HOME_SECTIONS%')
    expect(page).toContain('<a href="/locations/">Cities</a>')
    expect(page).toContain('<a href="/blog">Blog</a>')
    expect(page).not.toMatch(/href="\/how-it-works"/) // that address redirects to the one with the slash
    expect(page).toContain('href="/how-it-works/"')
  })
})
