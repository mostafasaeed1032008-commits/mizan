# ملاحظات المنسّق المؤكدة بقراءة مباشرة (قبل تقارير الأجينتس)

التاريخ: 2026-12-31. المشروع: accountability-app (Mizan).
حالة الفحوص: `tsc --noEmit` نجح (exit 0)؛ `eslint` نجح؛ `vitest` 44 ملف / 255 اختبار نجح؛ `next build` نجح (exit 0، 63 صفحة/مسار).

> الغرض: نتائج تحقق منها المنسّق شخصياً بأدلة، تُستخدم لاحقاً لمراجعة تقارير الأجينتس وتركيب الخطة. كلها قابلة لإعادة الفتح على الأسطر المذكورة.

## C-01 — ازدواج دلالة "اليوم المنطقي" (معماري/منطقي) P1
- نظام فجر-لفجر للمحاسبة: `src/lib/muhasaba/day-key.ts:17-24` (`getMuhasabaDateKey`: قبل فجر اليوم يرجع أمس) و`resolveMuhasabaDateKey` 39-59.
- نظام منتصف الليل/القاهرة + يوم مزاح: `src/lib/time.ts:67-70` (`getCairoDateKey`) و`src/lib/day-window.ts:100-106` (`getEffectiveDateKey` = shifted dateKey وإلا Cairo date).
- المحرك نفسه يستخدم الاثنين معاً:
  - effective: monitoring-engine.ts:1428,1440,1483,1563,1697.
  - muhasaba fajr: monitoring-engine.ts:1684,1725,1730,1742.
