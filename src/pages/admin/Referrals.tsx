import { useEffect, useState } from 'react'
import { collection, doc, getCountFromServer, getDoc, query, where } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { useAuth } from '../../lib/auth'
import { DEFAULT_CONFIG, getAppConfig } from '../../lib/catalog'
import { friendlyError } from '../../lib/errors'
import { decideReferral, listReferrals } from '../../lib/referrals'
import { Empty, ErrorBox, Spinner, btn, btnGhost } from '../../components/ui'
import type { AppConfig, ReferralDoc } from '../../lib/types'

type Person = { name: string; email: string }
type Extra = { inviter: Person; invitee: Person; reviews: number | null }
const STATES: [ReferralDoc['status'], string][] = [['pending', 'بانتظار المراجعة'], ['rewarded', 'تمت المكافأة'], ['rejected', 'مرفوضة']]
const day = (t: { toDate(): Date } | null | undefined) => (t ? t.toDate().toLocaleDateString('ar-EG') : '-')

async function person(uid: string): Promise<Person> {
  const d = await getDoc(doc(db, 'users', uid))
  const u = d.data() as { displayName?: string; email?: string } | undefined
  return { name: u?.displayName || '—', email: u?.email || uid }
}

export default function Referrals() {
  const { user } = useAuth()
  const [status, setStatus] = useState<ReferralDoc['status']>('pending')
  const [rows, setRows] = useState<ReferralDoc[] | null>(null)
  const [extra, setExtra] = useState<Record<string, Extra>>({})
  const [cfg, setCfg] = useState<AppConfig>(DEFAULT_CONFIG)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const [tick, setTick] = useState(0) // bumped after an approval or rejection to reload the list
  useEffect(() => { getAppConfig().then(setCfg).catch(() => undefined) }, [])
  useEffect(() => {
    let stale = false
    ;(async () => {
      try {
        const list = await listReferrals(status)
        const more: Record<string, Extra> = {}
        // Names and e-mails (and, for a worker, how many reviews they have so far, a sign they finished jobs) so the decision needs no digging.
        await Promise.all(list.map(async (r) => {
          const [inviter, invitee, w] = await Promise.all([person(r.inviterId), person(r.id), r.inviteeRole === 'worker' ? getDoc(doc(db, 'workers', r.id)) : Promise.resolve(null)])
          more[r.id] = { inviter, invitee, reviews: w && w.exists() ? Number((w.data() as { ratingCount?: number }).ratingCount ?? 0) : null }
        }))
        if (!stale) { setExtra(more); setRows(list) }
      } catch (e) { if (!stale) { setErr(friendlyError(e)); setRows([]) } }
    })()
    return () => { stale = true }
  }, [status, tick])

  async function decide(r: ReferralDoc, approve: boolean) {
    if (!user || busy) return
    if (approve) {
      const c = await getCountFromServer(query(collection(db, 'referrals'), where('inviterId', '==', r.inviterId), where('status', '==', 'rewarded')))
      if (c.data().count >= cfg.referralMaxPerUser) { setErr(`وصل صاحب الدعوة إلى الحد الأقصى (${cfg.referralMaxPerUser} دعوات مكافأة). ارفض هذه الدعوة أو ارفع الحد من الإعدادات.`); return }
      if (!window.confirm(`اعتماد المكافأة؟ خصم ${cfg.referralInviterPct}% لصاحب الدعوة و${cfg.referralInviteePct}% للمدعو لمدة ${cfg.referralRewardDays} يومًا بعد تشغيل الرسوم.`)) return
    } else if (!window.confirm('رفض هذه الدعوة؟ لن تُمنح أي مكافأة.')) return
    setBusy(r.id); setErr(null); setMsg(null)
    try {
      await decideReferral(user.uid, r.id, approve ? cfg : false)
      setMsg(approve ? 'تم اعتماد المكافأة.' : 'تم رفض الدعوة.')
      setTick((t) => t + 1)
    } catch (e) { setErr(friendlyError(e)) } finally { setBusy(null) }
  }

  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-ln p-3 text-sm" role="note">
        {cfg.referralEnabled ? 'نظام الدعوات مفعّل.' : 'نظام الدعوات متوقف حاليًا (فعّله من الإعدادات).'} المكافأة وعد بخصم على رسوم مستقبلية ({cfg.referralInviterPct}% لصاحب الدعوة و{cfg.referralInviteePct}% للمدعو لمدة {cfg.referralRewardDays} يومًا)، ولا تُدفع أموال الآن. اعتمدها بعد التأكد أن المدعو أنهى أول عمل مؤكد وأن الحسابين لشخصين مختلفين.
      </p>
      <div className="ad-seg" role="group" aria-label="حالة الدعوات">
        {STATES.map(([k, label]) => <button key={k} type="button" aria-pressed={status === k} onClick={() => { setRows(null); setErr(null); setMsg(null); setStatus(k) }}>{label}</button>)}
      </div>
      <ErrorBox message={err} />
      {msg && <p role="status" className="text-sm text-ac">{msg}</p>}
      {!rows ? <Spinner label="جارٍ التحميل..." /> : rows.length === 0 ? <Empty>لا توجد دعوات في هذه الحالة.</Empty> : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const x = extra[r.id]
            return (
              <li key={r.id} className="hn-card space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p><b>المدعو:</b> {x?.invitee.name} <span className="ad-ltr text-mu">{x?.invitee.email}</span> · {r.inviteeRole === 'worker' ? 'مقدّم خدمة' : 'عميل'}{x?.reviews != null && ` · تقييمات: ${x.reviews}`}</p>
                    <p><b>صاحب الدعوة:</b> {x?.inviter.name} <span className="ad-ltr text-mu">{x?.inviter.email}</span></p>
                    <p className="text-mu">تاريخ الدعوة: {day(r.createdAt)}{r.status === 'rewarded' && ` · اعتُمدت ${day(r.rewardedAt)}: ${r.inviterPct}% و${r.inviteePct}% لمدة ${r.days} يومًا`}</p>
                  </div>
                  {r.status === 'pending' && (
                    <div className="flex gap-2">
                      <button type="button" className={btn} disabled={busy !== null} onClick={() => decide(r, true)}>اعتماد المكافأة</button>
                      <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => decide(r, false)}>رفض</button>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
