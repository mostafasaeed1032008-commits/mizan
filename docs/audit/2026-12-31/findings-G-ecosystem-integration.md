# تقرير الوكيل G — خريطة منظومة «ميزان الخارجية» (شيلد لابتوب + أندرويد + التصميم الموحد القديم) وفجوات التكامل مع الـbackend الحالي

**التاريخ:** 2026-12-31
**الوكيل:** G (تدقيق تكامل/قراءة فقط)
**نطاق الفحص:**
- الـbackend المرجعي: `C:\Users\win10\Desktop\Productivity Station\مذاكرة\accountability-app`
- الشيلد: `...\مذاكرة\mizan-laptop-shield`
- الأندرويد: `...\مذاكرة\mizan-android`
- الأرشيف: `...\مذاكرة\أرشيف`
**الوضع:** قراءة فقط — لم يُعدَّل أو يُنشأ أو يُحذف أي ملف داخل المشاريع. الكتابة الوحيدة هي ملف التقرير هذا في مجلد Temp. لم تُشغَّل أي سكربتات/مثبّتات/`exe` تابعة للمشروع؛ الأوامر المنفّذة كانت استعلامات قراءة فقط (قراءة سجلات/حالة مهام/عمليات/ملفات إعداد).
**سرّية:** وُجد الملف `mizan-extension-key.pem` في جذر الشيلد (مفتاح توقيع CRX). **لم تُقرأ محتوياته** ولا يُذكر هنا سوى وجوده.

> وسوم الثقة: **[مؤكد]** = دليل كود/ملف/استعلام نظام مباشر؛ **[احتمالي]** = استنتاج من البنية أو سلوك لم يُختبر تنفيذياً؛ **[تصميم]** = مقترح غير منفّذ.

---

## 0. خلاصة تنفيذية

1. **حالة اتصال الشيلد الحالية بالـbackend: «لا» فعلياً**، مع وجود **اتصال ميت/قديم في الكود**: يوجد عميل مزامنة Go (`desktop-agent/internal/sync/client.go`) لكنه **غير مستورد إطلاقاً** من `main.go` أو خادم الويب، ويستهدف مسارات Supabase القديمة `/api/v1/devices` و`/api/v1/sync/usage` التي **معطّلة في النشر الحالي** لأن Supabase غير مُعدّ (`isSupabaseAuthEnabled` يتطلب `MIZAN_AUTH_PROVIDER=supabase` و`NEXT_PUBLIC_SUPABASE_URL`؛ والأخير غائب من `.env.local`)، فترد `503 Sync is not enabled`. إعداد الشيلد نفسه يحوي `syncEnabled=false` و`syncConsent=false` ولا يملك حقل توكن أصلاً.
2. **الـbackend الحالي يملك جسر أجهزة حياً ومكتملاً جزئياً تحت `/api/v1/mobile/*`**، والمصادقة فيه تقبل `platform: 'windows'` صراحةً (`src/app/api/v1/mobile/pair/route.ts:18` و`src/lib/mobile-auth.ts:72,121`). ينقص الشيلد فقط: حفظ التوكن، واجهة الاقتران، وقلب telemetry/الأحداث، وpolicy خاصة بالدرع.
3. **الأندرويد (الإصدار الفعلي `1.7.5` / versionCode 16) يتكامل اليوم عبر مسارين:** (أ) **WebView + جسر `window.MizanAndroid`** وهو التكامل الحي الوحيد، ومطابق تماماً لـ`src/lib/android-bridge.ts`؛ (ب) `SyncClient` قديم بعقد Supabase (`/api/v1/sync/*`) بلا أي واجهة لإدخال التوكن، وتطبيق الـpull فيه لا يزال stub.
4. **محرك المحاسبة الحالي (muhasaba/consequences) وُلد بعد تصميم الأرشيف** وغيّر عقد الجسر من `state/sync/approvals` إلى `pair/policy/events/devices`. جدول `friend_approval_requests` موجود لكن **لا يوجد أي route يستخدمه**؛ و`unified-report.ts` جاهز بحقول اللابتوب لكن **لا يستخدمه إلا اختبار واحد**.
5. **الشيلد يعمل فعلاً على الجهاز لحظة الفحص** عبر مهمة مجدولة `MizanShieldUserDaemon` تُشغّل `wscript launch-hidden.vbs` → `mizan-shield.exe` (عمليتان اثنتان)، لكن طبقة الـhosts **متوقفة**: ملف hosts حجمه **0 بايت** ولا توجد كتلة Mizan، وسياسة فرض الإضافة (`ExtensionSettings`/`ExtensionInstallForcelist`) **غائبة عن HKLM** رغم وجود معرّف الإضافة في تفضيلات Edge وBrave.
6. **أهم فجوة في الفلترة:** لا توجد أي **domain allowlist** في الإضافة أو محرك Go. لكن فرضية المالك الحرفية («كلمة `hub` محجوبة و`github` يحتوي `hub`») **غير مدعومة بالبيانات الحالية**: لا `hub` توكن ولا fragment، و`github.com` ليس في hosts، والاختبارات تؤكد السماح لـ`https://github.com/openai/whisper`. الحجب العرضي لـGitHub يأتي على الأرجح من **مسح عنوان الصفحة وH1–H3** (محتوى مستخدم مثل كلمة NSFW) أو **قيم query/hash** أو من **ماسح عناوين النوافذ في Go الذي يغلق التاب بـCtrl+W دون معرفة النطاق**، إضافةً إلى fragment عربي قصير `نيك` يطابق داخل «ميكانيكا/تكنيك».

**التوصية المختصرة:** الخيار **(A) إعادة استخدام `/api/v1/mobile/*` مع إضافات محكومة** (أنواع أحداث درع، أعمدة telemetry للدرع، policy موقّعة، heartbeat)، لأن الهوية والاقتران وidempotency والخصوصية موجودة ومصممة أصلاً لهذا النموذج، مع إبقاء `/api/v1/shield/*` واجهة عرض مستقبلية فقط إذا تباينت الحمولات. التفاصيل في القسم 7.

---

## 1. منظومة الأرشيف والتصميم الموحد القديم

### 1.1 ADR-0001 — قرار الـbackend المشترك (الأرشيف)

الملف: `أرشيف/docs/architecture/ADR-0001-mizan-shared-backend.md`

| البند | ما قرره ADR-0001 | الدليل |
|---|---|---|
| الـbackend | **Supabase** (Postgres + Auth + RLS + Edge Functions) مع بقاء Neon القديم حتى نجاح بوابات الترحيل | `ADR-0001:28-30` |
| مصدر الحقيقة على الهاتف | Room أولاً بأول؛ `sync_ops` ثم `push/pull/ack`؛ السيرفر مصدر الحقيقة للـXP والصلاحيات | `ADR-0001:32-34` |
| المحاسبة | رصيد يومي واحد 60 دقيقة؛ لا حدود لكل تطبيق؛ أي تخفيف/إيقاف بموافقة صديق | `ADR-0001:36-40` |
| الحظر | **Best-effort** داخل صلاحيات النظام؛ المالك يستطيع تعطيله؛ لا ادعاء حماية مطلقة | `ADR-0001:42-44` |
| فصل الهويات | `owner_otp_requests` لإثبات المالك مقابل `friend_links/friend_approvals` للموافقة | `ADR-0001:46-54` |
| الخصوصية | أسماء الحزم وUsageStats الخام وAccessibility محلية؛ المرفوع aggregates فقط؛ `selected_packages` ممنوع على السيرفر | `ADR-0001:56-62` |
| XP | السيرفر authoritative؛ العميل يرسل facts لا نقاط | `ADR-0001:64-66` |
| الجدولة | `schedule_blocks` موحّدة؛ `focus_schedules/calendar_blocks` طبقة legacy | `ADR-0001:68-70` |
| بوابات الإنتاج | backup/restore/dry-run/rollback وتدوير التوكنات قبل أي cutover | `ADR-0001:72-74` |

**مصير القرار:** ألغى التصميم الموحد اللاحق (نفس اليوم 2026-12-06) خيار Supabase عملياً واختار **Neon + `/api/v1/mobile/*`** (انظر 1.2)، بينما بقيت بقايا Supabase في الكود كطبقة staging معطّلة.

### 1.2 التصميم الموحد (2026-12-06) — البنية المقصودة

الملف: `أرشيف/docs/superpowers/specs/2026-12-06-mizan-unified-design.md`

- **اختيار معماري صريح:** الخيار A «Direct Web + Neon Single-Backend Bridge» هو المختار؛ الخيار B (ترحيل Supabase) وC (جسر staging) مرفوضان (`...unified-design.md:39-46`).
- **جسر مقصود تحت `/api/v1/mobile/*`** بمصادقة Device Bearer:
  1. `POST /pair` بكود اقتران أو passcode (`:183-185`).
  2. `GET /state?date=` — ستوبووتش، جدول، صلوات، XP، موافقات (`:186-195`).
  3. `POST /sync` — ops بأنواع `telemetry_upsert | stopwatch_* | schedule_* | tamper_alert` مع idempotency ورفض حقول الخصوصية (`:196-201`).
  4. `POST /approvals/request` و`/verify` — تحديات صديق بـOTP وهاش حمولة (`:202-203`).
- **جداول مقصودة** (`:148-169`): `mobile_devices`, `mobile_pairing_codes`, `mobile_daily_telemetry`, `mobile_applied_ops`, `sleep_logs`, `workout_sessions`, `xp_ledger`, `xp_state`, `friend_approval_requests` — وكلها موجودة فعلاً في `src/db/schema.ts` (انظر القسم 5).
- **نموذج telemetry:** شاشة كلية/مشتت/مفيد + pickups + self-control + tamper + armed/protection + categoryTotals، مع رفض `packageName/selectedPackages` (`:156-158`).
- **XP:** قواعد سيرفر فقط، 1 XP لكل 5 دقائق مذاكرة، مكافأة انضباط الجوال `mobile_discipline` (`:171-179`).
- **أندرويد:** Room v7→v8 بكيانات `schedule_blocks/schedule_exceptions/synced_study_state`، ومحرك حظر موحد `GuardEngine.evaluate` بثلاث شروط (ستوبووتش ويب شغال، بلوك جدول، رصيد يومي مستنفد) (`:205-217`).

### 1.3 ما الذي نُفّذ فعلاً مقابل ما بقي تصميماً؟

سجل التقدم: `أرشيف/docs/superpowers/plans/2026-12-06-mizan-execution-progress.md`

| المهمة (خطة 14 مهمة) | الحالة في السجل (`:15-28`) | الوضع الفعلي في الكود الحالي (2026-12-31) |
|---|---|---|
| 1 الجداول + migration | DONE | **مؤكد:** الجداول موجودة في `schema.ts:373-426,490-506,700-725` و`drizzle/0001_mizan_unified.sql` حتى `0005_fix_mobile_telemetry_fk.sql` |
| 2 مصادقة الأجهزة | DONE | **مؤكد:** `mobile-auth.ts` كامل (pair/code/bearer/revoke) + routes |
| 3 محرك XP | DONE | موجود `src/lib/xp-engine.ts` ومربوط بالستوبووتش/العادات (حسب السجل) |
| 4 النوم/التمارين/التقويم | IN_PROGRESS | الجداول والخدمات موجودة لاحقاً (`sleepLogs schema.ts:429`، `workoutSessions :442`) — اكتملت على ما يبدو بعد السجل |
| 5 جسر `/mobile/*` والموافقات | PENDING في السجل | **تطور مختلف:** نُفّذ `pair/pair-code/policy/events/devices` بدل `state/sync/approvals`؛ **الموافقات لم تُنفّذ كـroutes** رغم وجود الجدول |
| 6 التقرير الليلي الموحد | PENDING | `unified-report.ts` موجود لكن **بلا مستخدم إنتاجي** (انظر 5.4) |
| 7 واجهات الويب | PENDING | واجهة اقتران/أجهزة موجودة في `ConsequencesPanel.tsx` (انظر 5.5) |
| 8–12 أندرويد (حماية/Room v8/عميل/Alarm/UI) | PENDING في السجل | الأندرويد وصل **1.7.5** وفيه VPN وAccessibility وDeviceAdmin وWebView وجسر؛ لكن عميل الـsync ما زال على عقد Supabase وpull stub |
| 13–14 تحقق وإصدار APK 1.4 | PENDING | الإصدار الفعلي 1.7.5 (تجاوز الخطة بثلاث نسخ) |

### 1.4 حزمة الرفع `upload-package/` ولقطة العقود