- بقية التطبيق على Cairo midnight: habits-service.ts:295,617,668؛ xp-engine.ts:158؛ milestones-service.ts:150,302؛ calendar-service.ts:288-289 (يشتق تاريخ الجلسة من الطابع الزمني)؛ tasks/top3/route.ts:22؛ health-service.ts:261-262.
- المحاسبة + أحداث الموبايل + policy على Fajr: api/muhasaba/*، mobile/events/route.ts:169، mobile/policy/route.ts:12.
- الأثر: بين 00:00 والفجر (~4-5ص) تُكتب المحاسبة/الـurge على يوم (أمس) بينما العادات/المهام/XP/الستريك/التقرير/الجلسات على يوم (اليوم) إلا لو shifted مفعّل. تجميع التقرير الليلي والسنوي والستريك ممكن يربط كيانات بأيام مختلفة.
- ملاحظة: الـshifted day نفسه مبني على dateKey تقويمي (day-window.ts:219,251) وينتهي عند فجر الغد (241-246)؛ هو "يوم بدأ متأخراً بعد الفجر" وليس توحيداً كاملاً لحد اليوم.

## C-02 — غياب القفل الذري/الـclaim لتنبيهات المراقبة (سباق) P1
- القرار مبني على لقطة ctx في بداية التيك: monitoring-engine.ts:1230-1243 (pingSentAt, cooldownUntil, lastRunawayPingAt...).
- دوال الكتابة غير مشروطة بالمحتوى: markPingSent 1330-1339؛ markRunawayPingSent 1341-1346؛ setCooldownUntil 1359-1364؛ clearPendingPing 1309-1318؛ clearExpiredExcusePrompt 1320-1328 — كلها UPDATE ... WHERE date=? بلا شرط على الحالة وبلا استخدام rowCount/returning كبوابة إرسال.
- startExcusePrompt فيه UPDATE شرطي (1484-1499) لكن النتيجة لا تُفحص → لا يمنع إرسال البرومبت المكرر.
- runProductionMonitorTick (2252-2271) بلا mutex/lease/advisory lock؛ وNeon HTTP بلا معاملات تفاعلية.
- المحفزات المتعددة لنفس المحرك: /api/monitoring/tick (مصادق) و/api/cron/monitor (سر) وautoCheckOverdueReportDelivery من الجلسات (2185+) وcatchup.
- الاستثناء المحمي: التقرير الليلي محجوز بإدراج onConflictDoNothing على daily_reports.date الفريد (1388-1400) ويتحقق من النتيجة (362-365)؛ وfriend_alert_events.short_id فريد. لكن مسارات الـping/التصعيد/الـexcuse غير محمية من التكرار عند تيكين متزامنين.
- الأثر: رسائل تليجرام/Push مكررة (إزعاج + تصعيد خاطئ) تحت تزامن المتصفح المفتوح مع الكرون أو إعادة المحاولة.

## C-03 — التقرير الليلي يُحجز قبل الإرسال؛ فشل الإرسال لا يُعاد تلقائياً P1/P2
- التسلسل في evaluateMonitoringTick: بناء التقرير 356-360 → reserveDailyReport إدراج 362 → إرسال 368-381 → حفظ messageId 382-384.
- لو فشل الإرسال بعد نجاح الحجز: الصف موجود → reportAlreadySent=true (346-348) في التيكات التالية.
- catchUpMissedPreviousDayReport يتخطى اليوم لو فيه صف تقرير (2120-2122)؛ إذن لا إعادة إرسال تلقائية. الإرسال اليدوي ممكن عبر /api/reports/send-telegram والأرشيف.
- sendFriend يسجّل خطأ 403 فقط (1286-1305)؛ أخطاء الشبكة/5xx لا تُخزّن على صف التقرير.
- الأثر: تقرير "مقفول" في الأرشيف لكنه لم يصل للصديق/المالك بصمت؛ يحتاج outbox/إعادة محاولة/حالة تسليم.

## C-04 — أحداث الموبايل: ادعاء idempotency قبل التطبيق بلا معاملة (فقدان محتمل) P1
- events/route.ts:226-252: لكل op: إدراج mobile_applied_ops بـ onConflictDoNothing().returning() (227-231)؛ لو جديد يُنفّذ recordUrgeEvent (238-249).
- كل استعلام Neon HTTP يُcommit مستقل؛ لو رمى recordUrgeEvent خطأ بعد إدراج الـop، الـop صار "مطبقاً" بينما أثره لم يُكتب؛ إعادة المحاولة تراه duplicate (233-236) → فقدان الحدث.
- دفعة متعددة: الحلقة تقف عند أول خطأ (catch العام 262-264)؛ ops قبلها طُبقت واُدّعي، والفاشلة اُدّعيت بلا أثر، واللاحقة لم تُعالج.
- لا يوجد outbox أو تعويض أو ترتيب (claim بعد success). الإصلاح: إما معاملة حقيقية (Neon WebSocket/Pool أو batch transaction) أو نمط outbox: إدراج الحدث+op معاً ثم معالجة، أو تأجيل إدراج applied_ops حتى نجاح الأثر مع مفتاح فريد وتسوية.

## C-05 — telemetry الموبايل: آخر كتابة تفوز بلا حماية ترتيب + تاريخ يحدده العميل P2
- events/route.ts:188-220 upsert كامل onConflictDoUpdate لكل الأعمدة بلا revision/updatedAt شرطي؛ دفعة قديمة/معاد إرسالها متأخرة قد ترجع الأرقام للخلف.
- tel.date يقبل أي YYYY-MM-DD من العميل (183-184) → الكتابة فوق telemetry أي يوم لنفس الجهاز (وإن كان مقيداً بشكل التاريخ فقط).

## C-06 — لا حماية من القوة الغاشمة/الإغراق على أي نقطة دخول P1
- بحث rateLimit|429|lockout|throttle في src: لا شيء فعلي (الوحيد attempts/maxAttempts في جدول friend_approval_requests غير مربوط بـroute).
- /api/auth/login: passcode غير فارغ فقط (login route 22-24)؛ لا حد أطوال/تعقيد للـPIN في verifyConfiguredPasscode (auth.ts:65-80)؛ لا عدّاد محاولات/قفل/تأخير.
- /api/auth/otp/start: عام؛ يكشف أن البريد غير مفعّل (34-39) → تعداد بريد المالك؛ بلا حد إرسال (اعتماد على Supabase).
- /api/auth/otp/verify: 6-12 رقم (30-38) بلا عدّاد محاولات في الكود (اعتماد على Supabase).
- /api/v1/mobile/pair: يقبل passcode بلا حد محاولات؛ كود الاقتران 8 أحرف من 32 أبجدية = 40 بت عشوائية (mobile-auth.ts:34-41) وTTL 10 دقائق واستخدام واحد شرطي (89-105) — جيد، لكن مسار الـpasscode مكشوف للتخمين.
- webhook التيليجرام محمي بالسر (fail-closed) لكن التحقق من update_id المكرر متروك للوكيل D2.

## C-07 — ازدواجية الهجرة: مصادقتان + قاعدتا بيانات + نظاما مزامنة P2 (معماري)
- مصادقة: legacy HMAC cookie + Supabase OTP؛ proxy يقبل legacy حتى في وضع supabase كـ"باب تعافي" (proxy.ts:67-72) وauth.isAuthenticatedRequest (auth.ts:131-140).
- بيانات: Neon/Drizzle هو النشط؛ Supabase staging موثق في docs/supabase-sync-foundation.md وغير مطبق على Neon؛ جداول Neon بلا RLS/تعدد مستأجرين.
- مزامنة: جسر Neon /api/v1/mobile/* (أجهزة + أحداث + telemetry) وبالتوازي /api/v1/sync/* عبر Supabase (sync_changes) — تداخل وظيفي.
- sync/push يفرض user_id من المصادقة (جيد) ويتحقق ملكية الجهاز لكنه يفحص فقط ops[0].deviceId (push/route.ts:31-45) بينما يقبل device_id مختلفاً لكل op في الصفوف (47-59) → عملية بجهاز آخر داخل نفس الدفعة لا تُفوَّض بشكل منفصل (أثر محدود لأن user_id ثابت).

## C-08 — سباقات read-modify-write على صفوف مفردة بلا نسخة/ذرية P2
- consequence_state: leisureBalanceMin, pendingKaffaraJson, pendingRuleChangesJson, friendDeliveryFailCount (schema 700-725)؛ نمط القراءة-التعديل-الكتابة عرضة لفقدان تحديثات متزامنة.
- xp_state: totalXp/level/streak (477-487)؛ app_settings إعدادات.
- لا يوجد عمود version أو استخدام sql`col + x` الذري أو معاملة. (يحتاج تأكيد نمط كل خدمة من الوكيلين D2/E.)

## C-09 — تعدد مصادر الستريك/XP P2
- xp_state.currentStreakDays/bestStreakDays/lastActiveDate (schema 477-487) مقابل src/lib/streak.ts مقابل computeStreakSummary في DashboardClient (حسب CLAUDE.md). خطر تضارب القيمة المعروضة مع المخزنة. XP ledger جيد (idempotency_key فريد schema 461-474) لكن تحديث xp_state المادي قد يكون غير ذري.

## C-10 — نظافة/بناء P3
- صورة JPG بحجم 77KB باسم عربي/مسافات/أقواس داخل src/app (غير خاصة بـNext فلا تنشئ route لكنها تلوث مجلد الـapp وتتبع البناء): src/app/لوجو ميزان الأخير بإذن الله (1).jpg. يُنقل إلى public أو يُحذف.
- 4 ملفات CSS مستوردة كلها في layout.tsx:3-5: globals.css (1668 سطر)، mizan.css (3530)، muhasaba.css (844)، soft-design.css (193) → تكرار/تعارض محتمل وأنماط ميتة وأولويات.
- ملفات عمل غير متتبعة: .qa-visual.mjs، tests/e2e/_visual.spec.ts، docs/ui-preview/، mizan-web-ui-screenshots.zip.

## C-11 — فجوة اختبارات منهجية P2
- vitest environment=node ويشمل src/**/*.test.ts فقط؛ الاختبارات تسخر DB والـroutes (mocks). لا اختبارات تكامل حقيقية ضد Postgres ولا اختبارات تزامن/سباقات/أعطال جزئية.
- الـ255 اختباراً خضراء لا تغطي: تيكين متزامنين، إعادة محاولة بعد فشل جزئي، عبور الفجر عبر الأنظمة، اتساق مفاتيح الأيام، مصفوفة التفويض الفعلية، تسليم التقرير بعد فشل الإرسال.
- Playwright smoke يعتمد على mocks حالة (حسب CLAUDE.md) → قد يخفي مشاكل التكامل.

