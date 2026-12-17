import { useEffect, useState } from 'react'
import { doc } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { useAuth } from '../../lib/auth'
import { adminWrite } from '../../lib/admin'
import { clearCache } from '../../lib/cache'
import { getCategories } from '../../lib/catalog'
import { friendlyError } from '../../lib/errors'
import { ErrorBox, Spinner, btn, btnGhost, card, input } from '../../components/ui'
import type { Category } from '../../lib/types'
import starter from '../../config/starter-categories.json'

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const states = (s: string) => [...new Set(s.split(/[ ,]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)))]
const words = (s: string) => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
// Services that absorbed others (house cleaning now includes windows and trash bins, and so on).
const MERGE_PARENTS = new Set(['house-cleaning', 'lawn-care', 'pet-sitting', 'furniture-assembly'])
const blank = (id: string, name: string): Category => ({ id, name, enabled: false, riskLevel: 'low', requiresLicenseCheck: false, allowedServices: [], blockedKeywords: [], notes: '', disabledStates: [] })

function Row({ cat, onSaved, onError }: { cat: Category; onSaved: () => void; onError: (m: string) => void }) {
  const { user } = useAuth()
  const [c, setC] = useState(cat)
  const [services, setServices] = useState(cat.allowedServices.join('\n'))
  const [blocked, setBlocked] = useState(cat.blockedKeywords.join(', '))
  const [off, setOff] = useState((cat.disabledStates ?? []).join(', '))
  async function save() {
    if (!user) return
    const { id, ...data } = { ...c, allowedServices: lines(services), blockedKeywords: words(blocked), disabledStates: states(off) }
    try { await adminWrite(user.uid, 'update-category', `categories/${id}`, (b) => b.set(doc(db, `categories/${id}`), data)); onSaved() } catch (e) { onError(friendlyError(e)) }
  }
  return (
    <li className={`${card} space-y-2`}>
      <div className="flex flex-wrap items-center gap-3">
        <strong className="text-sm">{c.name}</strong><code className="text-xs text-mu ad-ltr">{c.id}</code>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} /> مفعّلة</label>
        <select aria-label="مستوى الخطورة" dir="ltr" className={`${input} w-auto`} value={c.riskLevel} onChange={(e) => setC({ ...c, riskLevel: e.target.value as Category['riskLevel'] })}>
          <option value="low">منخفض</option><option value="regulated">منظَّم (يحتاج ترخيصًا)</option><option value="high">مرتفع</option>
        </select>
      </div>
      {(c.riskLevel !== 'low' || c.requiresLicenseCheck) && <p className="text-xs text-mu">خدمة منظَّمة أو عالية الخطورة: الموقع لا يتحقق من أي ترخيص. كل عامل يكتب بيانات ترخيصه بنفسه ويظهر للعميل كمعلومة «غير موثّقة».</p>}
      <textarea aria-label="الخدمات المسموحة، واحدة في كل سطر" dir="ltr" rows={3} className={input} value={services} onChange={(e) => setServices(e.target.value)} />
      <input aria-label="الكلمات المحظورة، مفصولة بفواصل" dir="ltr" className={input} placeholder="الكلمات المحظورة، مفصولة بفواصل" value={blocked} onChange={(e) => setBlocked(e.target.value)} />
      <input aria-label="الولايات التي تتوقف فيها هذه الخدمة" dir="ltr" className={input} placeholder="الولايات التي تتوقف فيها الخدمة، مثل NY, CA (فارغ = متاحة في كل مكان)" value={off} onChange={(e) => setOff(e.target.value)} />
      <input aria-label="ملاحظات" className={input} placeholder="ملاحظات" value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} />
      <button className={btnGhost} onClick={save}>حفظ</button>
    </li>
  )
}

