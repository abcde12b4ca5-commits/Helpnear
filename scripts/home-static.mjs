// The crawlable middle of the home page, written into the page's own HTML at build time (see index.html: %HOME_SECTIONS%).
// Search engines read this before any script runs: real headings and a link to every service and to the biggest cities.
// The React home page (src/pages/Home.tsx) draws the same three sections from the same data files, so nothing jumps or disappears when it takes over.
import { readFileSync } from 'node:fs'

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'))
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function homeSections() {
  const trades = read('../src/config/starter-categories.json').filter((c) => c.enabled)
  const cities = read('../src/config/home-cities.json')
  const steps = read('../src/config/home-steps.json')
  const tradeItems = trades.map((c, i) => `<li><a href="/services/${esc(c.id)}/"><span>${String(i + 1).padStart(2, '0')}</span>${esc(c.name)}</a></li>`).join('')
  const stepItems = steps.map((s) => `<div class="hn-hr"><b>${esc(s.n)}</b><div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></div></div>`).join('')
  const cityItems = cities.map((c) => `<li><a href="/locations/${esc(c.slug)}/"><span>${esc(c.state)}</span>${esc(c.name)}</a></li>`).join('')
  return `<section id="services" class="hn-sec hn-pt1"><div class="hn-w"><p class="hn-k">Trades</p><h2 class="hn-h2">Pick a job. We’ll bring the workers.</h2><ul class="hn-tg">${tradeItems}</ul><p class="hn-fine">More trades open over time. Some trades, like electrical, plumbing and HVAC, may need a license in your state, so always check it yourself before you hire. <a class="hn-bt" href="/services/">See every service →</a></p></div></section>
      <section id="how" class="hn-sec hn-pt2"><div class="hn-w"><p class="hn-k">How it works</p><h2 class="hn-h2">Three steps. No hunting.</h2><div class="hn-hw">${stepItems}</div></div></section>
      <section id="cities" class="hn-sec hn-pt2"><div class="hn-w"><p class="hn-k">Cities</p><h2 class="hn-h2">Local help in cities across the U.S.</h2><ul class="hn-tg">${cityItems}</ul><p class="hn-fine">Not on the list? Post your job anyway: workers who cover your ZIP code can see it. <a class="hn-bt" href="/locations/">See all cities →</a></p></div></section>`
}