- `أرشيف/upload-package/README.txt`: نسخة نظيفة للرفع (بدون `.env.local`).
- مسارات الـAPI في تلك اللقطة **قديمة فقط**: `src/app/api/v1/devices/route.ts` و`src/app/api/v1/sync/{push,pull,ack,consent,usage}` (نتيجة glob) — **لا يوجد** فيها `/api/v1/mobile/*`. أي أنها تجمد مرحلة Supabase foundation قبل تحول 12-06.
- عقود JSON في `أرشيف/packages/contracts/schemas/`:
  - `sync-op.schema.json`: العملية `{opId,entity,entityId,opType,payload,origin,deviceId,revision,clientUpdatedAt}`؛ `entity` محصورة في `user_settings|schedule_blocks|daily_usage_events|study_sessions|habit_logs`؛ `origin` في `android|web|server`.
  - `friend-approval.schema.json`: موافقة صديق مربوطة بـ`changeId/payloadHash/consumedOpId`؛ أنواع التغيير `GLOBAL_LIMIT|APP_RULE|FOCUS_SCHEDULE|DISARM|ALERT_SETTINGS|TELEGRAM_CREDENTIALS`.
  - يوجد أيضاً `schedule-block.schema.json` و`xp-event.schema.json`.
- `أرشيف/mizan-plan.md`: خطة Supabase الأصلية؛ سطر 4 يقر بأن Phase 1 (web + APK + sync foundation) نُفّذت لكن **لا production cutover** قبل البوابات.

### 1.5 التعارض مع الـbackend الحالي الذي تطور لاحقاً

1. **تعارض عقود:** التصميم وعد بـ`GET /state` و`POST /sync` و`/approvals/*`؛ المنفّذ فعلياً هو `GET /policy` و`POST /events` و`/pair` و`/devices`. أي عميل بُني على عقد الأرشيف (عميلا Go وKotlin الحاليان) يستهدف في الحقيقة مسارات Supabase الأقدم (`/devices`,`/sync/*`) وليس عقد Neon الجديد.
2. **تعارض نموذج المحاسبة:** التصميم تمحور حول XP وستوبووتش وجداول؛ الـbackend الحالي تمحور حول `consequence_state` (رصيد ترفيه، حظر صارم، حظر تجول ليلي، Dead-Man، تغييرات قواعد معلّقة) و`muhasaba` وتقارير تيليجرام. policy الحالية (`policy/route.ts:42-53`) تخدم هذا المحرك فقط.
3. **تعارض الهوية:** الأرشيف تصوّر Supabase Auth + RLS + `ownerUserId/friendLinkId`؛ المنفّذ هو أجهزة بـBearer عشوائي + كود اقتران قصير + passcode المالك، بدون مستخدمين متعددين (منتج شخصي واحد — متسق مع نطاق التصميم).
4. **لا تعارض قاعدة بيانات مدمر:** كل إضافات الـmobile في Neon **إضافية** وidempotent؛ وجداول Supabase القديمة في `supabase/migrations/` منفصلة (بما فيها `20261224000000_add_windows_platform.sql` لإضافة windows إلى منصة Supabase فقط).

---

## 2. شيلد اللابتوب (`mizan-laptop-shield`)

### 2.1 المكوّنات الفعلية

| المكوّن | التقنية | الدور | الدليل |
|---|---|---|---|
| مثبّت/مزيل | PowerShell (رفع UAC ذاتي) | hosts + DNS + سياسات متصفح + إضافة + VPN/firewall | `install-mizan-laptop-shield.ps1`, `uninstall-mizan-laptop-shield.ps1` |
| قائمة hosts | نص ~76,844 سطر / 2.04 MB | حجب دومينات إباحية + SafeSearch VIP + محركات بديلة + VPN | `README.md:3-13`، `DESKTOP-APP-PLAN.md:30` |
| إضافة المتصفح | MV3 JS v1.2.0 | فلتر URL/محتوى + SafeSearch + صفحة حجب | `keyword-filter/manifest.json:1-40` |
| وكيل سطح مكتب | Go module `mizan-shield`, go 1.24 | مراقبة نافذة + تصنيف + عدّادات + إغلاق تاب + واجهة loopback | `desktop-agent/go.mod:1-3`, `cmd/mizan-shield/main.go` |
| قواعد كلمات | Python مولّد + JSON/JS | مصدر واحد من أندرويد ثم مزامنة | `generate-keywords.py`, `sync-keywords.py` |
| تحديث إضافة | CRX/XPI + update feed | توزيع سياسة المتصفح | `pack-crx.py`, `generate-update-manifest.py`, `update-feed/` (فيه XPI فقط حالياً) |
| رؤية اختيارية | `vision-plugin/` | فحص صور On-Demand (غير مفعّل) | `DESKTOP-APP-PLAN.md:146-151,164` |
| مفتاح توقيع | `mizan-extension-key.pem` | سري — وُجد ولم يُقرأ | — |

### 2.2 بنية وكيل Go (كما في الكود)

```
cmd/mizan-shield/main.go         نقطة التشغيل: أعلام + حلقة مراقبة + خادم محلي
internal/config/config.go        config.json (DeviceID UUID محلي، URL، إعدادات)
internal/store/store.go          state.json (عدّادات يومية + outbox)
internal/monitor/window_windows.go   GetForegroundWindow + اسم العملية
internal/monitor/classifier.go       تصنيف 7 فئات
internal/monitor/block_action_windows.go  إرسال Ctrl+W
internal/shield/hosts.go         دمج/إزالة كتلة hosts (تُستدعى فقط بالأعلام)
internal/shield/system_windows.go   IsAdmin + اكتشاف المتصفحات
internal/filter/*                محرك كلمات منسوخ من JS + keywords-data.json
internal/web/server.go           واجهة 127.0.0.1:47831
internal/antitamper/guard.go     آلة OTP/تأجيل (غير موصولة)
internal/sync/client.go          عميل Supabase قديم (غير موصول)
```

**دورة التشغيل** (`main.go`):
- الأعلام: `--status`, `--test-filter`, `--apply-hosts`, `--rollback-hosts`, `--no-ui` (`main.go:27-34`).
- `--apply-hosts/--rollback-hosts` يتطلبان Admin وينفّذان ثم يخرجان (`main.go:68-90`).
- التشغيل العادي: يفتح `state.json`، يشغّل خادم الويب المحلي، ثم حلقة كل `MonitorIntervalSec` (افتراضي 3 ثوانٍ): تقرأ النافذة النشطة (`:181`)، تصنّف (`:186`)، تضيف ثوانٍ للفئة (`:187`)، وإن كانت نافذة متصفح بعنوان: تفحص العنوان بالمحرك (`:190-194`)؛ عند المطابقة تسجّل `RecordKeywordBlock` (`:197`) وتغلق التاب النشط عبر Ctrl+W إن كان `AutoCloseBlockedTab=true` (`:200-204`)؛ حفظ كل 60 ثانية (`:162`,`:210-213`).
- **لا توجد في الحلقة:** أي مكالمة شبكة، أي جلب policy، أي مراقبة hosts/registry/إضافة، أي إعادة تطبيق للحجب، أي heartbeat.

**آلية الحظر في الوكيل:**
1. **hosts:** دوال كاملة في `shield/hosts.go` بعلامات `# >>> MIZAN SHIELD BEGIN >>>` (`hosts.go:12-15`) ودمج idempotent ونسخ احتياطي (`:84-107`)؛ لكن الحلقة الدائمة **لا تستدعيها** — فقط العلم اليدوي.
2. **إغلاق التاب:** محاكاة لوحة المفاتيح Ctrl+W عبر `keybd_event` (`block_action_windows.go:7-23`). هذا إغلاق للتاب النشط فقط، وليس حظر عملية/تطبيق.
3. **لا يوجد قتل عمليات** في Go؛ حجب VPN يتم عبر سكربت PowerShell (تعطيل خدمات + قواعد firewall).

### 2.3 الإعدادات والتخزين والهوية

- مجلد الإعدادات: `%APPDATA%\MizanShield\` (`config.go:35-44`)؛ الملفات تُكتب بصلاحية `0600` وكتابة ذرية tmp+rename (`config.go:134-146`, `store.go:181-195`).
- `Config` الحقول (`config.go:14-33`): `deviceId` (UUID مولّد محلياً `:50-58,:70`)، `deviceLabel`, `timezone=Africa/Cairo`, `mizanWebUrl`, `syncEnabled`, `syncConsent`, `syncIntervalMinutes=15`, `monitorIntervalSec=2` (لكن الحلقة تفرض 3 عند <1)، `keywordGuardEnabled`, `autoCloseBlockedTab`, `strictFocusMode`, `hostsSourcePath`, `uiPort=47831`, `pendingDelayMinutes=30`, وحقول تيليجرام. **لا يوجد حقل device token/secret للمزامنة.**
- الافتراضي `MizanWebURL=https://mizan-accountability.vercel.app` (`config.go:73`)؛ و`Load` يعيد حقن الافتراضي إذا كانت القيمة فارغة (`config.go:113-115`).
- الحالة الفعلية على القرص (`%APPDATA%\MizanShield\config.json`): `deviceId=019a8b4f-...` موجود، `mizanWebUrl=""` في الملف (لكن الافتراضي يُحقن بالذاكرة)، `syncEnabled=false`, `syncConsent=false`, لا bot token ولا chat.
- `state.json` يحوي 8 أيام (2026-12-24→31) من `categorySeconds` و`categoryEventId`، و`keywordBlocks`: 6 في 12-24 و1 في 12-30، و`tamperAttempts=0` كل الأيام، و`outbox=[]`. شكل العدّادات في `store.go:15-32`.
- **الهوية:** `deviceId` محلي عشوائي فقط؛ **لم يُسجَّل في أي backend** (عميل التسجيل غير موصول، ومساره القديم معطّل). لا مصادقة طلبات، ولا توقيع طلبات.

### 2.4 هل يتصل الشيلد بأي backend/API اليوم؟

**الجواب: لا اتصال حي.** الأدلة:

- بحث `http/https/localhost/token/policy/telemetry/upload` داخل `desktop-agent`: العميل الوحيد هو `internal/sync/client.go`؛ ونتيجة grep لـ`syncclient|antitamper|RegisterDevice|PushDailyUsage` أظهرت تعريفات الحزم واختباراتها فقط، **بلا أي استيراد في `cmd/` أو `internal/web/`**.
- `sync/client.go` يستهدف:
  - `POST /api/v1/devices` بجسم `{deviceId,label,platform:"windows"}` (`client.go:31-35,89-96`) — ملاحظة: لا يرسل التوكن في الجسم، و`postJSON` يضيف `Authorization: Bearer` فقط إذا كان `Token` غير فارغ (`client.go:69-71`)؛ والوكيل لا يملك توكن.
  - `POST /api/v1/sync/usage` بأحداث `{eventId,localDate,timezone,category,minutes}` (`client.go:37-48,98-121`).
  - إرسال تيليجرام مباشر بالبوت (`client.go:124-147`) — أيضاً غير مستدعى.
- مسارات الـbackend المقابلة تتطلب **Supabase user JWT** وليس device token: `src/lib/supabase/sync.ts:150-181` يمرر الـBearer إلى Supabase `auth.getUser` ويتحقق بريد المالك؛ و`isSupabaseAuthEnabled` (`src/lib/supabase/config.ts:23-24`) تحتاج `MIZAN_AUTH_PROVIDER==='supabase'` وURL؛ و`.env.local` يحوي `DATABASE_URL` و`TELEGRAM_BOT_TOKEN` لكن **لا يحوي `NEXT_PUBLIC_SUPABASE_URL`** → المزامنة القديمة ترجع 503.
- خادم الواجهة المحلي (`web/server.go`) لا يتصل بأي شيء خارجي؛ فقط `/api/status` و`/api/filter/test` و`/api/settings` (تعديل `mizanWebUrl` فقط، `server.go:73-99`).

### 2.5 واجهة loopback وملاحظة أمنية تسبق الربط

- الخادم يربط `127.0.0.1:47831` فقط (`server.go:103-105`) لكن **بلا مصادقة ولا فحص Host/Origin**.
- `/api/settings` يقبل JSON ويحدّث رابط الويب (`server.go:78-93`). بما أن `application/json` يطلق preflight عبر المتصفح، لكن يمكن إرسال JSON بسيط عبر `text/plain` (طلب CORS «بسيط») وقد يفكّه الـdecoder؛ ومع غياب فحص Host يبقى خطر CSRF/DNS-rebinding المحلي. الأثر اليوم منخفض (لا توكن)، لكن **قبل إضافة توكن الجهاز يجب**: فحص Host/Origin، وtoken إدارة محلي، وعدم إرجاع أي سرّ في `/api/status`.

