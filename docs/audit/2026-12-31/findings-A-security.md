# تدقيق A — الأمان والمصادقة

**التاريخ:** 2026-12-31
**النطاق:** المصادقة، التفويض، حماية المسارات، المدخلات، الأسرار، CORS/الترويسات، ملفات الـ route الفارغة.
**الأسلوب:** قراءة مباشرة للكود + أوامر shell قراءة فقط. كل نتيجة موثقة بـ `path:line` واقتباس. لم تُشغّل أي أوامر كتابة DB أو نشر أو تثبيت أو build/test.
**حالة الشجرة:** المستودع على فرع عمل فيه تعديلات غير مُلتزمة (انظر `git status`)، وملف `src/app/api/v1/mobile/devices/[id]/route.ts` جديد غير متتبع. التدقيق على محتوى مجلد العمل الحالي.

---

## ملخص تنفيذي

- **لا توجد ثغرة P0 مؤكدة** تتيح وصولاً غير مصادق كامل إلى البيانات. كل مسارات البيانات الحساسة تتحقق فعلياً: طبقة `proxy.ts` تحمي كل شيء عدا قائمة عامة مضبوطة، وكل route handler حساس يستدعي `isAuthenticatedRequest()` أو device Bearer أو Supabase JWT أو `CRON_SECRET` أو سر تيليجرام. راجعتُ **58 ملف route تحت `src/app/api` + `/auth/callback`** وبنيت المصفوفة الكاملة أدناه؛ لا يوجد route يكتب/يقرأ بيانات رئيسية بلا حارس في الكود الحالي.
- **أخطر فجوة هي غياب أي حماية من القوة الغاشمة على رمز الدخول** (`/api/auth/login` و`/api/v1/mobile/pair`): لا rate limit، لا قفل، لا تتبع محاولات، لا تسجيل فشل، ولا سياسة طول/تعقيد للرمز. التطبيق موجه للإنترنت (Vercel) والمصادقة الافتراضية عامل واحد (passcode)؛ رمز PIN قصير شائع (4 أرقام) قابل للكشف عملياً، ونقطة `/pair` تعمل كوابة تخمين ثانية ومكلفة CPU بسبب scrypt. **A-01 (P1)**.
- **جلسات legacy عديمة الحالة وغير قابلة للإبطال**: توقيع HMAC على تاريخ الانتهاء فقط؛ تسجيل الخروج أو تغيير الرمز لا يبطل كوكيز مسروقة حتى انتهاء 30 يوماً (A-04). وفي وضع Supabase يبقى دخول الـ passcode القديم مفعلاً بالكامل رغم وعد README بتعطيله (A-05).
- **Open redirect فعلي** في معامل `next` عبر تجاوز الحارس بـ `/\evil.com` أو `/\/evil.com` (مؤكد عملياً عبر WHATWG URL): في صفحة الدخول (جانب العميل) وفي `/auth/callback` (إعادة توجيه خادم بعد المصادقة) — A-03.
- **غياب ترويسات أمان** (CSP / frame-ancestors / HSTS / X-Content-Type-Options) في `next.config.ts` و`vercel.json` و`proxy.ts` (A-06)، وكوكيز Supabase الافتراضية `httpOnly:false` وبلا `Secure` صريح (A-07، وضع staging فقط).
- **تكامل Supabase Sync مصمم جيداً**: service-role في ملف خادم فقط، لا `NEXT_PUBLIC`، يُستخدم بعد تحقق JWT + بريد المالك + ملكية الجهاز، وRLS مفعّل بسياسات مالك/جهاز/موافقة، وعقود JSON صارمة ترفض الحقول غير المعروفة وتحد الدفعات بـ100.
- **ملفات `[id]` المبلغ عنها كفارغة (0 بايت) ليست فارغة إطلاقاً في الشجرة الحالية** وتصدّر معالجات وتناديها الواجهة بنفس الطرق؛ التفاصيل والأحجام في قسم مخصص. الخطر الوحيد المتعلق بها هو أن `devices/[id]` غير مُلتزم بـ git (خطر نشر/إتاحة الإبطال).
- **عدّاد النتائج:** P0 = 0، P1 = 1، P2 = 6، P3 = 10 (الإجمالي 17 نتيجة).

---

## مصفوفة التفويض

ملاحظات عامة:
- `proxy.ts` يطبق حماية حافة إضافية على كل مسارات `/api/*` غير العامة (ازدواج دفاع مع فحوصات الـ handler). المسارات تحت `/api/v1/*` عامة على الحافة بحكم `isPublicPath` (proxy.ts:28-30) وتعتمد على تحقق داخلي — تحققت منه route-by-route.
- "جلسة ويب" = `isAuthenticatedRequest()` وتقبل كوكيز legacy HMAC أو Supabase claims (عند التفعيل).
- كل مسارات `/api/auth/*` عامة على الحافة؛ login/otp يتحققان من بيانات الاعتماد داخلياً.

