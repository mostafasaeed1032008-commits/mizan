# تدقيق B — البيانات والمعاملات

**النطاق:** سلامة البيانات، الذرية، السباقات، الـ idempotency، الـ migrations، الفهارس، RLS.
**التاريخ:** 2026-12-31.
**الطريقة:** قراءة فقط للكود وملفات SQL والوثائق؛ لم تُشغَّل أي أوامر كتابة على DB ولا build/test.

---

## ملخص تنفيذي

1. **لا توجد أي معاملة في الكود إطلاقًا.** بحث `transaction` في كل `src` يعطي صفر نتيجة، و`src/db/index.ts:21-22` ينشئ عميل Neon HTTP (`neon(url)` + `drizzle(sql)`)، حيث كل `await db...` هو طلب HTTP مستقل يُcommit تلقائيًا. **لكن** فرضية "المعاملات غير متاحة أصلًا" غير دقيقة: الحزمة المثبتة `@neondatabase/serverless@1.2.x` تدعم `sql.transaction([...])` (معاملات غير تفاعلية فوق HTTP، انظر `node_modules/@neondatabase/serverless/index.d.ts:892-923`)، وDrizzle يعرّف `db.batch([...])` (`node_modules/drizzle-orm/neon-http/driver.d.ts:27`). الإصلاح الذري للعمليات ذات العدد الثابت من الاستعلامات متاح دون الحاجة إلى WebSocket.

2. **أقوى ما في الكود هو الاعتماد على قيود DB الفريدة و"الإدراج الشرطي" كمطالبة ذرية** (تقرير يومي `daily_reports.date`، سجل عادة `(date, habit_id)`، مهمة `(for_date, position)`، op موبايل `op_id`، جلسة مفتوحة جزئيًا، كود اقتران، `xp_ledger.idempotency_key`). وأضعف ما فيه هو **نمط "اقرأ-افحص-أرسل أثرًا خارجيًا-اكتب العلامة"** دون مطالبة مسبقة أو مفتاح طبيعي فريد: تنبيهات Dead-Man الصديق، أحداث الـ urge، مكافآت XP، وحفظ تقييم المحاسبة.

3. **أخطر نتيجة (B-01):** مسار `/api/v1/mobile/events` يدرج `mobile_applied_ops` (المطالبة) **قبل** تنفيذ أثر العملية (`recordUrgeEvent`)، وكلاهما استعلامات منفصلة بلا معاملة. أي فشل/انتهاء مهلة بينهما يترك op "مطبقًا" بينما أثره مفقود، وإعادة المحاولة تتخطاه باعتباره مكررًا — فقد دائم صامت لحدث مقاومة/عواقب. الدفعة بلا حد أقصى لعدد ops، مما يوسّع نافذة انتهاء المهلة.

4. **قصة الـ migrations هشة وتحتاج قرارًا من المالك (B-02):** لا يوجد `drizzle/meta/_journal.json` إطلاقًا، وملفات 0001–0005 **ليست** خط أساس كامل: 0001 يبدأ بـ `ALTER TABLE calendar_blocks` و0002 يـ `ALTER app_settings` و0004 يـ `ALTER monitoring_state` — وهذه الجداول الأساسية غير مُنشأة في أي ملف SQL. التطبيق الوحيد القابل للتكرار لقاعدة جديدة هو `drizzle-kit push` من `schema.ts`. وهناك drift مؤكد في `mobile_daily_telemetry`: 0001 ينشئ PK أحادي `date` و`device_id` nullable وFK `ON DELETE SET NULL`؛ و0004 §7 يبدّل PK إلى مركب ويفرض NOT NULL؛ و0005 (اليدوي وغير المذكور في README) يصلح FK إلى CASCADE. في قاعدة بحالة 0001 فقط، upsert التليمتري في الكود هدفه `(date, device_id)` ولا يوجد index فريد مطابق → Postgres يرفض بـ 42P10 ويفشل طلب الأحداث كاملًا قبل معالجة الـ ops.

5. **القفل الليلي للتقرير جيد لمنع الإرسال المزدوج المتزامن لكنه ليس قفل تسليم:** `reserveDailyReport` إدراج `ON CONFLICT DO NOTHING ... RETURNING` قبل الإرسال (`monitoring-engine.ts:1388-1400`). لكن الصف يُنشأ بحالة "تم الإرسال" قبل نجاح Telegram، و`sendTelegramMessage` لا يرمي خطأً بل يعيد `{ok:false}` (`telegram.ts:311-335`)، فلا إعادة محاولة ولا عمود حالة/قفل (`locked_at/locked_by/status` غير موجودة). فشل إرسال عابر ليلة التقرير = تقرير مقفل ومُعلَم كمُرسَل دون أن يصله أحد (B-03).

6. **أرقام الشدة في هذا التقرير:** P0 = 1، P1 = 4، P2 = 9، P3 = 4 (الإجمالي 18 نتيجة). إضافة إلى 6 ملاحظات إيجابية موثقة في قسم "ما هو سليم".

7. **ملاحظة RLS:** كل جداول Supabase الـ 8 فعّل عليها RLS بسياسات مالك-فقط وموافقة جهاز؛ لكن جداول Neon كلها **بلا أي أعمدة مستأجر/مستخدم وبلا RLS**، والمزامنة الحالية مجرد سجل append-only في Supabase لا يُطبَّق على Neon (B-11/B-12).

---

## خريطة الجداول والقيود والفهارس (ملاحظات)

### أنواع التواريخ والوقت
- **كل** أعمدة الطوابع الزمنية في `schema.ts` تستخدم `timestamp(..., { withTimezone: true })` (60 موضعًا) — لا توجد أعمدة `timestamp without time zone`. وملفات SQL تستخدم `timestamptz`. هذه نقطة سليمة.
- "اليوم المنطقي" يُخزَّن كنص `YYYY-MM-DD` (مفتاح القاهرة Fajr→Fajr) في كل جداول اليوم (`date`/`for_date`/`opened_date`...). التوليد مركزي في `src/lib/time.ts:67-95` عبر `Intl` بمنطقة `Africa/Cairo`، وليس عبر تاريخ المتصفح — سليم مفهوميًا. المخاطر المتبقية: (أ) بعض المسارات تقبل dateKey من العميل دون تحقق تقويمي صارم (B-17)؛ (ب) التقارير تُقفل بمفتاح نصي بينما أعمدة `created_at` UTC — أي تحليل SQL مخصص حسب `created_at::date` سيعطي يومًا مختلفًا بعد منتصف الليل القاهري.

### الجداول والقيود الحرجة
| الجدول | PK / Unique | FK والحذف | فهارس/ملاحظات |
|---|---|---|---|
| `app_settings` | `id` PK default 1 (`schema.ts:72`) | — | singleton بلا قيد DB يمنع id≠1؛ الكود يعتمد id=1 فقط. |
| `prayer_days` | `date` PK (`:105`) | — | لا فهرس آخر لازم. |
| `subjects` | uuid PK؛ `key` unique (`:124`) | — | `key` nullable للمواد المخصصة. |
| `calendar_blocks` | uuid PK | subject/block → SET NULL (`:140`,`:161`) | `calendar_blocks_date_idx` (`:151`)؛ `date` قابل null للمتكررة. |
| `study_sessions` | uuid PK | subject/block SET NULL | **unique جزئي على `(1) WHERE ended_at IS NULL`** (`:173-175`) يضمن جلسة مفتوحة واحدة عالميًا؛ فهرس date (`:176`). |
| `habits` | `key` unique (`:183`) | — | 16 عادة seed. |
| `habit_logs` | **unique `(date, habit_id)`** (`:207`) | habit CASCADE | المفتاح الفريد يقود فهرس date أيضًا. |
| `daily_top_tasks` | **unique `(for_date, position)`** (`:220`) | — | لا FK على date (تصميم نصي). |
| `monitoring_state` | `date` PK (`:225`) | — | أعمدة القفل/المهلة كلها nullable؛ لا `locked_at/by`. |
| `neglect_logs` | uuid PK فقط | — | فهرس date (`:256`)؛ **لا unique على (date, block, فترة)** → تكرار محتمل. |
| `daily_reports` | uuid PK؛ **`date` unique** (`:262`) | — | قيد المزامنة الليلي الحرج؛ الجدول غير موجود في ملفات drizzle SQL (أساسي عبر push). |
| `push_subscriptions` | endpoint unique (`:271`) | — | upsert سليم في `push.ts:153-159`. |
| `milestone_runs` | uuid PK | subject SET NULL | فهرس `(is_active, subject_id)` (`:293`)؛ **لا unique يمنع عدة runs نشطة لنفس المادة**. |
| `earned_stickers` | uuid PK | run/subject SET NULL | فهارس subject/unlocked؛ **لا unique على (run_id, stage) أو (run,stage,sticker)** → تكرار ملصقات. |
| `mobile_devices` | token_hash unique (`:377`) | — | الحذف في المسار DELETE هو إلغاء `revokedAt` فقط (`devices/[id]/route.ts:15`). |
| `mobile_pairing_codes` | code_hash PK | — | الاستهلاك تحديث شرطي ذري (`mobile-auth.ts:91-101`). |
| `mobile_daily_telemetry` | **PK مركب `(date, device_id)`** (`:415`) | device CASCADE (`:397-399`) | drift مع 0001/0004/0005 (B-02). |
| `mobile_applied_ops` | **`op_id` PK** (`:420`) | device CASCADE | لا فهرس على device_id (FK غير مفهرس؛ الجدول صغير). |
| `sleep_logs` | `date` unique (`:431`) | — | — |
| `workout_sessions` | uuid PK | block SET NULL | فهرس date. |
| `xp_ledger` | **`idempotency_key` unique** (`:465`) | — | فهرس date؛ مصدر الحقيقة الصحيح لـ XP. |
| `xp_state` | id=1 | — | رصيد مادي قابل للانحراف (B-06). |
| `friend_approval_requests` | uuid PK | device SET NULL | **جدول غير مستخدم في الكود** (schema + اختبار فقط). |
| `muhasaba_standards` | slug unique | — | 7 seed. |
| `muhasaba_branches` | slug **عالمي** unique (`:529`) | standard CASCADE | فهرس standard. |
| `daily_muhasaba_reports` | **`date` unique** (`:543`) | priority standard SET NULL | لا عمود version/revision. |
| `muhasaba_branch_scores` | **unique `(report_id, branch_id)`** (`:586`) | report/branch CASCADE | فهرس date؛ branch_id غير مفهرس منفردًا. |
| `muhasaba_sub_problems` | uuid PK | standard SET NULL | فهرس `(is_archived,status)`. |
| `urge_events` | uuid PK | — | فهرس date فقط؛ **لا مفتاح مصدر/op_id** → أحداث مكررة بلا منع DB. |
| `consequence_state` | id=1 | — | JSONB arrays للكافارا/التغييرات المعلقة بلا قيد شكل. |
| `friend_alert_events` | `short_id` unique (`:730`) | — | **لا unique طبيعي على (alert_type, date_range_key/start streak)**؛ short_id مولّد عشوائيًا كل تشغيل فلا يمنع تكرار التنبيه نفسه. |
| `muhasaba_strategies` / `..._notes` | slug unique | FK SET NULL | فهارس strategy/standard في الملاحظات. |