### 2.6 مكافحة التلاعب (Anti-Tamper) في الشيلد — الواقع بصراحة

**الموجود فعلاً:**
- `antitamper/guard.go`: آلة حالة في الذاكرة لطلب تخفيف/إيقاف: OTP 6 أرقام (`:34-40`)، صلاحية 15 دقيقة (`:58`)، مقارنة ثابتة الزمن (`:82`)، تأجيل حتى 30 دقيقة بشرط الإشعار (`:90-97`). **لكنها غير مستوردة من أي مكان** (grep) — أي منطق تصميمي فقط، بلا ربط بالواجهة أو التيليجرام أو التطبيق الفعلي.
- صعوبة إزالة الطبقات على مستوى النظام لأنها في HKLM و`C:\Windows\...\etc\hosts` وProgram Files وخدمات VPN — تحتاج رفع Admin.
- المثبّت يرفع UAC ويتحقق من الروابط والسياسات قبل التغيير (`install...ps1:36-50,85-119`).

**غير موجود (فجوات مؤكدة من الكود):**
- لا مراقبة حية لملف hosts أو إعادة تطبيق عند العبث (لا fsnotify ولا حلقة فحص).
- لا مراقبة لمفاتيح السياسة في التسجيل أو إعادة فرضها.
- لا مراقبة لحذف/تعطيل الإضافة أو المهمة المجدولة.
- لا مراقبة للعملية نفسها أو خدمة Windows أو watchdog؛ إعادة التشغيل تعتمد على `RestartOnFailure` في المهمة (3 محاولات، دقيقة) ومشغّل تسجيل الدخول فقط.
- لا إشعار خادم/صديق عند العبث أو فقدان النبض (لا heartbeat أصلاً).
- `Store.RecordTamperAttempt` (`store.go:121-127`) **بلا مستدعٍ**؛ وكل قيم `tamperAttempts` في state.json = 0.

**حدود ويندوز للمستخدم نفسه (Admin):**
- الحساب `win10` عضو في مجموعة Administrators (نتيجة `net localgroup administrators`)، لكن توكن العمليات الحالي غير مرفوع (S-1-5-32-544 deny-only) — أي أن الاستخدام اليومي قياسي مع قدرة على رفع UAC.
- **لا يوجد برنامج محلي يمنع مسؤول Windows فعلياً من الإزالة** (كما تقر الوثائق نفسها `README.md:144-153` و`DESKTOP-APP-PLAN.md:170`). ما يمكن تقنياً رفعه:
  1. **خدمة Windows** تعمل كـ`LOCAL SYSTEM` (وليست مهمة user)، مع ACL على الملفات/Mutex، وثنائي موقع بتوقيع Authenticode.
  2. **حارسان متبادلان** (service + agent) يعيدان تشغيل بعضهما ويعيدان فرض hosts/السياسات ويتحققان من سلامة التثبيت.
  3. مراقبة سلامة دورية: hash للـexe/hosts/سياسات التسجيل/ملفات الإضافة، وتسجيل أحداث Windows.
  4. **Dead-man switch سحابي:** نبض دوري؛ إذا انقطع أثناء نافذة حماية/curfew يرسل السيرفر تنبيهاً فورياً للصديق (هذا أقوى أثر عملي لأن العبث المحلي لا يمكنه كتم التنبيه بعد انقطاع الاتصال إلا بتعطيل الشبكة، وعندها تظهر فجوة النبض).
  5. سياسات إضافية عبر **MDM/Intune** أو انضمام AD إن توفّر (الـREADME يشير لقيد الأجهزة غير المنضمة للمجال `README.md:40-45`).
- حتى مع كل هذا، يبقى الوضع best-effort أمام admin يمتلك الجهاز (وضع آمن، إعادة تثبيت، USB، نظام محمول).

### 2.7 الحالة التشغيلية الراهنة على الجهاز (فحص قراءة فقط)

| العنصر | الحالة | الدليل/الملاحظة |
|---|---|---|
| مهمة مجدولة | `MizanShieldUserDaemon` موجودة، State=Ready، آخر تشغيل 2026-12-30 21:31:31، النتيجة 0 | XML: LogonTrigger للمستخدم `win10` → `wscript.exe "...\launch-hidden.vbs"`؛ VBS يشغّل exe بنافذة مخفية (`launch-hidden.vbs:1-3`) |
| عمليات الوكيل | عمليتان `mizan-shield.exe` (PID 4836 و16704) بمسار `C:\Users\win10\AppData\Local\Programs\MizanShield\` | **[مؤكد]** تعدد عمليات؛ لا يوجد single-instance lock في الكود → **[احتمالي]** سباق كتابة على state.json (كل عملية تحمل نسختها وتحفظ كل 60 ثانية؛ last-writer-wins قد يضيع عدّادات) |
| نسخة exe | المثبتة (7,302,144 بايت، 12-25 00:50) مطابقة hash لـ`desktop-agent\mizan-shield.exe` | **[مؤكد]** لا انحراف إصدار بين المصدر والمثبت حالياً |
| مجلد التثبيت | يحوي فقط `mizan-shield.exe`, `mizan-hosts.txt` (2,036,231), `launch-hidden.vbs` | لا توجد نسخة config هناك (في APPDATA) |
| منشئ المهمة | **غير موجود في كود المشروع** (grep `MizanShieldUserDaemon/launch-hidden/Register-ScheduledTask` لا شيء) | **[مؤكد]** النشر/المهمة تمّا خارج سكربتات المستودع (جلسة سابقة مثلاً)؛ فجوة reproducibility |
| ملف hosts | الحجم **0 بايت**، 0 أسطر، لا علامات Mizan | **[مؤكد]** طبقة hosts غير فعالة الآن؛ سبب التفريغ **غير مؤكد** (مُزيل/تدخل/أداة)؛ الوكيل لا يعيد تطبيقها تلقائياً |
| سياسات Chrome HKLM | موجودة: ForceGoogleSafeSearch, ForceYouTubeRestrict, SafeSitesFilterBehavior, IncognitoModeAvailability, DnsOverHttpsMode, SearchSuggestEnabled, DefaultSearchProvider* | `install...ps1:254-269` |
| سياسات Edge HKLM | موجودة بمجموعة مشابهة | `install...ps1:271-284` |
| سياسات Brave HKLM | المفتاح موجود لكن **بلا قيم** | ربما كُتب ثم أُزيلت القيم |
| فرض الإضافة | لا `ExtensionSettings` ولا `ExtensionInstallForcelist` في HKLM/HKCU لـChrome | **[مؤكد]** سياسة force-install غير مطبقة حالياً |
| الإضافة في المتصفحات | معرّف `ojhmoioajcbgadnkfpchdfggpcjaciop` موجود في Preferences/Secure Preferences لـ**Edge** وPreferences لـ**Brave**؛ **غير موجود** في بيانات Chrome الافتراضية | **[مؤكد]** الإضافة معروفة لملفات Edge/Brave (تثبيت يدوي/سابق)؛ آلية التثبيت الدقيقة غير مؤكدة؛ Chrome قد يكون أُزيل/لم يُشغّل |
| VPN | خدمات معروفة تُعطّل وقواعد firewall تُنشأ وقت التثبيت (`install...ps1:465-504`) | حالتها اللحظية لم تُفحص بالتفصيل |

### 2.8 سكربتات التثبيت والسياسة — ماذا تفرض؟

- **hosts:** نسخ احتياطي ثم حقن كتلة `0.0.0.0` + `216.239.38.120` لـGoogle SafeSearch VIP (`README.md:76-79`).
- **DNS:** افتراضياً يبقى DNS المزوّد (أسرع)؛ `-UseFamilyDns` يضيف Cloudflare Family (`README.md:80-84`).
- **Chrome/Edge/Brave:** SafeSearch إجباري، SafeSites، تقييد يوتيوب الأقصى (`ForceYouTubeRestrict=2`)، منع Incognito، إطفاء DoH، إيقاف اقتراحات البحث (`install...ps1:254-293`).
- **Firefox:** `firefox-policies.json`: منع التصفح الخاص، قفل DoH off، `BlockAboutConfig`، محرك Google Safe Search، قفل اقتراحات البحث.
- **الإضافة:** `extension-policy.ps1` يبني إعداد `ExtensionSettings` بـ`force_installed` + رابط تحديث HTTPS إلزامي (`extension-policy.ps1:19-76`)؛ المثبّت يرفض المتابعة إن كان متصفح مثبتاً بلا مصدر HTTPS صالح (`install...ps1:107-119`). قيد المتاجر على الأجهزة غير المنضمة للمجال موثق في `README.md:40-45`.
- **VPN:** تعطيل خدمات بأنماط `Proton|Nord|Express|Surfshark|WireGuard|OpenVPN|...` (`install...ps1:467-474`) وقواعد outbound لكل exe معثور عليه (`:487-504`)؛ لا حذف برامج.
- **البحث:** `harden-laptop-search.ps1` يضيف دومينات محركات بديلة (Yandex/Startpage/Qwant/Mojeek) إلى hosts ويعيد DNS DHCP.
- **الإزالة:** `uninstall-mizan-laptop-shield.ps1` يستعيد أحدث نسخة hosts، يعيد DNS DHCP، يزيل سياسات المتصفح (يحافظ على سياسات الإضافات الأخرى)، يحذف قواعد firewall، يعيد خدمات VPN Manual.
- **لا يقوم المثبّت بأي مما يلي:** تثبيت `mizan-shield.exe` في Programs، إنشاء مهمة/خدمة، تشغيل الوكيل، أو كتابة توكن. (grep شامل للسكربتات عن `mizan-shield/schtasks/Register-ScheduledTask/Run` لم يجد سوى سطور تعطيل خدمات VPN.)

### 2.9 الإضافة (`keyword-filter/`) — كيف تعمل؟

- **Manifest V3** (`manifest.json`): صلاحيتا `webNavigation,tabs`، وصول لكل `http/https`، سكربت خلفية، سكربت محتوى على كل الصفحات، و`safe-search.js` على Brave فقط، و`hide-media.css` على محركات البحث.
- **لا يوجد أي اتصال بالوكيل أو الـbackend:** grep عن `fetch/XMLHttpRequest/WebSocket/sendBeacon/localhost` داخل مجلد الإضافة لم يجد سوى رابط Google في `blocked.html:34` وأنماط المطابقة في manifest. الإضافة معزولة تماماً (لا native messaging).
- **ثلاث طبقات فحص:**
  1. **خلفية (`background.js`):** عند كل تنقل رئيسي (`onBeforeNavigate/onCommitted/onHistoryStateUpdated`) تفحص النص المستخرج من **hostname + path + كل قيم query + hash** بعد فك ترميز متعدد (`background.js:69-97,120-134`)؛ وتحجب صفحات صور/فيديو محركات البحث أياً كان الاستعلام (`:24-65`)؛ ثم `chrome.tabs.update` إلى `blocked.html` (`:102-118`).
  2. **محتوى (`content.js`):** فحص URL الحالي فوراً (`:35-58`)، اعتراض إدخالات البحث وsubmit (`:60-83`)، ثم مسح `document.title` وأول 25 `h1/h2/h3` (`:85-99`) مع إعادة فحص عند تغيير SPA كل 800ms (`:116-123`).
  3. **SafeSearch (`safe-search.js`):** إعادة توجيه Brave Search إلى `safesearch=strict` فقط.
- **صفحة الحجب `blocked.html`:** صفحة عربية ثابتة «هذا البحث محجوب» بزر Google؛ لا سبب تقني مفصّل ولا زر تجاوز.
- **تحديث الكلمات:** من مصدر أندرويد عبر `sync-keywords.py` (يستخرج كتل Kotlin ويولّد `keywords-data.js`) ثم `pack-crx.py` و`generate-update-manifest.py` ورفع HTTPS؛ تحديث Firefox يحتاج XPI موقّعاً من Mozilla (`README.md:121-134`).

---

## 3. قسم خاص: Smart Filtering / دقة الفلتر (سبب حجب المواقع الإنتاجية وإصلاحه دون إضعاف الدرع)

### 3.1 خوارزمية المطابقة الحالية بالضبط

الملف المرجعي: `keyword-filter/filter-engine.js` (ونسخة Go المكافئة `desktop-agent/internal/filter/filter.go` + `keywords-data.json` بعدد 1525 توكن و39 fragment — مطابق للـJS).

1. **تطبيع النص** `normalizeText` (`filter-engine.js:106-134`):
   - lowercase + NFKD + إزالة علامات التشكيل العربية والـtatweel والـzero-width؛ توحيد الألف/الهمزات والياء/التاء المربوطة؛ تحويل الأرقام العربية؛ ثم **خريطة leet على الحروف والأرقام**: `0→o, 1/!→i, 3→e, 4/@→a, 5/$→s, 7/+→t, 8→b, 9→g, £→l, €→e`.
2. **تقسيم إلى توكنات** `tokensOf` (`:146-150`): يقسم على أي حرف ليس حرفاً أو رقماً (`[^\p{L}\p{N}]+`) — أي أن النقاط والشرطات و`/` و`_` و`=` كلها فواصل. إذن `github.com/openai/whisper` تصبح توكنات `github, com, openai, whisper`.
3. **المطابقة:**
   - **مجموعات توكنات دقيقة** (Set): `explicitTokens` (1525)، `suggestiveTokens`، `EXTRA_BLOCKED_TOKENS`، مجموعات النية... إلخ. المطابقة هنا **حدود كلمات ضمنية** لأن التوكن كامل؛ لذلك `ass` لا يطابق `class` و`sex` لا يطابق `sussex/essex` (والاختبارات تثبت ذلك `test-filter.js:35`).
   - **Fragments بـ`String.includes` داخل التوكن** (`isExplicitToken`، `:152-161`):
     - `EXPLICIT_FRAGMENTS` (39) مثل `porn, hentai, masturbat, pornhub, xnxx, cam4...`؛
     - `EXTRA_STRONG_FRAGMENTS` (38) مثل `bikini, xxx, nsfw, sexy, نيك...` (القائمة العربية في `:35-37`)؛
     - `ARABIC_FRAGMENTS` (7): `بورن, سكس, نيك, شرموط, اباح, دعار, سحاق` (المصدر `ContentKeywordFilter.kt:444`).
     - هذا النوع **substring حقيقي داخل التوكن** (لا يحترم حدود الجذر/الزيادات).
   - **عبارات متعددة التوكنات** (`indexOfPhrase`، `:192-202`) مثل `hot girl/crop top/...`.
   - **محاولات التهرب:** حروف مفردة متفرقة `p o r n`، توكنان قصيران ملتصقان `se xy`، وsqueeze للتكرار 3+ (`:214-251`).
   - **محرك النية** (`intentMatch`، `:277-322`): يجمع عمر/أشخاص/مظهر/ملابس/أفعال/إعلام بنقاط؛ قد يحجب نصاً لا يحوي كلمة صريحة.
   - **استثناء أكاديمي** `isAcademicOnly` (`:204-212`) لعبارات مثل التكاثر الجنسي والنبات.
4. **لا توجد أي allowlist نطاقات/مواقع موثوقة** في المحرك أو الخلفية أو content أو Go (قراءة كاملة + grep).

### 3.2 أين يكمن سبب حجب GitHub؟ — تحليل الفرضية بالأدلة

**فرضية المالك الحرفية (`hub` كلمة محجوبة و`github` يحتوي `hub`): غير مدعومة بالوضع الحالي [مؤكد]**:

- تحليل `keywords-data.js` و`keywords-data.json`: لا `hub` ضمن `explicitTokens` (1525) ولا ضمن `explicitFragments` (39) ولا أي قائمة أخرى؛ و`github` ليس توكن محجوباً.
- `hub` يظهر فقط كلاحقة توليد في `generate-keywords.py:62-67` تنتج مركبات مثل `pornhub` و`analhub` (توكنات كاملة)، وليس كلمة مستقلة.
- `mizan-hosts.txt` لا يحجب `github.com`؛ المطابقة الوحيدة لـgithub هي سطر `0.0.0.0 kurozenzen.github.io` (`mizan-hosts.txt:29149`) — صفحة GitHub Pages محددة، وليس github.com.
- اختبارات السماح الحالية تشمل صراحةً:
  - `https://github.com/openai/whisper` في `keyword-filter-tests/test-filter.js:120` و`desktop-agent/internal/filter/url_test.go:20`.