| المسار | الطرق | الوصول | آلية التحقق | ملاحظة |
|---|---|---|---|---|
| `/api/auth/login` | POST | عام (اعتماد) | `verifyConfiguredPasscode` + إصدار HMAC | لا rate limit/قفل/سجل فشل — A-01/A-02 |
| `/api/auth/logout` | POST | عام (بلا جلسة) | يمسح كوكيز legacy ويستدعي signOut | CSRF إزعاج محتمل — A-14 |
| `/api/auth/otp/start` | POST | عام (اعتماد) | `isSupabaseAuthEnabled` + `isMizanOwnerEmail` ثم `signInWithOtp` | كشف بريد المالك + لا حد تطبيقي — A-15 |
| `/api/auth/otp/verify` | POST | عام (اعتماد) | تحقق صيغة + مالك + `supabase.auth.verifyOtp` | المحاولات/الانتهاء من إعدادات Supabase — A-15 |
| `/auth/callback` | GET | عام (معالج رابط) | `exchangeCodeForSession`/`verifyOtp` ثم فحص مالك | open redirect عبر next — A-03 |
| `/api/calendar` | GET, POST | جلسة ويب | `isAuthenticatedRequest` (calendar/route.ts:21,63) | تحقق خدمة + FK |
| `/api/calendar/[id]` | PATCH, DELETE | جلسة ويب | isAuth + UUID_RE (calendar/[id]/route.ts:25,67,30) | سليم |
| `/api/cron/monitor` | GET, POST | كرون | `Authorization: Bearer CRON_SECRET` مقارنة ثابتة الزمن | fail-closed؛ GET يشغّل مهمة كاملة |
| `/api/cron/catchup` | GET, POST | كرون | نفس آلية الكرون | نفس الملاحظة |
| `/api/day/excuse` | POST | جلسة ويب | isAuth (day/excuse/route.ts:8) | تحقق خدمة |
| `/api/day/start-now` | POST | جلسة ويب | isAuth (start-now/route.ts:10) | — |
| `/api/habits` | GET | جلسة ويب | isAuth (habits/route.ts:8) | — |
| `/api/habits/custom` | POST | جلسة ويب | isAuth + خدمة العادات | — |
| `/api/habits/log` | POST | جلسة ويب | isAuth + `assertUuid` داخل الخدمة | — |
| `/api/habits/[id]` | PATCH | جلسة ويب | isAuth (habits/[id]/route.ts:10) | لا يصدّر GET/DELETE → 405 |
| `/api/milestones` | GET | جلسة ويب | isAuth | — |
| `/api/milestones/complete` | POST | جلسة ويب | isAuth + تحقق خدمة | — |
| `/api/milestones/reset` | POST | جلسة ويب | isAuth | — |
| `/api/monitoring/tick` | POST | جلسة ويب | isAuth (tick/route.ts:6) | يشغّل نفس محرك الكرون يدوياً |
| `/api/muhasaba/branches` | POST, PATCH | جلسة ويب | 3 مواضع isAuth للطرق | slug غير قابل للتغيير |
| `/api/muhasaba/consequences` | GET, POST, PATCH | جلسة ويب | isAuth في كل طريقة | GET يستدعي `applyMaturedRuleChanges` (أثر جانبي) — A-14 |
| `/api/muhasaba/import-local` | POST | جلسة ويب | isAuth + تحقق المحرك | حمولة استيراد كبيرة — A-17 |
| `/api/muhasaba/problems` | GET, POST, PATCH | جلسة ويب | isAuth في كل طريقة | — |
| `/api/muhasaba/report` | GET, PUT, POST | جلسة ويب | isAuth في 35/127/159 | GET له أثر جانبي — A-14؛ نص يوميات بلا حد طول — A-17 |
| `/api/muhasaba/standards` | GET, POST, PATCH | جلسة ويب | isAuth في 22/37/68 | — |
| `/api/muhasaba/strategies` | GET, POST, PATCH | جلسة ويب | isAuth في 22/33/62 | نصوص markdown بلا حد طول ظاهر — A-17 |
| `/api/muhasaba/yearly` | GET | جلسة ويب | isAuth | — |
| `/api/push/public-key` | GET | عام | لا شيء (مفتاح VAPID عام) | لا يُسرّب الخاص |
| `/api/push/subscribe` | GET, POST, DELETE | جلسة ويب | isAuth في 13/34/58 | endpoint يقبل http وأي مضيف — A-13 |
| `/api/push/test` | POST | جلسة ويب | isAuth (test/route.ts:7) | إرسال لكل الاشتراكات |
| `/api/reports/archive` | GET | جلسة ويب | isAuth | قراءة فقط |
| `/api/reports/image` | GET | جلسة ويب | isAuth + date عبر builder | `Cache-Control: no-store` |
| `/api/reports/preview` | GET | جلسة ويب | isAuth | — |
| `/api/reports/send-telegram` | POST | جلسة ويب | isAuth + target محصور + صورة ≤4MB | — |
| `/api/schedule/day` | GET | جلسة ويب | isAuth | — |
| `/api/settings` | GET, PATCH | جلسة ويب | isAuth في 219/243 + allowlist حقول صارم | GET يُرجع pair tokens — A-10 |
| `/api/stopwatch` | GET | جلسة ويب | isAuth | — |
| `/api/stopwatch/start` | POST | جلسة ويب | isAuth + تحقق خدمة | — |
| `/api/stopwatch/pause` | POST | جلسة ويب | isAuth | — |
| `/api/stopwatch/lap` | POST | جلسة ويب | isAuth | — |
| `/api/stopwatch/manual` | POST | جلسة ويب | isAuth + تحقق خدمة | — |
| `/api/stopwatch/heartbeat` | POST | جلسة ويب | isAuth (لا يقرأ جسماً) | — |
| `/api/subjects` | GET, POST, PATCH | جلسة ويب | isAuth + UUID/hex color/range | تحقق جيد |
| `/api/tasks/top3` | PUT, POST | جلسة ويب | isAuth عبر `handleUpsert` | عدد المهام ≤3 لكن طول النص بلا حد — A-17 |
| `/api/tasks/top3/[id]` | PATCH | جلسة ويب | isAuth (top3/[id]/route.ts:10) | — |
| `/api/telegram/webhook` | POST | تيليجرام | `X-Telegram-Bot-Api-Secret-Token` مقارنة ثابتة | ثم تحقق chat_id داخل المحرك — A-11 |
| `/api/v1/devices` | POST | Supabase JWT | `authenticateSyncRequest` + مالك | تسجيل جهاز Supabase |
| `/api/v1/mobile/devices` | GET | جلسة ويب | isAuth (devices/route.ts:7) | لا يُرجع tokenHash |
| `/api/v1/mobile/devices/[id]` | DELETE | جلسة ويب | isAuth + UUID في `revokeMobileDevice` | ملف غير متتبع git — خطر نشر |
| `/api/v1/mobile/events` | POST | جهاز موبايل | `authenticateMobileDevice` Bearer | حدود الدفعة/الأرقام — A-08 |
| `/api/v1/mobile/pair` | POST | عام (اعتماد) | pairing code صالح أو passcode صحيح | لا rate limit — A-01/A-09 |
| `/api/v1/mobile/pair/code` | POST | جلسة ويب | isAuth (pair/code/route.ts:6) | ينشئ كود 40bit |
| `/api/v1/mobile/policy` | GET | جهاز موبايل | Bearer device (policy/route.ts:57) | — |
| `/api/v1/sync/ack` | POST | Supabase JWT | authenticate + فحص جهاز + admin | — |
| `/api/v1/sync/consent` | GET, PATCH | Supabase JWT | authenticate + RLS profiles | افتراضي off |
| `/api/v1/sync/pull` | GET | Supabase JWT | authenticate + فلتر user_id + RLS | limit ≤100 |
| `/api/v1/sync/push` | POST | Supabase JWT | authenticate + جهاز مالك/غير ملغى + admin | عقود صارمة + RLS |
| `/api/v1/sync/usage` | POST | Supabase JWT | authenticate + فحص جهاز + RLS insert | فحص الجهاز بلا user_id صريح — A-12 |
| `/api/xp` | GET | جلسة ويب | isAuth | — |

**خلاصة المصفوفة:** لا يوجد route بلا أي حارس ضمن الكود الحالي. المسارات العامة الفعلية هي: auth الأربعة + callback + push/public-key + mobile/pair (اعتماد داخلي) + telegram (سر) + cron (سر).

---

## نتائج مفصلة

### [A-01] غياب الحماية من القوة الغاشمة والقفل والتسجيل على رمز الدخول (نقطتا تخمين)

- **الشدة:** P1 عالٍ
- **النوع:** مصادقة / Rate limiting / Brute force / كشف
- **الموقع:**
  - `src/app/api/auth/login/route.ts:34-36`
  - `src/app/api/v1/mobile/pair/route.ts:19-25`
  - `src/lib/mobile-auth.ts:106-109`
  - غياب أي محدد: `package.json:12-23` (لا مكتبة rate limit)، ونتيجة البحث عن `429|rateLimit|lockout|attempts` في `src` لا تظهر أي منطق دخول.
- **الدليل:**
  ```ts
  // login/route.ts
  if (!verifyConfiguredPasscode(passcode)) {
    return NextResponse.json({ error: 'Invalid passcode' }, { status: 401 });
  }
  ```
  ```ts
  // mobile-auth.ts pairMobileDevice
  } else if (passcode.length > 0) {
    if (!verifyConfiguredPasscode(passcode)) {
      throw new MobileAuthError('Invalid passcode.', 401);
    }
  }
  ```
  ولا يوجد في `login/route.ts` أي عداد أو انتظار أو سجل عند الفشل؛ الاستجابة 401 صامتة بلا `console.warn`.
- **ما الخطأ:** نقطتا دخول عامتان تقبلان عدداً غير محدود من المحاولات المتوازية، بلا قفل حساب/IP، بلا تصعيد تأخير، بلا CAPTCHA، بلا تنبيه مالك، وبلا تسجيل لمحاولات فاشلة. `verifyConfiguredPasscode` يجري `scryptSync` لكل محاولة (`src/lib/auth.ts:42,57`) ما يجعل كل محاولة مكلفة للمخدم أيضاً.
- **سيناريو الهجوم/الفشل:** تطبيق منشور على Vercel بنطاق عام. المهاجم يجرّب قاموس PIN من 4–6 أرقام عبر `/api/auth/login` بطلبات متوازية. عند 10 طلبات/ثانية يُستنفد فضاء 4 أرقام (10,000) في أقل من 17 دقيقة؛ وإن فشل مسار الويب يستخدم `/api/v1/mobile/pair` بنفس الرمز كنقطة تحقق ثانية، وعند النجاح يحصل على `deviceToken` طويل الأمد يصل لكل بيانات الجوال والأحداث والسياسات. بالتوازي، وابل طلبات scrypt يستهلك CPU/دوال Serverless (إسهام في DoS).
- **الأثر:** اختراق كامل لحساب المالك وبياناته الشخصية والتقارير وقنوات تيليجرام، أو على الأقل إجهاد موارد؛ وغياب السجل يمنع الاكتشاف/الاستجابة.
- **السبب الجذري:** الاعتماد على أن الرمز "شخصي" دون طبقة حماية محاولات، وافتراض أن المنصة توفر حماية (غير مؤكدة وغير مُعرّفة في المستودع).
- **اتجاه الإصلاح (بدون كود):**
  1. إضافة حد محاولات لكل IP + لكل رمز/حساب (نافذة زمنية متدرجة: تأخير أُسي أو قفل مؤقت) على مساري login و pair معاً.
  2. تسجيل محاولات الفشل (IP/وقت/مسار) دون تسجيل الرمز نفسه، وتنبيه المالك عند عتبة.
  3. نقل التحقق من passcode في `/pair` إلى نفس خدمة الحد من المحاولات.
  4. التحقق من قواعد Vercel Firewall/WAF إن وُجدت (سؤال للمالك).