### ملاحظات عامة عن الفهارس
- مفاتيح الفلترة اليومية مغطاة إما بـ PK أو unique يقود فهرسًا أو فهرس date صريح. الاستثناءات العملية: `friend_alert_events` (استعلام full scan في Dead-Man)، و`urge_events` (مغطى بـ date)، وFK `mobile_applied_ops.device_id` و`..._telemetry.device_id` (الثاني عمود ثانٍ في PK) و`muhasaba_branch_scores.branch_id` و`earned_stickers.run_id` بلا فهارس مستقلة — غير حرجة لحجم البيانات الحالي لكنها عقارب عند الحذف/النمو.
- لا توجد أي قيود `CHECK` على النطاقات في قاعدة Neon (كل التحقق في التطبيق)، ولا قيود تمنع قيمًا سالبة في أعمدة مثل `minutes_missed` أو عدادات التليمتري (التطبيق يطبّعها).

---

## نتائج مفصلة

### [B-01] فقد دائم لأثر عمليات الموبايل بسبب "المطالبة قبل التنفيذ" بلا معاملة أو outbox
- **الشدة:** P0 | **النوع:** ذرية/idempotency/فقد بيانات | **التصنيف:** عيب مؤكد في الكود؛ احتمالية التشغيل متوسطة (تتطلب فشلًا في منتصف الدفعة).
- **الموقع:** `src/app/api/v1/mobile/events/route.ts:226-252`؛ المطالبة في `:227-236`؛ الأثر في `:238-249`؛ `recordUrgeEvent` في `src/lib/muhasaba/consequences.ts:467-580`.
- **الدليل:**
  ```ts
  const inserted = await db.insert(mobileAppliedOps)
    .values({ opId: op.opId, ... })
    .onConflictDoNothing({ target: mobileAppliedOps.opId })
    .returning({ opId: mobileAppliedOps.opId });
  if (inserted.length === 0) { duplicateOpIds.push(op.opId); continue; }
  if (op.opType === 'urge_event') {
    await recordUrgeEvent({...}, { db, now });   // عدة استعلامات مستقلة
  }
  acceptedOpIds.push(op.opId);
  ```
  و`recordUrgeEvent` نفسها تُجري: ensure state (`consequences.ts:487`)، SELECT أحداث اليوم (`:489`)، INSERT حدث (`:528`)، ثم UPDATE حالة (`:549` أو `:561`) — أربع رحلات HTTP منفصلة على الأقل.
- **الخطأ/الجذر:** المفتاح الفريد على `op_id` يحل مشكلة "تنفيذ op مرتين" فقط إذا كان التنفيذ والأثر وحدة واحدة. هنا المطالبة تُcommit أولًا، والأثر يُبنى بعدها بعدة كتابات غير ذرية. لا يوجد `db.transaction` ولا جدول outbox ولا عمود حالة في `mobile_applied_ops` (الجدول أعمدة: op_id, device_id, op_type, applied_at فقط — `schema.ts:419-426`).
- **سيناريو الفشل الملموس:**
  1. جهاز أندرويد يرفع دفعة فيها 20 op (لا يوجد حد أقصى لعدد ops في `validateAndNormalizeMobileOps` — `route.ts:62-108`؛ الحلقة التسلسلية `:226`).
  2. تُدرج المطالبات الأولى وتُنفذ آثارها؛ عند op رقم 7 يحدث خطأ شبكي عابر من Neon أو تنتهي مهلة الدالة (Vercel) بعد commit المطالبة رقم 7 وقبل/أثناء `recordUrgeEvent`.
  3. الـ catch العام يعيد 500 (`route.ts:262-264`). الجهاز يعيد نفس الدفعة بنفس opIds (سلوك offline-first متوقع).
  4. كل ops السبعة الأولى تُرجع `duplicateOpIds` وتُتخطى — بما فيها op رقم 7 الذي لم يُكتب له `urge_events` أو تحديث `consequence_state`. لا آلية تعويض أو فحص "مطالبة بلا أثر" (البحث عن `mobileAppliedOps` خارج الـ route والاختبارات = صفر).
  5. أسوأ حالة فرعية: يُدرج حدث الـ urge ثم يفشل تحديث الرصيد/القفل (`consequences.ts:561-568`)؛ إعادة المحاولة تتخطى الـ op فيبقى الحدث بلا أثره المالي/القفلي.
- **الأثر:** فقد صامت لأحداث المقاومة/الانزلاق وعدم اتساق `leisure_balance_min` و`strict_lock_until` مع الأحداث الفعلية؛ العميل يعتقد أن الخادم استلم كل شيء بعد نجاح لاحق.
- **ملاحظة:** op-types `curfew_ack` و`tamper_signal` ليس لهما أثر أصلاً بعد المطالبة (`route.ts:238`): تُرمى حمولتهما ولا يُحتفظ بها إلا بعلامة op_type؛ أي تاريخ tamper تفصيلي غير موجود.
- **اتجاه الإصلاح:** (أ) إضافة `source_op_id` فريد إلى `urge_events` وكتابة المطالبة+الحدث في `db.batch`/`sql.transaction`؛ أو (ب) نمط outbox: إدراج op بحالة `pending` + صف أثر في نفس الدفعة، ثم معالج يطبّق ويعلّم `applied`؛ أو (ج) على الأقل جعل آثار الـ urge idempotent بمفتاح مشتق من opId وإعادة التصالح مع المطالبات العالقة. وتحديد حد أقصى لحجم الدفعة (مثل 100 كما في sync).
- **الجهد:** M (batch ثابت) إلى L (outbox + ترحيل).
- **الثقة:** عالية في العيب؛ احتمالية التحقق من سجلات الإنتاج متوسطة.

### [B-02] drift في الهجرات + غياب خط أساس/journal + 0005 يتيم ويدوي؛ خطر push مدمّر على الإنتاج
- **الشدة:** P1 | **النوع:** migrations/schema drift/نشر | **التصنيف:** مؤكد (ملفات).
- **الموقع:**
  - لا يوجد `drizzle/meta/` (مجلد `drizzle/` يحتوي 5 SQL فقط).
  - `drizzle/0001_mizan_unified.sql:13` (`ALTER TABLE calendar_blocks`)، `:37-51` (telemetry بتاريخ PK واحد وdevice nullable وFK SET NULL).
  - `drizzle/0002...sql:5` (`ALTER TABLE app_settings`).
  - `drizzle/0004...sql:5` (`ALTER TABLE monitoring_state`)، و`:95-115` (ترقية PK التليمتري)، و`:110` `DELETE FROM mobile_daily_telemetry WHERE device_id IS NULL`.
  - `drizzle/0005_fix_mobile_telemetry_fk.sql:11-15` (FK CASCADE؛ تعليق "يُطبَّق يدويًا فقط" سطر 4)؛ لا ذكر لـ 0005 في README أو docs (بحث `0005` في `docs/` و`README.md` = لا شيء).
  - التعارض مع السكيما: `src/db/schema.ts:393-416` (PK مركب + device NOT NULL + CASCADE).
  - تعليمات README المتناقضة: `README.md:104` ("apply them in order ... after the base schema") مقابل `README.md:112-115` ("Push the Drizzle schema (or apply drizzle/0001 → 0004 in order)").