- إذن **مسار URL النظيف لـGitHub يُسمح به** في الكود الحالي (والخطة تشير لنجاح 86/33 اختباراً بعد إصلاح MARK، `DESKTOP-APP-PLAN.md:157`).

**لكن توجد أسباب حقيقية تجعل GitHub «يُحجب أحياناً» [مؤكد وجود الآلية، احتمالي كونها سبب الحالة المُشاهدة]:**

1. **مسح العنوان والترويسات (الأرجح):** `content.js:85-99` يفحص `document.title` وأول 25 `h1/h2/h3` في كل صفحة. عنوان صفحة GitHub يدمج عنوان الـIssue/PR/Discussion/اسم المستودع، وهي نصوص مستخدم قد تحوي:
   - `NSFW` — وهي توكن صريح **و**strong fragment (`filter-engine.js:30`)، فأي مستودع/issue يحمل تحذير NSFW في عنوانه أو ترويسة README يُحجب الموقع كله.
   - كلمات مثل `sex/ass/bra/...` كتوكنات مستقلة في عناوين النقاشات أو ترويسات README.
   - المحتوى العربي الذي يحوي جذر `نيك` (انظر 2).
2. **ماسح عناوين النوافذ في Go أعمى عن النطاق:** `main.go:190-205` يفحص `win.Title` فقط (لا URL) ثم يغلق التاب بـCtrl+W. عنوان نافذة GitHub يحوي عنوان الـissue نفسه، فيُغلق التاب حتى لو كانت الإضافة ستسمح بالـURL. هذه طبقة تنفيذ مستقلة وقد تكون سبب «الإغلاق المفاجئ» المنسوب لـGitHub.
3. **فحص كل قيم query والـhash:** `background.js:84-95,113-117` يفحص أي قيمة في URL. صفحات GitHub Search أو روابط issues بفلاتر أو anchors تحمل كلمات (أو سلاسل مولّدة) قد تطابق؛ مثال: بحث عن `pornhub` في الكود → query محجوب (مقصود)، لكن أي query يحوي fragment حساساً في سياق تقني قد يُحجب.
4. **fragment عربي قصير واسع الاشتقاق:** `ARABIC_FRAGMENTS` يحوي `نيك` (`ContentKeywordFilter.kt:444`) والمطابقة `token.includes("نيك")` (`filter-engine.js:160`). كلمات تقنية شائعة تحتوي المقطع نفسه: **«ميكانيكا/ميكانيكي/ميكانيكال»** (م-ي-ك-ا-**ن-ي-ك**-ا) و**«تكنيك/تقنية»** بصيغ معينة (ت-ك-**ن-ي-ك**). أي عنوان/ترويسة عربية على GitHub أو StackOverflow أو docs عربية بهذه الكلمات يُحجب. **[مؤكد منطقياً من القواعد]** لكن لم يُشغَّل الاختبار تنفيذياً التزاماً بقراءة فقط؛ يحتاج حالة اختبار مثبتة.
5. **احتمال تاريخي:** قد تكون الحالة المُشاهدة على إصدار أقدم قبل تنقية القوائم (ملف الكلمات الحالي مؤرخ 12-24، والـexe 12-25) أو عندما كانت كتلة hosts/سياسة الإضافة في حالة مختلفة. hosts الآن فارغ والـforce-install غائب، فلا يمكن إعادة إنتاج حالة 12-23 بدقة من النظام الحالي.

### 3.3 أمثلة false-positive مؤكدة/محتملة من البنية الحالية

| النص/الكلمة | السبب | الثقة |
|---|---|---|
| `github.com/...` نظيف | لا شيء في القوائم يطابق github | **غير محجوب (مؤكد من البيانات والاختبار)** |
| `ميكانيكا` / `ميكانيكي` / `تكنيك` | fragment `نيك` داخل التوكن | مؤكد منطقياً (substring) |
| صفحة GitHub بعنوان/ترويسة فيها `NSFW` | `nsfw` توكن + strong fragment | مؤكد الآلية |
| GitHub issue عنوانه `... sex ...` أو `... ass ...` ككلمة مستقلة | توكنات صريحة في العنوان/title | مؤكد الآلية |
| `class` / `glass` / `Sussex` / `Essex` | محمية لأن المطابقة توكن كامل و`sex/ass` ليست fragments | **مسموحة ومختبرة** (`test-filter.js:35`) |
| `analytics` | `anal` توكن كامل لا fragment؛ لن يطابق analytics | مسموح نظرياً |
| `bra` داخل كلمة مثل `library` | `bra` توكن دقيق فقط؛ لا substring | مسموح |
| `xxx` داخل كلمة/معرّف طويل | `xxx` **strong fragment** (`:29`) → أي توكن يحوي xxx يُحجب | احتمالي (معرّفات نادرة) |
| `cam4` fragment | أي توكن يحوي cam4 | احتمالي منخفض |
| عناوين يوتيوب/مقالات تحوي كلمات عادية لكنها ضمن قواعد النية | محرك النية النقاطي قد يبالغ في الحجب | احتمالي |
| روابط `github.io` لمشاريع تعليمية | hosts يحجب فقط `kurozenzen.github.io`؛ الإضافة قد تفحص المحتوى | حسب الصفحة |

### 3.4 الحل المقترح: طبقات واضحة (لا يُنفّذ الآن — تصميم فقط)

**المبدأ: قرار النطاق أولاً، ثم الكلمات؛ والطبقات لا تتعارض.**

**الطبقة 0 — سياسة نطاقات عليا (Domain Policy) بأسبقية:**

ترتيب القرار المقترح:
1. **حظر نطاق صريح مجدول/عالي الثقة** (قائمة المشتتات أثناء البلوك/الـcurfew: يوتيوب Shorts، شبكات اجتماعية، أدوات AI مضيّعة...) — يفوز على الجميع.
2. **Allowlist إنتاجي** — يفوز على **مطابقة الكلمات ومسح المحتوى** (وليس على حظر نطاق صريح).
3. **محرك الكلمات** لكل ما تبقى.

قائمة allowlist مقترحة (suffix دقيق مع subdomains، وليس wildcard مفتوح مثل `docs.*`):
```
github.com, githubusercontent.com, githubassets.com, github.io (بحذر — انظر أدناه),
gist.github.com, raw.githubusercontent.com, objects.githubusercontent.com,
stackoverflow.com, stackexchange.com, askubuntu.com, serverfault.com,
developer.mozilla.org, mozilla.org, learn.microsoft.com, docs.github.com,
docs.python.org, nodejs.org, developer.android.com, kotlinlang.org,
react.dev, nextjs.org, typescriptlang.org, tailwindcss.com,
wikipedia.org, wikimedia.org, archive.org, ...
```
- مطابقة المضيف: `host === d || host.endsWith('.' + d)` لمنع `github.com.evil.com`.
- **تحذير github.io:** هو استضافة مستخدمين؛ allow كامل له يرفع حجب صفحات إباحية على GitHub Pages (القائمة الحالية تحجب `kurozenzen.github.io` في hosts). الحل الوسط: allow لـ`github.com` و`githubusercontent` و`githubassets` فقط، والإبقاء على github.io لطبقة الكلمات/hosts.
- **خطر `docs.*`:** لا يُستخدم wildcard مفتوح؛ تُدرج النطاقات الموثوقة كاملة.

**أين تُطبّق الـallowlist:**
- `background.js`: قبل `maybeBlock` (قرار URL) — إذا النطاق في الـallowlist يُتخطى فحص الكلمات للـURL.
- `content.js`: في `scanVisibleContent` و`checkCurrentUrl` — على النطاق المسموح تُتخطى مطابقة العنوان/الترويسات ونص الصفحة (مع الإبقاء على أي حظر نطاق صريح).
- **Go:** مشكلة البنية أن ماسح العناوين لا يعرف النطاق. يُقترح أحد:
  - (أ) **إيقاف إغلاق التاب الأعمى في Go** والاكتفاء بالعدّادات، وجعل الإضافة هي سلطة المحتوى (الأقل خطورة والأسرع).
  - (ب) ربط الإضافة بالوكيل عبر **Native Messaging** أو loopback مصادَق لإرسال قرار `{host, decision}`؛ فيغلق الوكيل فقط بعد قرار حجب من الإضافة.
  - (ج) جلب URL عبر UI Automation (معقّد وهش).
  - التوصية: (أ) فوراً ثم (ب) لاحقاً.

**الطبقة 1 — مطابقة كلمات دقيقة بدل الـsubstring الأعمى:**
- الإبقاء على مطابقة التوكنات الكاملة (ممتازة).
- الـFragments اللاتينية: حد أدنى للطول (≥5 أحرف عادةً) ويفضّل تحويلها إلى أنماط boundaries عندما تكون قصيرة؛ كل fragment يُراجع لوجود كلمة بريئة تحويه.
- الـFragments العربية القصيرة (خصوصاً `نيك`): تُستبدل بمطابقة جذر واعية بالزيادات:
  - إما حذف `نيك` من `ARABIC_FRAGMENTS` والاعتماد على الصيغ المولّدة صراحةً في `GeneratedKeywordTokens.kt` (المولّد يصرّف جذر `نيك/ناك` بأفعال معروفة `generate-keywords.py:80,134-138`)؛
  - أو نمط يسمح بالسوابق/اللواحق المعروفة ويمنع الالتصاق داخل كلمات مثل «ميكانيكا» (مثلاً اشتراط حدود/أوزان صرفية أو قائمة استثناءات `ميكانيك*, تكنيك*`).
