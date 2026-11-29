import { useEffect, useState } from 'react'
import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { auth, db } from './firebase'
import { adminWrite } from './admin'
import { DEFAULT_CONFIG, getAppConfig } from './catalog'
import type { AppConfig, ReferralDoc, Role } from './types'

// Invite program. The link is /signup?ref=<inviter uid>. The code is remembered for 30 days, so a visitor can browse first and sign up later.
const KEY = 'hn-ref'
const KEEP_MS = 30 * 864e5
const CODE = /^[A-Za-z0-9]{20,40}$/

export const isRefCode = (v: unknown): v is string => typeof v === 'string' && CODE.test(v)
export const inviteLink = (uid: string, origin = location.origin) => `${origin}/signup?ref=${uid}`

/** Called once when the app starts: keeps the inviter from ?ref= (nothing else on the page is touched). */
export function captureRef(search = location.search): void {
  try {
    const c = new URLSearchParams(search).get('ref')
    if (isRefCode(c)) localStorage.setItem(KEY, JSON.stringify({ c, t: Date.now() }))
  } catch { /* storage blocked: the invite simply isn't remembered */ }
}
export function readRef(): string | null {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || 'null') as { c?: unknown; t?: number } | null
    if (o && isRefCode(o.c) && typeof o.t === 'number' && Date.now() - o.t < KEEP_MS) return o.c
  } catch { /* unreadable: treated as no invite */ }
  return null
}
const clearRef = () => { try { localStorage.removeItem(KEY) } catch { /* nothing stored */ } }

/** Right after sign-up: records who invited this new person. Best effort: a wrong or old code, or any error, never affects the sign-up itself. */
export async function claimReferral(role: Role): Promise<void> {
  const inviter = readRef()
  const me = auth.currentUser
  if (!inviter || !me) return
  try {
    if (inviter !== me.uid) await setDoc(doc(db, `referrals/${me.uid}`), { inviterId: inviter, inviteeRole: role, status: 'pending', createdAt: serverTimestamp() })
  } catch { /* not allowed (already invited, account too old, unknown inviter) */ }
  clearRef()
}

const withId = (d: { id: string; data(): unknown }) => ({ ...(d.data() as Omit<ReferralDoc, 'id'>), id: d.id }) as ReferralDoc

/** People I invited (what the inviter sees). */
export async function myInvites(uid: string): Promise<ReferralDoc[]> {
  const s = await getDocs(query(collection(db, 'referrals'), where('inviterId', '==', uid), limit(200)))
  return s.docs.map(withId)
}
/** The invitation that brought me here, if any. */
export async function myInvitation(uid: string): Promise<ReferralDoc | null> {
  const d = await getDoc(doc(db, 'referrals', uid))
  return d.exists() ? withId(d) : null
}
/** Admin: invitations in one state (a single-field query, so no extra index is needed). */
export async function listReferrals(status: ReferralDoc['status']): Promise<ReferralDoc[]> {
  const s = await getDocs(query(collection(db, 'referrals'), where('status', '==', status), limit(100)))
  return s.docs.map(withId).sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis())
}
/** Admin: approve (freezes today's percentages and days into the document) or reject. */
export function decideReferral(adminId: string, id: string, approve: false | Pick<AppConfig, 'referralInviterPct' | 'referralInviteePct' | 'referralRewardDays'>) {
  return adminWrite(adminId, approve ? 'referral-reward' : 'referral-reject', `referrals/${id}`, (b) => {
    b.update(doc(db, `referrals/${id}`), approve
      ? { status: 'rewarded', adminId, rewardedAt: serverTimestamp(), inviterPct: approve.referralInviterPct, inviteePct: approve.referralInviteePct, days: approve.referralRewardDays }
      : { status: 'rejected', adminId })
  })
}

/** The program settings (cached for a few minutes by getAppConfig); null until loaded. */
export function useReferralConfig(): AppConfig | null {
  const [cfg, setCfg] = useState<AppConfig | null>(null)
  useEffect(() => { getAppConfig().then(setCfg).catch(() => setCfg(DEFAULT_CONFIG)) }, [])
  return cfg
}