- **الدليل (0001):**
  ```sql
  CREATE TABLE IF NOT EXISTS mobile_daily_telemetry (
    date text PRIMARY KEY,
    device_id uuid REFERENCES mobile_devices(id) ON DELETE SET NULL,
  ```
  **الدليل (0004):**
  ```sql
  DELETE FROM mobile_daily_telemetry WHERE device_id IS NULL;
  ALTER TABLE mobile_daily_telemetry ALTER COLUMN device_id SET NOT NULL;
  ALTER TABLE ... DROP CONSTRAINT IF EXISTS mobile_daily_telemetry_pkey;
  ALTER TABLE ... ADD CONSTRAINT ... PRIMARY KEY (date, device_id);
  ```
- **الخطأ/السيناريو:**
  1. **قاعدة جديدة فارغة:** تشغيل 0001 يفشل فورًا لأن `calendar_blocks` غير موجودة؛ لا توجد migration تنشئ الجداول الأساسية (app_settings, prayer_days, calendar_blocks, study_sessions, habits, habit_logs, daily_top_tasks, monitoring_state, neglect_logs, daily_reports, push_subscriptions, milestone_runs, earned_stickers). إذًا "0001→0004" وحده لا يبني قاعدة.
  2. **قاعدة بُنيت بـ 0001 فقط (أو push قديم):** PK على `date` فقط. الكود في `events/route.ts:205-206` يولّد `ON CONFLICT ("date","device_id") DO UPDATE`. توثيق Postgres الحالي ينص: "All ... unique indexes that ... contain **exactly** the conflict_target-specified columns ... are inferred ... If an attempt at inference is unsuccessful, an error is raised." (pg docs INSERT/ON CONFLICT). PK `(date)` لا يطابق الهدف `(date, device_id)` → خطأ 42P10 "no unique or exclusion constraint matching". وبما أن upsert التليمتري يسبق حلقة الـ ops (`route.ts:188-220` ثم `:226`)، **كل طلب أحداث يحمل تليمتري يفشل قبل معالجة أي op**.
  3. **بعد 0004 بدون 0005:** العمود NOT NULL لكن FK ما زال `ON DELETE SET NULL`. حذف جهاز له تليمتري (حذف مباشر من SQL أو مستقبلًا) يفشل لأن SET NULL ينتهك NOT NULL؛ التطبيق حاليًا يلغي فقط (`devices/[id]/route.ts`) لذا الأثر الكودي خفيّ.
  4. **`drizzle-kit push` على الإنتاج:** يقارن `schema.ts` بقاعدة حية قد تكون في حالة 0001/0004؛ سيقترح تعديل PK وFK وNOT NULL وربما إعادة بناء جداول، ومع غياب journal لا يوجد "تاريخ هجرات" يحمي من إعادة تطبيق أو انحراف؛ أي قبول تفاعلي أو `--force` قد يُسقط/يعيد بناء أعمدة. قاعدة المالك حسب `CLAUDE.md:17` طُبّق عليها 0003/0004، فيُرجّح أن PK المركب موجود و0005 غير مطبقة — أي أن الخطر الحالي الأكبر هو **إعادة الإنتاج/الـ DR والـ push المستقبلي** وليس عطلًا حاليًا مؤكدًا.
  5. 0004 توصف بأنها "additive/idempotent" (`0004:1`) لكنها تحتوي `DELETE` لصفوف تليمتري يتيمة (فقد تاريخ استخدام يومي لتلك الأجهزة) وتبديل PK — ليست إضافية بحتة.
- **الأثر:** فشل نشر/استعادة، أو فقد بيانات تليمتري يتيمة، أو تعديلات push غير مقصودة على الإنتاج، أو انقطاع جسر الموبايل عند drift.
- **اتجاه الإصلاح:** (أ) إنتاج migration أساسية واحدة من `drizzle-kit generate` بعد اعتماد الحالة الحالية، مع journal؛ (ب) إضافة 0005 إلى README وسجل التطبيق والتحقق من `\d mobile_daily_telemetry` على الإنتاج؛ (ج) جعل 0004 §7 و0005 قابلتين للتطبيق بالترتيب على أي حالة مع التحقق من اسم القيد الديناميكي (الكتلة تفترض الاسم الافتراضي `mobile_daily_telemetry_pkey`)؛ (د) منع `push` على الإنتاج واعتماد migrate فقط.
- **الجهد:** M.
- **الثقة:** عالية في drift الملفات؛ حالة قاعدة المالك الفعلية غير مؤكدة (تحتاج استعلام read-only من المالك).

### [B-03] حجز التقرير الليلي يسبق التسليم: قفل عالق بلا حالة إرسال أو إعادة محاولة
- **الشدة:** P1 | **النوع:** idempotency/قفل/موثوقية تسليم | **التصنيف:** مؤكد.
- **الموقع:** `src/lib/monitoring-engine.ts:354-392` (التدفق)، الحجز `:1388-1400`، الحفظ بعد النجاح `:1402-1407`؛ مسار catch-up `:2144-2176`؛ سلوك Telegram `src/lib/telegram.ts:334-335` (يعيد `ok:false` ولا يرمي).
- **الدليل:**
  ```ts
  const reserved = await deps.reserveDailyReport({ dateKey, now, payloadJson });
  if (!reserved) return { action: 'day_already_reported', ... };
  ...
  const delivery = await deps.sendNightlyReportMedia({...}); // قد يكون messageId=null
  messageId = delivery.primaryMessageId;
  if (messageId !== null) await deps.saveReportTelegramMessageId(...);
  return { action: 'nightly_report_sent', ... };
  ```
- **الخطأ/السيناريو:**
  1. عند موعد التقرير، tick المتصفح/الكرون يغلق الجلسة ويبني الحمولة ثم يُدرج `daily_reports` (الحجز الذري).
  2. فشل شبكة Telegram أو خطأ في render الصورة (يُمسك داخليًا) أو انتهاء مهلة الدالة بعد الحجز → لا يُحفظ `telegram_message_id`، لكن الصف موجود.
  3. كل tick لاحق يرى `ctx.reportAlreadySent` فيرجع مبكرًا (`monitoring-engine.ts:345-348`)؛ وcatch-up يرى الصف فيتخطى (`:2120-2122`). لا مجدول إعادة إرسال، ولا عمود حالة (مثل `delivery_status`/`last_error`/`attempts`)، ولا `locked_at/locked_by`.
  4. النتيجة المزدوجة: التقرير **مقفل للتعديل** (`assertDayMutable` يعتبر وجود الصف قفلًا — `stopwatch-service.ts:157-161`) و**مُعلَم sent_at=now** رغم عدم وصوله.
- **الأثر:** فقد إرسال التقرير الليلي (وظيفة أساسية) مع قفل اليوم؛ الاستعادة اليدوية ممكنة عبر `/api/reports/send-telegram` (لا تفحص القفل — انظر B-10) لكن دون إصلاح تلقائي أو تمييز "محجوز لكن غير مُسلَّم".
- **الجذر:** دمج مفهوم "قفل البيانات" و"سجل التسليم" في صف واحد يُكتب قبل التسليم الخارجي.
- **اتجاه الإصلاح:** فصل الحالتين: `status='reserved'|'sent'|'failed'` + `attempts` + `last_error` + `locked_at`؛ إرسال ثم تعليم sent؛ مجدول يعيد إرسال reserved/failed خلال نافذة؛ أو outbox للتسليم. القفل يمكن أن يبقى بالحجز لكن يجب ألا يُعتبر "أُرسل".
- **الجهد:** M.
- **الثقة:** عالية.

### [B-04] تكرار تنبيهات Dead-Man للصديق: فحص-إرسال-كتابة بلا مطالبة ذرية أو مفتاح طبيعي
- **الشدة:** P1 | **النوع:** سباق/تكرار إرسال خارجي | **التصنيف:** مؤكد كنمط؛ احتمالية السباق متوسطة (مصادر التشغيل متعددة فعلًا).
- **الموقع:** `src/lib/monitoring-engine.ts:1734-1897`؛ الفحص `:1831-1835`؛ الإرسال `:1853-1857`؛ الإدراج بعد النجاح `:1881-1895`؛ تعريف الجدول `schema.ts:728-738`.
- **الدليل:**
  ```ts
  const alreadySentForLevel = existingAlerts.some(a => a.alertType === alertType && a.dateRangeKey.startsWith(streakStart));
  if (alreadySentForLevel || state.deadManLastAlertDate === latestClosed) return;
  const alertId = `dm_${Date.now().toString(36).slice(-8)}`;
  const sent = await sendTelegramMessage(friendChatId, msgText, {...});
  if (sent.ok) {
    await db.insert(friendAlertEvents).values({ shortId: alertId, ... }).onConflictDoNothing();
    await db.update(consequenceState).set({ deadManLastAlertDate: latestClosed ... });
  }
  ```