- **الجهد:** M (تخزين عدّاد في Neon أو ذاكرة مهيأة + وسيط مشترك بين المسارين)
- **الثقة:** عالية (غياب الضابط مؤكد)؛ متوسطة لاستغلال PIN القصير في الإنتاج لأن قوة الرمز الفعلية غير معروفة (انظر A-02).

---

### [A-02] لا سياسة طول/تعقيد للرمز، وقبول APP_PASSCODE النصي في الإنتاج، وضعف محتمل لـ AUTH_SECRET

- **الشدة:** P2 متوسط
- **النوع:** إدارة أسرار / سياسة كلمات مرور
- **الموقع:**
  - `src/app/api/auth/login/route.ts:22-24` (يقبل أي نص غير فارغ)
  - `src/lib/auth.ts:65-80` (`verifyConfiguredPasscode` بلا حد أدنى للطول)
  - `src/lib/auth.ts:69-78` (تفضيل hash ثم fallback نصي)
  - `src/app/api/auth/login/route.ts:26-32` (AUTH_SECRET يُقبل بمجرد وجوده)
- **الدليل:**
  ```ts
  if (typeof passcode !== 'string' || passcode.length === 0) { ... 400 }
  // ...
  const storedHash = process.env.APP_PASSCODE_HASH;
  if (storedHash) return verifyPasscode(passcode, storedHash);
  const plainPasscode = process.env.APP_PASSCODE;
  if (plainPasscode) { /* sha256 مقارنة */ }
  ```
  وثيقة المشروع نفسها تستخدم رمز اختبار `1234` (`playwright.config.ts` و`.qa-visual.mjs:22`)، وREADME:29 يطلب AUTH_SECRET ">= 32 chars" لكن الكود لا يفرض ذلك.
- **ما الخطأ:** لا يوجد حد أدنى لطول الرمز أو تعقيده في الكود؛ سلسلة من حرف واحد مقبولة تقنياً إذا ضُبطت. الـ fallback النصي `APP_PASSCODE` موصوف في README:29 بأنه "local dev/testing only" لكن لا شيء في الكود يمنع تفعيله في `NODE_ENV=production`. AUTH_SECRET يُقبل بأي طول/عشوائية طالما هو غير فارغ، وهو المفتاح الوحيد لتزوير جلسات HMAC.
- **سيناريو الفشل:** مالك يضبط `APP_PASSCODE=1234` أو رمز قصير على Vercel "لأنه أسهل" دون hash؛ مع A-01 يُكسر الحساب سريعاً. أو AUTH_SECRET قصير/معاد استخدامه فيُخمّن أو يُسرّب من نسخة احتياطية فيمكن تزوير كوكيز `mizan_session` دون معرفة الرمز.
- **الأثر:** يضخّم A-01؛ تزوير جلسات إذا ضعف المفتاح.
- **السبب الجذري:** إعدادات تشغيلية متروكة للمالك دون تحقق عند الإقلاع.
- **اتجاه الإصلاح:**
  1. عند الإقلاع/أول طلب في الإنتاج: رفض APP_PASSCODE النصي (أو تحذير صارخ) وفرض APP_PASSCODE_HASH.
  2. فرض حد أدنى لطول الرمز (مثلاً ≥8 مع محاولة منع PIN الشائعة) عند الإنشاء/التغيير.
  3. فرض طول/عشوائية AUTH_SECRET (≥32 بايت) في وضع الإنتاج وإخفاق التشغيل بدلاً من القبول الصامت.
- **الجهد:** S
- **الثقة:** عالية لغياب الفرض؛ منخفضة/متوسطة لحالة الإنتاج الفعلية (تحتاج سؤال المالك دون قراءة `.env.local`).

---

### [A-03] Open Redirect عبر تجاوز فحص `next` بالشرطة المائلة العكسية (صفحة الدخول و callback)

- **الشدة:** P2 متوسط
- **النوع:** إعادة توجيه غير موثوقة / Open Redirect
- **الموقع:**
  - `src/app/login/page.tsx:10-15` (الحارس)، الاستخدام في `page.tsx:71` و`page.tsx:232-233`
  - `src/app/auth/callback/route.ts:7-12` (نفس الحارس)، الاستخدام `route.ts:26` و`route.ts:64`
- **الدليل:**
  ```ts
  function resolveSafeNextPath(rawNext: string | null): string {
    if (!rawNext || !rawNext.startsWith('/') || rawNext.startsWith('//')) {
      return '/';
    }
    return rawNext;
  }
  ```
  ```ts
  // callback/route.ts
  return NextResponse.redirect(new URL(next, url.origin));
  ```
- **ما الخطأ:** الحارس يمنع `//host` فقط، لكن معيار WHATWG URL يعامل `\` كفاصل مسار مثل `/` في روابط http(s). تحققت عملياً عبر Node (نفس محلل المتصفح):
  - `new URL('/\\evil.com','https://app.example.com')` → `https://evil.com/`
  - `new URL('/\\/evil.com', ...)` → `https://evil.com/`
  - `new URL('/\t/evil.com', ...)` → `https://t/`
  - أما `//evil.com` فيُمنع فعلاً.
  المعامل يُفك ترميزه تلقائياً: الرابط `https://app/login?next=/%5Cevil.com` يُعطي `searchParams.get('next')` = `/\evil.com` فيجتاز الحارس ثم يُمرر إلى `location.assign` (عميل) أو `new URL` + `NextResponse.redirect` (خادم callback).
- **سيناريو الهجوم:**
  1. **جانب العميل (الأسهل):** إرسال رابط حقيقي `https://mizan/login?next=/%5Cevil.com` للمالك؛ يرى صفحة الدخول الرسمية فيدخل الرمز، ثم يُحوَّل إلى موقع المهاجم الذي يعرض صفحة "انتهت الجلسة، أدخل الرمز مجدداً" لاصطياد الرمز.
  2. **callback:** رابط `/auth/callback?code=<صالح>&next=/%5Cevil.com`؛ يتطلب code صالحاً للمالك (وصول للبريد)، لكنه يصل لإعادة التوجيه الخارجي بعد نجاح التحقق (`route.ts:64`) لأن فحص المالك نجح.
