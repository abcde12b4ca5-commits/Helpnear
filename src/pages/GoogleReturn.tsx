import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { friendlyError } from '../lib/errors'
import { OwnReturnError, type OwnDebug } from '../lib/googleFlow'
import { Spinner, btn } from '../components/ui'

const yn = (v: boolean) => (v ? 'yes' : 'NO')
function technical(e: unknown): string {
  if (e instanceof OwnReturnError) {
    const d: OwnDebug = e.debug
    return `saved request: ${yn(d.savedRequest)} · answer in address: ${yn(d.hasHash)} · state matches: ${yn(d.stateMatches)} · token received: ${yn(d.hasToken)} · google error: ${d.googleError ?? 'none'}`
  }
  const x = e as { code?: string; name?: string; message?: string }
  return [x?.code, x?.name, x?.message].filter(Boolean).join(' · ').slice(0, 300) || String(e).slice(0, 300)
}

/** Where Google sends the person back to on phones. It shows each step, and if something fails it shows why (in plain words and in a short technical line). */
export default function GoogleReturn() {
  const { finishOwnGoogleReturn } = useAuth()
  const [step, setStep] = useState('Reading Google\u2019s answer…')
  const [fail, setFail] = useState<{ message: string; detail: string } | null>(null)
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current) return
    ran.current = true
    finishOwnGoogleReturn(window.location.hash, setStep).catch((e) => setFail({ message: friendlyError(e), detail: technical(e) }))
  }, [finishOwnGoogleReturn])
  if (!fail) return <div className="mx-auto max-w-md space-y-2 text-center"><Spinner label={step} /></div>
  return (
    <div className="mx-auto max-w-md space-y-3" role="alert">
      <h1 className="text-xl">Google sign-in did not finish</h1>
      <p className="text-sm">{fail.message}</p>
      <p className="ad-ltr break-words rounded-xl bg-bg p-2 text-xs text-mu">{fail.detail}</p>
      <Link to="/login" className={btn}>Back to sign in</Link>
    </div>
  )
}