- **الخطأ:** لا يوجد unique على `(alert_type, date_range_key)` أو مفتاح السلسلة؛ `short_id` فريد لكنه مولّد جديد كل تشغيل (`dm_<timestamp>`) فلا يمنع تكرار نفس التنبيه. الحماية كلها قراءة مسبقة ثم كتابة لاحقة.
- **مصادر التشغيل المتزامنة:** `/api/cron/monitor` و`/api/cron/catchup` كلاهما يستدعي **نفس** `runProductionMonitorTick` (`cron/monitor/route.ts:17`، `cron/catchup/route.ts:17`، `monitoring-engine.ts:2252-2271` حيث deadMan ثم tick)؛ و`/api/monitoring/tick` المصدّق يستدعي نفس الدالة (`monitoring/tick/route.ts:11`)؛ والواجهة تطلق tick كل 5 دقائق + عند العودة للتبويب (`DashboardClient.tsx:821-838`) مع قفل Web Locks على تبويبات نفس المتصفح فقط (`:773-783`) — لا يغطي كرون ولا أجهزة أخرى ولا مسار `auto_check` (`DashboardClient.tsx:642-659` → `/api/reports/send-telegram` mode=auto_check → `autoCheckOverdueReportDelivery` الذي يشغّل tick أيضًا `monitoring-engine.ts:2219-2241`).
- **سيناريو الفشل:**
  1. عند استحقاق level1، يتداخل tick كرون مع tick متصفح (أو إعادة محاولة بعد بطء Telegram).
  2. كلاهما يقرأ `existingAlerts=[]` و`deadManLastAlertDate` قديمًا، فيجتازان الفحص.
  3. كلاهما يرسل رسالة Telegram مستقلة للصديق بلوحتي مفاتيح مختلفتين (`shortId` مختلف) — الصديق يستلم تنبيهين (أو أكثر) لنفس أيام الغياب.
  4. كلاهما يدرج صفًا (`onConflictDoNothing` بلا هدف لن يفعل شيئًا لأن shortId مختلف) ويحدّث نفس التاريخ.
  5. حتى بلا تزامن: نجاح إرسال Telegram ثم موت الدالة قبل الإدراج/التحديث → التشغيل التالي يعيد الإرسال لأن لا أثر في DB.
- **الأثر:** إزعاج/إرباك شريك الالتزام وتكرار رسائل حساسة، وثقة أقل في النظام؛ لا فقد بيانات لكن تكرار إرسال خارجي لا يمكن التراجع عنه.
- **اتجاه الإصلاح:** مفتاح حتمي للسلسلة مثل `dm:${alertType}:${streakStart}` بعمود `dedupe_key` فريد، وإدراج صف `pending` **قبل** الإرسال بـ `ON CONFLICT DO NOTHING RETURNING`؛ من يفوز بالإدراج فقط يرسل، ثم يحدّث الحالة؛ أو قيد فريد على `(alert_type, dedupe_key)` + معالج تعويض.
- **الجهد:** S-M.
- **الثقة:** عالية في النمط؛ حدوث السباق احتمالي.

### [B-05] حفظ تقييم المحاسبة متعدد الكتابات بلا معاملة؛ سباقات تُسقط التقييم أو تعيد كتابة يوم مُقيَّم
- **الشدة:** P1 | **النوع:** ذرية/فقد وتلف بيانات/سباق | **التصنيف:** مؤكد.
- **الموقع:** `src/lib/muhasaba/engine.ts:523-695` (التقييم)؛ إنشاء التقرير بلا conflict `:583-602`؛ حلقة الـ 25 درجة `:604-627`؛ حذف التصالح `:629-646`؛ تحديث المشاكل `:649-687`؛ المسودة `:464-521` (TOCTOU `:476-495`)؛ الحد الأدنى `:701-766` (فحص ثم تحديث `:731-748`)؛ المسار يقبل dateKey عميلًا `api/muhasaba/report/route.ts:144-147,176-179`.
- **الدليل:**
  ```ts
  const [existing] = await db.select()...where(eq(reports.date, dateKey)).limit(1);
  if (existing) { await db.update(reports).set({...status:'evaluated'...})... }
  else { const [created] = await db.insert(reports).values({...status:'evaluated'}).returning(); }
  for (const branchInput of ai.branches) { await db.insert(scores)...onConflictDoUpdate(...) }
  ... await db.delete(scores).where(...notInArray(...))   // ثم المشاكل
  ```
- **الخطأ/السيناريوهات:**
  1. **فشل منتصف الحفظ:** بعد تحديث التقرير إلى `evaluated` وقبل اكتمال upsert الدرجات/الحذف، يحدث خطأ → اليوم "مُقيَّم" بدرجات جزئية ودرجات قديمة لم تُحذف. Dead-Man يعتبره يوم تقييم ناجح/فاشل من درجات ناقصة (`consequences.ts:717-726`)، والملخص السنوي يحسب متوسطات مشوهة. إعادة الإرسال الكاملة تصلح غالبًا لأن upsert الدرجات وحذف التصالح قابلان لإعادة التطبيق — **إذا أعاد المستخدم المحاولة**؛ لا إعادة تلقائية.
  2. **سباق أول حفظ:** طلبان متزامنان لنفس date (نقر مزدوج/تبويبان) يقرآن عدم وجود تقرير ثم يُدرجان معًا؛ أحدهما يفوز والآخر يصطدم بـ unique `date` (23505) غير معالج في `applyMuhasabaEvaluation`/`upsertMuhasabaDraft`/`saveMinimalCheckin` → 500 بعد أن يكون أحدهما قد استدعى AI أو كتب جزئيًا. الحماية الفريدة تمنع تكرار الصف لكن لا تمنع خطأ المستخدم ولا الكتابات الجزئية.
  3. **سباق المسودة ضد التقييم:** المسودة تقرأ الحالة ثم تكتبها (`preservedStatus` محسوب من قراءة قديمة `:503`). إذا التزم تقييم بين القراءة والكتابة، تُعيد المسودة كتابة `status='draft'` (أو الحالة القديمة) فوق `evaluated` — تراجع حالة اليوم وفقدان أثر التقييم في الواجهة (الدرجات تبقى لكن التقرير لم يعد evaluated).
  4. **الحد الأدنى ضد التقييم:** `saveMinimalCheckin` يفحص `existing.status === 'evaluated'` (`:731`) ثم يحدّث بلا شرط على الحالة (`:738-747`). تقييم متزامن يلتزم بعد الفحص مباشرة ثم تحديث الحد الأدنى يكتب `status='minimal'` فوقه، منتهكًا القاعدة "لا يمكن استبدال يوم مُقيَّم بيوم حد أدنى".
  5. **تقييمان AI مختلفان لنفس اليوم متزامنان:** كلاهما يكتب نفس التقرير؛ upsert الدرجات لكل فرع على حدة + حذف التصالح لكل استجابة؛ تداخل الحذف والإدراج قد ينتج مجموعة درجات هجينة من استجابتين (حذف A يحذف درجات كتبها B للتو لأن قائمته مختلفة، ثم حذف B...). لا عمود revision/version ولا قفل.
- **الأثر:** تلف/خلط درجات المحاسبة وحالة اليوم، وقرارات Dead-Man والملخص السنوي المبنية عليها؛ تجربة 500 عند النقر المزدوج.
- **اتجاه الإصلاح:** معاملة/`db.batch` تشمل upsert التقرير + كل الدرجات + الحذف (أو دالة Postgres)؛ تحويل إنشاء التقرير إلى `onConflictDoUpdate`؛ تحديثات حالة شرطية `.where(eq(status,'evaluated'))` لمنع التراجع؛ عمود `revision` وشرط `WHERE revision=?`؛ معالجة 23505 كإعادة قراءة/نجاح.
- **الجهد:** M-L.
- **الثقة:** عالية.

### [B-06] دفتر XP: lost update على xp_state + خطأ خلط وحدات في عدّاد الدراسات + سباق إصدار المفاتيح
- **الشدة:** P2 (يمس دفتر أستاذ قابلًا لإعادة البناء، لكنه خطأ حسابي مؤكد) | **النوع:** سباق/عدّ مزدوج/انحراف رصيد | **التصنيف:** مؤكد منطقيًا.
- **الموقع:** `src/lib/xp-engine.ts:191-257` (read-modify-write الرصيد)، `:263-310` (مزامنة دراسة اليوم)؛ تُستدعى من `stopwatch-service.ts:654,779,863`.
- **الدليل (lost update):**
  ```ts
  let stateRow = await ensureXpStateRow(db);          // قراءة
  const inserted = await db.insert(xpLedger)...onConflictDoNothing...returning();
  ...
  const nextTotal = Math.max(0, stateRow.totalXp + deltaXp);
  const [updated] = await db.update(xpState).set({ totalXp: nextTotal, ... }).where(eq(id,1));
  ```
- **الدليل (خلط الوحدات):**
  ```ts
  const alreadyStudyXp = dayRows
    .filter((r) => r.date === dateKey && r.sourceType === 'study_minute')
    .reduce((sum, r) => sum + r.deltaXp, 0);          // يشمل مكافأة +20!
  if (targetStudyBlocks > alreadyStudyXp) {
    const delta = targetStudyBlocks - alreadyStudyXp;
    await awardXpEvent({ idempotencyKey: `study_5m:${dateKey}:up_to_${targetStudyBlocks}`, deltaXp: delta ...});
  }
  ...
  await awardXpEvent({ idempotencyKey: `study_target:${dateKey}`, sourceType: 'study_minute', deltaXp: 20 ...});
  ```
