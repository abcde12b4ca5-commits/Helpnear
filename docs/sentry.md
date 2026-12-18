# Sentry (تتبع الأخطاء، الخطة المجانية)

## بيعمل إيه
يبعتلك إيميل لما صفحة تقع عند زائر (خطأ JavaScript غير ملتقَط، أو انهيار في العرض يلتقطه `ErrorBoundary`). بدونه الزائر يشوف شاشة بيضا وانت متعرفش.

## الملفات
- `src/lib/monitoring.ts`: التشغيل، تنضيف البيانات قبل الإرسال، `reportError`.
- `src/lib/sentryClient.ts`: الملف الوحيد اللي يستورد الـSDK (يتحمّل لوحده بعد بدء الصفحة، حوالي 31KB gzip، ولا يؤخر أول عرض).
- `src/components/ErrorBoundary.tsx`: شاشة بديلة بدل الشاشة البيضا + إبلاغ Sentry.
- `scripts/csp.mjs` و`scripts/headers.mjs`: يضيفوا عنوان الاستقبال (من الـDSN) في `connect-src` بالاسم فقط، من غير wildcard.

## التفعيل (مرة واحدة)
1. Cloudflare Pages > Settings > Environment variables > أضف `VITE_SENTRY_DSN` (Production) بقيمة الـDSN.
2. اعمل نشر جديد (Retry deployment أو push). لازم يكون وقت **البناء** لأن الـCSP بتتبني منه.
3. للتجربة: افتح الموقع، وفي console المتصفح اكتب `setTimeout(() => { throw new Error('sentry test') })`، وراجع Issues في Sentry خلال دقيقة.
بدون `VITE_SENTRY_DSN` مفيش حاجة بتتحمّل ولا بتتبعت.

## الخصوصية (مقصودة)
- شغال: الأخطاء فقط. مقفول: Tracing، Session Replay، هوية المستخدم، الكوكيز، الـheaders، الـquery params، console breadcrumbs.
- أي إيميل أو رقم تليفون في رسالة الخطأ، وأي query أو hash في الروابط، بيتشال قبل الإرسال (اختبارات في `tests/unit/monitoring.test.ts`).
- في Sentry نفسه: Settings > Security & Privacy > فعّل **Prevent Storing of IP Addresses** (الإعداد ده على الخادم عندهم، مش في الكود).
- حدّث صفحة الخصوصية لتذكر إن تقارير الأخطاء بتتبعت لـSentry.

## الحصة المجانية
5,000 خطأ في الشهر (مستخدم واحد). لو خلصت بيتوقف التسجيل لحد الشهر الجاي. مراجعة الأرقام: sentry.io/pricing.

## ما لم نفعله عمدًا
- رفع source maps (البناء `sourcemap: false` عشان الكود الأصلي ميتنشرش). الأخطاء بتظهر بأسماء ملفات مصغّرة.
- Release tracking.
