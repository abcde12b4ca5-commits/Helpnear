# مراقبة Helpnear (Prometheus + Grafana + Loki + Alloy + Alertmanager)

## ملاحظة مهمة عن المشروع
Helpnear **ليس** تطبيق Java/MySQL على سيرفر: هو موقع على **Cloudflare Pages + Pages Functions + Worker** وقاعدة بيانات **Firestore** (خدمة مُدارة من جوجل). لذلك:

| المطلوب | ما تم بدلاً منه |
|---|---|
| JVM metrics | لا يوجد JVM. لا لوحة لها (لوحة فارغة تضلّل). |
| MySQL و DB connections | لا يوجد MySQL. لوحة **Firestore**: القراءات/الكتابات/الحذف يومياً مقابل حدود Spark، وعدد الاتصالات النشطة. |
| HTTP requests | فحص الموقع من الخارج كل 15 ثانية (الصفحات الثابتة) و60 ثانية (صفحات الـ Functions)، وطلبات/أخطاء الـ Worker الفعلية (ملف `cloudflare` الاختياري). |
| CPU / RAM / Docker | `node-exporter` + `cAdvisor` لسيرفر المراقبة وحاوياته. |

> المراقبة تعمل على **سيرفر تملكه** (VPS أو جهاز دائم التشغيل). تطبيقك نفسه لا يعمل عليه، لذلك CPU/RAM هنا هي للسيرفر وحاويات المراقبة.

## التشغيل
```bash
cd monitoring
./scripts/init-secrets.sh                 # ينشئ كلمة مرور Grafana عشوائية وملفات الأسرار
nano alertmanager/alertmanager.yml        # استبدل كل CHANGE_ME (SMTP والمستلم)
nano secrets/smtp_password                # كلمة مرور SMTP في سطر واحد
nano prometheus/targets/http-*.yml        # ضع دومينك الحقيقي بدل helpnear.pages.dev
./scripts/check-config.sh                 # يرفض المتابعة لو بقي CHANGE_ME ويفحص كل الإعدادات بالأدوات الرسمية
docker compose up -d
```
الدخول (لا يوجد وصول من الإنترنت): كل البورتات على `127.0.0.1` فقط.
```bash
ssh -L 3000:127.0.0.1:3000 -L 9090:127.0.0.1:9090 -L 9093:127.0.0.1:9093 user@your-server
# ثم افتح http://localhost:3000   (المستخدم admin، كلمة المرور في secrets/grafana_admin_password)
```
لا تضع reverse proxy عاماً أمام هذه البورتات. إن أردت دخولاً من الجوال استخدم VPN مثل Tailscale أو WireGuard.

## الأجزاء الاختيارية (ملفات `--profile`)
1. **`cloudflare`**: طلبات وأخطاء ووقت CPU للـ Worker. املأ `CF_API_TOKEN` و`CF_ACCOUNT_ID` في `.env` (توكن قراءة فقط: Account Analytics: Read + Account Settings: Read)، ثم أزل التعليق من `prometheus/targets/cloudflare.yml`، ثم `docker compose --profile cloudflare up -d`.
2. **`gcp`**: استخدام Firestore. أنشئ Service Account بدور **Monitoring Viewer** فقط، ضع مفتاحه في `secrets/gcp-monitoring-sa.json`، واملأ `GCP_PROJECT_ID`، وفعّل `prometheus/targets/gcp.yml`، ثم `docker compose --profile gcp up -d`.
3. **`cf-logs`**: يسحب لوجات الـ Worker والـ Pages Functions المباشرة إلى Loki. توكن منفصل بقراءة فقط (`CF_LOGS_API_TOKEN`) و`CF_PAGES_PROJECT`، ثم `docker compose --profile cf-logs up -d --build`.