- إضافة **قائمة استثناءات سياقية** (`benign tokens`) مشتركة: المولّد عنده `BENIGN` (`generate-keywords.py:82-87`) لكنه يمنع توليد التوكن فقط؛ نحتاج allowlist وقت المطابقة أيضاً للكلمات البريئة التي قد تأتي من قواعد أخرى.
- الفصل بين **كلمات النطاق** (مثل pornhub — تُستخدم في طبقة النطاقات/hosts) و**كلمات المحتوى** (التي تفحص النص) حتى لا تختلط.
- مراجعة خريطة leet: تحويل الأرقام داخل المعرّفات الطويلة قد يصنع توكنات حساسة؛ يُقترح تطبيقها على التوكنات القصيرة/المشبوهة فقط أو الاحتفاظ بالأصل بجانب المحوّل.

**الطبقة 2 — أمان الـregex:**
- المحرك الحالي يعتمد `Set` و`String.includes` وعبارات خطية — **لا يوجد ReDoS فعلي**؛ أي regex جديد يجب أن يكون خطياً بلا كمّات متداخلة، مع اختبار نص طويل مكرر في الـtest suite.

**الطبقة 3 — حظر المشتتات الحقيقي أثناء البلوكات/الـcurfew (سد فجوة يوتيوب/Shorts/AI/Social):**
- الوضع الحالي على اللابتوب: يوتيوب في **Restricted Mode** فقط عبر السياسة (`ForceYouTubeRestrict=2`)؛ لا حظر لـ`/shorts` ولا جدولة؛ hosts يحجب مواقع إباحية ومحركات/VPN فقط؛ الإضافة لا تحجب يوتيوب عادياً.
- الحل الصحيح **ليس hosts** لمسارات مثل Shorts (hosts لا يعرف path ولا جدولة)، بل:
  1. قائمة نطاقات/مسارات مجدولة في policy الدرع: `youtube.com/shorts/*` (مسار)، `youtube.com` أثناء نافذة تركيز شديدة، شبكات اجتماعية، أدوات AI المضيّعة للوقت (تُحددها سياسة المالك).
  2. تنفيذ المسارات عبر الإضافة (webNavigation → redirect إلى blocked.html مع سبب `focus-window`)، والنطاقات عبر الإضافة/الوكيل/hosts المجدول (خدمة بصلاحية).
  3. احترام الـallowlist الإنتاجي دائماً (مثلاً يوتيوب التعليمي قد يُسمح عبر قائمة قنوات/مسارات لاحقاً — ليس في MVP).
- ربط الجدولة لاحقاً بالـpolicy الموقّعة من السيرفر (القسم 7)؛ ومحلياً يمكن البدء بجدول في `config.json`.

**الطبقة 4 — تحديث القواعد الموقّعة:**
- كل قائمة (hosts، كلمات، نطاقات، allowlist) لها `version` و`sha256` وتوقيع Ed25519/HMAC؛ الوكيل/الإضافة يتحققان قبل الاعتماد؛ التحديث الحالي يدوي عبر Python ثم إعادة تشغيل المثبّت (`README.md:121-134`) — يبقى كمسار طوارئ.
- للإضافة: CRX/XPI عبر الـfeed الحالي؛ وللوكيل: تنزيل قائمة JSON موقّعة من الـpolicy أو static manifest.

### 3.5 تعارض hosts مع فلتر الإضافة وكيف نمنعه

- **hosts طبقة نظام/DNS:** تحجب النطاق كاملاً لكل البرامج قبل المتصفح؛ مناسبة للقوائم الثابتة عالية الثقة (StevenBlack الإباحية). لا تستطيع حجب path (Shorts) ولا جدولة ولا إظهار صفحة ميزان الذكية؛ وعند الحجب يظهر خطأ اتصال المتصفح لأن `0.0.0.0` يرفض الاتصال، والإضافة قد لا تتدخل لأن URL النطاق نظيف من الكلمات.
- **الإضافة طبقة محتوى:** تفهم path/query/عنوان/جدولة وتعرض `blocked.html`، لكنها قابلة للتعطيل إن لم تكن force-installed (والفرض غائب حالياً).
- **منع التعارض:**
  1. لا نضع نطاقات إنتاجية في hosts إطلاقاً (الحالي نظيف من github/stackoverflow).
  2. hosts للدومينات الإباحية الدائمة فقط؛ والحجب المجدول/الخاص بالمسارات عبر الإضافة/الوكيل.
  3. إذا استُخدم hosts المجدول لاحقاً، يجب على الوكيل (خدمة SYSTEM) تعديله عند بدء/انتهاء النافذة، وعلى الإضافة معالجة أخطاء التنقل (`chrome.webNavigation.onErrorOccurred` / `chrome.runtime` lastError) لتحويل نطاق محجوب إلى `blocked.html?reason=hosts` بدل رسالة المتصفح.
  4. مصدر حقيقة واحد للنطاقات في policy الدرع، ومنه تُولَّد ملفات hosts وسياسات الإضافة لضمان عدم انحرافها.

### 3.6 تقدير جهد إصلاح الفلتر والملفات والاختبارات

| التغيير | الجهد | الملفات (داخل الشيلد فقط) |
|---|---|---|
| Allowlist نطاقات + أسبقية في قرار الخلفية والمحتوى | **M** | `keyword-filter/filter-engine.js` (أو ملف جديد `domain-policy.js` يُضمّن في manifest قبل المحرك)، `keyword-filter/background.js`, `keyword-filter/content.js`, `keyword-filter/manifest.json`؛ بالمثل `desktop-agent/internal/filter/` و`main.go` لمسار العنوان |
| إصلاح fragment `نيك` والحدود + استثناءات عربية | **S** | `mizan-android/.../ContentKeywordFilter.kt` (المصدر) ثم إعادة `sync-keywords.py` لتوليد JS ونسخ JSON إلى Go؛ **لا تعديل يدوي للملفات المولّدة** |
| إيقاف/تحجيم إغلاق تاب Go الأعمى + قرار domain-aware | **S–M** | `desktop-agent/cmd/mizan-shield/main.go:190-209` |
| حظر Shorts/النطاقات المجدول + صفحة سبب | **L** (مع الجدولة) | إضافة `domain-policy.js`/`schedule.js`، `background.js`، `blocked.html`؛ لاحقاً policy السيرفر |
| حزمة اختبارات table-driven موسّعة + مشاركة JS/Go | **S** | `keyword-filter-tests/test-filter.js` وملف corpus جديد؛ `desktop-agent/internal/filter/filter_test.go`,`url_test.go` |
| توقيع القواعد وتحديثها | **M–L** (يعتمد G-TASK-05) | مولّد manifest + عميل تحقق في Go والإضافة |

**طريقة إضافة الاختبارات (دون تشغيلها الآن):** توسيع مصفوفات `blocked/allowed/allowedUrls` الحالية في `test-filter.js:13-121` بحالات:
- must-allow: `https://github.com/...`, `https://gist.github.com/...`, `https://stackoverflow.com/questions/...`, `https://developer.mozilla.org/...`, `https://docs.github.com/...`, نصوص `ميكانيكا السيارات`, `تقنية`, `كسر الروتين`, `كسوف الشمس`.
- must-block (طبقة الكلمات): نفس الحالات الإباحية الحالية + `pornhub.com` + عناوين NSFW الصريحة.
- must-block (طبقة الجدولة): `youtube.com/shorts/...` و`youtube.com/watch` أثناء نافذة focus، ونطاقات AI/social المحددة في السياسة — عبر اختبار منفصل لـ`domain-policy` بحقن ساعة/جدول.
- must-allow خارج النافذة: نفس روابط يوتيوب خارج أوقات الحظر.
- إضافة نفس الحالات إلى Go للحفاظ على التطابق (الاختبارات الحالية متطابقة يدوياً).

---

## 4. تطبيق الأندرويد (`mizan-android`)

### 4.1 التقنية والبنية

- Kotlin + Jetpack Compose + Room + WorkManager + OkHttp (لا Retrofit)؛ `applicationId=com.mizan.screenguard`، `minSdk=26`، `target/compile=34`، الإصدار **1.7.5 (versionCode 16)** (`app/build.gradle.kts:18-24`).
- الحزم الرئيسية تحت `com.mizan.screenguard`:
  - `ui/` (Compose: Dashboard, Apps, Focus, Shield, Settings, Onboarding...).
  - `service/` (`MonitorService`, `MizanAccessibilityService`, `MizanDeviceAdminReceiver`).
  - `shield/` (`MizanVpnService`, `DomainBlocklist`, `ContentKeywordFilter`, `GuardEngine` في `guard/`, `DeviceOwnerManager`, `ShieldController`, `IncognitoDetector`).
  - `daily/` (جسر الويب: `WebHubActivity.java`, `DailyBridge`, `Store`, `PrayerApi`, منبهات).
  - `sync/` (`SyncClient`, `SyncConfig`, `SecureTokenStore`).
  - `worker/` (`SyncWorker`, `OutboxWorker`, `NightlyReportWorker`, `ProtectionCheckWorker`, `PendingRuleChangeWorker`, `ProtectionWatchdog`).
  - `telegram/` (عميل وتنسيق وتطبيق تغييرات).
  - `data/` (Room entities/DAOs/db + Settings).
- **WebView أم أصلي؟ الاثنان معاً:** الواجهة الأساسية Compose أصلية، وفيها نشاط `WebHubActivity` يعرض موقع Vercel داخل WebView مع جسر `MizanAndroid`.

### 4.2 جسر الويب الحي (مطابق للـbackend)

- `WebHubActivity.java`: الرابط الافتراضي `https://mizan-accountability.vercel.app/` (`:25`)؛ يسأل المستخدم عن الرابط أول مرة (`:45-87`)؛ WebView مع DOM storage وملفات معطلة (`:93-97`)؛ يقيد التنقل داخل نفس المضيف ويفتح الخارج في متصفح خارجي (`:100-113`)؛ يضيف الجسر `addJavascriptInterface(new Bridge(), "MizanAndroid")` (`:99`).
- دوال الجسر (`:131-169`): `syncDay(json)`, `getState()`, `getPrayerTimes()`, `refreshPrayers()`, `openSettings()`.
- هذه مطابقة حرفياً للواجهة في `accountability-app/src/lib/android-bridge.ts:56-62` (نفس الأسماء والأنواع). و`AndroidState` في `android-bridge.ts:17-41` يصف الحالة المحلية (صلوات، socialUsedSec، حدود، نافذة تشتت، طقوس، حوار).
- **الخلاصة:** التكامل الحي مع الـbackend هو **WebView بجلسة كوكيز الويب + جسر محلي**، وليس Device Bearer API. أي أن الويب داخل التطبيق يعمل كأنه متصفح مسجّل الدخول، بينما بيانات الدرع الأصلية تبقى محلية وتذهب لتليجرام مباشرة.

### 4.3 الدرع الفعلي وجمع الوقت

