import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reportError } from '../lib/monitoring'

/** Last safety net: if a page crashes while rendering, show a short message with a way out instead of a blank screen, and report the crash. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportError(error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="mt-2 text-sm text-mu">The page hit an unexpected problem. Reloading usually fixes it.</p>
        <p className="mt-4 text-sm">
          <button type="button" className="underline" onClick={() => window.location.reload()}>Reload the page</button>
          {' · '}
          <a className="underline" href="/">Go to the home page</a>
        </p>
      </div>
    )
  }
}
