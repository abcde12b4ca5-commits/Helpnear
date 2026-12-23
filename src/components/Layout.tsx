import LogoMark from './LogoMark'
import ThemeToggle from './ThemeToggle'
import InstallButton from './InstallButton'
import { InviteLink } from './InviteCard'
import { splitBrand } from '../lib/brandName'
import { useScrollFx, useScrollToTop } from '../lib/useScrollFx'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { brand } from '../config/brand'
import { useAuth } from '../lib/auth'
import { ensureAppCheck } from '../lib/firebase'
import { getAppConfig } from '../lib/catalog'
import { getUnreadCount } from '../lib/notifications'
import { getBilling, isPaused } from '../lib/billing'
import { listenForeground, refreshPushToken, showAppBadge } from '../lib/push'
import PushPrompt from './PushPrompt'
import NotificationBell from './NotificationBell'
import { unlockAudio } from '../lib/sound'
import { friendlyError } from '../lib/errors'
import { btnGhost } from './ui'
import { useRouteMeta } from '../lib/useRouteMeta'

function VerifyBanner() {
  const { user, verified, resendVerification, refresh } = useAuth()
  const [msg, setMsg] = useState('')
  if (!user || verified) return null
  const run = async (fn: () => Promise<void>, ok: string) => {
    try { await fn(); setMsg(ok) } catch (e) { setMsg(friendlyError(e)) }
  }
  return (
    <div className="bg-warn-bg px-4 py-2 pt-[7.5rem] text-center md:pt-20 text-sm text-warn-tx" role="status">
      Please verify your email to post or accept requests. Open the link we sent to {user.email} (check spam too), or press Resend.{' '}
      <button className="font-semibold underline" onClick={() => run(resendVerification, 'Verification email sent.')}>Resend</button>{' '}
      <button className="font-semibold underline" onClick={() => run(refresh, 'Status refreshed.')}>I have verified</button>
      {msg && <span className="ml-2">{msg}</span>}
    </div>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const { user, profile, isAdmin, signOut } = useAuth()
  const { pathname } = useLocation()
  const isHome = pathname === '/'
  useRouteMeta()
  const [maintenance, setMaintenance] = useState(false)
  const [unread, setUnread] = useState(0)
  const [feesOn, setFeesOn] = useState(false)
  const [paused, setPaused] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [menuPath, setMenuPath] = useState<string | null>(null)
  const menuOpen = menuPath === pathname // closes automatically when the route changes
  useEffect(() => {
    if (user && profile) getUnreadCount(user.uid).then((n) => { setUnread(n); showAppBadge(n) }).catch(() => undefined)
  }, [user, profile])
  // Sound and push while the site is open: the first tap allows audio, and people who turned push on hear the site's chime for each new notification.
  useEffect(() => {
    const unlock = () => { unlockAudio(); window.removeEventListener('pointerdown', unlock) }
    window.addEventListener('pointerdown', unlock)
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])
  useEffect(() => { if (user && profile) void listenForeground().catch(() => undefined) }, [user, profile])
  useEffect(() => { if (user && profile) void refreshPushToken(user.uid) }, [user, profile]) // people who allowed alerts keep working when the browser renews this device's token
  const [mountedAt] = useState(() => Date.now())
  // A signed-out visitor reading public pages (home, how it works, services, legal) does not need the maintenance flag, so they cost NO Firestore read.
  // It is loaded for signed-in users and on the sign-in / sign-up pages, and then reused from the browser cache for 5 minutes.
  const needsConfig = Boolean(user) || pathname === '/login' || pathname === '/signup'
  useEffect(() => { if (needsConfig) ensureAppCheck() }, [needsConfig]) // sign-in/up pages warm up bot protection while the person types
  useEffect(() => { if (needsConfig) getAppConfig().then((c) => { setMaintenance(c.maintenanceMode); setFeesOn(c.feesEnabled === true) }).catch(() => undefined) }, [needsConfig])
  // Plans: an account that used all its jobs sees a banner with a link to the plans. One read, remembered for 5 minutes (and dropped when the payment page is open, which reads fresh).
  useEffect(() => {
    if (!user || !profile || !feesOn) return
    const key = `hn_paused_${user.uid}`
    let live = true
    const run = async () => {
      try {
        const hit = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { at: number; v: boolean } | null
        if (hit && Date.now() - hit.at < 300_000 && pathname !== '/plans') { if (live) setPaused(hit.v); return }
      } catch { /* no storage: just read */ }
      const [c, b] = await Promise.all([getAppConfig(), getBilling(user.uid)])
      const v = isPaused(c, b, profile.role === 'worker' ? 'worker' : 'client')
      if (live) setPaused(v)
      try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), v })) } catch { /* optional */ }
    }
    run().catch(() => undefined)
    return () => { live = false }
  }, [user, profile, feesOn, pathname])
  const showPaused = paused && Boolean(user && profile && feesOn) // signed out or plans off: never shown, whatever was remembered
  useEffect(() => {
    let ticking = false
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => { setScrolled(window.scrollY > 20); ticking = false })
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const setUnreadAndBadge = (n: number) => { setUnread(n); showAppBadge(n) }
  const link = ({ isActive }: { isActive: boolean }) => `hn-link${isActive ? ' active' : ''}`
  const mobileLink = ({ isActive }: { isActive: boolean }) => `block rounded-xl px-3 py-2 text-base font-semibold ${isActive ? 'bg-ye text-ink' : 'text-tx hover:bg-sf'}`
  const solid = scrolled || !isHome || menuOpen
  useScrollToTop()
  useScrollFx(pathname)

  const links = (cls: typeof link, withNotifications = false) => (<>
    {user && profile?.role === 'client' && (<>
      <NavLink to="/post" className={cls}>Post a request</NavLink>
      <NavLink to="/my-requests" className={cls}>My requests</NavLink>
    </>)}
    {user && profile?.role === 'worker' && (<>
      <NavLink to="/feed" className={cls}>Requests</NavLink>
      <NavLink to="/dashboard" className={cls}>My services</NavLink>
      <NavLink to="/profile" className={cls}>Profile</NavLink>
    </>)}
    {withNotifications && user && profile && <NavLink to="/notifications" className={cls}>Notifications{unread > 0 ? ` (${unread})` : ''}</NavLink>}
    {user && profile && feesOn && <NavLink to="/plans" className={cls}>Plans{showPaused ? ' (renew)' : ''}</NavLink>}
    {isAdmin && <NavLink to="/admin" className={cls}>Admin</NavLink>}
  </>)

  return (
    <div className="flex min-h-screen flex-col bg-bg text-tx">
      <a href="#main" className="sr-only focus:not-sr-only focus:p-2">Skip to content</a>
      <div id="hn-progress" aria-hidden="true" />
      <header className={`hn-nav${solid ? ' solid' : ''}`}>
        {!solid && <p className="hn-trust">Free to use · No platform fee on services · Workers and clients across the U.S.</p>}
        <nav className="hn-w relative flex h-16 items-center gap-2" aria-label="Main">
          <Link to="/" className="hn-logo" aria-label={`${brand.name} home`}><i aria-hidden="true"><LogoMark /></i>{splitBrand(brand.name)[0]}<em>{splitBrand(brand.name)[1]}</em></Link>
          <div className="hidden items-center gap-1 md:flex">
            <a href="/services/" className="hn-link">Services</a>
            <NavLink to="/how-it-works/" className={link}>How it works</NavLink>
            <a href="/blog" className="hn-link">Blog</a>
            {links(link)}
            {user && profile && <NotificationBell uid={user.uid} role={profile.role} unread={unread} onUnreadChange={setUnreadAndBadge} />}
            <InstallButton />
            <ThemeToggle />
            {user
              ? <><span className="hn-av mx-2" aria-hidden="true">{(profile?.displayName ?? user.email ?? '?').charAt(0).toUpperCase()}</span><button className={btnGhost} onClick={() => signOut()}>Sign out</button></>
              : (<>
                <NavLink to="/login" className={link}>Sign in</NavLink>
                <Link to="/signup" className="hn-link">Hire a worker</Link>
                <Link to="/signup?role=worker" className="hn-btn hn-y ml-2">Join as a worker</Link>
              </>)}
          </div>
          <span className="hn-hide-narrow md:hidden"><InstallButton variant="icon" /></span>
          <span className="md:hidden"><ThemeToggle /></span>
          {user && profile && <span className="md:hidden"><NotificationBell uid={user.uid} role={profile.role} unread={unread} onUnreadChange={setUnreadAndBadge} /></span>}
          <button
            type="button"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-bd bg-sf text-xl md:hidden"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuPath(menuOpen ? null : pathname)}
          >{menuOpen ? '✕' : '☰'}</button>
        </nav>
        <div className="hn-w hn-gbar md:hidden" role="navigation" aria-label="Site">
          <a href="/services/" className="hn-link">Services</a>
          <NavLink to="/how-it-works/" className={link}>How it works</NavLink>
          <a href="/blog" className="hn-link">Blog</a>
        </div>
        {menuOpen && (
          <div id="mobile-menu" className="hn-w space-y-1 pb-4 md:hidden">
            {links(mobileLink, true)}
            {user && <InviteLink className={mobileLink({ isActive: false })} />}
            <InstallButton variant="menu" />
            {user
              ? <button className={`${btnGhost} mt-2 w-full`} onClick={() => signOut()}>Sign out</button>
              : (<>
                <NavLink to="/login" className={mobileLink}>Sign in</NavLink>
                <Link to="/signup" className="block rounded-xl px-3 py-2 text-base font-semibold text-tx hover:bg-sf">Hire a worker</Link>
                <Link to="/signup?role=worker" className="hn-btn hn-y mt-2 w-full">Join as a worker</Link>
              </>)}
          </div>
        )}
      </header>
      <VerifyBanner />
      {user && profile && !['/notifications', '/my-requests', '/feed'].includes(pathname) && <PushPrompt uid={user.uid} />}
      {profile?.frozenUntil && profile.frozenUntil.toMillis() > mountedAt && (
        <div className="bg-danger-bg px-4 py-2 pt-[7.5rem] text-center md:pt-20 text-sm text-danger-tx" role="alert">
          Your account is limited until {profile.frozenUntil.toDate().toLocaleDateString('en-US')}{profile.frozenReason ? `: ${profile.frozenReason}` : '.'} You cannot {profile.role === 'worker' ? 'accept new requests' : 'post new requests'} until then. Contact support if you think this is a mistake.
        </div>
      )}
      {showPaused && pathname !== '/plans' && <div className="bg-warn-bg px-4 py-2 pt-[7.5rem] text-center md:pt-20 text-sm text-warn-tx" role="alert">You have used all your services. <Link to="/plans" className="font-semibold underline">Choose a plan</Link> to continue.</div>}
      {maintenance && <div className="bg-danger-bg px-4 py-2 pt-[7.5rem] text-center md:pt-20 text-sm text-danger-tx" role="alert">{brand.name} is in maintenance mode. Some actions may be unavailable.</div>}
      {isHome
        ? <main id="main" className="w-full flex-1">{children}</main>
        : <main id="main" className={`mx-auto w-full flex-1 px-5 pb-10 pt-[8.5rem] md:pt-24 ${pathname.startsWith('/admin') || pathname === '/feed' || pathname === '/dashboard' ? 'max-w-6xl' : 'max-w-4xl'}`}>{children}</main>}
      <footer className="hn-foot">
        <div className="hn-w">
          <p className="hn-fname font-display text-xl font-extrabold">{brand.name}</p>
          <p>{brand.disclaimer} Licenses and insurance shown by workers are self-reported and not verified. Some trades, such as electrical, plumbing and HVAC, may need a license in your state: always check it before you hire.</p>
          <p>
            <a href="/services/">Services</a> · <a href="/locations/">Cities</a> · <Link to="/how-it-works/">How it works</Link> · <a href="/pricing/">Pricing</a> · <a href="/blog">Blog</a><br />
            {!user && <><Link to="/signup">Need a worker? Post a request</Link> · </>}<Link to="/legal/terms">Terms</Link> · <Link to="/legal/privacy">Privacy</Link> · <Link to="/legal/guidelines">Community Guidelines</Link> · <Link to="/legal/disclaimer">Disclaimer</Link>{user && <InviteLink footer />} <InstallButton variant="footer" />
           {/@/.test(brand.supportEmail) && <> · <a href={`mailto:${brand.supportEmail}`}>Contact</a> · <a href={`mailto:${brand.supportEmail}?subject=${encodeURIComponent('Delete my account')}&body=${encodeURIComponent('Please delete my account and my data. The email on my account is: ')}`}>Delete my account</a></>}
          </p>
        </div>
      </footer>
    </div>
  )
}