- **VPN فلترة DNS محلي:** `MizanVpnService` خدمة VPN لا تمرر كل الترافيك؛ تجيب محلياً عن استعلامات DNS للنطاقات المحجوبة وتعيد الباقي للمحلل الحقيقي (`MizanVpnService.kt:38-46`)؛ القائمة `assets/blocklist_domains.txt` ضخمة (مئات الآلاف من الأسطر) وتُحمّل كسولاً (`:85-90`)؛ الخدمة foreground specialUse وتدعم Always-On (`AndroidManifest.xml:94-108`).
- **Accessibility:** `MizanAccessibilityService` لكشف التطبيق الأمامي الفوري وحارس الإعدادات (إلغاء التفعيل/التاريخ/إلغاء التثبيت) وفرض الحجب (`MonitorService.kt:275`).
- **UsageStats:** `MonitorService` يستعلم `UsageStatsManager.queryEvents` كنصف ثانٍ للتحقق (`MonitorService.kt:403-414`) مع كشف أمامي عبر Accessibility (`:117-123`).
- **Overlay + خدمة أمامية:** فقاعة عائمة وblock overlay وforeground service specialUse (`AndroidManifest.xml:74-81`).
- **Device Admin:** `MizanDeviceAdminReceiver` لمنع إلغاء التثبيت و`lockNow`؛ و`DeviceOwnerManager` تحصين اختياري بوضع Device Owner (إخفاء متصفحات منافسة... ) يصبح no-op بدون DO (`DeviceOwnerManager.kt:30-60`).
- **حارس الإعدادات/القفل الصارم:** `guard/SettingsGuardMatcher.kt`, `guard/StrictLockEngine.kt`, `guard/GuardEngine.kt` (OTP صديق/تأجيل، حظر جداول/حدود).
- **جمع الشاشة/المشتتات:** محلي في Room (`daily_app_usage`, `daily_summary_stats` حسب التصميم `2026-12-05...md:86-93`)؛ لا يُرفع عبر `/api/v1/mobile` لأن العميل الجديد غير موصول.
- **خدمات خلفية:** `MizanApplication.kt:25-29` يجدول `NightlyReportScheduler`, `ProtectionWatchdog`, `SyncWorker`؛ BootReceiver يستقبل BOOT/MY_PACKAGE_REPLACED/TIME_SET/TIMEZONE (`AndroidManifest.xml:121-131`)؛ منبهات AlarmManager واستيقاظ كامل الشاشة.
- **التقارير:** تيليجرام مباشر عبر `TelegramClient` (OkHttp) مع outbox في Room و`OutboxWorker`؛ لا getUpdates (التزاماً بعدم تعارض webhook البوت، تصميم `2026-12-05...md:43`).

### 4.4 اتصال الأندرويد بالـbackend الحالي

- **لا استدعاء لـ`/api/v1/mobile/*` إطلاقاً** (grep في `app/src/main` عن `api/v1/mobile|mobile/pair|mobile/events|mobile/policy` بلا نتائج).
- `sync/SyncClient.kt` يتكلم **عقد Supabase القديم**:
  - `POST {root}/devices` (`SyncClient.kt:41-53`)
  - `POST {root}/sync/push` (`:60-69`)
  - `GET {root}/sync/pull?cursor=` (`:71-95`)
  - `POST {root}/sync/ack` (`:97-108`)
  - Bearer من `SecureTokenStore.KEY_ACCESS_TOKEN` (`:116`).
- `SyncWorker.kt`: إن لم يتوفر baseUrl أو token ينجح صامتاً (`:37-39`)؛ deviceId يُولّد محلياً (`:41-43`)؛ يسجّل الجهاز ثم يرفع ops ثم يسحب ويطبق — لكن **تطبيق الـpull لا يفعل شيئاً بعد إدراج op** (`:60-66` تعليق «Entity application is added per entity type in later phases»)؛ دورية 15 دقيقة (`:82-92`).
- **مخزن التوكن جاهز وقوي:** `SecureTokenStore` يستخدم Android Keystore AES-256-GCM (`SecureTokenStore.kt:16-57`) بمفاتيح `access_token/refresh_token/device_id/sync_base_url` (`:79-83`)، لكن **لا يوجد أي كود UI يكتب `KEY_ACCESS_TOKEN`** (grep: الكتابة الوحيدة لـdevice_id في Worker؛ لا شاشة اقتران/إدخال token). و`BuildConfig.SYNC_BASE_URL` يُبنى من `MIZAN_SYNC_BASE_URL` وفارغ افتراضياً (`build.gradle.kts:8-12,24`).
- **الخلاصة:** عميل المزامنة الحالي «جسر مبني لنهاية قديمة وبلا مفتاح تشغيل»؛ والتكامل الفعلي يمر عبر WebView فقط.

### 4.5 وثائق الأندرويد

- المواصفة `docs/superpowers/specs/2026-12-05-mizan-android-design.md`: مشروع مستقل تماماً بلا backend (`:35`)، حظر best-effort أمام المالك (`:55`)، نموذج Room من 10 جداول (`:81-101`)، وخدمات/مراقبة/OTP.
- الخطة `docs/superpowers/plans/2026-12-05-mizan-android-implementation.md`: قيود عامة (`:15-21`) وبنية الملفات (`:33-50`).
- خطة الأرشيف الموحدة (12-06) طلبت ترقية Room v8 وعميل `/mobile` — لكن الكود الفعلي سار في مسار مختلف (VPN + WebHub + عقد sync القديم) ووصل 1.7.5؛ لذا أي ربط جديد يجب أن يبنى على الكود الفعلي لا على خطة 12-06 حرفياً.

---

## 5. مقارنة القدرات الحالية بعقود الـbackend

### 5.1 عقود `/api/v1/mobile/*` الحالية (مرجع)

| العنصر | التفاصيل | الدليل |
|---|---|---|
| الاقتران | `POST /pair` بـ`{label, platform:'android'|'windows', appVersion, pairingCode?|passcode?}` → `{deviceId, deviceToken, ownerTimezone, serverNow}` | `pair/route.ts:17-31`، `mobile-auth.ts:69-143` |
| كود الاقتران | `POST /pair/code` بجلسة ويب → كود 8 حروف 10 دقائق، hash فقط | `pair/code/route.ts:5-15`، `mobile-auth.ts:6-8,47-63` |
| المصادقة | `Authorization: Bearer <64-hex>`؛ hash SHA-256؛ مقارنة ثابتة الزمن؛ رفض revoked؛ تحديث lastSeenAt تلقائياً | `mobile-auth.ts:146-189` |
| السياسة | `GET /policy?version=` → 304 إن تطابق؛ حمولة: serverNow,dateKey,policyVersion,strictLockUntil,leisureBalanceMin,effectiveDailyCap(≤60),nightCurfewAt,curfewActive,maxOfflineGraceHours=48,syncIntervalMin=60 | `policy/route.ts:10-72` |
| الأحداث | `POST /events` بـ`{appVersion?, ops[], dailyTelemetry?}`؛ أنواع ops: `urge_event|curfew_ack|tamper_signal` فقط؛ رفض حقول الخصوصية (`packageName,url,windowTitle,note,...`) بشكل متكرر حتى عمق 6 | `events/route.ts:11-31,62-108,127-265` |
| telemetry يومي | upsert على `(date,deviceId)`: totalScreenMin, distractingMin, usefulMin, budgetLimitMin(≤60), pickups, selfControlSaves, tamperCount, armed, protectionOk, categoryTotals (مفاتيح مسموحة: social,video,browser,messaging,study,other) | `events/route.ts:171-221` |
| آثار الأحداث | `urge_event` فقط يستدعي `recordUrgeEvent`؛ `curfew_ack` و`tamper_signal` يُسجّلان في `mobile_applied_ops` (idempotency) **بلا أي أثر جانبي/تنبيه** | `events/route.ts:226-252` |
| إدارة الأجهزة | `GET /devices` (جلسة ويب) و`DELETE /devices/[id]` (revoke) | `devices/route.ts:6-29`, `devices/[id]/route.ts:5-25` |
| واجهة الويب | لوحة في `ConsequencesPanel.tsx`: عرض الأجهزة (`:157`)، توليد كود (`:305-317`)، إلغاء (`:319-329`)، عرض الكود (`:681-687`) | — |

### 5.2 جداول الـbackend ذات الصلة

- `mobile_devices` (`schema.ts:373-382`): `id,label,platform(text default android),tokenHash unique,appVersion,lastSeenAt,revokedAt,createdAt`. **لا يوجد** metadata/إصدار وكيل/إصدار policy/حالة درع.
- `mobile_pairing_codes` (`:385-390`).
- `mobile_daily_telemetry` (`:393-416`): كما أعلاه + `categoryTotalsJson`.
- `mobile_applied_ops` (`:419-426`): سجل idempotency عام لكل opId.
- `friend_approval_requests` (`:490-506`): موجودة (changeType, payloadJson/Hash, otpHash, telegramMessageId, attempts, status ACTIVE/USED/LOCKED/EXPIRED) لكن **بلا routes/services تستخدمها** (grep في `src/app`).
- `consequence_state` singleton (`:700-725`): رصيد الترفيه، strictLockUntil، كفارة، Dead-Man (`deadManEnabled`, `deadManThresholdDays`)، إزاحة حظر التجول، تغييرات القواعد المعلّقة.

### 5.3 فجوات التعيين (Mapping Gaps) بين الشيلد والعقد الحالي

| قدرة الشيلد | العقد الحالي | الفجوة |
|---|---|---|
| هوية جهاز windows | `mobile_devices.platform` يقبل windows | لا شيء في الجدول؛ يلزم فقط تدفق اقتران من الوكيل |
| نبض الوكيل | أي طلب مصادَق يحدّث `lastSeenAt` | لا يوجد endpoint نبض مخصص ولا تقييم dead-man للدرع؛ policy GET يصلح كنبض ضمني |
| فئات الاستخدام السبع (communication, education, focus, games, other, social, video) | categoryTotals يقبل 6 مفاتيح فقط (social,video,browser,messaging,study,other) | تحويل مطلوب: communication→messaging؛ education/focus→study؛ games→other؛ والثواني→دقائق |
| `keywordBlocks/mediaBlocks` | لا حقل للصدّات | يلزم عمود `shieldBlocks` أو جدول درع |
| `tamperAttempts` + أحداث عبث | `tamperCount` يومي + op `tamper_signal` بلا حمولة/أثر | يلزم نوع/حمولة عبث (kind enum) + تنبيه تيليجرام + تخزين |
| إصدار policy/قواعد/hosts/إضافة | `policyVersion` سلسلة مركبة غير موقّعة (`policy/route.ts:35-40`) | يلزم توقيع + إصدارات قواعد + ack |
| حالة الحماية (hosts/extension/policy/watchdog) | `armed/protectionOk` عامان | يلزم كائن حالة درع مفصّل في النبض/telemetry |
| focus/distraction دقائق | `usefulMin/distractingMin` موجودان | تعيين مباشر بعد تحويل الفئات |
| تنبيه الصديق الفوري | التيليجرام في الـbackend موجود للمراقبة | أحداث العبث لا تستدعيه حالياً |
| تقرير موحد | `unified-report.ts` يتوقع `laptop/android` | التقرير غير مربوط بالمُرسِل/الـcron |

### 5.4 حالة التقرير الموحد

- `src/lib/unified-report.ts:3-9` يعرّف `PlatformUsageSummary {platform:'windows'|'android', focusMinutes, distractionMinutes, shieldBlocks?, tamperAttempts?}`؛ ودوال صياغة تيليجرام للمالك (`:59-98`) والصديق (`:104-129`) مع سطر «الدرع (لابتوب + موبايل): صدّ X • محاولات تعطيل Y» (`:117-125`).
- grep عن استخدام الوحدة خارجها: **الاختبار فقط** `src/lib/__tests__/unified-report.test.ts:3-4,14-15`. لا route ولا cron ولا service يستوردها. أي أن قالب التقرير جاهز لكن لا بيانات تغذّيه ولا إرسال مجدول له.
- بالمثل telemetry الموبايل تُكتب لكن grep عن `mobileDailyTelemetry` خارج route الأحداث والاختبارات لا يجد قارئاً/لوحة — البيانات **write-only** حالياً.

### 5.5 مسارات Supabase القديمة — فخ التكامل

- `/api/v1/devices` (`devices/route.ts:24-45`) و`/api/v1/sync/usage` (`sync/usage/route.ts:38-49`) يكتبان في جداول Supabase (`devices`, `daily_usage_events`) عبر عميل Supabase، بمصادقة JWT مستخدم (`supabase/sync.ts:150-181`).
- هذه ليست نفس جداول Neon `mobile_*`؛ أي ربط الوكيل/الأندرويد بها سيبني على مسارين متوازيين ومعطّلين إعدادياً. التوصية: **عدم التمدد فيها**، وترحيل العملاء إلى `/api/v1/mobile/*`، ثم إما حذف مسارات Supabase أو إبقاؤها مجمّدة مع توثيق (G-TASK-16).

---

## 6. خيارا الربط

### الخيار A — إعادة استخدام `/api/v1/mobile/*` مع إضافات درع

**الشكل:** الوكيل يقترن عبر `POST /mobile/pair` (platform=windows)، يخزّن deviceToken، يرسل نبضات/telemetry إلى `POST /mobile/events` (مع توسعة الأنواع والحقول)، ويسحب `GET /mobile/policy` (مع قسم shield موقّع)، ويرسل ack.

