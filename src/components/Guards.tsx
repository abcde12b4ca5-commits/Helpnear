import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import type { Role } from '../lib/types'
import { Spinner } from './ui'

export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { user, profile, worker, loading } = useAuth()
  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace />
  if (!profile) return <p className="text-sm text-danger-tx" role="alert">We could not load your profile right now (the service may be busy or you may be offline). Please refresh the page in a minute.</p>
  if (profile.status === 'suspended') return <p className="text-sm text-danger-tx" role="alert">Your account is suspended.</p>
  if (profile.role !== role) return <Navigate to="/" replace />
  if (role === 'worker' && !worker?.matchKeys) return <Navigate to="/onboarding" replace /> // no profile, or an old profile without ZIP + radius
  return <>{children}</>
}

export function RequireWorkerOnboarding({ children }: { children: ReactNode }) {
  const { user, profile, loading } = useAuth()
  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace />
  if (profile?.role !== 'worker') return <Navigate to="/" replace />
  return <>{children}</>
}

/** Any signed-in client or worker (a worker still needs a profile). */
export function RequireAnyRole({ children }: { children: ReactNode }) {
  const { user, profile, worker, loading } = useAuth()
  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace />
  if (!profile) return <p className="text-sm text-danger-tx" role="alert">We could not load your profile right now (the service may be busy or you may be offline). Please refresh the page in a minute.</p>
  if (profile.status === 'suspended') return <p className="text-sm text-danger-tx" role="alert">Your account is suspended.</p>
  if (profile.role === 'worker' && !worker?.matchKeys) return <Navigate to="/onboarding" replace />
  return <>{children}</>
}
