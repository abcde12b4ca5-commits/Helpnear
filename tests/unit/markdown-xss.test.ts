// @vitest-environment jsdom
// Article text is written by an AI (and edited by a person) and shown to every visitor and to the admin preview, so the renderer is a security boundary:
// whatever the text says, only the tags and attributes the renderer itself builds may come out. The output is PARSED here, not pattern-matched.
// Run with: npm run test:unit
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../../src/shared/articles'

const TAGS = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'img', 'blockquote', 'hr', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'aside', 'label', 'input', 'iframe'])
const ATTRS = new Set(['href', 'rel', 'target', 'src', 'alt', 'loading', 'id', 'class', 'scope', 'title', 'allow', 'allowfullscreen', 'referrerpolicy', 'type', 'inputmode', 'min', 'step', 'value', 'aria-live'])

function audit(md: string): Document {
  const doc = new DOMParser().parseFromString(`<body>${renderMarkdown(md)}</body>`, 'text/html')
  for (const el of Array.from(doc.body.querySelectorAll('*'))) {
    expect(TAGS.has(el.tagName.toLowerCase()), `unexpected <${el.tagName.toLowerCase()}>`).toBe(true)
    for (const a of Array.from(el.attributes)) {
      expect(ATTRS.has(a.name) || a.name.startsWith('data-'), `unexpected attribute ${a.name} on <${el.tagName.toLowerCase()}>`).toBe(true)
    }
  }
  for (const el of Array.from(doc.body.querySelectorAll('[href],[src]'))) {
    const v = (el.getAttribute('href') ?? el.getAttribute('src') ?? '').trim()
    expect(/^(\/(?!\/)|https:\/\/)/.test(v), `unsafe address ${v}`).toBe(true)
  }
  for (const f of Array.from(doc.body.querySelectorAll('iframe'))) expect(f.getAttribute('src')).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}$/)
  return doc
}

const PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '[click](javascript:alert(1))',
  '[click](JaVaScRiPt:alert(1))',
  '[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  '[click](vbscript:msgbox(1))',
  '![x](javascript:alert(1))',
  '![x](https://evil.example/pixel.png)',
  '[a](https://example.com/" onmouseover="alert(1))',
  '**<svg onload=alert(1)>**',
  '> <iframe src="javascript:alert(1)"></iframe>',
  '| <b onclick=alert(1)>x</b> | y |\n| --- | --- |\n| a | b |',
  '# <script>alert(1)</script>',
  '@video(javascript:alert(1))',
  '@video(https://evil.example/embed)',
  'https://example.com/a"onfocus="alert(1)',
  '[x](/\\evil.example)',
  '[x](//evil.example)',
  '![x\\" onerror=\\"alert(1)](/img/a.png)',
]

describe('renderMarkdown never lets markup through', () => {
  for (const p of PAYLOADS) {
    it(`parses to safe markup only: ${JSON.stringify(p).slice(0, 56)}`, () => { audit(p) })
  }
  it('lets a video through only for a real YouTube address, and then through the no-cookie player', () => {
    expect(audit('@video(https://www.youtube.com/watch?v=dQw4w9WgXcQ)').querySelectorAll('iframe')).toHaveLength(1)
    expect(audit('@video(https://evil.example/embed)').querySelectorAll('iframe')).toHaveLength(0)
  })
  it('does not load a picture from a host that is not on the allow-list', () => {
    expect(audit('![x](https://evil.example/pixel.png)').querySelectorAll('img')).toHaveLength(0)
    expect(audit('![x](https://images.pexels.com/photos/1/a.jpeg)').querySelectorAll('img')).toHaveLength(1)
  })
})

describe('links', () => {
  it('keeps site links and marks outside links', () => {
    expect(renderMarkdown('[a](/services/lawn-care/)')).toContain('<a href="/services/lawn-care/">a</a>')
    expect(renderMarkdown('[b](https://example.com/x)')).toContain('rel="noopener nofollow ugc" target="_blank"')
  })
  it('refuses "/\\host" and "//host": a browser reads both as a link to another site', () => {
    expect(audit('[x](/\\evil.example)').querySelectorAll('a')).toHaveLength(0)
    expect(audit('[x](//evil.example)').querySelectorAll('a')).toHaveLength(0)
  })
  it('does not let the text forge the private placeholder to repeat or reorder generated tags', () => {
    const doc = audit('[real](https://example.com/a) \u00000\u0000 and \u00005\u0000')
    expect(doc.querySelectorAll('a')).toHaveLength(1)
    expect(doc.body.textContent).not.toContain('undefined')
  })
})