## C-12 — نقاط قوة يجب الحفاظ عليها
- proxy.ts تسمية صحيحة في Next16 (middleware اتسمى proxy رسمياً؛ راجع node_modules/next/dist/docs/.../proxy.md:11).
- أسرار الكرون والتيليجرام fail-closed + مقارنة ثابتة الزمن (monitoring-engine.ts:288-318).
- توكن الموبايل 32 بايت عشوائي ومخزن SHA-256؛ كود الاقتران مخزن hash + TTL 10د + استخدام واحد شرطي.
- كوكيز الجلسة HttpOnly وSecure في الإنتاج وSameSite=Lax (login route 42-50)؛ passcode scrypt + timingSafeEqual (auth.ts:47-62).
- قيود فريدة/جزئية جيدة: جلسة مفتوحة واحدة (schema 173-176)، habit_logs(date,habit)، daily_reports.date، daily_muhasaba_reports.date، xp_ledger.idempotency_key، mobile_applied_ops.op_id، telemetry PK، branch_scores(report,branch)، friend_alert_events.short_id.
- البناء ناجح وكل /api ديناميكي (ƒ)؛ الصفحة الرئيسية shell ثابتة + جلب عميل (page.tsx رفيع وDashboardClient يجلب) → لا تسريب بيانات SSR لمستخدم آخر؛ خطر cacheComponents محدود لكن يحتاج تدقيق fetch/revalidation (الوكيل F).

