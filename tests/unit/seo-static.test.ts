import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// What search engines and AI assistants read first is written by scripts/prerender.mjs. These checks read its source, so they run without a build.
const src = readFileSync('scripts/prerender.mjs', 'utf8')

describe('prerender: what crawlers and AI assistants read', () => {
  it('writes the sitemap without made-up <lastmod> dates', () => {
    expect(src).not.toContain('<lastmod>')
  })
  it('links the how-it-works page with the address that really serves it (the one without the slash redirects)', () => {
    expect(src).not.toMatch(/href="\/how-it-works"/)
    expect(src).toContain('href="/how-it-works/"')
  })
  it('has a pricing page that is in the sitemap, the footer and llms.txt, and answers the usual cost questions in plain text', () => {
    expect(src).toContain("{ path: '/pricing/', pri: '0.6' }")
    expect(src).toContain("await write('/pricing'")
    expect(src).toContain('<a href="/pricing/">Pricing</a>')
    expect(src).toContain('- [Pricing](${SITE}/pricing/)')
    for (const q of ['free for clients', 'charge workers a fee', 'take a commission', 'How do I pay a worker']) expect(src).toContain(q)
  })
  it('says in llms.txt which Helpnear this site is, and never claims anything about other products that share the name', () => {
    expect(src).toContain('here means this site')
    expect(src).not.toMatch(/community aid|helpnearby|different thing|not any other/i)
  })
})

describe('index.html', () => {
  it('describes this site in its structured data without denying or claiming anything about other products', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain('disambiguatingDescription')
    expect(html).not.toMatch(/not any other|different thing/i)
  })
})
