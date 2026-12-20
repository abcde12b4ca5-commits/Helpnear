import { useEffect, useState } from 'react'
import { doc } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { useAuth } from '../../lib/auth'
import { adminWrite } from '../../lib/admin'
import { clearCache } from '../../lib/cache'
import { DEFAULT_CONFIG, getAppConfig } from '../../lib/catalog'
import { friendlyError } from '../../lib/errors'
import { runPolicyNow } from '../../lib/discipline'
import { ErrorBox, Field, btn, btnGhost, input } from '../../components/ui'
import type { AppConfig } from '../../lib/types'

const BOOLS: [keyof AppConfig, string][] = [
  ['signupOpen', 'التسجيل مفتوح'], ['maintenanceMode', 'وضع الصيانة (شريط تنبيه لكل المستخدمين)'],
  ['feesEnabled', 'الباقات مفعّلة (عدّ الطلبات وإيقاف الحساب عند انتهاء الرصيد، أضف الباقات من تبويب «الباقات» قبل التفعيل)'],
  ['autoRulesEnabled', 'قواعد الاستخدام العادل التلقائية مفعّلة (تحرير وتأكيد تلقائي ومخالفات وتجميد)'],
  ['referralEnabled', 'نظام الدعوات مفعّل (يظهر للمستخدمين، والمكافأة طلبات مجانية)'],
  ['noResponseStrikes', 'العامل الذي يقبل الطلب ولا يتفق على سعر في الوقت المحدد يحصل على مخالفة'],
]
const NUMS: [keyof AppConfig, string, number, number][] = [
  ['maxWorkersPerRequest', 'أقصى عدد عمّال يطلبهم العميل (الحد في القواعد: 10)', 1, 10], 
  ['maxCategoriesPerWorker', 'أقصى عدد خدمات لكل عامل (الحد في القواعد: 5)', 1, 5],
  ['freeRequestsPerClient', 'الطلبات المجانية لكل عميل (محجوزة)', 0, 1000],
  ['referralFreeJobs', 'الدعوات: عدد الطلبات المجانية التي يأخذها من دعا عميلًا جديدًا (تُمنح بعد أول طلب مؤكد للعميل)', 0, 1000],
  ['referralMaxPerUser', 'الدعوات: أقصى عدد دعوات تُكافأ لكل شخص', 1, 1000],
  ['referralBadgeAt', 'الدعوات: عدد الدعوات المكافأة التي تمنح شارة Community builder', 1, 1000],
  ['penaltyWindowDays', 'الاستخدام العادل: عدد الأيام التي تُحسب فيها المخالفات', 7, 180],
  ['clientFreezeAt', 'الاستخدام العادل: مخالفات العميل التي توقف نشر الطلبات', 1, 20], ['clientReviewAt', 'الاستخدام العادل: مخالفات العميل التي تحوّل الحساب للمراجعة', 1, 50],
  ['workerFreezeAt', 'الاستخدام العادل: مخالفات العامل التي توقف قبول الطلبات', 1, 20], ['workerReviewAt', 'الاستخدام العادل: مخالفات العامل التي تحوّل الحساب للمراجعة', 1, 50],
  ['freezeDays', 'الاستخدام العادل: عدد أيام تجميد الحساب', 1, 90],
  ['noResponseHours', 'الاستخدام العادل: تحرير العامل الذي لم يتفق على سعر بعد (ساعات)', 1, 720],
  ['autoConfirmDays', 'الاستخدام العادل: تأكيد العمل "المنجز" تلقائيًا بعد (أيام صمت العميل)', 1, 60],
  ['noShowAfterHours', 'عدم الحضور: يظهر زر «العامل لم يحضر» للعميل بعد موعد الطلب بكم ساعة', 1, 24],
  ['noShowFreezeAt', 'عدم الحضور: عدد مرات عدم الحضور التي تجمّد حساب العامل', 1, 20],
  ['noShowFreezeDays', 'عدم الحضور: مدة تجميد الحساب (بالأيام)', 1, 365],
  ['noShowWindowDays', 'عدم الحضور: عدد الأيام التي تُحسب فيها مرات عدم الحضور', 7, 730],
  ['clientCancelGraceMinutes', 'الإلغاء: عدد الدقائق التي يستطيع فيها العميل إلغاء عامل قبل الطلب بالسعر المنشور (أو اتفق معه بعد تفاوض) بدون مخالفة (0 = لا مهلة)', 0, 1440],
  ['disputeAfterReopens', 'الاستخدام العادل: عدد مرات "لم يُنجز بعد" التي تحوّل العمل إلى نزاع', 1, 10],
]