- **الأثر:** تصيّد موثوق به على نطاق التطبيق، وتجاوز تحذير المتصفح؛ قد يُستخدم لتسريب الرمز أو تنزيل حمولات.
- **السبب الجذري:** تحقق نصي بادئات بدل تحليل فعلي للأصل؛ وعدم توحيد الحارس بين العميل والخادم.
- **اتجاه الإصلاح:** بعد فك المعامل، حلّله عبر `new URL(value, request.url)` ثم قارن `url.origin` بأصل الطلب وارفض أي بروتوكول/مضيف مختلف؛ ارفض أيضاً أي قيمة تحتوي `\` أو تحويلات `%5C` أو أحرف تحكم؛ استخدم نفس الدالة في callback وlogin.
- **الجهد:** S
- **الثقة:** عالية (سلوك URL مؤكد عملياً والكود مقروء).

---

### [A-04] جلسات legacy عديمة الحالة وغير قابلة للإبطال؛ تسجيل الخروج/تغيير الرمز لا يبطل كوكيز مسروقة

- **الشدة:** P2 متوسط
- **النوع:** إدارة جلسات / إبطال
- **الموقع:**
  - `src/lib/auth.ts:7` (`SESSION_TTL_MS = 30 * 24 * ...`)
  - `src/lib/auth.ts:83-93` (التوقيع على `exp` فقط)
  - `src/lib/auth.ts:96-125` (تحقق التوقيع والانتهاء فقط)
  - `src/app/api/auth/logout/route.ts:18-27` (مسح كوكيز المتصفح فقط)
- **الدليل:**
  ```ts
  const exp = String(Math.trunc(expiresAtMs));
  const sig = createHmac('sha256', secret).update(exp).digest('base64url');
  return `${exp}.${sig}`;
  ```
- **ما الخطأ:** التوكن لا يحوي معرّف جلسة أو إصدار رمز أو بصمة جهاز؛ صلاحيته الوحيدة هي توقيع HMAC على تاريخ الانتهاء. لا يوجد مخزن جلسات أو قائمة إبطال. تسجيل الخروج يمسح الكوكيز لدى المتصفح الحالي فقط، وتغيير الرمز لا يغيّر `AUTH_SECRET` ولا يضيف إصدار جلسة.
- **سيناريو الفشل:** نسخ كوكيز `mizan_session` عبر XSS/جهاز مشترك/برمجية خبيثة قبل تسجيل الخروج؛ يبقى المهاجم قادراً على كل طلبات API حتى 30 يوماً، حتى لو غيّر المالك الرمز أو ضغط "خروج".
- **الأثر:** استمرار وصول غير قابل للقطع لمدة شهر؛ تعارض مع توقع المالك أن الخروج/تغيير الرمز ينهي الجلسات.
- **السبب الجذري:** تصميم HMAC stateless بلا آلية إبطال.
- **اتجاه الإصلاح:** إضافة `jti`/إصدار جلسة في قاعدة البيانات (أو إصدار سري مرتبط بالرمز) والتحقق منه في `verifySessionToken`؛ تقصير TTL مع تجديد؛ توفير "إنهاء كل الجلسات" بتدوير إصدار السر؛ ويفضل كوكيز `__Host-`.
- **الجهد:** M
- **الثقة:** عالية.

---

### [A-05] دخول الـ passcode القديم يبقى مفعلاً في وضع Supabase رغم وعد README بتعطيله

- **الشدة:** P2 متوسط
- **النوع:** تفويض / تكوين / انحراف توثيق
- **الموقع:**
  - `README.md:62`: "The old passcode login is disabled when Supabase mode is active."
  - `src/app/api/auth/login/route.ts:9-52` (لا فحص لـ `MIZAN_AUTH_PROVIDER`)
  - `src/lib/auth.ts:131-140` (قبول كوكيز legacy حتى مع تفعيل Supabase)
  - `src/proxy.ts:67-72` (نفس القبول على الحافة)
  - `src/app/login/page.tsx:181-187,332-339` (زر التبديل للـ passcode ظاهر دائماً عند تفعيل OTP)
- **الدليل:**
  ```ts
  // proxy.ts
  // Passcode sessions are an intentional fallback for staging and recovery.
  if (legacySecret && legacyToken && verifySessionToken(legacyToken, legacySecret)) {
    return NextResponse.next({ request });
  }
  ```
  و`login/route.ts` لا يستورد `isSupabaseAuthEnabled` إطلاقاً.
- **ما الخطأ:** السلوك الفعلي (fallback مقصود حسب تعليق الكود) يخالف التوثيق: في وضع Supabase تظل `/api/auth/login` مفتوحة وتصدر كوكيز مقبولة من الحافة والـ handlers، ويظل نموذج الرمز قابلاً للوصول في الواجهة.
- **سيناريو الهجوم:** المالك يفعّل Supabase OTP معتقداً أن الرمز القديم أُوقف (فيقلل اهتمامه بقوته أو rate limit)؛ المهاجم يضرب `/api/auth/login` مباشرة (الواجهة تخفي النموذج لكن الـ API متاح) ويتجاوز حماية OTP ومحددات Supabase.
- **الأثر:** سطح هجوم passcode يبقى حياً بالكامل في الوضع "الآمن"؛ التباس تشغيلي قد يؤدي لتعطيل ضوابط.
- **السبب الجذري:** إبقاء باب استرجاع للطوارئ دون مواءمة التوثيق أو جعله خياراً صريحاً مقفلاً افتراضياً.
- **اتجاه الإصلاح:** إما تحديث README وتوثيق أن fallback مقصود مع حمايته بنفس الضوابط، أو تعطيل `/api/auth/login` فعلياً عند `MIZAN_AUTH_PROVIDER=supabase` ما لم يضبط متغير استرجاع صريح؛ وإخفاء زر التبديل حينها.
- **الجهد:** S
- **الثقة:** عالية.

---

### [A-06] غياب ترويسات الأمان (CSP وframe-ancestors وHSTS وX-Content-Type-Options)

- **الشدة:** P2 متوسط
- **النوع:** ترويسات أمان / Clickjacking / تخفيف XSS
- **الموقع:**
  - `next.config.ts:1-20` (لا دالة `headers` ولا إعدادات أمان)
  - `vercel.json:1-13` (crons فقط، لا headers)
  - `src/proxy.ts:52-54` و`102-104` (يمرر `NextResponse.next()` دون إضافة ترويسات)
- **الدليل:** محتوى `next.config.ts` ينتهي بـ:
  ```ts
  const nextConfig: NextConfig = {
    cacheComponents: true,
    partialPrefetching: true,
    outputFileTracingIncludes: { ... },
    turbopack: { ... },
  };
  ```
  لا توجد أي ترويسة `Content-Security-Policy` أو `X-Frame-Options` أو `Strict-Transport-Security`.
- **ما الخطأ:** لا توجد سياسة CSP تحد من مصادر السكربت/الاتصال، ولا حماية من التضمين في إطارات خارجية، ولا HSTS صريح من التطبيق.
- **سيناريو الفشل/الهجوم:**
  - **Clickjacking:** موقع مهاجم يضع التطبيق في `<iframe>` شفاف ويوجّه المالك للنقر على أزرار حساسة (حفظ إعدادات، إرسال تقرير، إلغاء جهاز)؛ الكوكيز تُرسل لأن الطلبات داخل إطار من نفس أصل التطبيق.
  - في حال وُجد أي حقن HTML مستقبلاً (ملاحظات/تقارير)، غياب CSP يسهّل تنفيذ السكربت وسرقة كوكيز Supabase غير الـ HttpOnly (A-07).
- **الأثر:** تنفيذ إجراءات نيابة عن المالك عبر واجهة مخادعة، وتضخيم أي ثغرة XSS.
- **السبب الجذري:** عدم إضافة طبقة ترويسات في الإعداد أو الـ proxy.
- **اتجاه الإصلاح:** إضافة ترويسات عبر `next.config` أو proxy: CSP متوافق مع Next/Tailwind وSupabase وTelegram وVAPID (وضع report-only أولاً)، `frame-ancestors 'self'` (أو X-Frame-Options DENY)، HSTS على HTTPS، `X-Content-Type-Options: nosniff`، `Referrer-Policy`.
- **الجهد:** M (ضبط CSP مع Next 16/Turbopack يحتاج اختبار)
- **الثقة:** عالية لغياب الترويسات؛ متوسطة للأثر لغياب XSS واضح حالياً ووجود SameSite=Lax.

---

### [A-07] كوكيز جلسة Supabase غير HttpOnly وبلا `Secure` صريح عبر إعدادات الحزمة الافتراضية

- **الشدة:** P2 متوسط
- **النوع:** حماية كوكيز / إدارة جلسات
- **الموقع:**
  - `node_modules/@supabase/ssr/dist/main/utils/constants.js:4-11`
  - `src/lib/supabase/server.ts:12-23` (لا تمرير `cookieOptions`)
  - `src/proxy.ts:75-93` (ينشئ عميل SSR بلا cookieOptions ويمرر options كما هي)
  - للمقارنة الكوكيز القديمة مضبوطة يدوياً: `src/app/api/auth/login/route.ts:42-50`.
- **الدليل:**
  ```js
  exports.DEFAULT_COOKIE_OPTIONS = {
    path: "/",
    sameSite: "lax",
    httpOnly: false,
    maxAge: 400 * 24 * 60 * 60,
  };
  ```
- **ما الخطأ:** كوكيز `sb-*` التي تحوي الجلسة (access/refresh مجزأة base64) تُكتب بخيار الحزمة الافتراضي `httpOnly:false`، والتطبيق لا يتجاوزه؛ ولا يوجد `secure` في الافتراضيات أو في إعدادات التطبيق. كوكيز legacy عندها `httpOnly:true` و`secure` في الإنتاج، ما يُظهر أن التطبيق يعرف الممارسة الصحيحة لكنه لم يطبقها على مسار Supabase.
- **سيناريو الفشل:** أي XSS أو مكتبة خارجية مخترقة تقرأ كوكيز الجلسة من `document.cookie` وترسلها للمهاجم؛ وغياب Secure يوسّع سطح الاعتراض إذا وصل المستخدم عبر HTTP أو SSL-strip (رغم أن Vercel يحوّل لـ HTTPS عادة).
- **الأثر:** سرقة جلسة Supabase (refresh token طويل العمر) في الوضع المفعّل فيه Supabase.
- **السبب الجذري:** الاعتماد على افتراضيات @supabase/ssr دون تمرير خيارات كوكيز آمنة.
- **اتجاه الإصلاح:** تمرير `cookieOptions` موحّد (httpOnly:true، secure في الإنتاج، sameSite lax، path /) في كل من server client وproxy؛ والتحقق يدوياً من ترويسات `Set-Cookie` بعد النشر (قد تضيف المنصة Secure).
- **الجهد:** S
- **الثقة:** عالية لـ HttpOnly=false من كود الحزمة؛ متوسطة لغياب Secure النهائي لأن سلوك Next/المنصة قد يضيفه — يحتاج فحص Set-Cookie فعلي.
- **ملاحظة:** وضع Supabase staging فقط حسب README:62 و`docs/supabase-sync-foundation.md:54`، لذا الأثر الإنتاجي الحالي محدود.

---

### [A-08] نقطة أحداث الموبايل تقبل دفعة ops بلا حد وعدداً/تواريخ بلا حدود كافية → إجهاد موارد

- **الشدة:** P3 منخفض-متوسط
- **النوع:** إدخال / حدود دفعات / DoS
- **الموقع:**
  - `src/app/api/v1/mobile/events/route.ts:62-63` (المصفوفة بلا سقف)
  - `src/app/api/v1/mobile/events/route.ts:226-252` (معالجة تسلسلية لكل op)
  - `src/app/api/v1/mobile/events/route.ts:178-200` (أرقام telemetry بلا سقف علوي)
  - للمقارنة عقود sync تحد الدفعة: `src/lib/supabase/sync-contracts.ts:69` (`length > 100`).
- **الدليل:**
  ```ts
  const ops = Array.isArray(rawOps) ? rawOps : [];
  // ...
  for (const op of validatedOps) {
    const inserted = await db.insert(mobileAppliedOps)...
    if (op.opType === 'urge_event') { await recordUrgeEvent(...) }
  }
  ```
- **ما الخطأ:** لا حد لعدد ops في الطلب (مقابل 100 في sync)، وكل op جديد يُجري إدراج idempotency ثم `recordUrgeEvent` بعدة استعلامات/كتابة؛ المعالجة تسلسلية. حقول telemetry الرقمية تُمرر عبر `toInt` بلا حد أعلى (عدا `budgetLimitMin` المقيّد بـ60)، والتاريخ يفحص بصيغة regex فقط (`route.ts:184`) دون تحقق تاريخ حقيقي.
- **تخفيف موجود:** المحرك يقصّ `triggerTag` إلى 64 حرفاً و`minutesToRecover` إلى 0–240 (`src/lib/muhasaba/consequences.ts:537-541`)؛ وهناك قائمة مفاتيح ممنوعة صارمة (`events/route.ts:11-26,144-150`) وتحقق UUID/أنواع. والـ proxy يخزن الجسم حتى 10MB افتراضياً (وثيقة `proxyClientMaxBodySize.md:9`).
- **سيناريو الفشل:** جهاز مقترن مخترق/تائه يحمل token صالحاً يرسل جسماً قريباً من حد 10MB يحوي آلاف ops الفريدة؛ تتحول إلى آلاف الجولات المتسلسلة على Neon وVercel function، مسببة بطء/انتهاء مهلة وضغط قاعدة بيانات. قيمة رقمية ضخمة قد تسبب خطأ تجاوز integer في Postgres يُمسك كـ500.
- **الأثر:** حرمان خدمة/تكلفة موارد من جهاز موثوق؛ ليس تسريب بيانات.
- **السبب الجذري:** غياب سقف دفعة صريح في مسار الأحداث رغم وجوده في مسارات sync الموازية.
- **اتجاه الإصلاح:** فرض حد أقصى لعدد ops (مثلاً 100) قبل أي كتابة؛ حدود عليا لكل مقياس telemetry؛ تحقق تاريخ حقيقي؛ معالجة دفعات مجمّعة حيث أمكن.
- **الجهد:** S
- **الثقة:** عالية لغياب الحد؛ متوسطة للأثر العملي بسبب حد الجسم 10MB ومهلة الدالة.

---

### [A-09] رمز الاقتران (pair code) بلا حد لمحاولات التخمين

- **الشدة:** P3 منخفض
- **النوع:** مصادقة أجهزة / تخمين
- **الموقع:**
  - `src/lib/mobile-auth.ts:6` (`PAIRING_TTL_MS = 10 * 60_000`)
  - `src/lib/mobile-auth.ts:34-41` (توليد 8 أحرف من أبجدية 32)
  - `src/lib/mobile-auth.ts:89-105` (استهلاك شرطي أحادي)
  - `src/db/schema.ts:385-390` (لا عمود محاولات)
- **الدليل:**
  ```ts
  const codeHash = sha256Hex(pairingCode);
  const consumedRows = await db.update(mobilePairingCodes)
    .set({ consumedAt: now })
    .where(and(eq(...codeHash), isNull(...consumedAt), gt(...expiresAt, now)))
  ```
- **ما هو سليم أولاً:** العشوائية جيدة (`randomBytes(8)` والأبجدية 32 حرفاً بلا انحياز لأن 256 قابلة للقسمة على 32 → ~40 بت)، يُخزّن SHA-256 فقط، صالح 10 دقائق، واستهلاكه عملية ذرية أحادية. لكن لا يوجد عدّاد محاولات أو قفل على `/api/v1/mobile/pair` لفرع الكود.
- **سيناريو الهجوم:** مهاجم يعرف أن المالك ولّد كوداً (أو يراقب) يحاول تخمينه عبر طلبات كثيرة خلال 10 دقائق. فضاء 40 بت يجعل التخمين الأعمى غير عملي (~1.1e12)، لكن غياب الحد يسمح بمحاولات بلا كبح، وفرع الـ passcode في نفس المسار أخطر (A-01).
- **الأثر:** ضعيف وحده؛ يصبح جزءاً من A-01.
- **اتجاه الإصلاح:** حد محاولات لكل IP/كود، وإبطال الكود بعد N محاولات فاشلة، وتسجيل.
- **الجهد:** S
- **الثقة:** عالية.

---

### [A-10] GET /api/settings يُرجع رموز ربط تيليجرام طويلة العمر كنص صريح لأي جلسة صالحة

- **الشدة:** P3 منخفض
- **النوع:** إفشاء أسرار داخلية / استمرارية وصول
- **الموقع:**
  - `src/app/api/settings/route.ts:218-235` (`select()` ثم إرجاع `settingsRow` كاملاً)
  - `src/db/schema.ts:91-92` (`pairTokenUser`, `pairTokenFriend`)
  - التوليد `src/app/api/settings/route.ts:198,201` (12 بايت hex = 96 بت)
  - الإبطال عند الربط: `src/lib/monitoring-engine.ts:1517-1524` (يُضبط الرمز على null بعد الربط)
- **الدليل:**
  ```ts
  const [settingsRow] = await db.select().from(appSettings)...
  return NextResponse.json(settingsRow);
  ```
- **ما الخطأ:** رموز `/start <token>` هي أسرار ربط تتصرف كـ bearer لتحديد هوية شات تيليجرام (ربط حساب المالك أو الصديق). تُرجع ضمن كل إعدادات الجلسة دون حاجة، وبلا انتهاء صلاحية ذاتي قبل الاستخدام (تبقى حتى تُستعمل أو تُولّد من جديد).
- **سيناريو الفشل:** كوكيز مسروقة (A-04) تتيح للمهاجم قراءة `pairTokenUser` عبر GET settings ثم إرسال `/start <token>` من حساب تيليجرام يتحكم به، فيربط قناة مراقبة دائمة يتلقى فيها التقارير والتنبيهات ويستطيع إصدار أوامر المالك عبر البوت — حتى بعد انتهاء صلاحية الكوكيز أو تغيير الرمز، ما لم يُولّد الرمز من جديد.
- **الأثر:** باب خلفي مستمر عبر تيليجرام بعد اختراق جلسة؛ توسيع أثر A-04.
- **اتجاه الإصلاح:** عدم إرجاع الرموز في GET العادي (أرجع only وجودها/آخر 4 أحرف)؛ إتاحة إظهارها مرة واحدة عند التوليد؛ إضافة انتهاء صلاحية لرموز الربط غير المستخدمة؛ وتدويرها تلقائياً بعد مدة.
- **الجهد:** S
- **الثقة:** عالية.

---

### [A-11] أوامر وأزرار تيليجرام تعتمد على chat_id فقط لهوية المالك (لا فحص from.id) — خطر المجموعات

- **الشدة:** P3 منخفض
- **النوع:** تفويض / انتحال داخل تيليجرام
- **الموقع:**
  - `src/lib/monitoring-engine.ts:638-640` (أزرار المالك: فحص chatId فقط)
  - `src/lib/monitoring-engine.ts:892-932` (أوامر الرسائل: `isPairedUser` من chatId فقط)
  - فحص الصديق المزدوج السليم: `monitoring-engine.ts:598-602` (chatId **و** fromId)
  - قبول المعرّفات السالبة (مجموعات) في الإعدادات: `src/app/api/settings/route.ts:54` (`/^-?\d{5,20}$/`)
- **الدليل:**
  ```ts
  if (!ctx.userTelegramChatId || chatId !== ctx.userTelegramChatId) {
    return;
  }
  ```
- **ما الخطأ:** في المحادثات الخاصة `chat.id === from.id` فلا مشكلة. لكن إن رُبط البوت بمجموعة/سوبرجروب بمعرّف سالب (تقبله واجهة الإعدادات عبر PATCH المباشر)، فإن `message.chat.id` هو معرّف المجموعة نفسه لكل الأعضاء، فأي عضو يستطيع الضغط على أزرار المالك أو إرسال `/status` و`/today` وكتابة أسباب الأعذار ويوميات المحاسبة. مسار الصديق يطبق الفحص المزدوج الصحيح، ما يثبت أن النمط معروف لكنه غير مطبق على مسار المالك.
- **سيناريو الهجوم:** المالك يضيف البوت لمجموعة دراسة ويربط معرّفها يدوياً كـ user chat (أو يُقنع بذلك)؛ أي عضو في المجموعة يتفاعل مع البوت بصلاحيات المالك (إدخال بيانات، استلام تقارير تحتوي درجات/عادات).
- **الأثر:** تعديل بيانات/إفشاء تقارير داخل مجموعة؛ السيناريو الافتراضي (محادثة خاصة) آمن.
- **اتجاه الإصلاح:** طلب `from.id === userTelegramChatId` أيضاً لأوامر/أزرار المالك، ورفض ربط المجموعات لدور المالك (أو نمذجة صلاحيات المجموعة صراحة).
- **الجهد:** S
- **الثقة:** متوسطة (تتطلب استخدام مجموعة غير موثق في الواجهة الافتراضية).

---

### [A-12] فحص جهاز الاستخدام في sync/usage يفتقر لشرط user_id الصريح (دفاع متعدد الطبقات)

- **الشدة:** P3 منخفض
- **النوع:** تفويض / دفاع في العمق
- **الموقع:**
  - `src/app/api/v1/sync/usage/route.ts:24-29`
  - مقارنة بـ `src/app/api/v1/sync/push/route.ts:32-38` و`ack/route.ts:31-37` (كلاهما يضيف `.eq('user_id', auth.userId)`)
  - سياسة RLS: `supabase/migrations/20260606000000_mizan_sync_foundation.sql:115-118`.
- **الدليل:**
  ```ts
  const { data: device } = await auth.client
    .from('devices').select('id')
    .eq('id', parsed.value.deviceId)
    .is('revoked_at', null)
    .maybeSingle();
  ```
- **ما الخطأ:** استعلام الجهاز في usage لا يقيّد `user_id`، بخلاف push/ack. الحماية الحالية تأتي من RLS (`devices_select_own` تضيف `user_id = auth.uid()`) ومن أن عميل `auth.client` يحمل JWT المالك، لذا معرّف جهاز لمستخدم آخر غير مرئي ويعيد `device=null` → 403.
- **سيناريو الفشل:** خطأ مستقبلي في RLS أو تغيير العميل إلى service-role في هذا المسار وحده يحوّل الفجوة إلى وصول عبر المعرّفات (IDOR).
- **الأثر:** لا ثغرة حالية قابلة للاستغلال بفضل RLS؛ ضعف في الدفاع المتعدد الطبقات وعدم اتساق.
- **اتجاه الإصلاح:** إضافة شرط `user_id = auth.userId` كما في push/ack.
- **الجهد:** S
- **الثقة:** عالية للملاحظة؛ منخفضة لوجود أثر مباشر اليوم.

---

### [A-13] نقطة تسجيل Push تقبل أي endpoint http(s) بلا قائمة مضيفين → SSRF/إساءة استخدام محدودة

- **الشدة:** P3 منخفض
- **النوع:** إدخال / SSRF / إساءة استخدام
- **الموقع:**
  - `src/lib/push.ts:110-122` (التحقق من URL والبروتوكول فقط)
  - `src/app/api/push/subscribe/route.ts:33-55`
  - الإرسال لكل الاشتراكات: `src/lib/push.ts:225-238`
- **الدليل:**
  ```ts
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new PushValidationError('endpoint must use http or https protocol');
  }
  ```
- **ما الخطأ:** لا حصر لنطاقات خدمات الدفع المعروفة (FCM/Mozilla/Apple/...) ولا منع لعناوين الشبكات الخاصة/السحابية. أي جلسة مصادقة تُدخل endpoint عشوائياً؛ لاحقاً يرسل الخادم طلبات POST مشفرة مع توقيع VAPID (JWT جمهوره مضيف الـ endpoint) إلى ذلك المضيف عبر `sendWebPushToAll` (تستخدمه محركات المراقبة في `monitoring-engine.ts:1273,1296,1868`).
- **سيناريو الهجوم:** جلسة مسروقة تضيف endpoint داخلياً (مثل خدمة داخلية أو عنوان metadata سحابي)؛ الخادم يصدر طلبات إليه عند كل إشعار. المهاجم لا يقرأ الاستجابة (تُسجّل خطأ فقط) لكنه يسبب طلبات منشأها الخادم ويستنزف سعة التخزين بإضافة اشتراكات.
- **الأثر:** SSRF أعمى محدود + إزعاج/تخزين؛ يتطلب جلسة مصادقة مسبقاً.
- **اتجاه الإصلاح:** قائمة سماح لنطاقات push المعروفة، رفض عناوين IP الخاصة وlocalhost، حد لعدد الاشتراكات، وربط الاشتراك بمعرّف جهاز/متصفح.
- **الجهد:** S
- **الثقة:** عالية لغياب القائمة؛ متوسطة للأثر.

---

### [A-14] CSRF على تسجيل الخروج، ومسارات GET ذات أثر جانبي

- **الشدة:** P3 منخفض
- **النوع:** CSRF / طرق HTTP / تصميم
- **الموقع:**
  - `src/app/api/auth/logout/route.ts:6-29` (POST بلا أي تحقق/توكن)
  - `src/app/api/muhasaba/report/route.ts:52` (GET يستدعي `applyMaturedRuleChanges()`)
  - `src/app/api/muhasaba/consequences/route.ts:29` (GET يستدعي نفس الدالة)
- **الدليل:**
  ```ts
  export async function POST() {
    if (isSupabaseAuthEnabled()) { const supabase = ...; await supabase.auth.signOut(); }
    const response = NextResponse.json({ ok: true });
    response.cookies.set({ name: SESSION_COOKIE_NAME, value: '', ... });
  ```
- **ما الخطأ:**
  1. SameSite=Lax يمنع إرسال الكوكيز في طلبات POST عبر المواقع، لكن تسجيل الخروج لا يحتاج الكوكيز: استجابة Set-Cookie بحذف `mizan_session` قد تُطبق على تنقل نموذج POST علوي من موقع مهاجم (CSRF إزعاجي لتسجيل الخروج). وفي وضع Supabase قد يبقى المستخدم فعلياً مسجلاً لأن signOut بلا كوكيز مرسلة.
  2. GET على report/consequences يُجري كتابة (`applyMaturedRuleChanges`). SameSite=Lax يرسل الكوكيز في التنقل العلوي GET، فيمكن لصفحة مهاجم توجيه المتصفح إليه؛ الأثر محدود لأن الدالة تطبق تغييرات حان وقتها فقط (لا تكسر مهلة 72 ساعة).
- **سيناريو الفشل:** موقع خبيث يسجّل خروج المالك باستمرار (DoS إزعاجي)، أو يُطلق تطبيق تغيير قاعدة مؤجل عند زيارة رابط.
- **الأثر:** إزعاج/سلامة إجرائية منخفضة؛ لا تسريب بيانات (الاستجابة JSON لا يقرأها الموقع الخارجي بسبب CORS).
- **اتجاه الإصلاح:** توكن CSRF/إثبات أصل للتسجيل الحساس، أو الاعتماد على فحص `Origin/ Sec-Fetch-Site`؛ نقل الآثار الجانبية من GET إلى POST.
- **الجهد:** S
- **الثقة:** متوسطة (تعتمد على تفاصيل معالجة Set-Cookie والتنقل في المتصفحات).

---

### [A-15] كشف بريد المالك عبر OTP start، واعتماد كامل على حدود Supabase للمحاولات

- **الشدة:** P3 منخفض
- **النوع:** تعداد مستخدمين / Rate limiting خارجي
- **الموقع:**
  - `src/app/api/auth/otp/start/route.ts:34-39` (403 مميزة للبريد غير المالك)
  - `src/app/api/auth/otp/verify/route.ts:30-52`
  - التحقق من JWT: `src/lib/supabase/sync.ts:176-179`.
- **الدليل:**
  ```ts
  if (!isMizanOwnerEmail(email)) {
    return NextResponse.json({ error: 'هذا البريد غير مفعّل لحساب ميزان.' }, { status: 403 });
  }
  ```
- **ما الخطأ:** الاستجابة تؤكد للمهاجم ما إذا كان البريد هو بريد المالك الوحيد (تعداد). ولا توجد حدود تطبيقية لإرسال OTP أو التحقق منه؛ الحماية من إغراق البريد وتخمين الرمز (6–12 رقم) تعتمد كلياً على إعدادات مشروع Supabase (rate limits وOTP expiry وعدد المحاولات) غير القابلة للتحقق من المستودع.
- **سيناريو الهجوم:** مهاجم يرشّح رسائل OTP على بريد المالك (إزعاج/تكلفة) أو يجرّب رموزاً عبر verify دون حد تطبيقي إذا كانت إعدادات Supabase متساهلة أو المزود SMTP مخصص.
- **الأثر:** إزعاج/احتمال تخمين OTP؛ لا وصول دون رمز صالح وبريد المالك.
- **اتجاه الإصلاح:** رسالة موحدة غامضة للبريد غير المفعّل (مع تأخير مماثل)؛ حد تطبيقي لكل IP/بريد؛ التأكد من إعدادات Supabase (انتهاء قصير، محاولات محدودة، منع التسجيل العام).
- **الجهد:** S
- **الثقة:** عالية لكشف الرسالة؛ منخفضة لقابلية تخمين OTP (تعتمد على المنصة).

---

### [A-16] المسار `/api/v1/**` مفتوح افتراضياً على الحافة؛ الأمان يعتمد على تذكّر كل route بالتحقق

- **الشدة:** P3 منخفض (تحصين تصميمي)
- **النوع:** دفاع في العمق / افتراضي آمن
- **الموقع:** `src/proxy.ts:28-30`
- **الدليل:**
  ```ts
  if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
    return true;
  }
  ```
- **ما الخطأ:** كل مسارات الإصدار الأول معفاة من حماية الحافة بالكامل، بما فيها مسارات الإدارة المستقبلية. تحققت يدوياً من مسارات v1 الحالية (11 ملفاً): كلها تستدعي إما `authenticateSyncRequest` أو `authenticateMobileDevice` أو `isAuthenticatedRequest` أو (pair) تتحقق من الكود/الرمز — لذا لا ثغرة حالية. لكن إضافة route جديد تحت v1 دون حارس ينتج route عاماً دون أي تنبيه من الطبقة الوسطى.
- **سيناريو الفشل:** مطور يضيف `/api/v1/mobile/debug` أو `/api/v1/admin/...` وينسى الحارس؛ يُنشر تلقائياً عاماً لأن proxy يعفي السلف.
- **الأثر:** خطر مستقبلي، لا حالي.
- **اتجاه الإصلاح:** عكس النموذج: حماية افتراضية لـ `/api/v1/**` مع استثناءات صريحة لـ pair فقط، أو إضافة اختبار/قاعدة lint تفرض وجود حارس في كل route تحت v1.
- **الجهد:** S
- **الثقة:** عالية.

---

### [A-17] حدود غير متسقة لأحجام النصوص والدفعات في مسارات الكتابة المصادق عليها

- **الشدة:** P3 منخفض
- **النوع:** التحقق من المدخلات / حدود التخزين
- **الموقع (أمثلة مؤكدة):**
  - `src/app/api/tasks/top3/route.ts:25` يمرر `parsed.titles`؛ والخدمة تقصّ العدد إلى 3 لكن لا طول لكل عنوان: `src/lib/habits-service.ts:206-211`.
  - `src/app/api/muhasaba/report/route.ts:148` (`journalText` أي سلسلة).
  - `src/app/api/muhasaba/strategies/route.ts:48-49` (`title`, `bodyMd` أي سلسلة).
  - `src/app/api/muhasaba/import-local/route.ts:40-48` (مصفوفات استيراد بلا سقف عددي في الـ route).
- **الدليل:**
  ```ts
  // habits-service.ts
  return titles.map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t) => t.length > 0).slice(0, 3);
  ```
- **ما الخطأ:** التحقق من الأنواع جيد في أغلب المسارات (object/array/UUID/أرقام)، لكن حدود الطول/الحجم تُترك لطبقة الخدمة أو عمود Postgres `text` بلا سقف في بعض المسارات. لم أراجع كل دوال المحرك بالكامل، فوجود قص داخلي في الخدمات يبقى "يحتاج تحقق" لحقول journal/strategies/import.
- **سيناريو الفشل:** جلسة مصادقة (أو كوكيز مسروقة) ترسل عناوين/نصوصاً بمئات الكيلوبايت أو حمولة استيراد ضخمة؛ تخزين متضخم في Neon أو بطء في القراءة/التقارير. ليس اختراقاً عبر المستخدم المجهول.
- **الأثر:** إساءة تخزين/أداء من مصدر مصادق.
- **اتجاه الإصلاح:** حدود طول صريحة على مستوى الـ route أو schema لكل حقل نصي، وسقف لعناصر الاستيراد، واختبارات حدود.
- **الجهد:** M
- **الثقة:** متوسطة (غياب الحدود في الـ route مؤكد؛ وجودها في الخدمات غير مستبعد).

---

## ملاحظة تدقيق: ملفات المسارات المشار إليها كفارغة (0 بايت)

بحثت عن أي ملف `route.ts` بحجم 0 بايت تحت `src/app/api` وعن أي ملف فارغ تحت `src` ككل: **لا توجد ملفات فارغة**. الأحجام الفعلية وقت التدقيق:

| الملف | الحجم على القرص | تصدير الطرق | استدعاء الواجهة |
|---|---:|---|---|
| `src/app/api/habits/[id]/route.ts` | 881 بايت | `PATCH` فقط (السطر 6) | `src/components/DashboardClient.tsx:1441` PATCH |
| `src/app/api/calendar/[id]/route.ts` | 2949 بايت | `PATCH` (21) و`DELETE` (63) | `DashboardClient.tsx:1310` PATCH و`:1328` DELETE |
| `src/app/api/tasks/top3/[id]/route.ts` | 892 بايت | `PATCH` (6) | `DashboardClient.tsx:1464` PATCH |
| `src/app/api/v1/mobile/devices/[id]/route.ts` | 880 بايت | `DELETE` (5) | `src/components/muhasaba/ConsequencesPanel.tsx:322` DELETE |

ملاحظتان:
1. أحجام git HEAD للملفات المتتبعة أقل بفارق أسطر CRLF فقط (مثلاً habits 854 في HEAD مقابل 881 على القرص = 27 سطراً)؛ لا يوجد فرق محتوى فعلي في `git diff`.
2. `src/app/api/v1/mobile/devices/[id]/route.ts` **جديد وغير متتبع** (`?? src/app/api/v1/mobile/devices/` في `git status`). إذا نُشر من git دون إضافته، سيغيب endpoint إبطال الجهاز في الإنتاج.

**ماذا يُرجع Next لطلب على هذه الملفات؟** بما أنها غير فارغة وتصدّر طرقاً محددة، الطريقة غير المصدّرة (مثل GET على `habits/[id]`) تُرجع افتراضياً **405 Method Not Allowed** مع ترويسة `Allow`. أما الملف الفارغ فعلاً (لا تصدير طرق) فحالته مختلفة وقد يسبب خطأ بناء/وقت تشغيل؛ لكن هذا غير منطبق هنا. الواجهة تستدعي الطرق المصدّرة فقط، فلا عدم تطابق حالياً.

---

## ما هو سليم (نقاط قوة مؤكدة)

1. **تغطية مصادقة شاملة:** 58 route + callback؛ لا route بيانات بلا حارس في الكود الحالي، و`proxy.ts` يعمل بالاسم الصحيح لـ Next 16 (`export async function proxy` + `config.matcher`) حسب الوثائق المثبتة في `node_modules/next/dist/docs/.../16-proxy.md` و`proxy.md`.
2. **أسرار الكرون والتيليجرام fail-closed ومقارنة ثابتة الزمن:** `verifyCronAuthorization` و`verifyTelegramSecret` يرفضان عند غياب السر أو الترويسة، ويستخدمان SHA-256 ثم `timingSafeEqual` (`monitoring-engine.ts:288-318`).
3. **أجهزة الموبايل:** token عشوائي 32 بايت (256 بت) يُخزّن SHA-256، إلغاء فوري عبر `revokedAt`، مقارنة آمنة، وآخر ظهور؛ pairing code عشوائي 40 بت ومجزأ وأحادي الاستخدام وذا عمر 10 دقائق؛ قائمة الأجهزة لا تُرجع `tokenHash`.
4. **تكامل Supabase:**
   - `SUPABASE_SERVICE_ROLE_KEY` في `src/lib/supabase/admin.ts` فقط، بلا بادئة `NEXT_PUBLIC`، ولا يستورده إلا push/ack بعد المصادقة.
   - `authenticateSyncRequest` يتحقق من JWT عبر `auth.getUser` (وليس فك محلي فقط) + بريد المالك.
   - عقود `sync-contracts.ts` و`sync.ts` صارمة: رفض الحقول غير المعروفة، UUID، تواريخ ومناطق زمنية صحيحة، حدود دقائق 0–1440، حد 100 عنصر، تفرد opId.
   - RLS مفعّل على `profiles/devices/daily_usage_events/sync_changes/sync_cursors/applied_ops` مع سياسات مالك، وشرط موافقة + جهاز غير ملغى لإدراج الاستخدام، وREVOKE عام ثم GRANT محدد.
5. **passcode legacy:** scrypt بملح عشوائي 16 بايت ومقارنة `timingSafeEqual`؛ جلسات HMAC بتوقيع ثابت الزمن؛ كوكيز legacy `httpOnly` + `secure` في الإنتاج + `sameSite=lax`.
6. **إعدادات تيليجرام:** allowlist حقول في PATCH، تحقق صيغة chat id، رفض ربط نفس الشات كمستخدم وصديق، مهلة 72 ساعة ضد نزع الارتباط مع إشعار الصديق، وفحص مزدوج `from.id`/`chat.id` لمسار الصديق.
7. **لا SQL خام ولا XSS واضح:** بحث عن `sql.raw` و`dangerouslySetInnerHTML` و`eval` بلا نتائج؛ Drizzle parameterized وReact يهرّب افتراضياً.
8. **إدارة الأسرار في git:** `.gitignore` يستبعد `.env*` مع استثناء `.env.example`، و`git ls-files` يؤكد تتبع `.env.example` فقط؛ لا قيم أسرار في المستودع، ولم أقرأ `.env.local` إطلاقاً.
9. **معالجة أخطاء موحدة:** معظم الـ routes تمسك الأخطاء وتعيد رسائل عامة 500 دون تسريب stack، مع إبقاء رسائل التحقق 400 المقصودة.
10. **التحقق من المدخلات في المسارات الحساسة العامة:** login وotp وpair وwebhook وsync كلها تتحقق من نوع الجسم وترفض المصفوفات/الأجسام غير الكائنية قبل المعالجة.

---

## أسئلة للمالك (تحتاج تحقق خارج المستودع)

1. ما طول/تعقيد رمز الدخول في الإنتاج؟ وهل `APP_PASSCODE_HASH` مضبوط أم `APP_PASSCODE` النصي؟ وما طول `AUTH_SECRET`؟ (دون مشاركة القيم).
2. هل `MIZAN_AUTH_PROVIDER=supabase` مفعّل فعلاً في Vercel أم أن الإنتاج legacy؟ وهل مشروع Supabase في وضع staging فقط كما توثق `docs/supabase-sync-foundation.md`؟
3. هل توجد قواعد Vercel Firewall/WAF أو حد معدل على `/api/auth/*` و`/api/v1/mobile/pair` خارج المستودع؟ وهل توجد مراقبة/تنبيه على ارتفاع 401؟
4. `vercel.json:3-11` يجدول cron يومياً فقط (19:15 و22:10 UTC) بينما README:139-143 يوثق cron خارجي كل 5 دقائق بـ Bearer. هل يعمل المجدول الخارجي؟ وهل `CRON_SECRET` مضبوط في Vercel؟ (ملاحظة: إرسال Vercel التلقائي لترويسة Authorization مع CRON_SECRET يحتاج تحقق من وثائق/إعدادات المنصة — الكود نفسه يرفض أي طلب بلا سر).
5. هل البوت يُستخدم في مجموعات تيليجرام إطلاقاً؟ وهل `TELEGRAM_WEBHOOK_SECRET` مضبوط ومسجّل في setWebhook؟
6. هل تطبيق Android يستخدم `/api/v1/sync/*` (Supabase) فعلاً أم أن جسر `/api/v1/mobile/*` هو المستخدم فقط؟ هذا يحدد الأثر الإنتاجي لـ A-07/A-12.
7. هل تُخزَّن device tokens في Android Keystore؟ وهل توجد سياسة لحد عدد الأجهزة أو إعادة المصادقة؟
8. ملف `devices/[id]/route.ts` غير مُلتزم بـ git — هل سيُضاف قبل النشر؟ وهل بقية التعديلات غير المُلتزمة مقصودة للنشر الحالي؟
9. هل هناك خطة لإضافة عرض Markdown للملاحظات/الاستراتيجيات؟ عندها يجب إعادة تقييم CSP وsanitization وA-07.
10. هل النطاق عبر HTTPS دائماً مع تحويل Vercel، وهل ترويسات Set-Cookie الفعلية لكوكيز Supabase تحمل `Secure; HttpOnly` بعد النشر؟ (فحص عملي مطلوب).