- **السيناريوهات:**
  1. **lost update:** توقف جلستان/تبويبان في نفس اللحظة؛ كلاهما يقرأ `totalXp=100`، وكلاهما يمنح +5 بمفتاحين مختلفين (مهمتان/عادتان مثلًا)؛ الدفتر يحصل على صفّين (+10) لكن `xp_state.total_xp` يُكتب 105 مرتين → الرصيد 105 بدل 110. التكرار المتراكم يباعد الرصيد عن مجموع الدفتر. نفس النمط يضرب `currentStreakDays/bestStreakDays/lastActiveDate`.
  2. **تسميم عدّاد البلوكات بالمكافأة:** مكافأة الهدف +20 تُخزَّن بنفس `source_type='study_minute'` فتُجمع في `alreadyStudyXp` كأنها 20 بلوك. بعد الوصول للهدف (72 بلوك = 360 دقيقة + 20 مكافأة = مجموع 92)، أي دراسة إضافية حتى 460 دقيقة (92 بلوك) لا تمنح XP لأن `92 > 92` غير صحيح؛ وعند 600 دقيقة (120 بلوك) تُمنح 28 فقط بدل 48 بلوكًا جديدًا.
  3. **سباق المفتاح المتغير:** استدعاءان متزامنان بمجموع ثوانٍ مختلف (إيقاف مؤقت + إغلاق التقرير) يقرآن `already=0` قبل أي commit؛ N1=2 وN2=4 بمفتاحين `up_to_2` و`up_to_4` فيُدرجان +2 و+4 = 6 XP لأربع بلوكات (المفروض 4).
- **الأثر:** XP غير موثوق (تضخم/انكماش)، ومستويات/ستريك خاطئة؛ الدفتر نفسه يبقى سجلًا صحيحًا للعمليات الفردية عدا سباق (3) الذي يضخم الدفتر أيضًا.
- **اتجاه الإصلاح:** تحديث ذري `total_xp = total_xp + ${delta}` (أو قفل الصف/معاملة)؛ فصل مكافأة الهدف بمصدر/`source_id` مميز أو استبعادها من عدّاد البلوكات؛ جعل مفتاح البلوك ثابتًا لكل 5 دقائق (`study_5m:${date}:${blockIndex}`) بدل `up_to_N`؛ وإعادة بناء xp_state من الدفتر كمهمة تصالح.
- **الجهد:** M.
- **الثقة:** عالية.

### [B-07] سباق سقف مكافآت المقاومة ورصيد المتعة؛ أحداث الويب بلا idempotency
- **الشدة:** P2 | **النوع:** سباق/عدّ يتجاوز الحد/فقد تحديث | **التصنيف:** مؤكد كنمط.
- **الموقع:** `src/lib/muhasaba/consequences.ts:485-570`؛ استدعاء الويب `api/muhasaba/consequences/route.ts:59-78` (بلا مفتاح)؛ استدعاء التيليجرام `monitoring-engine.ts:1683-1694` وزر `mu_urge` `:665-670`.
- **الدليل:** يقرأ أحداث اليوم `:489-501`، يحسب `rewardedCount`، يقرر `rewarded`، ثم يدرج الحدث `:528` ويحدّث الرصيد قراءة-كتابة `:560-568`:
  ```ts
  .set({ leisureBalanceMin: Math.min(180, state.leisureBalanceMin + rewardedMinutes), ... })
  ```
- **السيناريو:** نقر مزدوج سريع على "قاومت" من تبويبين/جهازين (أو إعادة تسليم webhook لزر `mu_urge`): طلبان متزامنان يقرآن `rewardedCount=1` (الحد 2) وآخر مكافأة قبل أكثر من ساعة؟ كلاهما قد يرى السقف/التهدئة مسموحًا به قبل أن يلتزم الآخر → مكافأتان إضافيتان (3/يوم) وقراءة الرصيد القديم ثم كتابتان مطلقتان تُضيع إحداهما زيادة 15 دقيقة. أحداث الـ urge نفسها بلا أي مفتاح طبيعي يمنع التكرار (لا `source_op_id` إلا في مسار الموبايل، وهناك المشكلة B-01).
- **الأثر:** تجاوز سقف المكافآت وقيم رصيد/قفل غير متسقة؛ تكرار أحداث المقاومة.
- **اتجاه الإصلاح:** قفل صف `consequence_state` داخل معاملة أو `INSERT ... SELECT` بعدّ ذري؛ مفتاح `source_op_id`/`idempotency_key` في `urge_events`؛ قبول مفتاح من العميل لأحداث الويب.
- **الجهد:** M.
- **الثقة:** عالية في النمط، متوسطة في تكرار السباق فعليًا.

### [B-08] سباق الـ milestones: عدة runs نشطة لنفس المادة، وملصقات وXP مكررة عند النقر المزدوج
- **الشدة:** P2 | **النوع:** تكرار/سباق/idempotency | **التصنيف:** مؤكد.
- **الموقع:** `src/lib/milestones-service.ts:139-293`؛ قراءة الـ active `:155-171`؛ إنشاء run `:216-230`؛ إدراج الملصق `:240-251`؛ XP بمفتاح يعتمد runId+stage `:274-286`؛ الجداول `schema.ts:278-314`.
- **الخطأ:** لا يوجد unique جزئي يمنع أكثر من `milestone_runs.is_active=true` لنفس `subject_id`، ولا unique على `earned_stickers(run_id, stage)` أو `(run_id,stage,sticker_key)`. فحوص المراحل read-then-write بلا `WHERE stageN_done=false`.
- **السيناريو:**
  1. نقر مزدوج على "المرحلة 1" قبل أن يُعاد تحميل الواجهة: طلبان يقرآن عدم وجود run → يُدرجان run نشطين لنفس المادة؛ الطلبات اللاحقة تختار أحدثهما (`activeRows.find` بعد ترتيب desc — `:170-171`) فيبقى الآخر نشطًا للأبد ويظهر في القائمة.
  2. على run موجود، طلبان متزامنان لإكمال المرحلة 2 يجتازان فحص `if (s2) throw` قبل أي كتابة؛ كلاهما يحدّث نفس الصف (أعلام متماثلة) لكن **كلاهما يدرج ملصقًا** (`:240`) → ملصقان مكرران (اختيار الملصق يعتمد لقطة الملصقات القديمة في كل طلب، وقد يكون نفس المفتاح أو مفتاحين). XP محمي بمفتاح `milestone:${runId}:stage2` فلا يتضاعف — لكن الملصقات لا حماية لها.
  3. `startNewMilestoneRun` (`:296-332`) يحدّث ثم يدرج؛ استدعاءان متزامنان ينتجان عدة runs جديدة نشطة.
- **الأثر:** تكرار ملصقات/جولات وحالة "جولة نشطة" مشوشة؛ XP سليم جزئيًا بفضل مفتاح idempotency.
- **اتجاه الإصلاح:** unique جزئي `(subject_id) WHERE is_active` (مع اعتبار null للمادة العامة)؛ unique على الملصقات `(run_id, stage)` أو `(run_id, stage, sticker_key)`؛ تحديث شرطي للمراحل `.where(eq(stageN_done,false))` والتحقق من عدد الصفوف قبل منح الملصق.
- **الجهد:** S-M.
- **الثقة:** عالية.

### [B-09] حفظ Top3: اكتمال المهام يلتصق بالموضع عند تغيير العنوان + كتابة متعددة غير ذرية قد تنتج قائمة هجينة
- **الشدة:** P2 | **النوع:** سلامة حالة/سباق | **التصنيف:** سلوك الكود مؤكد؛ نية المنتج من "استبدال" العناوين تحتاج تأكيد المالك.
- **الموقع:** `src/lib/habits-service.ts:527-576`؛ الـ upsert `:545-560`؛ الحذف `:562-569`؛ المسار الافتراضي لتاريخ الغد `api/tasks/top3/route.ts:17-22`.
- **الدليل:**
  ```ts
  .values({ forDate, position, title, completed: false })
  .onConflictDoUpdate({ target: [forDate, position], set: { title } })  // لا يمس completed
  ...
  await db.delete(dailyTopTasks).where(and(eq(forDate), gt(position, normalized.length)));
  ```
- **السيناريو:**
  1. المستخدم يعلّم مهمة الموضع 1 منجزة (`completed=true`) ثم يعدّل عنوان الموضع 1 لمهمة أخرى مختلفة تمامًا (أو يستبدل قائمة الثلاثة عبر PUT). الـ upsert يحدّث العنوان فقط وتبقى علامة الإنجاز القديمة → المهمة الجديدة تظهر منجزة فورًا، ويُنسب إنجاز لم يحدث.
  2. حفظان متزامنان لقائمتين مختلفتين (تبويبان/جهازان): ثلاثة upserts متسلسلة ثم حذف؛ تداخل الترتيب مع حذف الآخر قد يُبقي مواضع من القائمة القديمة بعد أن حذفها الطلب الآخر قبل upsert المواضع الأعلى → قائمة نهائية هجينة من القائمتين (لا معاملة).
