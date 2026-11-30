import { useEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

// Site-wide scroll effects: a progress bar under the top edge, and a soft rise-in for cards and tiles as they enter the screen.
// Only opacity and transform change, so nothing moves the layout. Skipped completely for visitors who ask for reduced motion.
const SELECTOR = 'main .hn-card, main .hn-tg li, main .hn-hr, main [data-reveal]'

/** A normal link click opens the new page at the top (like a real page load). Back/forward keep the browser's own scroll, and #anchors keep their jump.
 *  Without this, opening "How it works" from the footer or after scrolling left the page scrolled down, so its cards sat ABOVE the screen: hidden, never revealed. */
export function useScrollToTop(): void {
  const { pathname, hash } = useLocation()
  const navType = useNavigationType()
  useEffect(() => {
    if (navType === 'POP' || hash) return
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' }) // 'instant' beats the site's smooth-scroll setting, so the new page never starts mid-scroll
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps -- only a change of page should scroll, not a change of #hash or navigation type
}

export function useScrollFx(path: string): void {
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const bar = document.getElementById('hn-progress')
    let ticking = false
    const onScroll = () => {
      if (ticking || !bar) return
      ticking = true
      requestAnimationFrame(() => {
        const max = document.documentElement.scrollHeight - window.innerHeight
        bar.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`
        ticking = false
      })
    }
    if (!reduce) { window.addEventListener('scroll', onScroll, { passive: true }); onScroll() }

    // Reveal when the element is on screen, OR already scrolled past (above the screen): such an element would otherwise stay invisible forever.
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting || e.boundingClientRect.bottom <= 0) { e.target.classList.add('in'); io.unobserve(e.target) }
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' })

    // Elements this effect already handles. (A marker on the element itself was not enough: after a page change that reuses the same DOM node,
    // the old marker said "handled" while the old observer was gone, and the element stayed hidden.)
    const seen = new WeakSet<Element>()
    const handle = (el: HTMLElement) => {
      if (seen.has(el)) return
      seen.add(el)
      if (reduce || el.classList.contains('in')) { el.classList.add('in'); return }
      if (!el.classList.contains('hn-rv')) {
        const index = Array.prototype.indexOf.call(el.parentElement?.children ?? [], el)
        el.style.setProperty('--d', String(Math.min(Math.max(index, 0), 6)))
        el.classList.add('hn-rv')
      }
      el.dataset.fx = '1'
      io.observe(el)
    }
    // First pass: the whole page. After that only newly added nodes are looked at, so a long list that keeps changing does not cost a full scan each time.
    const scan = (root: ParentNode) => {
      if (root instanceof HTMLElement && root.matches(SELECTOR)) handle(root)
      root.querySelectorAll<HTMLElement>(SELECTOR).forEach(handle)
    }
    scan(document)
    document.querySelectorAll<HTMLElement>('.hn-rv:not(.in)').forEach(handle)

    let pending: Node[] = []
    let queued = false
    const mo = new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => { if (n.nodeType === 1) pending.push(n) })
      if (queued || !pending.length) return
      queued = true
      requestAnimationFrame(() => {
        queued = false
        const batch = pending
        pending = []
        batch.forEach((n) => { if (n.isConnected) { scan(n as HTMLElement); (n as HTMLElement).querySelectorAll<HTMLElement>('.hn-rv:not(.in)').forEach(handle) } })
      })
    })
    const main = document.getElementById('main')
    if (main) mo.observe(main, { childList: true, subtree: true })
    return () => { window.removeEventListener('scroll', onScroll); io.disconnect(); mo.disconnect() }
  }, [path])
}