## C-13 — حافة عدم اتساق مفتاح اليوم في بعض دوال deps المراقبة P2
- getContext يجبر dateKey على pendingShifted.dateKey بعد الفجر وقبل حجز التقرير (1110-1120) ويحدّث currentDateKey=dateKey (1122).
- لكن startExcusePrompt يعيد getEffectiveDateKey (1483) الذي يرجع مفتاح القاهرة العادي لأن النافذة الـpending ليست active (day-window.ts:90-98,100-106) → قد يكتب حالة العذر لصف يوم مختلف عن صف التيك. دوال أخرى تعيد الحساب: 1563,1697. تحتاج مطابقة شاملة لاستخدام dateKey الممرر مقابل إعادة الحساب.

## C-14 — جلسات تتجاوز منتصف الليل/الفجر P2
- study_sessions.date نص؛ الجلسات المفتوحة القديمة تُقصّ على 23:59:59 بتوقيت القاهرة (time.ts:173-194؛ monitoring-engine.ts:1041-1051,1164-1167). الجلسات الطويلة الليليّة قد تُقصّ/تُنسب ليوم غير اليوم الفجري، ودقائق المذاكرة قرب الفجر قد تتوزع خطأ بين يومين.

## C-15 — ملاحظة منهجية للخطة
- لا يوجد حالياً مصدر واحد موثوق لـ"مفتاح اليوم" ولا طبقة معاملات/وحدة عمل ولا outbox. أي خطة إصلاح يجب أن تؤسس: (1) LogicalDayService موحّد، (2) Unit-of-work/معاملات أو أنماط claim/outbox، (3) طبقة حماية معدل/محاولات، (4) اختبارات تكامل وتزامن ضد Postgres، (5) قرار حاسم بخصوص الهجرة المزدوجة (إكمال Supabase أو تثبيت Neon وإزالة التوازي).