- **الأثر:** حالة إنجاز غير موثوقة في المهام اليومية وXP المرتبط بها (XP يُمنح عند toggle الإنجاز فقط عبر `toggleTopTask` بمفتاح `top_task:${id}` — `:633-647`؛ تغيير العنوان لا يمنح XP جديدًا، لكن علامة completed الكاذبة قد تمنع المستخدم من التفاعل الصحيح).
- **اتجاه الإصلاح:** عند تغيير العنوان أعد تعيين `completed=false` و`completedAt` (أو اعتبر المهمة كيانًا بـ id ثابت وتحديث العنوان عبر PATCH فقط)؛ لفّ الـ 3 upserts + الحذف في `db.batch`.
- **الجهد:** S.
- **الثقة:** متوسطة-عالية.

### [B-10] الإرسال اليدوي للتقرير يتجاوز قفل daily_reports بالكامل (إرسال مزدوج لاحقًا)
- **الشدة:** P2 | **النوع:** idempotency/إرسال مكرر | **التصنيف:** مؤكد.
- **الموقع:** `src/app/api/reports/send-telegram/route.ts:59-63` يستدعي `deliverReportToTelegramTargets` مباشرة؛ دالة التسليم في `monitoring-engine.ts:1986-2067` لا تفحص ولا تكتب `daily_reports`؛ الكتابة الوحيدة للتقارير في `:1390` و`:2145`.
- **السيناريو:** المالك يضغط "إرسال التقرير الآن" الساعة 20:00 (target افتراضي `both` — `send-telegram/route.ts:18`) فيصل التقرير؛ ثم الكرون/الـ tick عند موعد التقرير (21:15 مثلًا) لا يجد صف `daily_reports` (لأن الإرسال اليدوي لم يحجزه) فيبني ويرسل **مرة ثانية** لنفس اليوم للمستخدم والصديق. والعكس: بعد تقرير ليلي محجوز، الإرسال اليدوي يعمل بلا فحص للقفل فيرسل نسخة مكررة أيضًا.
- **ملاحظة:** المسار يقبل `target:'both'` من الواجهة رغم أن افتراض المرحلة 2 أن تقرير الدراسة الخاص لا يُرسل للصديق (`monitoring-engine.ts:1529-1544`) — قيد المنتج هذا على مستوى الـ deps فقط، وـ API اليدوي يتجاوزه.
- **اتجاه الإصلاح:** جعل الإرسال اليدوي يمر بنفس دالة الحجز/إعادة التسليم (upsert daily_reports مع telegram_message_id) ويرفض/يحذر عند وجود تقرير، أو يقبل `force` صريحًا؛ وقصر target الصديق حسب إعداد المرحلة.
- **الجهد:** S.
- **الثقة:** عالية.

### [B-11] مزامنة Supabase: سجل append-only لا يُطبَّق على Neon، وrevision بلا تعارض، وثغرة origin=windows
- **الشدة:** P2 | **النوع:** بنية مزامنة/فقد تحديثات/هجرة ناقصة | **التصنيف:** مؤكد للكود وSQL.
- **الموقع:** push `src/app/api/v1/sync/push/route.ts:47-64`؛ pull `pull/route.ts:18-43`؛ ack `ack/route.ts:46-51`؛ العقود `sync-contracts.ts:29-34,98-104`؛ قيد SQL `supabase/migrations/20261206001000_phase1_sync.sql:20`؛ هجرة windows `20261224000000_add_windows_platform.sql:4-9`.
- **الدليل:**
  - push يخزن في `sync_changes` فقط (`admin.from('sync_changes').upsert(..., { onConflict: 'user_id,op_id', ignoreDuplicates: true })`)؛ لا يوجد أي كود في `src` يقرأ pull ويطبّقه على جداول Neon (بحث `sync/pull` في src = اختبارات فقط؛ ولا يوجد applier لـ user_settings/schedule_blocks/study_sessions/habit_logs).
  - العقد يقبل `origin: 'windows'` (`sync-contracts.ts:30,98`) لكن قيد قاعدة Supabase:
    ```sql
    origin text not null check (origin in ('android', 'web', 'server')),
    ```
    وهجرة windows عدّلت قيد `devices.platform` فقط، ليس `sync_changes.origin`.
- **السيناريوهات:**
  1. **windows:** عميل Windows يدفع op بأصل `windows` → Postgres يرفض 23514 → الـ upsert كله يفشل → route يعيد 503 (`push/route.ts:66-68`)؛ المزامنة من Windows معطلة بالكامل رغم الإعلان عنها في العقود و`README.md:101`.
  2. **Lost update:** `revision` و`client_updated_at` يُخزَّنان لكن لا تُقارَنان في أي مكان؛ pull يعيد كل التغييرات بترتيب `server_seq` فقط. عند تطبيق مستقبلي على العميل/الخادم، وصول op قديم متأخر بعد op أحدث لنفس الكيان سيكتب فوقه (last-write-by-arrival لا LWW بالـ revision)؛ لا يوجد كشف تعارض أو دمج.
  3. **ack بلا أثر:** `sync_cursors.last_server_seq` يُحفظ لكن pull لا يستخدمه (العميل يمرر cursor) ولا يوجد تنظيف/قص؛ هو سجل فقط.
  4. **انقسام الأنظمة:** بيانات الموبايل الفعلية تذهب إلى Neon عبر `/api/v1/mobile/events` (جسر منفصل تمامًا)، بينما مسارات `/api/v1/sync/*` تخزن في Supabase ولا تؤثر على التطبيق — خطر "مزامنة شكلية" وقراءة خاطئة لحالة النظام.
- **اتجاه الإصلاح:** إما تنفيذ applier فعلي بقواعد revision/LWW واختبارات تعارض، أو توثيق أن المسار staging فقط ومعطل؛ إضافة هجرة توسّع `sync_changes.origin` لتشمل windows (و`schedule_blocks.origin` إن لزم)؛ استخدام cursor المحفوظ أو إزالته.
- **الجهد:** M-L للتطبيق الفعلي؛ S لإصلاح قيد windows.
- **الثقة:** عالية.

### [B-12] Neon بلا RLS/مستأجرين مقابل Supabase متعدد المستخدمين: خطر مشاركة بيانات عند أي توسع أو خطأ مصادقة
- **الشدة:** P2 (حاليًا مستخدم واحد ومالك واحد؛ خطر مستقبلي/دفاعي) | **النوع:** أمان بيانات/عزل مستأجرين | **التصنيف:** مؤكد (غياب أعمدة/سياسات).
- **الموقع:** كل `src/db/schema.ts` (لا يوجد `userId/user_id/tenant_id` في جداول Neon)؛ `README.md:62` يصرح "current Neon tables are still single-user and have not yet been migrated to RLS"؛ RLS في Supabase: `20260606000000...sql:100-159`، `20261206001000...sql:57-74`، `20261206000000...sql:55-66`، `20261206002000...sql:59-80`.
- **الدليل/الخطأ:** تطبيق Supabase OTP مقيد بالبريد المالك (`supabase/sync.ts:177` `isMizanOwnerEmail`) لكن بمجرد المصادقة، كل بيانات التطبيق الحساسة (عادات، صلوات، محاسبة، تيليجرام chat ids، حالات نفسية) في Neon في صفوف عامة بلا عزل على مستوى الصف؛ واتصال Neon من الخادم يستخدم سلسلة اتصال واحدة بصلاحيات كاملة (لا يوجد تبديل دور لكل مستخدم). أي خطأ تفويض في route أو تسريب DATABASE_URL يعرض كامل البيانات. بالمقابل سياسات Supabase نفسها سليمة (القراءة/الكتابة للمستخدم نفسه فقط، وإدراج الاستهلاك مشروط بالموافقة والجهاز المملوك وغير الملغى، وservice role مستخدم فقط في push/ack من الخادم).
- **سيناريو مستقبلي:** تفعيل حساب ثانٍ أو مشاركة الجهاز دون إعادة تصميم → كل المستخدمين يقرأون/يكتبون نفس `app_settings` (بما فيها chat ids) ونفس التقارير؛ ولا توجد سياسة RLS يمكن تفعيلها دون أعمدة مالك.
- **اتجاه الإصلاح:** توثيق صريح أن Neon مستخدم-واحد فقط حتى مشروع ترحيل متعدد المستأجرين؛ عندها إضافة `owner_id` لكل الجداول + RLS + اتصال مقيد الدور؛ وعدم خلط وضع Supabase متعدد الحسابات مع Neon الحالي.
- **الجهد:** L.
- **الثقة:** عالية في الوضع الحالي؛ احتمالية التحقق من إعدادات Neon الخارجية (RLS من لوحة Neon) غير متاحة من الكود — يطلب من المالك التأكد من عدم تفعيل/حذف سياسات هناك.