| المزايا | العيوب/التكاليف |
|---|---|
| الهوية والاقتران والـBearer والـrevoke جاهزة ومختبرة | policy الحالية مصممة للموبايل/الحظر؛ يلزم إضافة قسم shield |
| idempotency عبر `mobile_applied_ops` وupsert telemetry جاهز | مخطط telemetry الحالي يتمحور حول الشاشة؛ يلزم أعمدة/جدول للصدّات والإصدارات |
| فلتر الخصوصية (رفض package/url/title) متوافق تماماً مع مبدأ الشيلد (عدّادات فقط) | أنواع ops الحالية ضيقة وتحتاج توسعة بحمولات مقيدة |
| `platform=windows` مقبول بالفعل؛ لوحة الأجهزة تعرض أي جهاز | اسم `mobile_*` يصبح تسمية غير دقيقة (يمكن توثيقه كـ«أجهزة») |
| التقرير الموحد يتوقع بالفعل ملخص windows | يلزم ربط التقرير فعلياً |
| نبض ضمني مجاني عبر تحديث lastSeenAt | dead-man للدرع يحتاج cron/تنبيه |

### الخيار B — endpoints مخصصة `/api/v1/shield/*`

**الشكل:** جداول وعقود مستقلة: `/shield/pair` (أو إعادة استخدام mobile-auth)، `/shield/heartbeat`, `/shield/events`, `/shield/policy`, `/shield/ack`.

| المزايا | العيوب |
|---|---|
| عقود نظيفة خاصة بالدرع (نبض، قوائم، توقيع، سلامة) | ازدواج الهوية/الاقتران/التوكن/الـrevoke أو استيراد mobile-auth رغم اختلاف المسار |
| لا تلوّث telemetry الموبايل | ازدواج منطق الخصوصية/idempotency/lastSeen |
| تطور مستقل للابتوب | التقرير الموحد يحتاج دمج مصدرين؛ وتجزئة لوحة الأجهزة |
| — | جهد أكبر بـ~1.5–2× لنفس النتيجة؛ والمنتج مستخدم واحد |

### التوصية: **A مع تطعيم معياري، وإبقاء B كواجهة عرض مستقبلية**

- ابدأ بـA لأن 80% من البنية موجودة ومتوافقة فلسفياً (عدّادات بلا محتوى).
- التطعيمات تُصمم كإضافات اختيارية حتى لا تنكسر عمليات الموبايل الحالية:
  1. أنواع ops جديدة مقيدة الحمولة: `shield_tamper`, `policy_ack` (والصدّات تُجمَّع في telemetry لا كأحداث فردية).
  2. كائن `shield` اختياري في telemetry + أعمدة/جدول يومي للدرع.
  3. قسم `shieldPolicy` اختياري في policy + توقيع عام للحمولة.
  4. نبض خفيف مخصص فقط إذا احتجنا حالة حية مفصلة؛ وإلا policy GET يكفي.
- إذا انفصلت دورة حياة قواعد الدرع فعلاً (توقيع/تنزيل قوائم/سلامة)، يمكن لاحقاً إضافة `/api/v1/shield/policy-manifest` كواجهة **توقيع وتنزيل قوائم** فقط، مع بقاء الهوية والأحداث في mobile.

---

## 7. العقود والحقول والجداول الجديدة المقترحة (تصميم — لا تعديل منفّذ)

### 7.1 ربط الشيلد بجهاز windows في `mobile_devices`

- لا حاجة لجدول أجهزة جديد. الاقتران الحالي يقبل windows.
- إضافات مقترحة على `mobile_devices` (Drizzle + migration إضافي بأمان):
  - `agentVersion text` — إصدار exe.
  - `metadataJson jsonb default {}` — `{os, osBuild, arch, hostsVersion, extensionVersion, extensionId, installPath, elevated, taskName}`.
  - `lastHeartbeatAt timestamptz` — أو الاكتفاء بـ`lastSeenAt` إذا كان النبض policy GET.
- تُملأ عبر النبض/الأحداث (وليس عبر الاقتران فقط).

### 7.2 النبض (Heartbeat)

خياران متوافقان مع A:
- **الأبسط (S):** الوكيل يستدعي `GET /api/v1/mobile/policy?version=<v>` كل 15 دقيقة (نفس إيقاع config)؛ المصادقة تحدّث `lastSeenAt`؛ ويُرسل إصدار الوكيل في هيدر `X-Agent-Version` يُخزَّن في `touchMobileDevice` (تعديل صغير).
- **المفصّل (M):** `POST /api/v1/mobile/heartbeat`:
```json
{
  "agentVersion": "1.8.0",
  "status": {
    "hostsActive": false,
    "hostsBlockedLines": 0,
    "extensionPresent": true,
    "extensionForceInstalled": false,
    "policyEnforced": true,
    "watchdogActive": false,
    "elevated": false,
    "lastHostsApplyAt": null,
    "rulesVersion": "kw-2026-12-31"
  }
}
```
يحدّث `lastSeenAt/metadataJson` ويُدرج صفاً في `shield_heartbeats` (اختياري؛ أو جدول أحداث).
- **Dead-man:** مهمة cron تفحص الأجهزة windows ذات `lastHeartbeatAt` أقدم من عتبة (مثلاً 30–60 دقيقة أثناء نافذة curfew/focus، و48 ساعة كحد أقصى عام مستوحى من `OFFLINE_DOZE_GRACE_HOURS=48`) وترسل تنبيه تيليجرام للصديق/المالك عبر قناة الـbackend الموجودة. يجب التمييز بين «الجهاز مغلق/نائم» و«الدرع عُطّل»: الحالة المفصلة في النبض الأخير تساعد، لكن انقطاع النبض أثناء نافذة حماية هو إشارة بحد ذاته.

### 7.3 telemetry الشيلد (محاولات الحظر/العبث/التركيز/المشتتات)

**المقترح المفضّل:** توسعة `mobile_daily_telemetry` بأعمدة درع اختيارية (كلها تقبل null/default حتى لا تتأثر قيود الموبايل):
```
shield_focus_min            integer default 0   -- education+focus (+study)
shield_distraction_min      integer default 0   -- video+social (+communication حسب السياسة)
shield_communication_min    integer default 0
shield_games_min            integer default 0
shield_other_min            integer default 0
shield_keyword_blocks       integer default 0
shield_media_blocks         integer default 0
shield_tab_closes           integer default 0
shield_tamper_attempts      integer default 0   -- أو إعادة استخدام tamper_count
shield_hosts_active         boolean
shield_extension_active     boolean
shield_agent_version        text
shield_rules_version        text
shield_policy_version_acked text
shield_updated_at           timestamptz
```
- بديل أنظف تطبيعياً: جدول `shield_daily_telemetry (date, device_id PK/FK, ...)` منفصل بنفس نمط composite PK. **التوصية:** جدول منفصل لتفادي إضعاف قيود telemetry الموبايل وتباين الإيقاع، مع view موحد للتقرير.
- تعيين الفئات الحالي من `classifier.go:8-44`:
  - `education,focus → study`؛ `communication → messaging`؛ `video → video`؛ `social → social`؛ `games,other → other` (أو أعمدة shield مخصصة تحتفظ بالفئات السبع كما هي في `categoryTotalsJson`).
- الخصوصية: إرسال دقائق/عدّادات فقط؛ **ممنوع** إرسال عناوين النوافذ أو الـURLs أو أسماء العمليات الحساسة — وهذا متوافق مع `FORBIDDEN_KEYS` في `events/route.ts:11-26`؛ يُفضّل أن يبقى الحظر على نفس القائمة أو يُوسّع ليشمل `processName/windowTitle` (الوكيل لا يرسلها أصلاً).

### 7.4 أحداث العبث والصدّات (Ops)

- توسعة `ALLOWED_OP_TYPES` في `events/route.ts:28` بـ:
  - `shield_tamper` مع حمولة مقيدة:
    ```json
    { "kind": "hosts_changed|hosts_removed|policy_key_removed|extension_disabled|extension_removed|agent_killed|task_deleted|clock_change|firewall_changed|other",
      "detailCode": "HOSTS_MISSING_MARKER", "observedAt": "2026-12-31T10:00:00Z" }
    ```
    لا نص حر، لا مسارات ملفات، لا عناوين.
  - `policy_ack` مع `{policyVersion, rulesVersion, result:"applied"|"failed", code?}`.
- الصدّات الفردية **لا** تُرسل كأحداث (حجم + خصوصية)؛ تُجمَّع عدّادات يومية. عند الحاجة لحدث فوري نادر (عبث) يُستخدم op مع idempotency.
- ربط `shield_tamper` بأثر جانبي: إرسال تيليجرام فوري للصديق عبر خدمة التيليجرام في الـbackend (نفس قناة تنبيهات المراقبة)، وتحديث `consequence_state` أو سجل تنبيهات، وربما تفعيل سياسة أكثر تشدداً (مثل تمديد curfew) — قرار منتج لاحق. حالياً `tamper_signal` بلا أثر (`events/route.ts:246-249`).

### 7.5 السياسة الموقّعة واعتراف السياسة

- policy الحالية (`policy/route.ts:42-53`) نسخة غير موقّعة؛ `policyVersion` مجرد سلسلة مركبة من قيم الحالة (`:35-40`) — ليست توقيعاً ولا تمنع التزوير محلياً (فائدتها الوحيدة 304).
- المقترح:
  1. يبني السيرفر حمولة policy كاملة + قسم `shield`:
     ```json
     {
       "version": "2026-12-31T10:00#42",
       "issuedAt": "...", "expiresAt": "...",
       "mobile": { "...الحقول الحالية..." },
       "shield": {
         "rulesVersion": "kw-2026-12-31",
         "keywordsUrl": "https://.../keywords.json",
         "keywordsSha256": "...",
         "hostsVersion": "hosts-2026-12-31",
         "hostsUrl": "...", "hostsSha256": "...",
         "allowDomains": ["github.com", "stackoverflow.com", "..."],
         "focusBlockDomains": ["youtube.com", "youtube.com/shorts", "x.com", "..."],
         "schedule": [{ "days":[0,1,2,3,4,5,6], "start":"...", "end":"...", "mode":"focus|hard" }],
         "youtubeMode": "restricted|shorts-block|full-block",
         "updateFeed": "https://.../updates.xml"
       },
       "signature": "ed25519:..."
     }
     ```
  2. توقيع Ed25519 على canonical JSON (مفتاح خاص في السيرفر فقط؛ مفتاح عام مدمج في الوكيل/الإضافة). بديل أبسط HMAC لكن المفتاح المتناظر في exe قابل للاستخراج.
  3. الوكيل يتحقق من التوقيع و`expiresAt`، وينزّل القوائم ويتحقق من sha256، ثم يطبق؛ ويرسل `policy_ack`.
  4. جدول اعتراف: إما إعادة استخدام `mobile_applied_ops` مع opType=`policy_ack` (يكفي لتخزين «أُقرّت نسخة X» عبر opId) أو جدول `device_policy_acks(device_id, policy_version, rules_version, acked_at, result)` للاستعلام السريع عن الأجهزة المتخلفة.
- ملاحظة: التوقيع يمنع تزوير سياسة **مخففة** محلياً ويعطي دليل عبث، لكنه لا يمنع admin من إيقاف الوكيل — لذلك يقترن بـdead-man.

### 7.6 تدفق الاقتران المقترح للشيلد

1. المالك في إعدادات الويب (جلسة كوكيز) يولّد كود اقتران (`/pair/code`، موجود).
2. في واجهة الوكيل المحلية (`127.0.0.1:47831`) حقل «اربط بميزان» يُدخل الكود + label.
3. الوكيل يستدعي `POST /api/v1/mobile/pair` من السيرفر الافتراضي (أو المعدّل) بـ`{label:"Mizan Shield - HOST", platform:"windows", appVersion, pairingCode}` فيحصل على `deviceToken`.
4. يخزّن التوكن في `config.json` (0600) مع حقل جديد `deviceToken` (لا يُرجع في `/api/status`).
5. تُفعَّل المزامنة وتبدأ النبضات؛ وتُقفل واجهة loopback بتوكن إدارة محلي/فحص Origin قبل السماح بحفظ التوكن.
6. الإلغاء من لوحة الأجهزة في الويب (`DELETE /devices/:id`) يبطل التوكن فوراً (`mobile-auth.ts:178-180`)؛ الوكيل يستقبل 401 ويعرض «الجهاز ملغى» ويتوقف عن إرسال الأحداث (مع استمرار الحماية المحلية).

---

## 8. خطة المهام المرقمة (G-TASK)

> تقدير الجهد: S (<يوم) / M (1–3 أيام) / L (أسبوع تقريباً) / XL (>أسبوع أو متعدد المكونات). كل المهام مقترحة فقط؛ لم يُنفّذ أي منها في هذا التدقيق.

