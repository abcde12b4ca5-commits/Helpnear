import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { friendlyError } from '../lib/errors'
import { ErrorBox, Field, btn, input } from '../components/ui'

/** Password reset: Firebase sends the e-mail. The answer is the same for every address, so this form cannot be used to find out who has an account. */
export default function ForgotPassword() {
  const { resetPassword } = useAuth()
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try { await resetPassword(email); setSent(true) } catch (err) { setError(friendlyError(err)) } finally { setBusy(false) }
  }

  return (
    <div className="hn-auth">
      <div className="hn-orb" style={{ width: 360, height: 360, background: 'var(--ye)', opacity: .4, left: '8%', top: '4%' }} aria-hidden="true" />
      <form onSubmit={submit} className="hn-glass hn-in">
        <div><h1 className="text-3xl">Reset your password</h1><p className="mt-2 text-sm text-mu">Enter the email you signed up with and we will send you a link to choose a new password.</p></div>
        {sent ? (
          <p role="status" className="rounded-xl bg-bg p-3 text-sm">If an account exists for <b>{email.trim()}</b>, a reset link is on its way. Check your inbox and your spam folder. It can take a few minutes.</p>
        ) : (
          <>
            <Field label="Email" htmlFor="email"><input id="email" type="email" autoComplete="email" required className={input} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <ErrorBox message={error} />
            <button className={`${btn} w-full`} disabled={busy}>{busy ? 'Sending...' : 'Send reset link'}</button>
          </>
        )}
        <p className="text-sm text-mu">Signed up with Google? Use <b>Sign in with Google</b> instead: there is no password to reset. <Link to="/login" className="font-semibold text-tx underline">Back to sign in</Link></p>
      </form>
    </div>
  )
}
