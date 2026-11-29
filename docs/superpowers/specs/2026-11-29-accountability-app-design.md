# Mizan (ميزان) — Personal Daily Accountability & Time-Blocking System Design

**Date:** 2026-11-29  
**Location:** `c:\Users\win10\Downloads\Productivity Station\مذاكرة\accountability-app`  
**Status:** Approved  
**Target Size:** Full Project

---

## 1. Intent & Why

The user is a Thanawiya Amma (ثانوية عامة) student living in **El Mahmoudia, Beheira, Egypt (المحمودية، البحيرة، مصر)**.  
Currently, they plan their day around 5 Time Blocks on Google Calendar and measure study time by running the Windows Clock Stopwatch and saving daily screenshots (`XP/` folder, ranging from `00:00:00` to `09:25:11`). Earlier, they built a local HTML/CSS/JS prayer-anchored checklist (`جدول مذاكرة` / مُعِين).

However, this setup breaks down in practice because:
1. A local-only stopwatch and static calendar cannot follow up when the user pauses, gets distracted, or delays starting a study block while away from the browser tab or switching between laptop and mobile.
2. Google Calendar Time Blocking is passive — nothing measures actual focused minutes against the planned blocks or holds the user accountable to a trusted friend.
3. Fixed clock schedules drift out of alignment with daily prayer times across the year in Egypt.

**Mizan** solves this by uniting a dynamic prayer-anchored 5-Block interactive calendar, a cloud-synced cumulative XP stopwatch, private daily worship/habit tracking, and strict 24/7 Telegram follow-up + friend reporting in one simple Arabic RTL cloud web app.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Dynamic Prayer-Anchored 5-Block Schedule:** Automatically recalculate wake-up time (`Fajr - wakeOffset`, default 20 min), bedtime (`tomorrowWake - 7.5h`), and the 5 daily blocks around El Mahmoudia prayer times (`Fajr`, `Dhuhr`, `Asr`, `Maghrib`, `Isha`) with zero overlap on prayers.
- **Calendar-First Visual Workspace (Layout C):** Desktop layout gives ~75% width to an interactive Day/Week hour-grid calendar (Google Calendar-style simulation) and ~25% to a sticky sidebar for the live XP stopwatch and quick daily habits. Mobile layout pins a compact stopwatch header above responsive tabs.
- **Cloud Cumulative XP Stopwatch:** A single daily cumulative stopwatch (`00:00:00`, Play / Pause / Lap, subject tagging, Document Picture-in-Picture mini floating mode, Fullscreen focus mode) persisted in Postgres so elapsed time stays live and identical across laptop and phone. Every Play-to-Pause segment automatically renders on the calendar timeline as "Actual Study".
- **Strict 24/7 Telegram Monitoring & Friend Reporting:**
  - Inside active study windows (Block 1, Block 3, and explicitly scheduled Block 2 solo study), a 10-minute delay or 10-minute pause triggers a Telegram ping (+ Web Push if subscribed) with quick inline reply buttons.
  - Leaving a ping unanswered for 15 minutes logs an uneditable neglect flag and triggers an **immediate Telegram alert to the trusted friend during Block 1** (the highest-priority block).
  - Before sleep (`sleepTime - 15m`, or fixed time override), the app automatically sends a structured Arabic Nightly Report to the friend's Telegram chat and locks that day's study records.
- **Lessons & Excuse Flexibility:** Support recurring weekly and one-off offline lessons ("دروس") on the calendar that suppress monitoring alerts during lesson windows and remain separate from solo XP hours, plus an explicit "Rest / Excuse Day" toggle requiring a written reason.
- **Private Daily Habits & Worship Tracker:** Dedicated checklist view + quick sidebar summary for the 5 prayers (with on-time & mosque flags), Qiyam/Witr, Morning/Evening/Sleep Adhkar, Quran pages tracker (minimum 1 page/day), the exact preserved Dua text, light sports/phone reduction, and Top 3 Tasks for Tomorrow — customizable in Settings.

