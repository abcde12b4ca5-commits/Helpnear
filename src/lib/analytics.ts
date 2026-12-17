/** Cloudflare Web Analytics: free, no cookies, counts visits and where they come from.
 *  Turn it on by setting VITE_CF_BEACON_TOKEN (Cloudflare dashboard > Web Analytics > your site > the token in the snippet) and rebuilding.
 *  Without the token nothing is loaded. (If you switch Web Analytics on for the Pages project in the Cloudflare dashboard instead, Cloudflare adds the beacon itself and this is not needed.) */
export function loadAnalytics(token: string | undefined = import.meta.env.VITE_CF_BEACON_TOKEN as string | undefined): boolean {
  const t = (token ?? '').trim()
  if (!/^[a-f0-9]{16,64}$/i.test(t)) return false
  if (document.querySelector('script[data-cf-beacon]')) return true
  const s = document.createElement('script')
  s.defer = true
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js'
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: t }))
  document.head.appendChild(s)
  return true
}
