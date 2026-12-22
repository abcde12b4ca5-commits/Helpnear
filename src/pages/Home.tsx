import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { brand } from '../config/brand'

// The hero pictures are CSS classes (i-handy, i-lawn ...) in index.css, so the page's HTML can show them before any script runs.

import { TRADES } from '../lib/trades'
import steps from '../config/home-steps.json'
import homeCities from '../config/home-cities.json'
import cards from '../config/home-cards.json'
const MARQUEE = TRADES.map(([, n]) => n)
const SIDES = [
  { k: 'For workers', title: 'Want more work?', cls: 'w', points: ['Choose your trades, then your area: around your location, or the cities you pick.', 'See new requests near you and send your price.', 'No platform fee on services, and every review builds your name.'] },
  { k: 'For clients', title: 'Need a hand?', cls: 'c', points: ['Post the request in a minute and pick your city.', 'Workers who cover your area send you a price.', 'Pick one, pay them directly, and leave a review.'] },
]
const FEATURES: [string, string][] = [
  ['Free home service requests', 'Free to use for clients and workers.'],
  ['Quotes from local workers', 'Workers who cover your city send you a price.'],
  ['No platform fee', '$0 platform fee on services. Pay the worker directly.'],
  ['Find home services near you', 'Pick your trades and areas, then send your price.'],
  ['Reviews after every service', 'Clients and workers both leave a review.'],
  ['Available in all 50 states', 'Handyman, cleaning, painting, lawn care and more.'],
]
const STEPS: { n: string; title: string; text: string }[] = steps // src/config/home-steps.json: the same text is written into the page's HTML at build time (scripts/home-static.mjs)
const NUMBERS: { n: number; suffix?: string; prefix?: string; label: string }[] = [
  { n: 50, label: 'states covered' },
  { n: TRADES.length, label: 'trades open' },
  { n: 5, label: 'workers per request, max' },
  { n: 0, prefix: '$', label: 'platform fee on services' },
]