### Non-Goals
- Multi-user SaaS, public sign-ups, or social leaderboards (strictly a single-user personal app).
- Real Google Calendar OAuth two-way sync (intentionally replaced by a rich built-in visual calendar simulation to avoid OAuth verification/7-day token expiry friction).
- Microphone/audio surveillance or webcam proctoring (replaced by honest self-reporting + strict server-side timing follow-ups).
- Forced rigid Pomodoro intervals that interrupt deep study flow.

### Anti-Goals (Failure Modes to Prevent)
- **Never infringe on Block 4 (Family & Rest):** Block 4 (`الأسرة والترفيه والراحة`) is strictly protected; no study reminders or slacking alerts may ever fire during Block 4 or Block 5.
- **Never leak private spiritual habits:** Prayers, Qiyam, Adhkar, Quran pages, and Dua must NEVER be included in the trusted friend's Telegram report (preserving Ikhlas / sincerity).
- **Never allow silent falsification or post-report tampering:** Neglect logs cannot be deleted, toggling an Excuse Day requires a written reason and still sends the Nightly Report, and once a day's Nightly Report is sent (or a calendar day passes), study sessions/XP for that day are permanently locked.
- **Never fire false alarms during morning Fajr/Quran worship, scheduled lessons, or prayer buffers:** Block 1 strict study monitoring respects a configurable morning worship window after Fajr before deep study starts, and exiting a strict study window cancels pending pings cleanly.

---

## 3. Global Constraints

- **Target Workspace Folder:** `c:\Users\win10\Downloads\Productivity Station\مذاكرة\accountability-app` (ASCII folder name to avoid Windows/Node tooling path issues).
- **Timezone:** `Africa/Cairo` across all server cron evaluations, date rollovers, calendar rendering, and report timestamps (handles Egyptian DST transitions automatically).
- **Reference Location & Prayer Method:**
  - Location: El Mahmoudia, Beheira, Egypt (`lat: 31.1839`, `lng: 30.5242`).
  - Default Method: Egyptian General Authority of Survey (`method: 5` on Aladhan API), configurable in Settings with per-prayer minute offsets (`Fajr`, `Sunrise`, `Dhuhr`, `Asr`, `Maghrib`, `Isha`) and a global offset.
- **Language & Typography:** Arabic RTL (`lang="ar" dir="rtl"`), `Cairo` / `Tajawal` Google Fonts, tabular numerals (`tabular-nums`) for timers. Default Dark theme with Light mode toggle.
- **Pre-seeded Subjects:** `كيمياء`, `فيزياء`, `أحياء`, `لغة عربية`, `لغة إنجليزية` (editable in Settings).
- **Exact Preserved Dua Text (verbatim):**
  > «اللهم بارك لي في وقتي، وأعنّي على ذكرك وشكرك وحسن عبادتك، ووفّقني لما تحب وترضى، وانفعني بما علّمتني وعلّمني ما ينفعني، وارزقني الإخلاص والقبول، واجعل علمي نافعًا وعملي صالحًا»
- **Cost & Runtime Constraint:** $0/month cloud deployment compatible with Vercel Hobby (Node.js runtime, no Edge runtime) + Neon Serverless Postgres + Telegram Bot Webhook + external 5-minute cron trigger (`cron-job.org` or Upstash QStash).

---

## 4. Approaches Considered & Selected

1. **Selected — Next.js (App Router + TypeScript + Tailwind) on Vercel + Neon Postgres (Drizzle ORM) + Telegram Webhook + 5-min External Cron Trigger:**
   - Single unified TypeScript codebase, zero cold-sleep on web UI, instant Telegram inline-button responses via `/api/telegram/webhook`, and free Neon serverless Postgres.
   - Uses an external free 5-minute HTTP cron (`cron-job.org` or Upstash QStash) calling `/api/cron/monitor` (protected by `CRON_SECRET`) because Vercel Hobby plan's built-in cron supports once-per-day frequency only.
2. **Rejected — Unified Node.js/Fastify + React SPA on Persistent VPS/Railway:**
   - Avoids external cron triggers via in-process `node-cron`, but free PaaS tiers (like Render) sleep after 15 min of inactivity (breaking 10-min checks) and always-on hosts require paid plans (~$5/mo) or card billing.
