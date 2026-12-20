import { useEffect, useState } from 'react'
import { collection, doc } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { useAuth } from '../../lib/auth'
import { adminWrite } from '../../lib/admin'
import { friendlyError } from '../../lib/errors'
import { dollars, listAllPlans, type PackageRow } from '../../lib/payments'
import { Spinner, ErrorBox, btn, btnGhost, card } from '../../components/ui'

const input = 'w-full rounded-md border border-bd bg-sf px-2 py-1.5 text-sm'
const empty = { id: '', name: '', role: 'worker' as 'worker' | 'client', jobs: '10', price: '5', sort: '0', active: true }

/** Admin: the plans people can buy once their free services are used (packages/{id}). The price shown here is the price charged: the edge worker reads it from here. */
export default function Packages() {
  const { user } = useAuth()
  const [rows, setRows] = useState<PackageRow[] | null>(null)
  const [form, setForm] = useState(empty)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    listAllPlans().then((r) => { if (live) setRows(r) }).catch((e) => { if (live) { setErr(friendlyError(e)); setRows([]) } })
    return () => { live = false }
  }, [tick])

  async function save() {
    if (!user) return
    setErr(null); setMsg('')
    const jobs = Math.floor(Number(form.jobs))
    const cents = Math.round(Number(form.price) * 100)
    if (form.name.trim().length < 2) { setErr('اكتب اسمًا للباقة (حرفان على الأقل).'); return }
    if (!Number.isFinite(jobs) || jobs < 1 || jobs > 100000) { setErr('عدد الطلبات يجب أن يكون بين 1 و100000.'); return }
    if (!Number.isFinite(cents) || cents < 100) { setErr('السعر لا يقل عن 1 دولار (وليس أقل من الحد الأدنى للمنتج في Dodo).'); return }
    const ref = form.id ? doc(db, `packages/${form.id}`) : doc(collection(db, 'packages'))
    try {
      await adminWrite(user.uid, form.id ? 'update-package' : 'create-package', `packages/${ref.id}`, (b) => {
        b.set(ref, { name: form.name.trim().slice(0, 60), role: form.role, jobs, priceCents: cents, active: form.active, sort: Math.floor(Number(form.sort)) || 0 })
      })
      setForm(empty); setMsg('تم حفظ الباقة.'); setTick((t) => t + 1)
    } catch (e) { setErr(friendlyError(e)) }
  }
  async function remove(p: PackageRow) {
    if (!user || !window.confirm(`حذف الباقة «${p.name}»؟ لن تتأثر المبالغ المدفوعة سابقًا.`)) return
    try {
      await adminWrite(user.uid, 'delete-package', `packages/${p.id}`, (b) => b.delete(doc(db, `packages/${p.id}`)))
      setTick((t) => t + 1)
    } catch (e) { setErr(friendlyError(e)) }
  }
  async function toggle(p: PackageRow) {
    if (!user) return
    try {
      await adminWrite(user.uid, 'toggle-package', `packages/${p.id}`, (b) => b.update(doc(db, `packages/${p.id}`), { active: !p.active }))
      setTick((t) => t + 1)
    } catch (e) { setErr(friendlyError(e)) }
  }
  if (!rows) return <Spinner />
  return (
    <div className="space-y-4" dir="rtl">
      <h1 className="text-lg font-bold">الباقات</h1>
      <p className="text-sm text-mu">الباقات التي يشتريها العميل أو العامل بعد انتهاء الطلبات المجانية. عدد الطلبات المجانية يُضبط من «الإعدادات». السعر هنا هو السعر المحصَّل.</p>
      <ErrorBox message={err} />
      {msg && <p className="text-sm" role="status">{msg}</p>}
      <section className={`${card} grid gap-2 sm:grid-cols-6`} aria-label="باقة">
        <input className={`${input} sm:col-span-2`} placeholder="اسم الباقة" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="اسم الباقة" />
        <select className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value === 'client' ? 'client' : 'worker' })} aria-label="لمن">
          <option value="worker">للعمال</option><option value="client">للعملاء</option>
        </select>
        <input className={input} type="number" min={1} placeholder="عدد الطلبات" value={form.jobs} onChange={(e) => setForm({ ...form, jobs: e.target.value })} aria-label="عدد الطلبات" />
        <input className={input} type="number" min={1} step="0.01" placeholder="السعر بالدولار" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} aria-label="السعر بالدولار" />
        <input className={input} type="number" placeholder="الترتيب" value={form.sort} onChange={(e) => setForm({ ...form, sort: e.target.value })} aria-label="الترتيب" />
        <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> مفعّلة (تظهر للشراء)</label>
        <div className="flex gap-2 sm:col-span-3">
          <button className={btn} onClick={save}>{form.id ? 'حفظ التعديل' : 'إضافة الباقة'}</button>
          {form.id && <button className={btnGhost} onClick={() => setForm(empty)}>إلغاء التعديل</button>}
        </div>
      </section>
      {rows.length === 0 && <p className="text-sm text-mu">لا توجد باقات بعد. أضف باقة واحدة على الأقل لكل دور قبل تفعيل الباقات.</p>}
      <ul className="space-y-2">
        {rows.map((p) => (
          <li key={p.id} className={`${card} flex flex-wrap items-center justify-between gap-2 text-sm`}>
            <span><strong>{p.name}</strong> · {p.role === 'worker' ? 'عمال' : 'عملاء'} · {p.jobs} طلب · {dollars(p.priceCents)} · {p.active ? 'مفعّلة' : 'موقوفة'}</span>
            <span className="flex gap-2">
              <button className={btnGhost} onClick={() => setForm({ id: p.id, name: p.name, role: p.role, jobs: String(p.jobs), price: (p.priceCents / 100).toString(), sort: String(p.sort), active: p.active })}>تعديل</button>
              <button className={btnGhost} onClick={() => toggle(p)}>{p.active ? 'إيقاف' : 'تفعيل'}</button>
              <button className={btnGhost} onClick={() => remove(p)}>حذف</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
