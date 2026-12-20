import { Timestamp, doc, getDoc, type DocumentSnapshot } from 'firebase/firestore'
import { db } from './firebase'

/**
 * Called only after Firestore refused a new post (permission-denied). A refused batch says nothing about WHY, so this reads the documents the
 * posting rule depends on and reports what is actually wrong. Every line is a fact read from Firestore, not a guess.
 * An empty problem list is turned into one last line: the data is fine, so the published rules differ from firebase/firestore.rules.
 */
export async function diagnosePostDenied(uid: string, state: string, categoryIds: string[]): Promise<string[]> {
  const problems: string[] = []
  let readRefused = false
  const read = async (path: string): Promise<DocumentSnapshot | null> => {
    try { return await getDoc(doc(db, path)) } catch (e) {
      const code = (e as { code?: string }).code ?? 'error'
      if (code === 'permission-denied') readRefused = true
      problems.push(`Reading ${path} failed (${code}).`)
      return null
    }
  }

  const cfg = await read('config/app')
  if (cfg && !cfg.exists()) problems.push('The document config/app does not exist in Firestore. The posting rule reads it, so every post is refused until it is created (run the seed, or add it by hand).')
  const feesOn = cfg?.exists() && cfg.data()?.feesEnabled === true

  const user = await read(`users/${uid}`)
  if (user && !user.exists()) problems.push(`Your profile document users/${uid} does not exist.`)
  if (user?.exists()) {
    const u = user.data() as { role?: string; status?: string; frozenUntil?: Timestamp | null }
    if (u.role !== 'client') problems.push(`This account is a "${u.role ?? 'missing'}" account. Only a "client" account can post. Sign in with a client account.`)
    if (u.status !== 'active') problems.push(`This account's status is "${u.status ?? 'missing'}", it must be "active".`)
    if (u.frozenUntil && u.frozenUntil.toMillis() > Date.now()) problems.push('This account is frozen until ' + u.frozenUntil.toDate().toLocaleString('en-US') + '.')
  }

  for (const id of [...new Set(categoryIds)]) {
    const c = await read(`categories/${id}`)
    if (!c) continue
    if (!c.exists()) { problems.push(`The service "${id}" does not exist in Firestore (categories/${id}).`); continue }
    const d = c.data() as { enabled?: boolean; disabledStates?: string[] }
    if (d.enabled !== true) problems.push(`The service "${id}" is not enabled (its "enabled" field is ${String(d.enabled)}).`)
    if (d.disabledStates?.includes(state)) problems.push(`The service "${id}" is switched off in ${state}.`)
  }

  if (feesOn) {
    const b = await read(`billing/${uid}`)
    if (b?.exists()) {
      const bd = b.data() as { cCount?: number; cBought?: number }
      const free = Number((cfg?.data() as { freeJobsClient?: number } | undefined)?.freeJobsClient ?? 10)
      if ((bd.cCount ?? 0) >= free + (bd.cBought ?? 0)) problems.push('The free services are used up and no plan was bought (plans are switched on).')
    }
  }

  if (readRefused) problems.push('Even reading was refused: Firestore (or App Check) blocks this site before the posting rule is reached. Check App Check enforcement and that this site address is allowed.')
  if (problems.length === 0) problems.push('config/app, this account and the services are all correct. The only thing left is that the Firestore rules published in Firebase are not the same as firebase/firestore.rules in the project: publish them (Firebase console > Firestore > Rules).')
  return problems
}
