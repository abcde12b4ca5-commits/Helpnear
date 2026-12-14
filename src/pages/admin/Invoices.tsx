import { useEffect, useState } from 'react'
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { friendlyError } from '../../lib/errors'
import { Spinner, ErrorBox, card } from '../../components/ui'
import { dollars, toInvoice, type InvoiceRow } from '../../lib/payments'

interface Row extends InvoiceRow { userId: string }

/** Admin: the latest plan invoices (created when someone opens the payment page of a plan, marked paid by the payment confirmation). */
export default function Invoices() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    getDocs(query(collection(db, 'invoices'), orderBy('createdAt', 'desc'), limit(50)))
      .then((snap) => setRows(snap.docs.map((d) => ({ ...toInvoice(d.id, d.data()), userId: String(d.data().userId ?? '') }))))
      .catch((e) => { setErr(friendlyError(e)); setRows([]) })
  }, [])
  if (!rows) return <Spinner />
  const paid = rows.filter((r) => r.status === 'paid')
  const total = paid.reduce((n, r) => n + r.chargeCents, 0)
  return (
    <div className="space-y-4" dir="rtl">
      <h1 className="text-lg font-bold">الفواتير</h1>
      <ErrorBox message={err} />
      <p className="text-sm">آخر {rows.length} فاتورة، المدفوع منها: <strong>{paid.length}</strong> بإجمالي <strong>{dollars(total)}</strong></p>
      {rows.length === 0 && <p className="text-sm text-mu">لا توجد فواتير بعد.</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className={`${card} flex flex-wrap items-center justify-between gap-2 text-sm`}>
            <span>{new Date(r.createdAt).toLocaleString('ar-EG')} · {r.side === 'worker' ? 'عامل' : 'عميل'} · <span dir="ltr">{r.userId.slice(0, 8)}</span> · {r.packageName || 'باقة'} · {r.jobs} طلب</span>
            <span>{dollars(r.chargeCents)} · {r.status === 'paid' ? 'مدفوعة' : 'بانتظار الدفع'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
