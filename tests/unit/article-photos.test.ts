import { describe, expect, it } from 'vitest'
import { addInlinePhotos, renderMarkdown } from '../../src/shared/articles'

const photo = (n: number, extra: Partial<{ imageAlt: string; imageCredit: string }> = {}) => ({ imageUrl: `https://images.pexels.com/photos/${n}/pexels-photo-${n}.jpeg?auto=compress&cs=tinysrgb&w=940`, imageAlt: `photo ${n}`, imageCredit: `Photo by Sam on Pexels`, ...extra })
const body = ['Intro paragraph.', '## One', 'First section text.', '## Two', 'Second section text.', '## Three', 'Third section text.', '## Four', 'Fourth section text.', '## Five', 'Fifth section text.'].join('\n\n')

describe('addInlinePhotos', () => {
  it('puts the photos after a paragraph that follows a heading, spread out, never under the first heading', () => {
    const out = addInlinePhotos(body, [photo(1), photo(2)])
    const blocks = out.split('\n\n')
    const at = blocks.map((b, i) => (b.startsWith('![') ? i : -1)).filter((i) => i >= 0)
    expect(at).toHaveLength(2)
    for (const i of at) { expect(blocks[i - 1]).toMatch(/section text\.$/); expect(blocks[i - 1]).not.toBe('First section text.') }
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(4)
    expect(out).toContain('*Photo by Sam on Pexels*')
  })
  it('renders as real images with the photographer under them', () => {
    const html = renderMarkdown(addInlinePhotos(body, [photo(1)]))
    expect(html).toMatch(/<img [^>]*src="https:\/\/images\.pexels\.com\/photos\/1\//)
    expect(html).toContain('<em>Photo by Sam on Pexels</em>')
  })
  it('leaves an article that already has pictures exactly as written', () => {
    const own = `${body}\n\n![mine](https://images.pexels.com/photos/9/x.jpeg)`
    expect(addInlinePhotos(own, [photo(1), photo(2)])).toBe(own)
  })
  it('does nothing without usable photos or without any heading to hang them under', () => {
    expect(addInlinePhotos(body, [])).toBe(body)
    expect(addInlinePhotos(body, [{ imageUrl: 'https://evil.example/x.jpg', imageAlt: 'x' }])).toBe(body)
    expect(addInlinePhotos('Just one paragraph.\n\nAnd another.', [photo(1)])).toBe('Just one paragraph.\n\nAnd another.')
  })
  it('places a single photo when there is only one place for it, and never twice in the same spot', () => {
    const short = 'Intro.\n\n## A\n\nText A.\n\n## B\n\nText B.'
    const out = addInlinePhotos(short, [photo(1), photo(2)])
    expect((out.match(/!\[/g) ?? []).length).toBe(1)
  })
  it('keeps hostile alt text and credits from breaking out of the image syntax', () => {
    const out = addInlinePhotos(body, [photo(1, { imageAlt: 'a](javascript:alert(1)) [b', imageCredit: 'Photo by [x](https://evil.example) on Pexels' })])
    const html = renderMarkdown(out)
    // the words may remain as plain, escaped text, but they can never become a link or an image address
    expect(html).not.toMatch(/(href|src)="[^"]*(javascript:|evil\.example)/)
    expect(html).not.toMatch(/<a [^>]*evil/)
    expect((html.match(/<img /g) ?? []).length).toBe(1)
  })
})