export default function Home() {
  const { user, profile } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const [pick, setPick] = useState('')

  // Scroll effects: hero parallax, reveal-on-scroll, count-up numbers. All skipped for reduced motion.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const cols = Array.from(el.querySelectorAll<HTMLElement>('.hn-pc'))
    let ticking = false
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        const y = window.scrollY
        if (!reduce) cols.forEach((c) => { c.style.transform = `translateY(${y * Number(c.dataset.s)}px)` })
        ticking = false
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })

    const reveal = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting || e.boundingClientRect.bottom <= 0) { e.target.classList.add('in'); reveal.unobserve(e.target) } }) // also reveal what is already above the screen (e.g. after the back button restores a scrolled page)
    }, { threshold: 0.15 })
    el.querySelectorAll('.hn-rv').forEach((n) => reveal.observe(n))

    const counters = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return
        counters.unobserve(e.target)
        e.target.querySelectorAll<HTMLElement>('[data-n]').forEach((node) => {
          const target = Number(node.dataset.n), suffix = node.dataset.s ?? '', prefix = node.dataset.p ?? ''
          if (reduce) { node.textContent = `${prefix}${target}${suffix}`; return }
          let t0: number | null = null
          const step = (ts: number) => {
            t0 = t0 ?? ts
            const k = Math.min((ts - t0) / 1400, 1)
            node.textContent = `${prefix}${Math.round(target * (1 - Math.pow(1 - k, 3)))}${suffix}`
            if (k < 1) requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        })
      })
    }, { threshold: 0.4 })
    const nm = el.querySelector('#nm')
    if (nm) counters.observe(nm)

    return () => { window.removeEventListener('scroll', onScroll); reveal.disconnect(); counters.disconnect() }
  }, [])

  const isWorker = Boolean(user && profile?.role === 'worker')
  const isClient = Boolean(user && profile?.role === 'client')
  // Signed-out visitors get two equally strong buttons; signed-in users get their own dashboard first.
  const hireBtn = isClient ? { to: '/post', label: 'Post a request →' } : { to: '/signup', label: 'I need help →' }
  const workBtn = isWorker ? { to: '/feed', label: 'See requests →' } : { to: '/signup?role=worker', label: 'I’m a worker →' }
  const finalCta = isWorker ? workBtn : isClient ? hireBtn : null

  return (
    <div ref={root}>
      <div className="hn-find">
        <div className="hn-w hn-findg">
          <div>
            <span className="hn-chip">Local home services</span>
            <h2 className="hn-findh">Find Reliable Home Help Right in Your Neighborhood</h2>
            <p className="hn-lead">Connect with local workers for cleaning, handyman repairs, painting, lawn care, and more. Free to post, close to home.</p>
            <div className="hn-findbar">
              <select aria-label="What help do you need?" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">What help do you need?</option>
                {TRADES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <a className="hn-btn hn-btn-lg" href={pick ? `/services/${pick}/` : '/services/'}>Find Help Near Me</a>
            </div>
          </div>
          <img className="hn-house" src="/home-house.png" alt="" width="300" height="200" />
        </div>
        <div className="hn-w">
          <h2 className="hn-h2">Services Near You</h2>
          <p>Browse top categories in your area</p>
          <ul className="hn-svc">
            {cards.map(([id, name, label, key]) => <li key={id}><a href={`/services/${id}/`}><img src={`/home-svc-${key}.png`} alt="" width="40" height="40" /><b>{label}</b><span>{name}</span></a></li>)}
          </ul>
        </div>
      </div>

      <header className="hn-hero">
        <div className="hn-w hn-hg">
          <div>
            <span className="hn-chip">Now open across the U.S.</span>
            <h1 className="hn-h1">Find work. Find help. <u>Next door.</u></h1>
            <p className="hn-lead">Clients post a request in a minute. Workers who cover that city see it and send a price. Free to use, and you deal with each other directly.</p>
            <div className="hn-cta">
              <Link className="hn-btn hn-btn-lg hn-y" to={workBtn.to}>{workBtn.label}</Link>
              <Link className="hn-btn-ghost hn-btn-lg" to={hireBtn.to}>{isClient ? hireBtn.label : 'Need a worker? Post a request →'}</Link>
            </div>
          </div>
          <div className="hn-px" aria-label="Local workers at work">
            <span className="hn-stk a">Workers nearby</span>
            <span className="hn-stk b">✓ Prices received</span>
            <div className="hn-pc" data-s="-.07">
              <div className="hn-pi i-handy" role="img" aria-label="Handyman fitting a kitchen cabinet" />
              <div className="hn-pi i-pressure" role="img" aria-label="Man pressure washing a driveway" />
              <div className="hn-pi i-furn" role="img" aria-label="Man assembling a wooden shelf" />
            </div>
            <div className="hn-pc b2" data-s=".07">
              <div className="hn-pi i-lawn" role="img" aria-label="Man mowing a green lawn" />
              <div className="hn-pi i-tv" role="img" aria-label="Two workers mounting a wall TV" />
              <div className="hn-pi i-handy" role="img" aria-label="Handyman fitting a kitchen cabinet" />
            </div>
          </div>
        </div>
      </header>

      <ul className="hn-w hn-feat" aria-label={`Why ${brand.name}`}>
        {FEATURES.map(([t, d]) => <li key={t}><b>{t}</b><span>{d}</span></li>)}
      </ul>

      <div className="hn-mq" aria-hidden="true">
        <div className="hn-mt">
          {[...MARQUEE, ...MARQUEE].map((m, i) => <span key={i}>{m}</span>)}
        </div>
      </div>

      <section className="hn-sec" aria-label="Who it is for">
        <div className="hn-w hn-two">
          {SIDES.map((x) => (
            <article key={x.k} className={`hn-side ${x.cls} hn-rv`}>
              <p className="hn-k">{x.k}</p>
              <h2>{x.title}</h2>
              <ul>{x.points.map((t) => <li key={t}>{t}</li>)}</ul>
              <Link className="hn-btn hn-btn-lg" to={x.cls === 'c' ? hireBtn.to : workBtn.to}>{x.cls === 'c' ? hireBtn.label : workBtn.label}</Link>
            </article>
          ))}
        </div>
      </section>

      <section id="services" className="hn-sec" style={{ paddingTop: '1rem' }}>
        <div className="hn-w">
          <p className="hn-k hn-rv">Trades</p>
          <h2 className="hn-h2 hn-rv">Pick a service. We’ll bring the workers.</h2>
          <ul className="hn-tg hn-rv">
            {TRADES.map(([id, name], i) => (
              <li key={id}><a href={`/services/${id}/`}><span>{String(i + 1).padStart(2, '0')}</span>{name}</a></li>
            ))}
          </ul>
          <p className="hn-rv hn-fine">More trades open over time. Some trades, like electrical, plumbing and HVAC, may need a license in your state, so always check it yourself before you hire. <a className="hn-bt" href="/services/">See every service →</a></p>
        </div>
      </section>

      <section id="how" className="hn-sec" style={{ paddingTop: '2rem' }}>
        <div className="hn-w">
          <p className="hn-k hn-rv">How it works</p>
          <h2 className="hn-h2 hn-rv">Three steps. No hunting.</h2>
          <div className="hn-hw">
            {STEPS.map((s) => (
              <div key={s.n} className="hn-hr hn-rv">
                <b>{s.n}</b>
                <div><h3>{s.title}</h3><p>{s.text}</p></div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="cities" className="hn-sec" style={{ paddingTop: '2rem' }}>
        <div className="hn-w">
          <p className="hn-k hn-rv">Cities</p>
          <h2 className="hn-h2 hn-rv">Local help in cities across the U.S.</h2>
          <ul className="hn-tg hn-rv">
            {homeCities.map((c) => <li key={c.slug}><a href={`/locations/${c.slug}/`}><span>{c.state}</span>{c.name}</a></li>)}
          </ul>
          <p className="hn-rv hn-fine">Not on the list? Post your request anyway: workers who cover your ZIP code can see it. <a className="hn-bt" href="/locations/">See all cities →</a></p>
        </div>
      </section>

      <div className="hn-nm hn-rv" id="nm">
        {NUMBERS.map((x) => (
          <div key={x.label}>
            <b data-n={x.n} data-s={x.suffix} data-p={x.prefix}>{`${x.prefix ?? ''}${x.n}${x.suffix ?? ''}`}</b>
            <span>{x.label}</span>
          </div>
        ))}
      </div>

      <div className="hn-fin hn-rv">
        <div>
          <h2 className="hn-h2">Your worker is ready.</h2>
          <div className="hn-cta" style={{ justifyContent: 'center' }}>
            {finalCta ? <Link className="hn-btn hn-btn-lg hn-y" to={finalCta.to}>{finalCta.label}</Link> : (<>
              <Link className="hn-btn hn-btn-lg hn-y" to={workBtn.to}>{workBtn.label}</Link>
              <Link className="hn-btn-ghost hn-btn-lg" to={hireBtn.to}>{hireBtn.label}</Link>
            </>)}
          </div>
        </div>
      </div>
    </div>
  )
}
