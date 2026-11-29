import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Spinner } from '../components/ui'

/** Where Google sends the person back to in the installed app. AuthProvider finishes the sign-in and moves on; this page only shows that something is happening. */
export default function GoogleReturn() {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 12_000); return () => clearTimeout(t) }, [])
  return (
    <div className="mx-auto max-w-md space-y-3 text-center">
      <Spinner label="Signing you in…" />
      {slow && <p className="text-sm text-mu">This is taking longer than usual. <Link to="/login" className="underline">Back to sign in</Link></p>}
    </div>
  )
}
