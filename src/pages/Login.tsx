import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { friendlyError } from '../lib/errors'
import { ErrorBox, Field, btn, input } from '../components/ui'
import GoogleButton, { OrDivider } from '../components/GoogleButton'
import { takeError } from '../lib/googleFlow'

export default function Login() {
  const { signIn, signInWithGoogle } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  // Back to the page they were trying to open (set by the route guards). Only an in-site path counts: never "//host" or a login page.
  const from = (loc.state as { from?: unknown } | null)?.from
  const back = typeof from === 'string' && /^\/(?!\/|login|signup|forgot-password)/.test(from) ? from : '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(takeError) // a failed Google sign-in that went through the redirect flow leaves its message here
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try { await signIn(email.trim(), password); nav(back, { replace: true }) } catch (err) { setError(friendlyError(err)) } finally { setBusy(false) }
  }
  async function google() {
    setBusy(true); setError(null)
    try { await signInWithGoogle(); nav(back, { replace: true }) } catch (err) { setError(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <div className="hn-auth">
    <div className="hn-orb" style={{ width: 360, height: 360, background: 'var(--ye)', opacity: .4, left: '8%', top: '4%' }} aria-hidden="true" />
    <div className="hn-orb" style={{ width: 260, height: 260, background: 'var(--ye)', opacity: .18, right: '10%', bottom: '2%', animationDelay: '-6s' }} aria-hidden="true" />
    <form onSubmit={submit} className="hn-glass hn-in">
      <div><h1 className="text-3xl">Sign in</h1><p className="mt-2 text-sm text-mu">Welcome back.</p></div>
      <Field label="Email" htmlFor="email"><input id="email" type="email" autoComplete="email" required className={input} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" htmlFor="password"><input id="password" type="password" autoComplete="current-password" required className={input} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <p className="-mt-2 text-right text-sm"><Link to="/forgot-password" className="font-semibold text-tx underline">Forgot your password?</Link></p>
      <ErrorBox message={error} />
      <button className={`${btn} w-full`} disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
      <OrDivider />
      <GoogleButton label="Sign in with Google" busy={busy} onClick={google} />
      <p className="text-sm text-mu">New here? <Link to="/signup" className="font-semibold text-tx underline">Create an account</Link></p>
    </form>
    </div>
  )
}
