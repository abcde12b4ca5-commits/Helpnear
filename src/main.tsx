import './lib/translateSafety' // first: keeps the page alive when the browser translates it (see the file)
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './lib/auth'
import { captureRef } from './lib/referrals'
import { loadAnalytics } from './lib/analytics'
import { initMonitoring } from './lib/monitoring'
import ErrorBoundary from './components/ErrorBoundary'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/plus-jakarta-sans/latin-800.css'
import './index.css'

captureRef() // remembers the inviter when the page was opened from an invite link
loadAnalytics() // visit counts, only when VITE_CF_BEACON_TOKEN is set
initMonitoring() // error reports to Sentry, only when VITE_SENTRY_DSN is set

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