export default function Settings() {
  const { user } = useAuth()
  const [cfg, setCfg] = useState<AppConfig>(DEFAULT_CONFIG)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { clearCache('config'); getAppConfig().then(setCfg).catch((e) => setErr(friendlyError(e))) }, [])

  async function runNow() {
    setErr(null); setMsg(null)
    try {
      const r = await runPolicyNow()
      setMsg(r.disabled ? 'القواعد التلقائية متوقفة (احفظ الإعداد أولًا).' : `تم. تأكيد تلقائي: ${r.autoConfirmed}، تحرير: ${r.released}، مخالفات جديدة: ${r.strikes}، تجميد: ${r.frozen}، للمراجعة: ${r.flagged}، عدم حضور: ${r.noShows ?? 0}، مكافآت دعوات: ${r.referralsRewarded ?? 0}${r.stoppedEarly ? ' (توقف مبكرًا، والباقي في المرة القادمة)' : ''}.`)
    } catch (e) { setErr(e instanceof Error ? e.message : friendlyError(e)) }
  }

  async function save() {
    if (!user) return
    setErr(null); setMsg(null)
    try {
      await adminWrite(user.uid, 'update-config', 'config/app', (b) => b.set(doc(db, 'config/app'), cfg))
      setMsg('تم الحفظ.')
    } catch (e) { setErr(friendlyError(e)) }
  }
  return (
    <div className="max-w-xl space-y-4 hn-card">
      {BOOLS.map(([k, label]) => (
        <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(cfg[k])} onChange={(e) => setCfg({ ...cfg, [k]: e.target.checked })} /> {label}</label>
      ))}
      {NUMS.map(([k, label, min, max]) => (
        <Field key={k} label={label} htmlFor={k}><input id={k} type="number" min={min} max={max} className={input} value={Number(cfg[k])} onChange={(e) => setCfg({ ...cfg, [k]: Math.min(max, Math.max(min, Math.floor(Number(e.target.value)) || min)) })} /></Field>
      ))}
      <fieldset className="space-y-3 rounded-lg border border-bd p-3">
        <legend className="px-1 text-sm font-semibold">الباقات</legend>
        <p className="text-xs text-mu">يبدأ كل مستخدم بعدد طلبات مجانية (مرة واحدة فقط). يُحسب الطلب عند قبول العامل له (للعامل وللعميل). عند انتهاء المجاني وكل ما اشتراه، يتوقف الحساب: العامل لا يقبل طلبات جديدة والعميل لا ينشر طلبات جديدة، حتى لو بقيت طلبات لم تنتهِ. شراء باقة يضيف عدد طلباتها ويعيد الحساب فورًا. إلغاء الطلب يرجّعه للرصيد. أضف الباقات وأسعارها من تبويب «الباقات».</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {([['freeJobsWorker', 'الطلبات المجانية للعامل'], ['freeJobsClient', 'الطلبات المجانية للعميل']] as const).map(([key, label]) => (
            <Field key={key} label={label} htmlFor={key}>
              <input id={key} type="number" min={1} max={100000} className={input} value={Number(cfg[key])} onChange={(e) => setCfg({ ...cfg, [key]: Math.min(100000, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })} />
            </Field>
          ))}
        </div>
      </fieldset>
      <ErrorBox message={err} />
      {msg && <p role="status" className="text-sm text-ac">{msg}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={btn} onClick={save}>حفظ الإعدادات</button>
        <button className={btnGhost} onClick={runNow}>تشغيل قواعد الاستخدام العادل الآن</button>
      </div>
    </div>
  )
}
