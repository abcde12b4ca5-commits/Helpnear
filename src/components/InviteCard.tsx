import { Link } from 'react-router-dom'
import { useReferralConfig } from '../lib/referrals'

/** A short invitation to the invite page, shown on the pages people use every day. Nothing is shown while the program is off. */
export default function InviteCard() {
  const cfg = useReferralConfig()
  if (!cfg?.referralEnabled) return null
  return (
    <p className="rounded-xl border border-ln p-3 text-sm" role="note">
      <strong>Invite a new client, get {cfg.referralFreeJobs} free service{cfg.referralFreeJobs === 1 ? '' : 's'}.</strong> You earn them automatically when your friend's first job is confirmed. <Link to="/invite" className="font-bold underline">Get your invite link</Link>
    </p>
  )
}

/** "Invite & earn" entry for the footer and the phone menu. Hidden while the program is off or the person is signed out. */
export function InviteLink({ footer = false, className = '' }: { footer?: boolean; className?: string }) {
  const cfg = useReferralConfig()
  if (!cfg?.referralEnabled) return null
  return footer ? <> · <Link to="/invite">Invite &amp; earn</Link></> : <Link to="/invite" className={className}>Invite &amp; earn</Link>
}
