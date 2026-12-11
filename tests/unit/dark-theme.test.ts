import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The dark theme is a soft navy, not charcoal black: the blue channel clearly leads, and the app, the static pages and the offline page share one palette.
const css = readFileSync('src/index.css', 'utf8')
const dark = css.slice(css.indexOf(":root[data-theme='dark'] {"), css.indexOf('}', css.indexOf(":root[data-theme='dark'] {")))
const token = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`, 'i').exec(dark)?.[1]?.toLowerCase()
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

describe('dark theme', () => {
  it.each(['bg', 'sf', 'pl', 'ln', 'bd'])('--%s is blue-tinted, not a neutral gray', (name) => {
    const [r, g, b] = rgb(token(name)!)
    expect(b - r, name).toBeGreaterThanOrEqual(0x1c)
    expect(b, name).toBeGreaterThan(g)
  })
  it('keeps the page background lighter than pure black territory', () => {
    const [r, g, b] = rgb(token('bg')!)
    expect(r + g + b).toBeGreaterThan(0x16 + 0x23 + 0x3d - 1)
  })
  it('is the same palette in the static pages and the offline page', () => {
    const bg = token('bg')!
    const sf = token('sf')!
    expect(readFileSync('scripts/prerender.mjs', 'utf8')).toContain(`--bg:${bg};--sf:${sf};`)
    expect(readFileSync('public/offline.css', 'utf8')).toContain(`--bg:${bg};--sf:${sf};`)
  })
  it('has no leftover charcoal values', () => {
    for (const f of ['src/index.css', 'public/offline.css', 'scripts/prerender.mjs']) expect(readFileSync(f, 'utf8'), f).not.toMatch(/#151515|#1f1f1f|#272727|#0c1527/i)
  })
})