| # | المهمة | الجهد | التبعيات | المخاطر/ملاحظات |
|---|---|---|---|---|
| **G-TASK-01** | اقتران الشيلد: إضافة `deviceToken` لـconfig، حقل كود في واجهة loopback، عميل جديد لـ`/api/v1/mobile/pair` بدل `/devices` القديم، تخزين 0600، وعدم إرجاع السرّ في status | **M** | لا شيء (الـpair موجود) | أمان loopback (G-TASK-17) يجب أن يسبق/يرافق حفظ التوكن |
| **G-TASK-02** | نبض الوكيل: إما policy GET كل 15 دقيقة مع هيدر إصدار، أو `/mobile/heartbeat` بحالة الحماية؛ تحديث metadata | **S/M** | 01 | لا تكرر بناء lastSeen من الصفر — موجود في المصادقة |
| **G-TASK-03** | نموذج telemetry للشيلد: جدول `shield_daily_telemetry` أو أعمدة على `mobile_daily_telemetry` + تحويل الفئات السبع→الست المسموحة + ثوانٍ→دقائق + صدّات/عبث | **M** | 01 | الحفاظ على قيود الخصوصية وidempotency |
| **G-TASK-04** | توسعة الأحداث: `shield_tamper` (kind enum بلا نص حر) و`policy_ack`، وربط العبث بتنبيه تيليجرام فوري | **M** | 01، خدمة تيليجرام | تجنب ازدواج التنبيهات؛ احترام إيقاع الإشعار |
| **G-TASK-05** | policy الدرع الموقّعة: قسم shield + Ed25519 + روابط/sha256 للقوائم + تنزيل وتحقق في الوكيل | **L** | 01، مفاتيح توقيع | إدارة المفتاح الخاص وتدويره؛ لا توقيع HMAC بمفتاح مدمج قابل للاستخراج إلا كحل مؤقت |
| **G-TASK-06** | اعتراف السياسة: تخزين ack (إعادة استخدام applied_ops أو جدول acks) ولوحة «أجهزة متخلفة عن النسخة» | **S** | 05 | — |
| **G-TASK-07** | metadata الأجهزة: أعمدة إصدار الوكيل/الإضافة/hosts ونظام التشغيل وآخر نبض مفصل + migration إضافي | **S/M** | — | migration إضافي فقط (لا تعديل migration قديم منشور) |
| **G-TASK-08** | تغذية التقرير الموحد: قارئ telemetry الموبايل + الشيلد → `unified-report.ts` → مُرسِل تيليجرام فعلي/كرون؛ ولوحة ويب لحالة الدرع | **M** | 03 | التقرير الصديق يبقى aggregate-only كما في `unified-report.ts:100-129` |
| **G-TASK-09** | **إصلاح دقة الفلتر — allowlist نطاقات بأسبقية عليا** في الإضافة وGo، وفصل قرار النطاق عن الكلمات | **M** | لا شيء | لا تُدرج `docs.*` أو github.io كاملاً؛ طابق suffix بحدود |
| **G-TASK-10** | **إصلاح الـfragments العربية والقصيرة** (نيك ↔ ميكانيكا/تكنيك) بحدود/صيغ مولّدة + corpus استثناءات؛ إيقاف إغلاق تاب Go الأعمى أو جعله قرار الإضافة | **S** | 09 | يُعدّل مصدر Kotlin ثم يُولّد JS/Go (لا تعديل ملفات مولّدة يدوياً) |
| **G-TASK-11** | **حظر المشتتات المجدول:** طبقة domain/path للـShorts ويوتيوب وsocial وأدوات AI أثناء focus/curfew مع احترام الallowlist، وصفحة blocked بسبب النافذة | **L** | 09، جدول (محلي ثم policy 05) | hosts لا يصلح للمسارات/الجدولة؛ الإضافة/الوكيل هما الطبقة الصحيحة |
| **G-TASK-12** | حزمة اختبارات table-driven موحّدة JS/Go (must-block/must-allow عربية وإنجليزية + حالات نطاقات وجدولة) + ربطها بالـCI | **S** | 09,10 | الحفاظ على تكافؤ المحركين |
| **G-TASK-13** | مكافحة تلاعب حقيقية: خدمة Windows SYSTEM + حارس متبادل + إعادة فرض hosts/سياسات + سلامة ملفات + dead-man سحابي | **XL** | 02,04 | حدود admin تبقى قائمة؛ توقيع exe وMSI؛ اختبار على حساب قياسي |
| **G-TASK-14** | جسر الأندرويد إلى `/api/v1/mobile`: توفير التوكن عبر الجسر (الويب يولّد كوداً ويمرره لـ`provisionPairing`) ثم عميل mobile/events+policy، وترحيل telemetry، أو تحديث SyncClient الحالي من عقد sync القديم؛ وتطبيق pull | **L** | الويب مسجّل داخل WebView | Keystore موجود؛ الحذر من تمرير التوكن عبر JS bridge (نطاق المضيف مقيد أصلاً في `WebHubActivity.java:102-113`) |
| **G-TASK-15** | معالجة الانحراف التشغيلي للشيلد: مثبّت رسمي ينشئ المهمة/الخدمة ويمنع تعدد العمليات (single-instance mutex)، إصلاح/إعادة تطبيق hosts، توحيد النشر بين المستودع و`AppData\Local\Programs\MizanShield`، وتقرير سبب hosts الفارغ | **M** | 13 | لا تُشغَّل إجراءات إصلاح في هذا التدقيق؛ مهمة تنفيذ لاحقة |
| **G-TASK-16** | قرار مسارات Supabase القديمة: تجميد/إزالة `/api/v1/devices` و`/api/v1/sync/*` وعميل Go وKotlin القديم بعد ترحيل العملاء، أو توثيق إبقائها | **S** | 01,14 | حذف المسارات قد يكسر تجارب قديمة؛ يُفضّل deprecation أولاً |
| **G-TASK-17** | تقوية خادم loopback قبل حفظ التوكن: فحص Host/Origin، توكن إدارة محلي، تقييد CORS/CSRF، وعدم تسريب الأسرار في status | **S** | — | يسبق G-TASK-01 أو يُنفّذ معه |
| **G-TASK-18** | سياسة تحديث القواعد الموقّعة وfeed الإضافة وربط الإصدارات بالـpolicy (hosts/keywords/extension) | **M** | 05,12 | الحفاظ على مسار تحديث يدوي آمن كطوارئ |

**ترتيب مقترح للقيمة/الاعتماديات:** 17 ← 01 ← 02+07 ← 03+04 ← 08؛ وبالتوازي مسار الفلتر 09 ← 10+12 ← 11؛ ثم 05+06+18؛ ثم 14؛ وأخيراً 13+15.

---

## 9. فهرس الأدلة الرئيسي (path:line)

### الـbackend
- `src/lib/mobile-auth.ts:47-63` (كود الاقتران)، `:69-143` (pair + windows)، `:146-189` (Bearer)، `:192-204` (touch)، `:207-224` (revoke).
- `src/app/api/v1/mobile/pair/route.ts:18` (windows مقبولة).
- `src/app/api/v1/mobile/policy/route.ts:35-53` (policyVersion غير الموقّعة والحمولة)، `:56-72` (304).
- `src/app/api/v1/mobile/events/route.ts:11-31` (المحظورات والأنواع)، `:171-221` (telemetry)، `:226-252` (الآثار؛ tamper بلا أثر).
- `src/db/schema.ts:373-426` (أجهزة/أكواد/telemetry/ops)، `:490-506` (موافقات بلا routes)، `:700-725` (consequence/dead-man/curfew).
- `src/lib/unified-report.ts:3-9,59-129` (قوالب التقرير؛ مستخدم في اختبار فقط).
- `src/components/muhasaba/ConsequencesPanel.tsx:157,305-329,681-687` (واجهة الأجهزة والاقتران).
- `src/lib/supabase/sync.ts:22,150-181` (منصة windows في العقد القديم + مصادقة Supabase JWT)؛ `src/lib/supabase/config.ts:23-24`؛ `src/app/api/v1/sync/usage/route.ts:38-49`.

### الشيلد
- `desktop-agent/cmd/mizan-shield/main.go:156-214` (الحلقة والمسح والإغلاق)؛ `:190-205` (فحص العنوان + Ctrl+W).
- `desktop-agent/internal/config/config.go:14-33,60-86,113-115,134-146`.
- `desktop-agent/internal/store/store.go:15-32,121-127,152-179`.
- `desktop-agent/internal/sync/client.go:89-121` (عقد قديم غير موصول)؛ `internal/antitamper/guard.go:43-97` (OTP في الذاكرة غير موصول).
- `desktop-agent/internal/web/server.go:39-99` (status/settings بلا مصادقة).
- `desktop-agent/internal/monitor/block_action_windows.go:17-23`؛ `internal/monitor/classifier.go:8-54`؛ `internal/shield/hosts.go:12-116`.
- `keyword-filter/filter-engine.js:106-161,204-222,277-322,324-398`؛ `background.js:24-65,69-118,120-134`؛ `content.js:35-99,116-123`؛ `manifest.json:7-39`؛ `safe-search.js:1-22`.
- `keyword-filter-tests/test-filter.js:13-47,87-129` (حالات السماح والحجب بما فيها github).
- `generate-keywords.py:59-87` (مركبات hub وBENIGN)؛ `sync-keywords.py:20-36,101-125`.
- `install-mizan-laptop-shield.ps1:107-119,153-155,254-293,465-504`؛ `firefox-policies.json:1-35`؛ `extension-policy.ps1:19-76`.
- `README.md:40-45,94-110,121-153`؛ `DESKTOP-APP-PLAN.md:43-45,132-145,157-164,168-205`.
- حالة الجهاز (استعلام قراءة فقط 2026-12-31): hosts 0 بايت؛ المهمة `MizanShieldUserDaemon`؛ عمليتان؛ التثبيت في `%LOCALAPPDATA%\Programs\MizanShield`؛ config في `%APPDATA%\MizanShield`؛ سياسات Chrome/Edge حاضرة بلا ExtensionSettings؛ معرّف الإضافة في Edge/Brave.

### الأندرويد
- `app/build.gradle.kts:8-24,52-71` (1.7.5 + SYNC_BASE_URL + OkHttp/Work/Room).
- `app/src/main/AndroidManifest.xml:37-54,74-131` (خدمات/VPN/Admin/Boot).
- `app/src/main/java/com/mizan/screenguard/daily/WebHubActivity.java:25,99-113,131-169`.
- `app/src/main/java/com/mizan/screenguard/sync/SyncClient.kt:41-117`؛ `worker/SyncWorker.kt:31-43,47-72,82-92`؛ `sync/SecureTokenStore.kt:16-83`.
- `shield/MizanVpnService.kt:38-90`؛ `service/MonitorService.kt:117-123,275,403-414`؛ `shield/DeviceOwnerManager.kt:30-60`.
- `docs/superpowers/specs/2026-12-05-mizan-android-design.md:35,55,81-101`؛ خطة 12-05 `...implementation.md:15-21`.

### الأرشيف
- `docs/architecture/ADR-0001-mizan-shared-backend.md:28-74`.
- `docs/superpowers/specs/2026-12-06-mizan-unified-design.md:39-46,148-203,205-217`.
- `docs/superpowers/plans/2026-12-06-mizan-execution-progress.md:15-34`.
- `packages/contracts/schemas/sync-op.schema.json` و`friend-approval.schema.json`.
- `upload-package/accountability-app/src/app/api/v1/...` (لقطة مسارات Supabase فقط).

---

## 10. حدود الفحص وتأكيد عدم التعديل

- فُحصت الملفات نصياً وبأدوات البحث، ونُفّذت أوامر PowerShell **قراءة فقط** (قراءة hosts/سجل المهام/العمليات/التسجيل/تفضيلات المتصفح/تحليل JSON في الذاكرة). لم يُشغَّل `mizan-shield.exe` ولا أي `.ps1` مثبّت/مزيل ولا سكربتات Python/JS الخاصة بالمشروع، ولم تُوقف عملية، ولم يُعدّل hosts أو تسجيل أو مهمة، ولم يُثبَّت/يُزل أي شيء.
- لم تُقرأ محتويات `mizan-extension-key.pem`؛ سُجّل وجوده فقط.
- الكتابة الوحيدة هي ملف التقرير هذا داخل `%LOCALAPPDATA%\Temp\opencode\mizan-audit\` (مخرج المهمة المطلوب).
- عناصر بقيت **[احتمالية]** وتحتاج فحصاً تنفيذياً لاحقاً: السبب الدقيق لتفريغ hosts، سبب غياب force-install رغم وجود الإضافة، أثر تعدد العمليات على عدّادات state.json، وإعادة إنتاج حجب GitHub عبر العنوان مقابل الـquery على نسخة حية (مع اختبارات غير مدمرة).
