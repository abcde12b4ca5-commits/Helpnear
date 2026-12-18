// The only file that imports the Sentry SDK. monitoring.ts loads it with import(), so it becomes its own file that is fetched after the page starts.
// Named imports (not `import *`) so the bundler can drop every part of the SDK that is not used here.
export { init, withScope, captureException } from '@sentry/browser'