### [B-13] webhook تيليجرام بلا خصم update_id: إعادة التسليم تكرر الأحداث والرسائل
- **الشدة:** P2 | **النوع:** idempotency/تسليم at-least-once | **التصنيف:** مؤكد (غياب الجدولة/الخصم).
- **الموقع:** `src/app/api/telegram/webhook/route.ts:29-35`؛ المعالج `monitoring-engine.ts:581+`؛ زر urge بلا حماية `:665-670`؛ المحمي الوحيد هو fr_ok/fr_nr بتحديث شرطي `:1626-1643`.
- **الخطأ:** لا يوجد تخزين لـ `update_id` (موجود في النوع `telegram.ts:39` والاختبارات فقط). تيليجرام يعيد تسليم التحديث إذا لم يستلم 2xx في مهلة قصيرة؛ المعالج ينتظر عدة استدعاءات تيليجرام/DB متسلسلة (قد تتجاوز المهلة) → إعادة تسليم لنفس التحديث.
- **السيناريو:** ضغطة زر "قاومت" (`mu_urge`) أو رسالة نصية/أمر `/start` أثناء بطء → إعادة webhook → `recordTelegramUrgeInterrupt` تُنفذ مرتين (حدثان، وربما مكافأتان متزامنتان وفق B-07)؛ أو رسالة العذر تُعالج مرتين؛ أو ردود أزرار أخرى تُرسل مرتين. أزرار الصديق محمية لأن استهلاكها تحديث شرطي `WHERE consumed_at IS NULL`؛ بقية الأفعال ليست كذلك.
- **اتجاه الإصلاح:** جدول `processed_telegram_updates(update_id bigint PK, processed_at)` وإدراج شرطي قبل المعالجة (أو تخزين آخر update_id لكل chat مع معالجة الفجوات)؛ والرد على callback بسرعة ثم المعالجة؛ ومفتاح idempotency لإجراءات الأزرار.
- **الجهد:** S-M.
- **الثقة:** عالية في الغياب؛ حدوث إعادة التسليم احتمالي.

### [B-14] فقد تحديثات في مصفوفة التغييرات المعلقة (72h) وتنفيذ مزدوج للمنطق
- **الشدة:** P2 | **النوع:** read-modify-write/سباق JSONB | **التصنيف:** مؤكد.
- **الموقع:** `consequences.ts:241-330` (requestRuleChange يقرأ `pendingRuleChangesJson` ثم يكتب `:305-315`)، الإلغاء `:333-349`، التطبيق `:352-414`؛ تنفيذ موازٍ في `api/settings/route.ts:322-349` يقرأ ويكتب نفس العمود؛ GET المحاسبة يستدعي apply تلقائيًا `api/muhasaba/report/route.ts:52` و`consequences/route.ts:29`.
- **السيناريو:** GET /report يشغّل `applyMaturedRuleChanges` في نفس لحظة PATCH إعدادات يضيف تغيير صديق معلق: كلاهما يقرأ المصفوفة القديمة؛ طلب الإعدادات يكتب `[...old, newFriendChange]`؛ apply يكتب `remaining` بعد إزالة العناصر المستحقة من نسخته القديمة → الكتابة الأخيرة تُسقط التغيير الجديد (lost update). العكس ممكن: إلغاء تغيير يكتب مصفوفة قديمة فيعيد عنصرًا حُذف. لا قفل صف ولا تحديث JSONB ذري (`jsonb_insert`/`-`).
- **ملاحظة:** مسار الإعدادات يرسل إشعار التيليجرام للصديق **قبل** حفظ التغيير المعلق، ثم يبتلع أخطاء الحفظ بـ `catch {}` (`settings/route.ts:347-349`) فيرجع 202 برسالة "تم التفعيل" رغم أن الصف قد لا يحتوي التغيير → إشعار بلا أثر بعد 72 ساعة.
- **اتجاه الإصلاح:** تحديث JSONB ذري في SQL (`jsonb_insert`, `jsonb_set`, إزالة بـ `-`) أو معاملة تقفل الصف؛ توحيد منطق تغيير الصديق في `requestRuleChange` بدل النسخة المكررة في settings؛ عدم ابتلاع خطأ الحفظ بعد الإشعار (أو تعويض).
- **الجهد:** M.
- **الثقة:** عالية.

### [B-15] تكرار رسائل الـ ping وسجلات الإهمال تحت تداخل الـ ticks؛ لا قيد طبيعي على neglect_logs
- **الشدة:** P3 | **النوع:** سباق/تكرار | **التصنيف:** احتمالي.
- **الموقع:** `monitoring-engine.ts:545-570` (إرسال ping ثم markPingSent)، التصعيد والإهمال `:486-521`، الإدراج `:1348-1357`؛ الجدول `schema.ts:245-257`.
- **السيناريو:** tickان متزامنان داخل نافذة الالتزام وقبل أن يلتزم `markPingSent`؛ كلاهما يرى `pingSentAt=null` و`idleMinutes>=threshold` فيرسل رسالة تيليجرام + push مكررين ثم يكتب العلامة. وعند تجاوز عتبة التصعيد، كلاهما يدرج صفًا في `neglect_logs` (لا unique على date+block+فترة) وقد يرسل تنبيه صديق إذا فُعّل المسار القديم (معطّل افتراضيًا حاليًا `:488-490`).
- **الأثر:** إزعاج بتكرار التنبيهات وسجلات إهمال مكررة تضخم تقارير الإهمال.
- **اتجاه الإصلاح:** مطالبة ذرية للـ ping بتحديث شرطي `UPDATE ... SET ping_sent_at=now WHERE date=? AND ping_sent_at IS NULL RETURNING` والإرسال فقط إذا عاد صف؛ قيد/تجميع للإهمال لكل (date, block_code, فترة 15 دقيقة).
- **الجهد:** S.
- **الثقة:** متوسطة (نافذة السباق قصيرة وميتيجيشن قفل المتصفح).

### [B-16] استعلامات بلا حدود زمنية وحلقات كتابة متسلسلة (قابلية نمو وأعطال مهلة)
- **الشدة:** P3 | **النوع:** أداء/N+1/قابلية توسع | **التصنيف:** مؤكد.
- **الموقع:**
  - Dead-Man في monitoring يقرأ **كل** التقارير والدرجات والأيام والمعايير والفروع والتنبيهات بلا فلتر تاريخ: `monitoring-engine.ts:1751-1758` (`db.select().from(...)` ×6). نسخة consequences تقيد التقارير/الأيام بنافذة (`consequences.ts:649-661`) لكنها تقرأ كل المعايير/الفروع.
  - الملخص السنوي يقرأ كل التقارير والدرجات والمشاكل: `yearly.ts:141-147`.
  - حفظ التقييم يحلقة حتى 25 upsert درجات + مشاكل بشكل تسلسلي: `engine.ts:604-687`؛ وimport المحاسبة حلقات إدراج: `engine.ts:1028-1227`؛ وupsert Top3 حتى 3: `habits-service.ts:545-560`.
- **الخطأ:** ليست N+1 كلاسيكية (القراءات مجمعة بـ Promise.all وinArray في أغلب المواضع)، لكنها قراءات full-table تتضخم يوميًا (الدرجات ~25/يوم = ~9k/سنة) وتُحمَّل في ذاكرة الدالة كل 5 دقائق في Dead-Man؛ والحلقات التسلسلية تطيل المعاملة غير الموجودة أصلًا وتوسّع نوافذ الفشل في B-05/B-01.
- **اتجاه الإصلاح:** إضافة فلتر `date >=` لنوافذ Dead-Man/السنة (السنة تحتاج السنة المطلوبة فقط)؛ تجميع upsert الدرجات في دفعة واحدة (`db.insert(...).values([...]).onConflictDoUpdate` أو `db.batch`)؛ فهارس FK الناقصة.
- **الجهد:** S-M.
- **الثقة:** عالية.

### [B-17] تحقق تاريخ غير متسق: المحاسبة تقبل تواريخ مستحيلة، والتليمتري يقبل تاريخ عميل وأحدث كتابة تفوز بلا إصدار
- **الشدة:** P3 | **النوع:** سلامة بيانات/مناطق زمنية | **التصنيف:** مؤكد.
- **الموقع:** تحقق المحاسبة regex فقط `engine.ts:63-67`؛ مسار التقرير يمرر dateKey العميل `report/route.ts:144-147`؛ التليمتري تاريخ عميل `events/route.ts:183-184` وupsert استبدال كامل `:205-220`.
- **الدليل:**
  ```ts
  function assertValidDateKey(dateKey: string): void {
    if (!DATE_KEY_RE.test(dateKey)) throw ...   // لا تحقق تقويميًا
  }
  ```
  بينما العادات تستخدم `addDaysToDateKey` الذي يتحقق فعلًا من صحة التاريخ (`time.ts:47-64`).
- **السيناريو:** (1) PUT `/api/muhasaba/report` بـ `dateKey="2026-99-99"` يُنشئ تقريرًا ودرجات بذلك المفتاح النصي؛ لن يطابق أي يوم في Dead-Man لكنه يلوث الأرشيف/الملخصات (`startsWith`). (2) جهاز يرسل تليمتري بتاريخ أمس متأخرًا ثم يعيد إرسال لقطة قديمة لنفس اليوم بعد لقطة أحدث؛ الـ upsert يستبدل كل العدادات بالقيم القديمة (لا `clientUpdatedAt`/version في التليمتري) → تراجع أرقام الشاشة. (3) التليمتري يقبل أي تاريخ بصيغة صحيحة (ماضٍ بعيد/مستقبل) دون ربط باليوم المنطقي للخادم.
- **اتجاه الإصلاح:** إعادة استخدام تحقق `addDaysToDateKey(date,0)` في المحاسبة؛ تجاهل/رفض التواريخ خارج نافذة معقولة؛ إضافة `client_updated_at`/revision للتليمتري وعدم الكتابة إذا كانت أقدم.
- **الجهد:** S.
- **الثقة:** عالية.

