import { useEffect, useState } from 'react'
import { app } from '../lib/firebase'
import { googleBlockedInApp, isInstalledApp, looksLikePhone, shouldRedirectForGoogle } from '../lib/googleFlow'
import { btn, btnGhost, card } from '../components/ui'

type Probe = { ok: boolean; text: string } | null

/** A page for the site owner: shows how Google sign-in will behave on THIS device and whether the sign-in helper address answers.
 *  Open it on the phone that has the problem and send a screenshot. Not linked anywhere and not indexed. */
export default function AuthCheck() {
  const [init, setInit] = useState<Probe>(null)
  const [iframe, setIframe] = useState<Probe>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const origin = location.origin
  const redirectUri = `${origin}/__/auth/handler`
  const mode = googleBlockedInApp() ? 'غير متاح داخل التطبيق المثبّت على الهاتف: يُطلب من المستخدم فتح المتصفح أو استخدام الإيميل' : shouldRedirectForGoogle() ? 'إعادة توجيه (نفس النافذة) مع صفحة مساعدة على عنوان الموقع' : 'نافذة منبثقة (popup)'

  useEffect(() => {
    const probe = async (path: string, set: (p: Probe) => void) => {
      try {
        const r = await fetch(path, { cache: 'no-store' })
        set({ ok: r.ok, text: `${r.status} ${r.ok ? 'يعمل' : 'لا يعمل'}` })
      } catch (e) { set({ ok: false, text: `فشل الاتصال: ${e instanceof Error ? e.message : String(e)}` }) }
    }
    void probe('/__/firebase/init.json', setInit)
    void probe('/__/auth/iframe', setIframe)
  }, [])

  const copy = async (what: string) => { try { await navigator.clipboard.writeText(what); setCopied(what) } catch { setCopied(null) } }
  const row = (label: string, value: string, good?: boolean) => (
    <div className="flex items-start justify-between gap-3 border-b border-ln py-2 text-sm last:border-0">
      <span className="text-mu">{label}</span>
      <b className={`ad-ltr break-all text-end ${good === undefined ? '' : good ? 'text-ok' : 'text-danger-tx'}`}>{value}</b>
    </div>
  )

  return (
    <div className="mx-auto max-w-xl space-y-4" dir="rtl" lang="ar" translate="no">
      <h1 className="text-2xl">فحص تسجيل الدخول بجوجل</h1>
      <section className={card}>
        {row('عنوان الموقع', origin)}
        {row('الجهاز', looksLikePhone() ? 'هاتف أو تابلت' : 'كمبيوتر')}
        {row('داخل التطبيق المثبّت', isInstalledApp() ? 'نعم' : 'لا')}
        {row('طريقة جوجل على هذا الجهاز', mode)}
        {row('عنوان صفحة تسجيل الدخول المستخدم', app.options.authDomain ?? '-')}
        {row('صفحة المساعدة /__/firebase/init.json', init ? init.text : '...', init?.ok)}
        {row('صفحة المساعدة /__/auth/iframe', iframe ? iframe.text : '...', iframe?.ok)}
      </section>
      <section className={`${card} space-y-2 text-sm`}>
        <h2 className="text-lg">الخطوة المطلوبة مرة واحدة في Google Cloud</h2>
        <p>افتح <b className="ad-ltr">console.cloud.google.com</b> ثم APIs &amp; Services ثم Credentials، وافتح الـ OAuth client اسمه <b className="ad-ltr">Web client (auto created by Google Service)</b>، وأضف:</p>
        <p>1) في <b className="ad-ltr">Authorized JavaScript origins</b>:</p>
        <div className="flex items-center gap-2"><code className="ad-ltr flex-1 break-all rounded-xl bg-bg p-2">{origin}</code><button type="button" className={btnGhost} onClick={() => copy(origin)}>نسخ</button></div>
        <p>2) في <b className="ad-ltr">Authorized redirect URIs</b>:</p>
        <div className="flex items-center gap-2"><code className="ad-ltr flex-1 break-all rounded-xl bg-bg p-2">{redirectUri}</code><button type="button" className={btn} onClick={() => copy(redirectUri)}>نسخ</button></div>
        <p>ثم احفظ، وانتظر دقائق، وجرّب من الهاتف. {copied && <span className="text-ac" role="status">تم النسخ.</span>}</p>
        <p className="text-mu">لو ظهرت لك صفحة من جوجل مكتوب فيها <b className="ad-ltr">redirect_uri_mismatch</b> فالخطوة دي لم تُحفظ بعد أو فيها خطأ في العنوان.</p>
      </section>
    </div>
  )
}