export default function Categories() {
  const { user } = useAuth()
  const [cats, setCats] = useState<Category[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [newId, setNewId] = useState('')
  const [newName, setNewName] = useState('')
  const reload = () => { clearCache('categories'); getCategories({ fresh: true }).then(setCats).catch((e) => setErr(friendlyError(e))) }
  useEffect(() => { getCategories({ fresh: true }).then(setCats).catch((e) => setErr(friendlyError(e))) }, [])

  async function add() {
    if (!user || !/^[a-z0-9-]{2,60}$/.test(newId) || !newName.trim()) { setErr('استخدم معرّفًا بحروف إنجليزية صغيرة (حروف وأرقام وشرطات) واسمًا.'); return }
    const { id, ...data } = blank(newId, newName.trim())
    try { await adminWrite(user.uid, 'create-category', `categories/${id}`, (b) => b.set(doc(db, `categories/${id}`), data)); setNewId(''); setNewName(''); reload() } catch (e) { setErr(friendlyError(e)) }
  }
  const [info, setInfo] = useState<string | null>(null)
  // What the standard list says should change in your database: services you do not have yet, merged services that must be switched off,
  // and the wording of the services that absorbed them (or that are still closed and so safe to refresh). Open services you edited yourself are never overwritten.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const std = starter as Category[]
  const missing = cats ? std.filter((s) => !cats.some((c) => c.id === s.id)) : []
  const retire = cats ? std.filter((s) => s.notes.startsWith('Merged into') && cats.some((c) => c.id === s.id && c.enabled)) : []
  const refresh = cats ? std.filter((s) => {
    const c = cats.find((x) => x.id === s.id)
    if (!c || s.notes.startsWith('Merged into')) return false
    if (!(MERGE_PARENTS.has(s.id) || !c.enabled)) return false
    return !same([c.name, c.allowedServices, c.blockedKeywords, c.notes], [s.name, s.allowedServices, s.blockedKeywords, s.notes])
  }) : []
  const total = missing.length + retire.length + refresh.length
  async function applyStandard() {
    if (!user || total === 0) return
    setErr(null); setInfo(null)
    try {
      await adminWrite(user.uid, 'sync-starter-services', `categories/(${total})`, (b) => {
        missing.forEach(({ id, ...data }) => b.set(doc(db, `categories/${id}`), data))
        retire.forEach(({ id }) => b.update(doc(db, `categories/${id}`), { enabled: false }))
        refresh.forEach((s) => b.update(doc(db, `categories/${s.id}`), { name: s.name, allowedServices: s.allowedServices, blockedKeywords: s.blockedKeywords, notes: s.notes }))
      })
      setInfo(`تم: ${missing.length} خدمة أُضيفت، ${retire.length} خدمة مدمجة أُوقفت، ${refresh.length} خدمة حُدّثت.`); reload()
    } catch (e) { setErr(friendlyError(e)) }
  }
  if (!cats) return err ? <ErrorBox message={err} /> : <Spinner label="جارٍ التحميل..." />
  return (
    <div className="space-y-4">
      <ErrorBox message={err} />
      {total > 0 && (
        <div className={`${card} space-y-2`}>
          <p className="text-sm"><strong>تحديث الخدمات القياسية ({total} تغيير)</strong></p>
          <ul className="list-disc pr-5 text-sm">
            {missing.length > 0 && <li>{missing.length} خدمة غير موجودة في قاعدة بياناتك (تُضاف متوقفة): {missing.map((m) => m.name).join('، ')}.</li>}
            {retire.length > 0 && <li>{retire.length} خدمة اندمجت في خدمة أوسع وستُوقف: {retire.map((m) => m.name).join('، ')}.</li>}
            {refresh.length > 0 && <li>{refresh.length} خدمة سيتحدّث اسمها ووصف أعمالها: {refresh.map((m) => m.name).join('، ')}.</li>}
          </ul>
          <button className={btn} onClick={applyStandard}>تطبيق التحديث ({total})</button>
        </div>
      )}
      {info && <p className="text-sm text-ok" role="status">{info}</p>}
      <div className="flex flex-wrap gap-2">
        <input aria-label="معرّف الخدمة الجديدة" dir="ltr" className={`${input} w-48`} placeholder="new-category-id" value={newId} onChange={(e) => setNewId(e.target.value)} />
        <input aria-label="اسم الخدمة الجديدة" dir="ltr" className={`${input} w-56`} placeholder="الاسم" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className={btn} onClick={add}>إضافة خدمة (تكون متوقفة افتراضيًا)</button>
      </div>
      <ul className="space-y-3">{cats.map((c) => <Row key={c.id} cat={c} onSaved={reload} onError={setErr} />)}</ul>
    </div>
  )
}