## ما يفعله كل جزء
- **Prometheus**: يجمع كل المقاييس كل **15 ثانية**، ويحتفظ بها 30 يوماً (أو 8GB). استثناءان معلنان في الملف: `stackdriver` و`cloudflare` كل 60 ثانية (الأول يستعلم API جوجل مدفوع الحصة في كل scrape، والبيانات بدقة 60 ثانية أصلاً)، وصفحات الـ Functions كل 60 ثانية كي لا تستهلك حصة Cloudflare المجانية (100,000 طلب Function يومياً).
- **Grafana**: 4 لوحات جاهزة (Server and containers، Website and HTTP، Database and stack health، Logs)، بلا تسجيل ذاتي ولا وصول مجهول.
- **Loki + Alloy**: كل لوجات الحاويات في مكان واحد وتُحذف بعد **7 أيام**. قبل التخزين يخفي Alloy: `Authorization`/`Bearer`، `password`/`secret`/`token`/`api_key`/`private_key`، الكوكيز، JWT (توكنات Firebase)، مفاتيح `AIza…` و`ya29…`، مفاتيح PEM، كلمات المرور داخل URL، وعوامل `?token=` في الروابط.
- **Alertmanager**: بريد للتنبيهات الحرجة (تكرار كل ساعة) والتحذيرات (كل 4 ساعات)، مع **رسالة resolved** عند انتهاء المشكلة، و**قواعد inhibition** (موقع واقع يُسكت بطء الاستجابة وشهادات TLS، وسقوط node-exporter يُسكت تنبيهات الجهاز والحاويات، والحرج يُسكت المرتفع).

التنبيهات: الموقع واقع (2 دقيقة)، صفحة Function تفشل (5 دقائق)، بطء > 3 ثوانٍ، شهادة TLS (14 يوماً و3 أيام)، CPU وRAM والقرص (تحذير وحرج + توقع امتلاء القرص خلال 24 ساعة)، ذاكرة الحاوية وإعادة تشغيلها، سقوط أي target، فشل إرسال البريد نفسه، فقدان لوجات، اقتراب Firestore من حصة Spark، وارتفاع أخطاء الـ Worker.

## الأمان
- كل البورتات المنشورة على `127.0.0.1`. شبكة `backend` معزولة بلا إنترنت؛ فقط `alertmanager` و`blackbox` وأجزاء الملفات الاختيارية على شبكة `egress`. ملاحظة: Docker لا ينشر منفذ حاوية على شبكة معزولة، لذلك Prometheus وGrafana ينضمان أيضاً لشبكة `admin` (تحمل منافذ loopback فقط).
- لا يُثبَّت `docker.sock` على Alloy: القراءة عبر `docker-socket-proxy` بقراءة فقط (لا POST ولا exec).
- كل الحاويات `no-new-privileges` وأغلبها `read_only` و`cap_drop: ALL`؛ الإصدارات مثبتة (لا `latest`).
- الأسرار في ملفات `secrets/` و`.env` خارج git؛ كلمة مرور SMTP وGrafana تُقرأ من ملفات لا من متغيرات بيئة.
- `cAdvisor` يعمل بدون `privileged` (قد تغيب بعض مقاييس القرص/الشبكة الدقيقة، وهذا ثمن مقصود).
- حدود: شبكة `node-exporter` ترى شبكة الحاوية لا شبكة المضيف (مقاييس الشبكة للمضيف غير دقيقة؛ استخدم مقاييس الحاويات).

## ما تم التحقق منه وما لم يتم
**تم فعلياً** (بنفس الإصدارات المثبتة): `promtool check config` و`check rules` (23 قاعدة)، `amtool check-config` واختبار التوجيه (حرج ← email-critical، تحذير ← email-warning، Watchdog ← null)، `loki -verify-config`، `alloy validate`، وتشغيل Alloy الحقيقي على لوجات تجريبية للتأكد من الإخفاء.
**لم يتم** (لا يوجد Docker ولا سيرفرك هنا): تشغيل الـ stack نفسه، إرسال بريد فعلي، وأسماء مقاييس `stackdriver_*` و`cloudflare_*` ولوحاتها على بياناتك. إن ظهرت لوحة Firestore فارغة، ابحث في Prometheus عن `{__name__=~"stackdriver_.*firestore.*"}` وعدّل الأسماء.

## إن كان لديك لاحقاً Java/MySQL
أضف `mysqld_exporter` (اتصال بمستخدم قراءة فقط) وسطر scrape، وعيّنات Micrometer لـ Spring (`/actuator/prometheus`)، ثم لوحتي JVM وMySQL من Grafana. لم أضفها الآن لأنها ستكون فارغة.
