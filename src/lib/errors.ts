import { FirebaseError } from 'firebase/app'

export function friendlyError(e: unknown): string {
  if (e instanceof FirebaseError) {
    switch (e.code) {
      case 'auth/email-already-in-use': return 'We could not create the account. If you already have one, sign in or reset your password.'
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found': return 'Incorrect email or password.'
      case 'auth/weak-password': return 'Password must be at least 8 characters.'
      case 'auth/too-many-requests': return 'Too many attempts. Please wait a few minutes and try again.'
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request': return 'Google sign-in was cancelled.'
      case 'auth/popup-blocked': return 'Your browser blocked the Google pop-up. Allow pop-ups for this site and try again.'
      case 'auth/unauthorized-domain': return 'This website address is not authorized for Google sign-in yet.'
      case 'auth/operation-not-allowed': return 'Google sign-in is not enabled yet.'
      case 'auth/account-exists-with-different-credential': return 'We could not sign you in with Google. Try your email and password, or reset your password.'
      case 'auth/network-request-failed': return 'Network error. Check your connection and try again.'
      case 'permission-denied': return 'Not allowed. Wait a minute between posts and try again. If this keeps happening, sign out and back in.'
      case 'failed-precondition': return 'This part of the site is still being set up. Please try again in a few minutes.'
      case 'resource-exhausted': return 'The service is busy right now. Please try again later.'
      case 'unavailable': return 'Service temporarily unavailable. Please try again.'
      default: return 'Something went wrong. Please try again.'
    }
  }
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.'
}