3. **Rejected — Next.js Frontend + Supabase (`pg_cron` + Edge Functions):**
   - Splits backend logic across Node.js/Next.js and Deno Edge Functions, complicating local testing and shared TypeScript types.

---

## 5. Architecture & Decided Behavior

### 5.1 Dynamic Prayer & 5-Block Schedule Engine
Each day's prayer times are resolved for `Africa/Cairo`:
- **Primary source:** Aladhan API (`https://api.aladhan.com/v1/timings/{DD-MM-YYYY}?latitude=31.1839&longitude=30.5242&method=5`) cached in `prayer_days`.
- **Fallback (Builder Call):** Local pure-JS `adhan` npm library calculation using the same coordinates and `CalculationMethod.Egyptian()` if Aladhan is unreachable, ensuring schedules never fail offline or on API timeout.
- User offsets (`globalOffset` + per-prayer `offsets`) are added after base calculation.

**Daily 5-Block Calculation Rules (Winter & Spring/Summer Season-Safe):**
- `wakeOffsetMin`: configurable `15–20` min (default `20` min).
- `wakeTime` = `today.Fajr - wakeOffsetMin` (e.g., Fajr `5:05` -> Wake `4:45`).
- `targetSleepTime` = `tomorrow.Fajr - wakeOffsetMin - 450` (7.5 hours before tomorrow's wake time; e.g., `4:45 AM - 7h30m = 9:15 PM`).
- **Prayer Buffers:** A 15-minute non-overlapping prayer zone starts at each prayer (`Fajr`, `Dhuhr`, `Asr`, `Maghrib`, `Isha`).
- **Evening Boundary Invariant (Protecting Sleep + Block 4 Rest across Seasons):**
  - `actualSleepStart = max(targetSleepTime, today.Isha + 20m)` — sleep always occurs after `Isha + 20m` wind-down.
  - `Block 4` (Protected Family & Rest) always ends at `actualSleepStart - 15m` (prep/screens-off buffer) and requires **at least 60 minutes** of protected rest (`minBlock4Duration = 60m`, ideal ~`150m` in winter).
  - Therefore, `block4Start` = `min(normalBlock4Start, actualSleepStart - 15m - 60m)`, where `normalBlock4Start` = `max(today.Isha + 30m, actualSleepStart - 165m)` on winter/autumn days (giving `6:30 PM – 9:00 PM` when `Isha = 6:19 PM` and `sleep = 9:15 PM`, while letting Block 3 include Isha + evening review).
  - **Spring/Summer behavior (March–July):** When early Fajr + late Isha compresses the evening (e.g., `Isha = 8:32 PM`, `tomorrow.Fajr = 3:08 AM`), `actualSleepStart` clamps to `Isha + 20m` (~8:52 PM), `Block 4` shifts earlier to preserve at least 60 minutes of protected rest (ending right after `Isha`, so `Isha` prayer falls cleanly inside `Block 4` on summer nights), and `block3End` = `min(block4Start - 5m, ...)`. Whenever `tomorrowWake - actualSleepStart < 450m`, the UI shows a prominent banner recommending a 30–40 min nap in `Block 2` to make up sleep debt.
- **The 5 Blocks:**
  1. **Block 1 (`block_1`) — الاستيقاظ والعبادة والمذاكرة العميقة** *(Priority: Critical)*:
     - Window: `wakeTime` to `Dhuhr - 15m`.
     - `morningWorshipGraceMin` (default `50` min after `wakeTime`, configurable) reserves time for Wudu, Qiyam/Witr, Fajr, Morning Adhkar, Quran wird, and Dua before strict study-start monitoring activates.
  2. **Block 2 (`block_2`) — الظهر والغداء والقيلولة والمراجعة** *(Priority: Normal / Flexible)*:
     - Window: `Dhuhr` to `Asr - 15m`.
     - Lunch, optional 30–40 min nap, light review. Strict monitoring runs ONLY inside explicit user-created `study_plan` calendar sub-blocks here.
  3. **Block 3 (`block_3`) — العصر والمذاكرة والمساء** *(Priority: High)*:
     - Window: `Asr` to `block3End` (`block4Start - 5m`).
     - Monitoring automatically pauses for 15-minute prayer buffers at `Maghrib` and `Isha` (when `Isha` falls inside Block 3). Evening review + writing Top 3 tasks for tomorrow happens at the end of Block 3.
  4. **Block 4 (`block_4`) — الأسرة والترفيه والراحة** *(Protected Rest, >= 60m)*:
     - Window: `block4Start` to `actualSleepStart - 15m`.
     - Visually warm/amber Protected Rest. Monitoring is **never** active here; starting the stopwatch during Block 4 shows a gentle reminder that Block 4 is reserved for family/rest.
  5. **Block 5 (`block_5`) — النوم والاستشفاء**:
     - Window: `actualSleepStart` to `tomorrowWakeTime` (target 7.5 hours, with 15-min screens-off wind-down right before `actualSleepStart`).

### 5.2 Calendar-First UI & Interactive Simulation (Layout C)
- **Desktop Layout:**
  - **Top Status Strip:** Hijri + Gregorian date, El Mahmoudia 5 prayer pills with active highlight + live countdown to next prayer, Daily Solo XP progress bar (`04:47 / 06:00`), Bedtime target pill, Day Excuse button (`يوم عذر/راحة`).
  - **Main Area (~75% width):** Interactive Calendar with `يوم (Day)` and `أسبوع (Week)` switchers:
    - Hour grid (`4:00 AM` to `11:00 PM`, scrollable to 24h) showing the 5 dynamic Blocks as structured bands, prayer marker lines, planned **Study Sub-Blocks** (subject color-coded), **Lessons** (`دروس` — purple badges, one-off or recurring weekly days), and **Actual Study Sessions** (green segments synced from the stopwatch).
    - Click any time slot or `+ إضافة` button to create/edit/delete a Study Sub-Block or Lesson, or click a planned block to start the stopwatch tagged to that subject.
  - **Sticky Sidebar (~25% width):**
    - **Live XP Stopwatch Card:** Tabular `HH:MM:SS`, subject selector, `▶ ابدأ / ⏸ إيقاف`, `🚩 لفة (Lap)` to split sessions/switch subjects seamlessly, `◰ نافذة عائمة` (Document Picture-in-Picture API on supported desktop browsers with floating mini-bar fallback), `↗ ملء الشاشة` (minimal distraction-free focus view modeled on Windows Clock screenshots).
    - **Compact Habits & Top 3 Tasks Widget:** Shows today's completion summary (`صلوات 3/5`, `أذكار 2/3`, `قرآن 3 ص`) with 1-click toggles and tabs/links to the full **Daily Habits & Top 3 Tasks View**, **Weekly Analytics**, **Report Preview**, and **Settings**.
- **Mobile Layout:** Compact sticky stopwatch card at top + bottom tabs (`📅 الكالندر`, `⏱️ التركيز`, `✅ العادات`, `📊 التقارير`).
- **Theme:** Dark mode default with Light mode toggle (`🌙 / ☀️`).

### 5.3 Cloud XP Stopwatch & Report-Time Locking
- **Active State:** Stored in Postgres (`study_sessions` where `ended_at IS NULL`). At most one open session exists at any moment (enforced via DB partial unique index `WHERE ended_at IS NULL`).
- **Cross-Device Sync:** Loading the app on any device fetches `{ activeSession, todayClosedSeconds }` from the server and ticks smoothly client-side via `Date.now() - activeSession.startedAt`, re-syncing on visibility change and every 30s.
- **Laps (`🚩 لفة`):** Atomically closes the open `study_sessions` row at `now` and opens a new row at `now` (optionally switching `subject_id`), maintaining uninterrupted daily XP.
- **Runaway Stopwatch Guard:** If an open session exceeds `180 minutes` continuously without pause/lap/heartbeat, the 5-min cron sends a Telegram check-in (`"الستوبوتش شغال بقاله 3 ساعات متواصلة — لسه بتذاكر ولا نسيته مفتوح؟"`) with `[✅ لسه بذاكر]` and `[⏸ وقفه دلوقتي]`.
- **Manual Adjustments & Strict Post-Report Lock:**
  - *Before* today's Nightly Report is sent: user may trim an accidental runaway session or add missed offline solo study *only* with a non-empty `manual_reason`; all manual adjustments appear explicitly in the Nightly Report (`⚠️ تعديل يدوي`).
  - *Once the Nightly Report for `date` is sent* (`daily_reports` row exists), or for any past date (`date < today` in `Africa/Cairo`), all `study_sessions` writes (play/pause/lap/manual edits) for that date are **permanently locked** (UI disabled + API returns `403 Forbidden`).
  - If the stopwatch happens to still be running at `report_time`, the Nightly Report job automatically closes the open session at `now`, marks it `"⏸ تم إيقاف العداد تلقائياً عند موعد التقرير الليلي"`, notifies the user on Telegram, and includes those finalized seconds in the locked Nightly Report.
- **Solo XP vs Lessons:** `lesson` blocks pause monitoring and show on the calendar, but **do not** count toward Solo Study XP (`daily_xp_target_min`, default `360` min = 6 hours).

### 5.4 Daily Habits & Top 3 Tasks (Private)
- **Pre-seeded Habits:**
  1. الصلوات الخمس: `الفجر`, `الظهر`, `العصر`, `المغرب`, `العشاء` (`completed` + `in_mosque` toggle).
  2. `قيام الليل / صلاة الوتر` (checkbox).
  3. `أذكار الصباح` (checkbox, target 10–15 min, reminder badge after Fajr).
  4. `ورد القرآن اليومي` (checkbox + `count_value` pages stepper, minimum 1 page/day).
  5. `دعاء البركة والتوفيق والنفع` (checkbox + full verbatim Arabic Dua card always accessible).
  6. `أذكار المساء` (checkbox, target 10–15 min, after Asr or Maghrib).
  7. `أذكار النوم` (checkbox, in Block 4).
  8. `الرياضة الخفيفة` (checkbox).
  9. `تقليل الهاتف / تجنب Brain Rot` (checkbox).
- **Custom Habits:** Customizable in Settings (add/edit/archive/reorder).
- **Daily Top 3 Tasks for Tomorrow:** Entered in evening review (Block 3/4) for `tomorrow`, surfaced in tomorrow's Block 1 card.
- **Strict Privacy:** Zero `habit_logs` or `daily_top_tasks` details ever appear in the friend's Telegram report.

### 5.5 Strict 24/7 Monitoring, Excuse Days & Telegram Bot Workflow
- **Telegram Pairing:** Settings generates one-time `/start <pair_code>` links for both User and Trusted Friend so Chat IDs bind automatically without manual ID lookups.
- **5-Minute Cron Monitor (`/api/cron/monitor`):**
  1. Resolves `now` and `today` in `Africa/Cairo`; ensures today's `prayer_days` row exists.
  2. Checks `awaiting_excuse_reason` deadline: if the user tapped `🤒 يوم عذر / تعبان` on Telegram more than `10 minutes` ago without replying with a text reason, clears `awaiting_excuse_reason` and allows normal monitoring/escalation to continue (cannot silently silence alarms).
  3. Checks `is_excused` on `prayer_days`: if `true`, skips study pings (note: Nightly Report STILL sends!).
  4. Checks if stopwatch is running -> if running `>= 180m` without heartbeat/lap, sends runaway check-in ping; otherwise clears any pending idle ping.
  5. **Strict Window Evaluation & Boundary Cleanup (Builder Call):**
     - Active strict windows: `Block 1` (`[wakeTime + morningGrace .. Dhuhr - 15m]`), `Block 3` (`[Asr + 15m .. block3End]` excluding 15m `Maghrib`/`Isha` buffers), and explicit `study_plan` blocks inside `Block 2`, excluding overlapping `lesson` blocks (`suppresses_monitoring = true`) and active `break_until > now`.
     - If `now` is **outside** all active strict windows (e.g., entered prayer buffer, scheduled lesson, or Block 4 Protected Rest) and an unresolved `ping_sent_at` exists: **cancel/expire the pending ping silently** without inserting `neglect_logs` or firing alerts during non-study time.
  6. **10-Minute Trigger:** Inside an active strict window with `idleMinutes >= 10` (measured from window start, last session stop, or last break/lesson end) and no active ping or `cooldown_until > now`:
     - Sends Telegram ping (+ Web Push if subscribed) with inline buttons:
       - `▶ بدأت أذاكر الآن` (starts stopwatch immediately)
       - `☕ استراحة 15 دقيقة` (sets `break_until = now + 15m`)
       - `📚 في درس الآن (60د)` (creates a 60m `lesson` suppression block)
       - `🤒 يوم عذر / تعبان` (sets `awaiting_excuse_reason = true`, asks user to reply with the written reason within 10 minutes!)
  7. **15-Minute Escalation:** If `active_ping` remains unresolved at `now - ping_sent_at >= 15m`:
     - Inserts immutable `neglect_logs` row (`date`, `block_code`, `detected_at`, `minutes_missed`, `reason: 'تجاهل متابعة 15 دقيقة'`).
     - If `ping_block_code === 'block_1'`: sends **immediate Telegram alert to Friend**.
     - Sets `cooldown_until = now + 30m` and clears the active ping.
  8. **Excuse Day Rules:**
     - Web toggle requires a non-empty written `excuse_reason`.
     - Telegram button requires replying with a text reason within 10 minutes.
     - Excused days **still send the Nightly Report** to the friend displaying `"اليوم: يوم عذر"` + `excuse_reason` + solo XP achieved + any neglect logs recorded before the excuse was activated.
     - (Builder call: user may turn `is_excused` back off on the web UI later the same day, which resumes monitoring from `now` forward while retaining prior logs.)
  9. **Nightly Report Trigger (Builder Call for Schedule Mode):**
     - `report_mode` in `app_settings`: `'before_sleep'` (default: `actualSleepStart - 15m`, which is `21:00` when sleep is `21:15`) or `'fixed'` (`report_fixed_time`, e.g., `'21:00'`).
     - Once `now >= resolvedReportTime` and no `daily_reports` row exists for `today`: auto-pauses any open stopwatch session (noting it in the report), aggregates Solo XP vs target, Block 1–3 adherence, sleep/wake schedule, immutable `neglect_logs`, manual XP adjustments, and `is_excused` + `excuse_reason` if excused -> sends formatted Arabic report to Friend on Telegram and saves `daily_reports` row idempotently (locking the day!).

### 5.6 Single-User Authentication
- Login page (`/login`) verifies personal Passcode/PIN using Node `crypto.scryptSync` + `timingSafeEqual` against `APP_PASSCODE_HASH`.
- Issues an `HttpOnly`, `Secure` (production), `SameSite=Lax` HMAC-SHA256 signed session cookie valid for 30 days.
- Next.js `proxy.ts` / route guards protect all app & API routes except `/login`, `/api/auth/**`, `/api/telegram/webhook` (`X-Telegram-Bot-Api-Secret-Token`), and `/api/cron/monitor` (`Authorization: Bearer ${CRON_SECRET}`).

---

## 6. Database Schema (Neon Postgres + Drizzle ORM)

- `app_settings`: `id` (1), `city_name`, `lat`, `lng`, `prayer_method`, `global_offset_min`, `prayer_offsets_json`, `wake_offset_min` (20), `sleep_target_min` (450), `morning_grace_min` (50), `daily_xp_target_min` (360), `report_mode` (`'before_sleep' | 'fixed'`), `report_fixed_time` (`'21:00'`), `theme` (`'dark'`), `user_telegram_chat_id`, `friend_telegram_chat_id`, `pair_token_user`, `pair_token_friend`.
- `prayer_days`: `date` (`YYYY-MM-DD` PK), `fajr_min`, `sunrise_min`, `dhuhr_min`, `asr_min`, `maghrib_min`, `isha_min`, `wake_min`, `sleep_min`, `blocks_json`, `is_excused`, `excuse_reason`, `excused_at`, `updated_at`.
- `subjects`: `id`, `name`, `color`, `sort_order`, `is_archived`.
- `calendar_blocks`: `id`, `date` (nullable for recurring), `recurrence_days` (int array `0..6`), `title`, `kind` (`study_plan` | `lesson` | `other`), `subject_id`, `start_min`, `end_min`, `suppresses_monitoring`, `notes`, `created_at`.
- `study_sessions`: `id`, `date`, `subject_id`, `block_code`, `started_at`, `ended_at`, `source` (`stopwatch` | `manual`), `manual_reason`, `notes`, `last_heartbeat_at`. *(Partial unique index ensuring max 1 open row `WHERE ended_at IS NULL`.)*
- `habits`: `id`, `key` (unique), `title`, `category` (`prayer` | `worship` | `wellness` | `custom`), `target_label`, `tracks_count`, `tracks_mosque`, `is_active`, `sort_order`.
- `habit_logs`: `id`, `date`, `habit_id`, `completed`, `count_value`, `in_mosque`, `completed_at` (unique on `(date, habit_id)`).
- `daily_top_tasks`: `id`, `for_date`, `position` (1..3), `title`, `completed`.
- `monitoring_state`: `date` PK, `ping_sent_at`, `ping_block_code`, `ping_telegram_msg_id`, `awaiting_excuse_reason` (boolean), `excuse_prompt_sent_at`, `cooldown_until`, `break_until`, `last_runaway_ping_at`.
- `neglect_logs`: `id`, `date`, `block_code`, `detected_at`, `minutes_missed`, `reason`, `friend_alerted`. *(Append-only — no update/delete API endpoints.)*
- `daily_reports`: `id`, `date` (unique), `sent_at`, `payload_json`, `telegram_message_id`.
- `push_subscriptions`: `id`, `endpoint` (unique), `p256dh`, `auth`, `created_at`.

---

## 7. What's Left to the Builder

- Exact Next.js project scaffolding inside `مذاكرة/accountability-app`, Drizzle schema & migrations, and unit/integration test setup (Vitest for schedule math, seasonal clamping, stopwatch aggregation, post-report locking, and monitoring state machine).
- Web Push VAPID notification wiring alongside Telegram notifications.
- Exact UI component hierarchy, CSS/Tailwind styling for the Arabic RTL Calendar-First dashboard, Document Picture-in-Picture mini window, and responsive breakpoints.
- Deployment instructions (`vercel` + Neon DB setup + Telegram BotFather webhook registration + `cron-job.org` 5-minute trigger configuration).

### Calls Made by Designer (for your review)
- **Folder Name:** `accountability-app` (ASCII) inside `مذاكرة` to prevent Windows/Next.js Unicode path bugs.
- **Prayer Fallback:** Included pure-JS `adhan` npm calculation fallback alongside Aladhan API so schedule generation never goes down.
- **Block 1 Morning Grace:** Added configurable `morning_grace_min` (default 50 min after wake-up) so Wudu, Qiyam, Fajr, Adhkar, and Quran are never flagged as delayed studying.
- **Pending Ping at Window Boundary:** When leaving a strict study window (into a prayer buffer, scheduled lesson, or Block 4 Rest), any pending unresolved ping cancels silently so alerts never fire during non-study windows.
- **Nightly Report Schedule Mode:** Default dynamically tracks `sleepTime - 15m` (`before_sleep` mode, which equals `21:00` in winter), with a fixed-time override option in Settings; if a stopwatch session is still open at report time, the report closes it cleanly and notes it.
- **Runaway Stopwatch & Cooldown:** Added a 3-hour continuous check-in ping to catch forgotten timers, and a 30-min cooldown after a 15-min escalation so the 5-min cron doesn't spam duplicate neglect logs.
- **Re-toggling Excuse Day & Telegram Pairing:** Turning Excuse Day back off on web re-enables monitoring from `now` forward while preserving prior logs; Telegram linking uses `/start <code>` tokens instead of manual numeric Chat IDs.
