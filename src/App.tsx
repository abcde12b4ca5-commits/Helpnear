import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import TermsGate from './components/TermsGate'
import { RequireAnyRole, RequireRole, RequireWorkerOnboarding } from './components/Guards'
import Home from './pages/Home'
const HowItWorks = lazy(() => import('./pages/HowItWorks'))
const Legal = lazy(() => import('./pages/Legal'))
const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'))
const Onboarding = lazy(() => import('./pages/Onboarding'))
const MyProfile = lazy(() => import('./pages/MyProfile'))
const NewRequest = lazy(() => import('./pages/NewRequest'))
const MyRequests = lazy(() => import('./pages/MyRequests'))
const Feed = lazy(() => import('./pages/Feed'))
const WorkerDashboard = lazy(() => import('./pages/WorkerDashboard'))
const WorkerProfile = lazy(() => import('./pages/WorkerProfile'))
const Notifications = lazy(() => import('./pages/Notifications'))
const Plans = lazy(() => import('./pages/Plans'))
const Admin = lazy(() => import('./pages/Admin'))
const Invite = lazy(() => import('./pages/Invite'))
const AuthCheck = lazy(() => import('./pages/AuthCheck'))
const GoogleReturn = lazy(() => import('./pages/GoogleReturn'))

/** Pages the server builds itself (/blog, /services, /locations ...) are not React routes. If a link to one of them was opened
 *  from inside the app (for example from a notification), React Router would say "Page not found" until a refresh.
 *  Here we load the real page from the server instead. Anything else really is a missing page. */
const SERVER_PAGES = /^\/(blog|services|locations|how-it-works\/?$|sitemap|llms)/
function NotFound() {
  const path = window.location.pathname
  const server = SERVER_PAGES.test(path) && !window.location.search.includes('hn-reload')
  useEffect(() => {
    if (server) window.location.replace(`${path}${window.location.search ? `${window.location.search}&` : '?'}hn-reload=1${window.location.hash}`)
  }, [server, path])
  return server ? <p className="text-sm text-mu">Loading...</p> : <p className="text-sm text-mu">Page not found. <a className="underline" href="/">Go to the home page</a>.</p>
}

export default function App() {
  return (
    <Layout>
      <TermsGate>
      <Suspense fallback={<p className="py-8 text-center text-sm text-mu">Loading...</p>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/legal/:id" element={<Legal />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/auth/google" element={<GoogleReturn />} />
        <Route path="/auth-check" element={<AuthCheck />} />
        <Route path="/invite" element={<RequireAnyRole><Invite /></RequireAnyRole>} />
        <Route path="/onboarding" element={<RequireWorkerOnboarding><Onboarding /></RequireWorkerOnboarding>} />
        <Route path="/profile" element={<RequireRole role="worker"><MyProfile /></RequireRole>} />
        <Route path="/post" element={<RequireRole role="client"><NewRequest /></RequireRole>} />
        <Route path="/my-requests" element={<RequireRole role="client"><MyRequests /></RequireRole>} />
        <Route path="/feed" element={<RequireRole role="worker"><Feed /></RequireRole>} />
        <Route path="/dashboard" element={<RequireRole role="worker"><WorkerDashboard /></RequireRole>} />
        <Route path="/claims" element={<Navigate to="/dashboard" replace />} />
        <Route path="/worker/:id" element={<WorkerProfile />} />
        <Route path="/notifications" element={<RequireAnyRole><Notifications /></RequireAnyRole>} />
        <Route path="/plans" element={<RequireAnyRole><Plans /></RequireAnyRole>} />
        <Route path="/admin" element={<Admin />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      </TermsGate>
    </Layout>
  )
}
