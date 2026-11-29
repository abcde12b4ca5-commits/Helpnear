import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { inviteLink, myInvitation, myInvites, useReferralConfig } from '../lib/referrals'
import PageHeader from '../components/PageHeader'
import { Spinner, btn, btnGhost, card, input } from '../components/ui'
import type { ReferralDoc } from '../lib/types'

const date = (d: ReferralDoc['rewardedAt']) => (d ? d.toDate().toLocaleDateString('en-US', { dateStyle: 'medium' }) : '')

export default function Invite() {
  const { user } = useAuth()
  const cfg = useReferralConfig()
  const [mine, setMine] = useState<ReferralDoc[] | null>(null)
  const [invitation, setInvitation] = useState<ReferralDoc | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!user) return
    myInvites(user.uid).then(setMine).catch(() => setMine([]))
    myInvitation(user.uid).then(setInvitation).catch(() => setInvitation(null))
  }, [user])
  if (!user || !cfg) return <Spinner />
  const link = inviteLink(user.uid)
  const rewarded = (mine ?? []).filter((r) => r.status === 'rewarded')
  const pending = (mine ?? []).filter((r) => r.status === 'pending')
  const hasBadge = rewarded.length >= cfg.referralBadgeAt
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  async function copy() {
    try { await navigator.clipboard.writeText(link); setNote('Link copied.') } catch { setNote('Press and hold the link above to copy it.') }
  }
  async function share() {
    try { await navigator.share({ title: 'Helpnear', text: 'Post a home job or find work near you on Helpnear. It is free to use.', url: link }) } catch { /* closed without sharing */ }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Invite & earn" sub="Share Helpnear with a client or a worker. When their first job is confirmed, you both get a discount on future platform fees." />
      {!cfg.referralEnabled && <p className={`${card} text-sm`} role="status">The invite program is not open yet. Check back soon.</p>}
      {cfg.referralEnabled && (
        <>
          <section className={`${card} space-y-3`} aria-label="Your invite link">
            <h2 className="text-lg">Your invite link</h2>
            <input readOnly className={`${input} w-full`} value={link} dir="ltr" aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btn} onClick={copy}>Copy link</button>
              {canShare && <button type="button" className={btnGhost} onClick={share}>Share</button>}
              {note && <span className="text-sm text-mu" role="status">{note}</span>}
            </div>
          </section>

          <section className={`${card} space-y-2`} aria-label="How it works">
            <h2 className="text-lg">How it works</h2>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Send your link to a client who needs help at home, or to a worker looking for jobs.</li>
              <li>They sign up with your link.</li>
              <li>After their first job is confirmed and we review it, <strong>you get {cfg.referralInviterPct}% off</strong> and <strong>they get {cfg.referralInviteePct}% off</strong> platform fees for {cfg.referralRewardDays} days once fees start.</li>
            </ol>
          </section>

          <section className={`${card} space-y-2`} aria-label="Your invites">
            <h2 className="text-lg">Your invites</h2>
            {mine === null ? <p className="text-sm text-mu">Loading…</p> : (
              <>
                <p className="text-sm">Invited: <strong>{mine.length}</strong> · Waiting for review: <strong>{pending.length}</strong> · Rewarded: <strong>{rewarded.length}</strong></p>
                <p className="text-sm text-mu">
                  {hasBadge ? '🏅 You are a Community builder. Thank you for growing Helpnear.' : `Rewarded invites toward the Community builder badge: ${rewarded.length} of ${cfg.referralBadgeAt}.`}
                </p>
                {rewarded.length > 0 && (
                  <ul className="space-y-1 text-sm">
                    {rewarded.map((r) => <li key={r.id}>{r.inviterPct}% off platform fees for {r.days} days once fees start (approved {date(r.rewardedAt)}).</li>)}
                  </ul>
                )}
              </>
            )}
          </section>
        </>
      )}

      {invitation && (
        <section className={`${card} text-sm`} aria-label="Your invitation" role="note">
          {invitation.status === 'pending' && <>You were invited to Helpnear. After your first job is confirmed and reviewed, you get {cfg.referralInviteePct}% off platform fees for {cfg.referralRewardDays} days once fees start.</>}
          {invitation.status === 'rewarded' && <>You earned {invitation.inviteePct}% off platform fees for {invitation.days} days once fees start (approved {date(invitation.rewardedAt)}).</>}
          {invitation.status === 'rejected' && <>Your invitation was not eligible for a reward.</>}
        </section>
      )}

      <p className="text-xs text-mu">
        Rewards are discounts on future platform fees. They have no cash value, cannot be transferred, and start only when fees are switched on. Helpnear currently charges no platform fee. Rewards are approved by our team after review; we may refuse or cancel rewards for self-invites, duplicate or fake accounts, or misuse.
      </p>
    </div>
  )
}
