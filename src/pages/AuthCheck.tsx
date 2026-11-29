import { useState } from 'react'
import { app } from '../lib/firebase'
import { GOOGLE_CLIENT_ID, isInstalledApp, looksLikePhone, ownFlowWanted } from '../lib/googleFlow'
import { btn, btnGhost, card } from '../components/ui'

/** A page for the site owner: shows how Google sign-in behaves on THIS device and the exact addresses to register in Google Cloud.
 *  Open it on the phone that has the problem and send a screenshot. Not linked anywhere and not indexed. */
export default function AuthCheck() {
  const [copied, setCopied] = useState<string | null>(null)
  const origin = location.origin
  const returnUri = `${origin}/auth/google`
  const copy = async (what: string) => { try { await navigator.clipboard.writeText(what); setCopied(what) } catch { setCopied(null) } }
  const row = (label: string, value: string) => (
    <div className="flex items-start justify-between gap-3 border-b border-ln py-2 text-sm last:border-0">
      <span className="text-mu">{label}</span>
      <b className="ad-ltr break-all text-end">{value}</b>
    </div>
  )

  return (
    <div className="mx-auto max-w-xl space-y-4" dir="rtl" lang="ar" translate="no">
      <h1 className="text-2xl">فحص تسجيل الدخول بجوجل</h1>
      <section className={card}>
        {row('عنوان الموقع', origin)}
        {row('الجهاز', looksLikePhone() ? 'هاتف أو تابلت' : 'كمبيوتر')}
        {row('داخل التطبيق المثبّت', isInstalledApp() ? 'نعم' : 'لا')}
        {row('طريقة جوجل على هذا الجهاز', ownFlowWanted() ? 'صفحة رجوع خاصة بالموقع (/auth/google)، نفسها في التطبيق والمتصفح' : 'نافذة منبثقة (popup)')}
        {row('Google Client ID', GOOGLE_CLIENT_ID)}
        {row('عنوان Firebase للنافذة المنبثقة', app.options.authDomain ?? '-')}
      </section>
      <section className={`${card} space-y-2 text-sm`}>
        <h2 className="text-lg">المطلوب مرة واحدة في Google Cloud</h2>
        <p>افتح <b className="ad-ltr">console.cloud.google.com</b> ثم APIs &amp; Services ثم Credentials، وافتح الـ OAuth client الذي رقمه (Client ID) يطابق الموجود فوق، وتأكد من وجود:</p>
        <p>1) في <b className="ad-ltr">Authorized JavaScript origins</b>:</p>
        <div className="flex items-center gap-2"><code className="ad-ltr flex-1 break-all rounded-xl bg-bg p-2">{origin}</code><button type="button" className={btnGhost} onClick={() => copy(origin)}>نسخ</button></div>
        <p>2) في <b className="ad-ltr">Authorized redirect URIs</b> (هذا هو المطلوب للهواتف):</p>
        <div className="flex items-center gap-2"><code className="ad-ltr flex-1 break-all rounded-xl bg-bg p-2">{returnUri}</code><button type="button" className={btn} onClick={() => copy(returnUri)}>نسخ</button></div>
        <p>ثم احفظ، وانتظر دقائق، وجرّب من الهاتف. {copied && <span className="text-ac" role="status">تم النسخ.</span>}</p>
        <p className="text-mu">لو ظهرت لك صفحة من جوجل مكتوب فيها <b className="ad-ltr">redirect_uri_mismatch</b> فالعنوان لم يُحفظ بعد أو فيه خطأ، وتفاصيل الطلب في تلك الصفحة تعرض العنوان الذي وصل إلى جوجل.</p>
      </section>
    </div>
  )
}
