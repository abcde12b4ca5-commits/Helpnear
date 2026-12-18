// Google-policy safeguards for blog articles: a real reviewer is named only when one was recorded, the page explains how articles are made, and the
// quality check refuses drafts that pretend to have personal experience. Run with: npm run test:unit
import { describe, expect, it } from 'vitest'
import { renderPolicy, renderPost, type Post } from '../../functions/_lib/blog'
import { buildArticlePrompt, checkArticle } from '../../src/shared/articles'

const post: Post = { slug: 'lawn-mowing-cost', title: 'What Changes the Price of Lawn Mowing', excerpt: 'e', imageUrl: '', imageAlt: '', publishedAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z', description: 'd', seoTitle: '', body: '## Hello\n\nText with [lawn care](/services/lawn-care/).', imageCredit: '', imageCreditUrl: '', videoUrl: '', category: 'lawn-care', keyword: 'lawn mowing cost' }
const graph = (jsonld: unknown) => (jsonld as { '@graph': Record<string, unknown>[] })['@graph']
const article = (jsonld: unknown) => graph(jsonld).find((n) => n['@type'] === 'Article')!

describe('article byline and structured data', () => {
  it('names the reviewer (with a credential) only when one was recorded, and keeps the organization as the author', () => {
    const page = renderPost({ ...post, reviewedBy: 'Dana Lee', reviewedAt: '2026-11-01T11:00:00Z' }, [], 'Helpnear', 'https://site.example', 'Licensed contractor')
    expect(page.body).toContain('Reviewed and edited by <strong>Dana Lee</strong>, Licensed contractor')
    const a = article(page.jsonld)
    expect(a.editor).toEqual({ '@type': 'Person', name: 'Dana Lee', jobTitle: 'Licensed contractor' })
    expect(a.author).toMatchObject({ '@type': 'Organization' })
    expect(a.publishingPrinciples).toBe('https://site.example/blog/editorial-policy')
  })
  it('invents nobody: an article without a recorded reviewer shows no name and no editor', () => {
    const page = renderPost(post, [], 'Helpnear', 'https://site.example')
    expect(page.body).not.toContain('Reviewed and edited by')
    expect(page.body).toContain('href="/blog/editorial-policy"')
    expect(article(page.jsonld).editor).toBeUndefined()
  })
  it('escapes the reviewer name', () => {
    expect(renderPost({ ...post, reviewedBy: '<img src=x onerror=alert(1)>' }, [], 'Helpnear', 'https://site.example').body).not.toContain('<img src=x')
  })
})

describe('editorial policy page', () => {
  it('says openly that AI drafts, that automatic checks gate publishing, and promises no made-up facts', () => {
    const p = renderPolicy('Helpnear', 'https://site.example')
    expect(p.body).toContain('AI writing tools'); expect(p.body).toContain('automatic quality checks'); expect(p.body).toContain('A draft that fails any check is not published by itself')
    expect(p.body).toContain('Invent statistics')
    expect(graph(p.jsonld).some((n) => n['@type'] === 'AboutPage')).toBe(true)
  })
  it('names a contact only when a valid address is configured', () => {
    expect(renderPolicy('Helpnear', 'https://site.example').body).not.toContain('mailto:')
    expect(renderPolicy('Helpnear', 'https://site.example', 'TODO_SUPPORT_EMAIL').body).not.toContain('mailto:')
    expect(renderPolicy('Helpnear', 'https://site.example', 'help@site.example').body).toContain('mailto:help@site.example')
  })
})

describe('AI prompt and quality checks', () => {
  const p = buildArticlePrompt({ title: 'T', keyword: 'k k', intent: '', services: [], site: 'Helpnear' })
  it('does not let the model pose as a tradesperson or invent a customer', () => {
    expect(p.system).not.toMatch(/former tradesperson|You have done this work|imagined person/i)
    expect(p.system).toContain('NEVER claim personal experience'); expect(p.system).toContain('clearly labeled as hypothetical')
  })
  const base = { title: 'Lawn mowing cost', slug: 'lawn-mowing-cost', keyword: 'lawn mowing', seoTitle: '', description: '', imageUrl: '' }
  const flagged = (body: string) => checkArticle({ ...base, body }).find((c) => c.label.startsWith('No claims of personal experience'))!
  it('fails a draft that claims experience and passes a neutral one', () => {
    expect(flagged("In my years of mowing lawns I've seen it all.").pass).toBe(false)
    expect(flagged('We have done this for years.' + ' I recommend asking first.').pass).toBe(false)
    expect(flagged('Ask each worker what the quote includes. A homeowner can compare two quotes line by line.').pass).toBe(true)
  })
  it('is a hard check (it stops the "ready" state), not a soft hint', () => { expect(flagged("I've done this.").soft).toBeUndefined() })
})