### [B-18] تجميع ملاحظات: فشل دفعة الاستهلاك بسبب قيد ثانوي، تسجيل جهاز غير idempotent متزامن، جلسات يدوية متداخلة، وJSONB بلا ضمان
- **الشدة:** P3 | **النوع:** idempotency/سلامة | **التصنيف:** مؤكد/احتمالي حسب البند.
- **المواقع والأدلة:**
  1. **usage events:** `sync/usage/route.ts:47-50` upsert على `(user_id,event_id)` مع `ignoreDuplicates`، لكن الجدول يحمل قيدًا فريدًا ثانيًا `(user_id, device_id, local_date, category)` (`20260606000000...sql:91`). دفعة فيها حدثان لنفس الجهاز/التاريخ/الفئة بـ event_id مختلف (أو إعادة محاولة ولّدت UUID جديدًا) → خطأ 23505 على القيد الثانوي يُفشل **الدفعة كاملة** (عبارة واحدة) وتُرجع 409 (`usage/route.ts:52-64`).
  2. **تسجيل الجهاز:** `v1/devices/route.ts:24-52` فحص ثم إدراج؛ تسجيلان متزامنان بنفس deviceId (إعادة محاولة) → الثاني 23505 → 409 بدل نجاح idempotent (إعادة المحاولة اللاحقة تنجح بعد القراءة).
  3. **الجلسات اليدوية المتداخلة:** `addManualAdjustment` (`stopwatch-service.ts:789-867`) لا يفحص التداخل الزمني مع جلسات موجودة؛ `computeTodayXpSeconds` يجمع كل الجلسات (`:131-146`) → فترتان متداخلتان (يدوية + عداد) تُحتسبان مرتين في ثواني XP والتقرير. قاعدة البيانات تمنع الجلسات المفتوحة المتعددة فقط، لا التداخل بين المغلقة.
  4. **JSONB بلا قيود:** أعمدة مثل `consequence_state.pending_rule_changes_json` و`daily_reports.payload_json` و`prayer_days.blocks_json` بلا CHECK/مخطط قاعدة؛ التطبيق يتحقق في الغالب (`parseCachedBlocksPayload` دفاعي مثلًا) لكن أي كتابة مباشرة أو إصدار قديم يمكن أن يخزن شكلًا يكسر القراءة (مثل `effectiveAt` غير صالح يبقي التغيير معلقًا للأبد في `applyMaturedRuleChanges` لأن `new Date(...).getTime()` يصبح NaN والمقارنة false — `consequences.ts:364-367`).
- **اتجاه الإصلاح:** تجميع/دمج أحداث الفئة قبل الإدراج أو upsert على القيدين؛ جعل تسجيل الجهاز upsert؛ فحص تداخل الجلسات يدويًا أو قيد exclusion على `daterange`/فترات؛ إضافة تحقق/تصالح لأشكال JSONB.
- **الجهد:** S-M.
- **الثقة:** عالية للبنود 1-3؛ متوسطة للبند 4.

---

## ما هو سليم

1. **المفاتيح الفريدة الصحيحة في أماكنها الحرجة:** `habit_logs(date,habit_id)`، `daily_top_tasks(for_date,position)`، `daily_reports.date`، `daily_muhasaba_reports.date`، `muhasaba_branch_scores(report_id,branch_id)`، `xp_ledger.idempotency_key`، `mobile_applied_ops.op_id`، `mobile_daily_telemetry(date,device_id)` (بعد 0004)، `push_subscriptions.endpoint`، `mobile_pairing_codes.code_hash`، `friend_alert_events.short_id`.
2. **الجلسة المفتوحة الوحيدة:** index جزئي فريد `study_sessions_single_open_idx ON (1) WHERE ended_at IS NULL` (`schema.ts:173-175`)؛ وخدمة الستوب ووتش تتعامل مع 23505 بإعادة قراءة/إغلاق الجلسة اليتيمة (`stopwatch-service.ts:582-608`)؛ الإيقاف والإغلاق يستخدمان تحديثًا شرطيًا `WHERE id=? AND ended_at IS NULL` (`:648-651`,`:938-942`)؛ وlap يستخدم CTE واحدة (إغلاق ثم إدراج) كاستعلام واحد ذري (`:728-761`).
3. **حجز التقرير الليلي ذري ضد الإرسال المزدوج المتزامن:** `INSERT ... ON CONFLICT (date) DO NOTHING RETURNING` واختبار `inserted.length===0` قبل الإرسال (`monitoring-engine.ts:1388-1400`، ومثله catch-up `:2144-2156`). القيد الفريد هو القفل الحقيقي بين الكرون والمتصفح وإعادة المحاولات.
4. **الـ seed آمن ضد السباق وإعادة التشغيل:** كل إدراجات `ensureSeeded` و`ensureMuhasabaSeeded` و`ensureMuhasabaStrategiesSeeded` تستخدم `ON CONFLICT DO NOTHING` على مفاتيح فريدة (`seed.ts:193-221`، `seed-muhasaba.ts:221-259,299-316`)؛ وكاش Promise لكل مثيل DB يمنع تكرار الجولات داخل العملية، مع حذف الكاش عند الفشل لإعادة المحاولة. تشغيل عدة instances باردة متزامنًا لن ينتج 5 مواد/16 عادة/7 معايير/25 فرعًا مكررة بسبب القيود.
5. **أمان SQL:** لا يوجد `sql.raw` ولا ربط نصي لمدخلات المستخدم؛ الاستعلام الخام الوحيد هو CTE في الستوب ووتش بمعاملات مربوطة `` sql`... ${value} ...` `` (`stopwatch-service.ts:728-761`)؛ Drizzle يهرب القيم. لا ثغرة حقن SQL معروفة في المسارات المدروسة.
6. **RLS في Supabase مكتمل ومتسق مع الوصول:** كل الجداول فعّل عليها RLS؛ سياسات المالك فقط؛ سياسة إدراج الاستهلاك تتحقق من الموافقة والجهاز والملكية وعدم الإلغاء (`20260606000000...sql:136-154`)؛ الـ service role يُستخدم فقط في push/ack من الخادم بعد مصادقة المستخدم وفحص ملكية الجهاز (`push/route.ts:31-45`)؛ وroute الاستهلاك يعتمد على RLS حتى في فحص الجهاز (غياب `.eq(user_id)` في الكود تعوضه سياسة SELECT — ليس IDOR).
7. **الطوابع الزمنية كلها timestamptz** ومفاتيح اليوم القاهرية مركزية ومختبرة (`time.ts`)؛ وأكواد الاقتران تُستهلك بتحديث شرطي ذري (`mobile-auth.ts:91-101`)؛ ومفاتيح أجهزة الموبايل مخزنة SHA-256 وليست نصًا.

---

## أسئلة للمالك

1. ما الحالة الفعلية لقاعدة Neon للإنتاج؟ يلزم فحص read-only: `\d mobile_daily_telemetry` (هل PK مركب؟ هل device_id NOT NULL؟ هل FK cascade؟)، وهل طُبّقت 0005؟ وهل يوجد جدول `drizzle.__drizzle_migrations` أو تاريخ تطبيق يدوي؟
2. هل الإنتاج يُدار حصريًا بـ `drizzle-kit push` أم بتطبيق SQL يدوي؟ وهل يمكن اعتماد migration أساسية + journal ومنع push مستقبلًا؟
3. هل مجدولات cron الخارجية تضرب `/api/cron/monitor` و/أو `/api/cron/catchup`؟ هل هناك أكثر من instance/منطقة نشر لـ Vercel (احتمال تداخل ticks)؟
4. هل نظام `/api/v1/sync/*` (Supabase) مطلوب تشغيله فعلًا للـ Windows/Android، أم هو staging فقط حتى يُكتب الـ applier؟ وهل أجهزة Windows موجودة الآن (ستفشل push بسبب قيد origin)؟
5. هل الإرسال اليدوي للتقرير يجب أن يعلّم/يحجز `daily_reports` ويمنع الإرسال التلقائي المكرر؟ وهل تقرير الصديق اليدوي `target=both` مقصود رغم تعطيل إرسال الصديق التلقائي؟
6. ما سياسة الاحتفاظ/التنظيف لـ `mobile_applied_ops` و`friend_alert_events` و`urge_events` و`neglect_logs`؟ حاليًا تنمو بلا حد أو أرشفة.
7. هل Neon عليها نسخ احتياطي/PITR موثق ومُجرَّب استعادته؟ بما أن لا معاملات في الكود، الاستعادة الجزئية بعد خطأ نشر/هجرة هي شبكة الأمان الأخيرة.
8. هل المسموح به تعديل تقارير المحاسبة لأيام ماضية/مستقبلية عبر API (بلا قفل يومي) مقصود للـ backfill؟ وهل نحتاج قفلًا بعد اكتمال التقرير الليلي مشابهًا لقفل جلسات الدراسة؟
