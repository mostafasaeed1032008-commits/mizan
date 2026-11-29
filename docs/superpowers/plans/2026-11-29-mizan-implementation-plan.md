# Mizan (ميزان) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Mizan**, a single-user Arabic RTL cloud accountability and dynamic prayer-anchored time-blocking web app in `c:\Users\win10\Downloads\Productivity Station\مذاكرة\accountability-app`.

**Architecture:** Unified Next.js App Router (TypeScript + Tailwind CSS, Node.js runtime) backed by Neon Serverless Postgres (`@neondatabase/serverless` + Drizzle ORM). Daily 5-Block schedules recalculate around El Mahmoudia prayer times (Aladhan API with `adhan` library fallback), a single cloud-synced cumulative XP stopwatch feeds an interactive Calendar-First (Layout C) timeline, and a 5-minute external cron + Telegram webhook enforces strict 10-min/15-min study monitoring and sends private-habit-free nightly friend reports before locking the day.

**Tech Stack:** Next.js 16+ (App Router, `proxy.ts`, Node.js runtime), TypeScript, Tailwind CSS, Drizzle ORM + `@neondatabase/serverless`, `adhan`, `web-push`, Vitest, Playwright.

**Spec:** [2026-11-29-accountability-app-design.md](file:///c:/Users/win10/Downloads/Productivity%20Station/مذاكرة/accountability-app/docs/superpowers/specs/2026-11-29-accountability-app-design.md)

## Global Constraints

- Target workspace folder: `c:\Users\win10\Downloads\Productivity Station\مذاكرة\accountability-app` (ASCII folder name).
- Timezone: `Africa/Cairo` across all server cron evaluations, date rollovers, calendar rendering, and report timestamps.
- Reference Location & Prayer Method: El Mahmoudia, Beheira, Egypt (`lat: 31.1839`, `lng: 30.5242`), default Aladhan `method: 5` (Egyptian General Authority of Survey) with selectable method + global/per-prayer offsets.
- Language & Typography: Arabic RTL (`lang="ar" dir="rtl"`), `Cairo` / `Tajawal` Google Fonts, tabular numerals (`tabular-nums`) for timers; Dark mode default with Light mode toggle.
- Pre-seeded Subjects: `كيمياء`, `فيزياء`, `أحياء`, `لغة عربية`, `لغة إنجليزية`.
- Exact Preserved Dua Text (verbatim): `«اللهم بارك لي في وقتي، وأعنّي على ذكرك وشكرك وحسن عبادتك، ووفّقني لما تحب وترضى، وانفعني بما علّمتني وعلّمني ما ينفعني، وارزقني الإخلاص والقبول، واجعل علمي نافعًا وعملي صالحًا»`
- Cost & Runtime Constraint: Vercel Hobby compatible (Node.js runtime, no Edge runtime) + Neon Postgres + Telegram Bot Webhook + external 5-min cron (`CRON_SECRET`).
- Strict Privacy & Immutability: Private worship habits (`habit_logs`) and `daily_top_tasks` details never appear in the friend's report; `neglect_logs` is append-only; reported/past days lock all `study_sessions` writes.

## Review Focus

1. **Egypt DST / Midnight Rollover (`Africa/Cairo`)**: Server running in UTC must compute `YYYY-MM-DD` and minutes-since-midnight in `Africa/Cairo` across DST nights and 00:05 vs 23:55 without off-by-one-day drift (tested in Task 2).
2. **Summer Solstice Early Fajr + Late Isha Collision (`Fajr 03:08`, `Isha 20:32`)**: Clamping bedtime to `max(targetSleepTime, Isha + 20m)` while preserving `Block 4 >= 60m` must shrink `Block 3` cleanly with positive durations and recommend a Block 2 nap (tested in Task 3).
3. **Aladhan API Failure / Suffix Parsing (`"05:05 (EEST)"`)**: Malformed/suffixed time strings or network failures must cleanly strip annotations and fall back to local `adhan` Egyptian calculation without throwing (tested in Task 3).
4. **Concurrent Stopwatch Start/Lap & Post-Report Locking**: Rapid Play/Lap clicks or late requests after `daily_reports` creation must never leave two open sessions (`ended_at IS NULL`) or mutate a locked day (tested in Task 5).
5. **Unauthenticated Cron/Webhook & Silent Telegram Excuse Bypass**: Missing `CRON_SECRET` / Telegram secret header must reject with `401`, and tapping `🤒 يوم عذر / تعبان` without sending a written reason within 10 minutes must expire `awaiting_excuse_reason` and allow escalation (tested in Task 7).

---

## File Structure Map

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `drizzle.config.ts`, `.env.example`, `.gitignore` — project tooling & configuration.
- `src/db/schema.ts` — all 12 Drizzle Postgres tables, enums, relations, and partial unique index on open `study_sessions`.
- `src/db/index.ts` — lazy-initialized `getDb()` using `@neondatabase/serverless` + `drizzle-orm/neon-http` (build-safe).
- `src/db/seed.ts` — idempotent defaults seeding (settings, 5 subjects, 13 habits including 5 prayers & preserved Dua).
- `src/lib/time.ts` — `Africa/Cairo` date key, minute math, formatting, interval arithmetic.
- `src/lib/auth.ts` — Passcode hashing (`scryptSync`/`timingSafeEqual`), HMAC-SHA256 cookie signing/verification, request session guard.
- `src/proxy.ts` — Next.js 16 route protection delegating public paths (`/login`, `/api/auth/**`, `/api/telegram/webhook`, `/api/cron/monitor`).
- `src/lib/prayer-times.ts` — Aladhan client + `adhan` fallback + offset application.
- `src/lib/schedule.ts` — 5-Block seasonal calculator (`Block 1..5`), prayer buffers, strict study window builder.
- `src/lib/prayer-day-service.ts` — DB-cached daily prayer + blocks resolver (`ensurePrayerDay`).
- `src/lib/calendar-service.ts` — Day/Week merged timeline queries & CRUD for `calendar_blocks` (one-off + recurring).
- `src/lib/stopwatch-service.ts` — Cloud stopwatch state (`start`, `pause`, `lap`, `manual`, `heartbeat`, `lockAndCloseAtReportTime`) + post-report lock guard.
- `src/lib/habits-service.ts` — Daily habits toggle/page counter, custom habits CRUD, Top 3 tasks for tomorrow, excuse day toggle.
- `src/lib/telegram.ts` — Telegram Bot `sendMessage`, inline keyboard builders, `answerCallbackQuery`.
- `src/lib/push.ts` — VAPID Web Push dispatcher (`web-push`).
- `src/lib/report-builder.ts` — Arabic Nightly Friend Report formatter (strictly omitting private worship habits).
- `src/lib/monitoring-engine.ts` — 5-min state machine (`10m` ping, `15m` escalation + Block 1 friend alert, `30m` cooldown, `180m` runaway check, boundary cancellation, `10m` excuse-reason expiry, nightly report trigger).
- `src/app/api/**/route.ts` — Authenticated REST endpoints + webhook + cron endpoints.
- `src/app/layout.tsx`, `src/app/globals.css`, `src/app/login/page.tsx`, `src/app/page.tsx` — Arabic RTL shell, Dark/Light theme, Auth screen, Dashboard entrypoint.
- `src/components/*.tsx` — `DashboardClient`, `TopStatusBar`, `CalendarCanvas`, `BlockModal`, `StopwatchSidebar`, `FocusOverlay`, `HabitsView`, `ReportsAndSettingsView`.
- `public/sw.js` — Service worker for Web Push notifications.

---

### Task 1: Project Scaffolding, Git Init & Database Schema

**Files:**
- Create: `accountability-app/package.json`
- Create: `accountability-app/tsconfig.json`
- Create: `accountability-app/vitest.config.ts`
- Create: `accountability-app/drizzle.config.ts`
- Create: `accountability-app/.env.example`
- Create: `accountability-app/src/db/schema.ts`
- Create: `accountability-app/src/db/index.ts`
- Create: `accountability-app/src/db/seed.ts`
- Test: `accountability-app/src/db/__tests__/schema.test.ts`

**Interfaces:**
- Produces: `getDb(): NeonHttpDatabase<typeof schema>`, `ensureSeeded(db): Promise<void>`, Drizzle table exports (`appSettings`, `prayerDays`, `subjects`, `calendarBlocks`, `studySessions`, `habits`, `habitLogs`, `dailyTopTasks`, `monitoringState`, `neglectLogs`, `dailyReports`, `pushSubscriptions`).

- [ ] **Step 1: Scaffold Next.js project and initialize Git inside `accountability-app`**
  Run `npx create-next-app@latest accountability-app --typescript --tailwind --eslint --app --src-dir --import-alias "@/*" --no-turbopack` inside `c:\Users\win10\Downloads\Productivity Station\مذاكرة`, then install dependencies (`npm install drizzle-orm @neondatabase/serverless adhan lucide-react web-push` and `npm install -D drizzle-kit vitest @vitejs/plugin-react @types/web-push @playwright/test`), remove `create-next-app` sample clutter if any, and run `git init`.

- [ ] **Step 2: Write the failing schema & seed contract test**

```ts
// src/db/__tests__/schema.test.ts
import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../schema';
import { PRESERVED_DUA_TEXT, PRESEEDED_HABITS, PRESEEDED_SUBJECTS } from '../seed';

describe('database schema and defaults', () => {
  it('defines all 12 required tables and open-session partial unique index', () => {
    const tables = [
      schema.appSettings, schema.prayerDays, schema.subjects, schema.calendarBlocks,
      schema.studySessions, schema.habits, schema.habitLogs, schema.dailyTopTasks,
      schema.monitoringState, schema.neglectLogs, schema.dailyReports, schema.pushSubscriptions,
    ];
    expect(tables).toHaveLength(12);
    const sessionCfg = getTableConfig(schema.studySessions);
    expect(sessionCfg.indexes.some((idx) => idx.config.unique && idx.config.where !== undefined)).toBe(true);
  });

  it('seeds El Mahmoudia subjects, prayers, and verbatim Dua text', () => {
    expect(PRESEEDED_SUBJECTS.map((s) => s.name)).toEqual([
      'كيمياء', 'فيزياء', 'أحياء', 'لغة عربية', 'لغة إنجليزية',
    ]);
    expect(PRESERVED_DUA_TEXT).toBe(
      '«اللهم بارك لي في وقتي، وأعنّي على ذكرك وشكرك وحسن عبادتك، ووفّقني لما تحب وترضى، وانفعني بما علّمتني وعلّمني ما ينفعني، وارزقني الإخلاص والقبول، واجعل علمي نافعًا وعملي صالحًا»'
    );
    expect(PRESEEDED_HABITS.filter((h) => h.category === 'prayer')).toHaveLength(5);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**
  Run: `npx vitest run src/db/__tests__/schema.test.ts`
  Expected: FAIL with missing `../schema` and `../seed` modules.

- [ ] **Step 4: Implement `vitest.config.ts`, `drizzle.config.ts`, `.env.example`, `src/db/schema.ts`, `src/db/index.ts`, and `src/db/seed.ts`**
  - Define all 12 tables matching Spec Section 6, including a global partial unique index `uniqueIndex('study_sessions_single_open_idx').on(sql`(1)`).where(sql`${table.endedAt} IS NULL`)` so at most one open stopwatch session can ever exist across the table.
  - Implement lazy `getDb()` in `src/db/index.ts` without evaluating `process.env.DATABASE_URL` at module import time.
  - Export `PRESERVED_DUA_TEXT`, `PRESEEDED_SUBJECTS`, `PRESEEDED_HABITS`, and idempotent `ensureSeeded(db)` inserting row `id = 1` of `app_settings` (`المحمودية، البحيرة، مصر`, `31.1839`, `30.5242`, method `5`).

- [ ] **Step 5: Run test to verify it passes and commit**
  Run: `npx vitest run src/db/__tests__/schema.test.ts` -> Expected: PASS.
  Commit: `git add . && git commit -m "chore: scaffold Next.js app and define Drizzle schema + seed defaults"`

---

### Task 2: `Africa/Cairo` Time Utilities & Single-User Passcode Auth

**Files:**
- Create: `accountability-app/src/lib/time.ts`
- Create: `accountability-app/src/lib/auth.ts`
- Create: `accountability-app/src/proxy.ts`
- Create: `accountability-app/src/app/api/auth/login/route.ts`
- Create: `accountability-app/src/app/api/auth/logout/route.ts`
- Test: `accountability-app/src/lib/__tests__/time.test.ts`
- Test: `accountability-app/src/lib/__tests__/auth.test.ts`

**Interfaces:**
- Produces (`time.ts`): `CAIRO_TZ = 'Africa/Cairo'`, `getCairoDateKey(date?: Date): string`, `getCairoMinutes(date?: Date): number`, `addDaysToDateKey(dateKey: string, deltaDays: number): string`, `parseHHMM(hhmm: string): number`, `formatMinutesToHHMM(min: number): string`, `cairoDateTimeToUtc(dateKey: string, minutes: number): Date`.
- Produces (`auth.ts`): `hashPasscode(passcode: string): string`, `verifyPasscode(passcode: string, storedHash: string): boolean`, `signSessionToken(expiresAtMs: number, secret: string): string`, `verifySessionToken(token: string, secret: string, nowMs?: number): boolean`, `isAuthenticatedRequest(cookieStore?): Promise<boolean>`.

- [ ] **Step 1: Write the failing time & auth tests (including Review Focus #1)**

```ts
// src/lib/__tests__/time.test.ts
import { describe, expect, it } from 'vitest';
import { addDaysToDateKey, cairoDateTimeToUtc, getCairoDateKey, getCairoMinutes } from '../time';

describe('Africa/Cairo time helpers', () => {
  it('resolves Cairo date across midnight UTC boundary (Review Focus #1)', () => {
    const utc2230 = new Date('2026-11-29T22:30:00Z'); // 00:30 next day in Cairo (+02:00)
    expect(getCairoDateKey(utc2230)).toBe('2026-11-30');
    expect(getCairoMinutes(utc2230)).toBe(30);
  });

  it('handles DST date (July +03:00) vs standard date (Nov +02:00) consistently', () => {
    const summerMorning = cairoDateTimeToUtc('2026-07-01', 3 * 60 + 8);
    expect(getCairoDateKey(summerMorning)).toBe('2026-07-01');
    expect(getCairoMinutes(summerMorning)).toBe(188);
    expect(addDaysToDateKey('2026-07-01', 1)).toBe('2026-07-02');
  });
});
```

```ts
// src/lib/__tests__/auth.test.ts
import { describe, expect, it } from 'vitest';
import { hashPasscode, signSessionToken, verifyPasscode, verifySessionToken } from '../auth';

describe('single-user passcode auth', () => {
  it('hashes and verifies passcodes with timing-safe comparison', () => {
    const hash = hashPasscode('2027-study');
    expect(verifyPasscode('2027-study', hash)).toBe(true);
    expect(verifyPasscode('wrong', hash)).toBe(false);
  });

  it('signs and validates 30-day HMAC session tokens and rejects expired ones', () => {
    const secret = 'test-secret-32-chars-minimum-1234';
    const token = signSessionToken(2_000_000, secret);
    expect(verifySessionToken(token, secret, 1_500_000)).toBe(true);
    expect(verifySessionToken(token, secret, 2_500_000)).toBe(false);
    expect(verifySessionToken(token + 'x', secret, 1_500_000)).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run src/lib/__tests__/time.test.ts src/lib/__tests__/auth.test.ts` -> Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/time.ts`, `src/lib/auth.ts`, `src/proxy.ts`, and `/api/auth/*`**
  - Verify Next.js `proxy.ts` signature against `node_modules/next/dist/docs/` before writing `src/proxy.ts`.
  - Use `Intl.DateTimeFormat` with `timeZone: 'Africa/Cairo'` in `time.ts`; handle iterative offset adjustment in `cairoDateTimeToUtc` so DST transitions resolve accurately.
  - In `auth.ts`, read `APP_PASSCODE_HASH` or fallback `APP_PASSCODE` + `AUTH_SECRET` from env. Exempt `/login`, `/api/auth/**`, `/api/telegram/webhook`, `/api/cron/monitor`, and static assets in `src/proxy.ts`.

- [ ] **Step 4: Run tests to verify they pass and commit**
  Run: `npx vitest run src/lib/__tests__/time.test.ts src/lib/__tests__/auth.test.ts` -> Expected: PASS.
  Commit: `git add src/lib src/proxy.ts src/app/api/auth && git commit -m "feat: add Africa/Cairo time utils and single-user session auth"`

---

### Task 3: Prayer Times Resolver (Aladhan + `adhan` Fallback) & 5-Block Schedule Engine

**Files:**
- Create: `accountability-app/src/lib/prayer-times.ts`
- Create: `accountability-app/src/lib/schedule.ts`
- Create: `accountability-app/src/lib/prayer-day-service.ts`
- Create: `accountability-app/src/app/api/schedule/day/route.ts`
- Test: `accountability-app/src/lib/__tests__/prayer-times.test.ts`
- Test: `accountability-app/src/lib/__tests__/schedule.test.ts`

**Interfaces:**
- Consumes: `time.ts` helpers, `getDb()`.
- Produces (`prayer-times.ts`): `PrayerMinutes { fajr: number; sunrise: number; dhuhr: number; asr: number; maghrib: number; isha: number }`, `parseAladhanTime(raw: string): number`, `resolveDailyPrayerTimes(dateKey: string, cfg: PrayerConfig, fetchImpl?: typeof fetch): Promise<PrayerMinutes>`.
- Produces (`schedule.ts`): `BlockCode = 'block_1' | 'block_2' | 'block_3' | 'block_4' | 'block_5'`, `DailyBlock { code: BlockCode; title: string; startMin: number; endMin: number; priority: 'critical' | 'normal' | 'high' | 'rest' | 'sleep'; accountability: 'strict' | 'subblock_only' | 'none' }`, `ScheduleResult { wakeMin: number; sleepMin: number; overnightSleepMin: number; needsNapWarning: boolean; blocks: DailyBlock[]; prayerBuffers: Array<{ name: string; startMin: number; endMin: number }> }`, `computeFiveBlocks(today: PrayerMinutes, tomorrowFajrMin: number, cfg: ScheduleConfig): ScheduleResult`, `computeActiveStrictWindows(schedule: ScheduleResult, studySubBlocks: Interval[], lessons: Interval[], cfg: { morningGraceMin: number }): Array<{ blockCode: BlockCode; startMin: number; endMin: number }>`.

- [ ] **Step 1: Write failing tests for prayer parsing/fallback and winter/summer 5-block calculation (Review Focus #2 & #3)**

```ts
// src/lib/__tests__/prayer-times.test.ts
import { describe, expect, it } from 'vitest';
import { parseAladhanTime, resolveDailyPrayerTimes } from '../prayer-times';

describe('prayer times resolver', () => {
  it('strips timezone suffixes like (EEST) and parses HH:MM (Review Focus #3)', () => {
    expect(parseAladhanTime('05:05 (EEST)')).toBe(305);
    expect(parseAladhanTime('18:19')).toBe(1099);
  });

  it('falls back to adhan Egyptian calculation when Aladhan fails', async () => {
    const failingFetch = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
    const res = await resolveDailyPrayerTimes('2026-11-29', {
      lat: 31.1839, lng: 30.5242, method: 5, globalOffsetMin: 2,
      offsets: { Fajr: -1, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
    }, failingFetch);
    expect(res.fajr).toBeGreaterThan(240);
    expect(res.isha).toBeGreaterThan(res.maghrib);
  });
});
```

```ts
// src/lib/__tests__/schedule.test.ts
import { describe, expect, it } from 'vitest';
import { computeActiveStrictWindows, computeFiveBlocks } from '../schedule';

describe('5-block dynamic schedule engine', () => {
  it('matches winter baseline (~4:45 wake, ~9:15 sleep, 2.5h Block 4)', () => {
    const res = computeFiveBlocks(
      { fajr: 305, sunrise: 390, dhuhr: 710, asr: 880, maghrib: 1018, isha: 1099 },
      305,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    expect(res.wakeMin).toBe(285); // 4:45
    expect(res.sleepMin).toBe(1275); // 21:15
    expect(res.needsNapWarning).toBe(false);
    const b4 = res.blocks.find((b) => b.code === 'block_4')!;
    expect(b4.endMin - b4.startMin).toBeGreaterThanOrEqual(140);
  });

  it('protects Block 4 >= 60m and sleeps after Isha + 20m in Egyptian summer (Review Focus #2)', () => {
    const res = computeFiveBlocks(
      { fajr: 188, sunrise: 295, dhuhr: 720, asr: 935, maghrib: 1140, isha: 1232 },
      188,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    expect(res.sleepMin).toBe(1252); // max(target, Isha+20) = 20:52
    expect(res.needsNapWarning).toBe(true);
    const b3 = res.blocks.find((b) => b.code === 'block_3')!;
    const b4 = res.blocks.find((b) => b.code === 'block_4')!;
    expect(b3.endMin).toBeGreaterThan(b3.startMin);
    expect(b4.endMin - b4.startMin).toBeGreaterThanOrEqual(60);
    expect(b4.startMin).toBeGreaterThan(b3.endMin);
  });

  it('excludes morning grace, prayer buffers, and lessons from strict windows', () => {
    const sched = computeFiveBlocks(
      { fajr: 305, sunrise: 390, dhuhr: 710, asr: 880, maghrib: 1018, isha: 1099 },
      305,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    const windows = computeActiveStrictWindows(
      sched,
      [{ startMin: 780, endMin: 810 }], // Block 2 review sub-block
      [{ startMin: 900, endMin: 960 }], // 15:00-16:00 lesson
      { morningGraceMin: 50 }
    );
    expect(windows[0].startMin).toBe(335); // 285 + 50
    expect(windows.some((w) => w.startMin <= 930 && w.endMin >= 930)).toBe(false); // lesson excluded
    expect(windows.some((w) => w.startMin === 780 && w.endMin === 810)).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run src/lib/__tests__/prayer-times.test.ts src/lib/__tests__/schedule.test.ts` -> Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/prayer-times.ts`, `src/lib/schedule.ts`, `src/lib/prayer-day-service.ts`, and `GET /api/schedule/day`**
  - Implement exact winter/summer evening clamping from Spec Section 5.1.
  - Ensure `ensurePrayerDay(dateKey)` reads/caches both `today` and `tomorrow` Fajr in `prayer_days`, returning the full `ScheduleResult` plus `isExcused`, `excuseReason`.

- [ ] **Step 4: Run tests to verify they pass and commit**
  Run: `npx vitest run src/lib/__tests__/prayer-times.test.ts src/lib/__tests__/schedule.test.ts` -> Expected: PASS.
  Commit: `git add src/lib src/app/api/schedule && git commit -m "feat: implement Aladhan+adhan prayer resolver and seasonal 5-block schedule engine"`

---

### Task 4: Calendar Blocks (Plans & Recurring Lessons) + Settings & Subjects APIs

**Files:**
- Create: `accountability-app/src/lib/calendar-service.ts`
- Create: `accountability-app/src/app/api/calendar/route.ts`
- Create: `accountability-app/src/app/api/calendar/[id]/route.ts`
- Create: `accountability-app/src/app/api/settings/route.ts`
- Create: `accountability-app/src/app/api/subjects/route.ts`
- Test: `accountability-app/src/lib/__tests__/calendar-service.test.ts`

**Interfaces:**
- Consumes: `ensurePrayerDay`, `getDb()`, `time.ts`.
- Produces (`calendar-service.ts`): `expandRecurringBlocksForDate(blocks: CalendarBlockRow[], dateKey: string): CalendarBlockRow[]`, `getCalendarRangePayload(startDate: string, endDate: string)`, `createCalendarBlock(input)`, `updateCalendarBlock(id, input)`, `deleteCalendarBlock(id)`.

- [ ] **Step 1: Write failing tests for recurring lesson expansion and day/week calendar merging**

```ts
// src/lib/__tests__/calendar-service.test.ts
import { describe, expect, it } from 'vitest';
import { expandRecurringBlocksForDate } from '../calendar-service';

describe('calendar recurring block expansion', () => {
  it('matches recurring weekly lessons by Cairo day-of-week and suppresses monitoring', () => {
    const recurringLesson = {
      id: '1', date: null, recurrenceDays: [0, 3], // Sun & Wed
      title: 'درس فيزياء', kind: 'lesson' as const, subjectId: 'phys',
      startMin: 900, endMin: 1020, suppressesMonitoring: true, notes: null,
    };
    expect(expandRecurringBlocksForDate([recurringLesson], '2026-11-29')).toHaveLength(1); // Sunday
    expect(expandRecurringBlocksForDate([recurringLesson], '2026-11-30')).toHaveLength(0); // Monday
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/lib/__tests__/calendar-service.test.ts` -> Expected: FAIL.

- [ ] **Step 3: Implement `calendar-service.ts` and `/api/calendar`, `/api/calendar/[id]`, `/api/settings`, `/api/subjects`**
  - Validate `startMin < endMin` (`0..1440`), automatically set `suppressesMonitoring = true` when `kind === 'lesson'`, invalidate/recompute cached `prayer_days` blocks when schedule-related settings (`city_name`, `lat`, `lng`, `prayer_method`, offsets, `wake_offset_min`, `sleep_target_min`) change.

- [ ] **Step 4: Run test to verify it passes and commit**
  Run: `npx vitest run src/lib/__tests__/calendar-service.test.ts` -> Expected: PASS.
  Commit: `git add src/lib/calendar-service.ts src/app/api && git commit -m "feat: add calendar blocks CRUD, recurring lessons, settings, and subjects APIs"`

---

### Task 5: Cloud Cumulative XP Stopwatch & Post-Report Locking

**Files:**
- Create: `accountability-app/src/lib/stopwatch-service.ts`
- Create: `accountability-app/src/app/api/stopwatch/route.ts`
- Create: `accountability-app/src/app/api/stopwatch/start/route.ts`
- Create: `accountability-app/src/app/api/stopwatch/pause/route.ts`
- Create: `accountability-app/src/app/api/stopwatch/lap/route.ts`
- Create: `accountability-app/src/app/api/stopwatch/manual/route.ts`
- Create: `accountability-app/src/app/api/stopwatch/heartbeat/route.ts`
- Test: `accountability-app/src/lib/__tests__/stopwatch.test.ts`

**Interfaces:**
- Consumes: `getDb()`, `time.ts`, `ensurePrayerDay`.
- Produces (`stopwatch-service.ts`): `DayLockedError`, `ValidationError`, `getStopwatchSnapshot(dateKey?: string)`, `startStopwatch(input: { subjectId?: string | null; notes?: string }, now?: Date)`, `pauseStopwatch(now?: Date)`, `lapStopwatch(input: { subjectId?: string | null; notes?: string }, now?: Date)`, `addManualAdjustment(input: { dateKey: string; subjectId?: string | null; startMin: number; endMin: number; reason: string })`, `heartbeatStopwatch(now?: Date)`, `lockAndCloseAtReportTime(dateKey: string, now?: Date)`.

- [ ] **Step 1: Write failing tests for cumulative XP aggregation, laps, manual reason enforcement, and post-report locking (Review Focus #4)**

```ts
// src/lib/__tests__/stopwatch.test.ts
import { describe, expect, it } from 'vitest';
import { assertDayMutable, computeTodayXpSeconds, validateManualAdjustment } from '../stopwatch-service';

describe('stopwatch integrity & post-report lock', () => {
  it('sums closed sessions plus live open elapsed seconds excluding lessons', () => {
    const now = new Date('2026-11-29T10:00:00Z');
    const total = computeTodayXpSeconds([
      { startedAt: new Date('2026-11-29T06:00:00Z'), endedAt: new Date('2026-11-29T08:00:00Z') },
      { startedAt: new Date('2026-11-29T09:30:00Z'), endedAt: null },
    ], now);
    expect(total).toBe(2 * 3600 + 1800);
  });

  it('rejects edits after Nightly Report sent or on past dates (Review Focus #4)', () => {
    expect(() => assertDayMutable('2026-11-28', '2026-11-29', false)).toThrow(/locked/i);
    expect(() => assertDayMutable('2026-11-29', '2026-11-29', true)).toThrow(/locked/i);
    expect(() => assertDayMutable('2026-11-29', '2026-11-29', false)).not.toThrow();
  });

  it('requires non-empty manual reason and valid start/end bounds', () => {
    expect(() => validateManualAdjustment({ startMin: 300, endMin: 360, reason: '   ' })).toThrow();
    expect(() => validateManualAdjustment({ startMin: 360, endMin: 300, reason: 'نسيت التشغيل' })).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/lib/__tests__/stopwatch.test.ts` -> Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/stopwatch-service.ts` and `/api/stopwatch/*` routes**
  - Handle DB unique constraint violation (`23505` on partial unique index) idempotently when two concurrent `startStopwatch` calls race.
  - Return HTTP `403` when `DayLockedError` is thrown.
  - Compute `blockCode` automatically from `ensurePrayerDay` at `startedAt`.

- [ ] **Step 4: Run test to verify it passes and commit**
  Run: `npx vitest run src/lib/__tests__/stopwatch.test.ts` -> Expected: PASS.
  Commit: `git add src/lib/stopwatch-service.ts src/app/api/stopwatch && git commit -m "feat: implement cloud XP stopwatch, laps, manual adjustments, and post-report lock"`

---

### Task 6: Private Daily Habits, Quran Pages, Preserved Dua, Top 3 Tasks & Excuse Toggle

**Files:**
- Create: `accountability-app/src/lib/habits-service.ts`
- Create: `accountability-app/src/app/api/habits/route.ts`
- Create: `accountability-app/src/app/api/habits/log/route.ts`
- Create: `accountability-app/src/app/api/habits/custom/route.ts`
- Create: `accountability-app/src/app/api/habits/[id]/route.ts`
- Create: `accountability-app/src/app/api/tasks/top3/route.ts`
- Create: `accountability-app/src/app/api/tasks/top3/[id]/route.ts`
- Create: `accountability-app/src/app/api/day/excuse/route.ts`
- Test: `accountability-app/src/lib/__tests__/habits-service.test.ts`

**Interfaces:**
- Consumes: `getDb()`, `ensureSeeded()`, `ensurePrayerDay`.
- Produces (`habits-service.ts`): `getDailyHabitsAndTasks(dateKey: string)`, `toggleHabitLog(input: { dateKey: string; habitId: string; completed: boolean; countValue?: number; inMosque?: boolean })`, `upsertTopTasks(forDate: string, titles: string[])`, `setDayExcuse(input: { dateKey: string; isExcused: boolean; reason?: string })`.

- [ ] **Step 1: Write failing tests for excuse-reason validation, Quran page count normalization, and Top 3 limit**

```ts
// src/lib/__tests__/habits-service.test.ts
import { describe, expect, it } from 'vitest';
import { normalizeQuranCount, normalizeTopThreeTitles, validateExcuseInput } from '../habits-service';

describe('habits, top 3 tasks, and excuse validation', () => {
  it('requires non-empty excuse reason when enabling excuse day', () => {
    expect(() => validateExcuseInput(true, '  ')).toThrow(/reason/i);
    expect(validateExcuseInput(true, 'تعب شديد وحرارة')).toBe('تعب شديد وحرارة');
    expect(validateExcuseInput(false, '')).toBeNull();
  });

  it('normalizes Quran pages >= 0 and caps Top 3 tasks cleanly', () => {
    expect(normalizeQuranCount(-3, true)).toBe(1);
    expect(normalizeQuranCount(4, true)).toBe(4);
    expect(normalizeTopThreeTitles(['  أحياء ب2 ', '', 'كيمياء', 'فيزياء', 'إنجليزي'])).toEqual([
      'أحياء ب2', 'كيمياء', 'فيزياء',
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/lib/__tests__/habits-service.test.ts` -> Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/habits-service.ts` and `/api/habits/*`, `/api/tasks/top3/*`, `/api/day/excuse`**
  - Note: Habits remain editable even on the evening of Block 4/5 so prayer/sleep Adhkar checkboxes aren't blocked by the Study XP report lock! Only `study_sessions` locks after the Nightly Report.

- [ ] **Step 4: Run test to verify it passes and commit**
  Run: `npx vitest run src/lib/__tests__/habits-service.test.ts` -> Expected: PASS.
  Commit: `git add src/lib/habits-service.ts src/app/api/habits src/app/api/tasks src/app/api/day && git commit -m "feat: add private daily habits, top 3 tomorrow tasks, and excuse day validation"`

---

### Task 7: Strict 24/7 Telegram Monitoring Engine, Friend Nightly Report & Web Push

**Files:**
- Create: `accountability-app/src/lib/telegram.ts`
- Create: `accountability-app/src/lib/push.ts`
- Create: `accountability-app/src/lib/report-builder.ts`
- Create: `accountability-app/src/lib/monitoring-engine.ts`
- Create: `accountability-app/src/app/api/cron/monitor/route.ts`
- Create: `accountability-app/src/app/api/telegram/webhook/route.ts`
- Create: `accountability-app/src/app/api/reports/preview/route.ts`
- Create: `accountability-app/src/app/api/push/subscribe/route.ts`
- Test: `accountability-app/src/lib/__tests__/report-builder.test.ts`
- Test: `accountability-app/src/lib/__tests__/monitoring.test.ts`

**Interfaces:**
- Consumes: `time.ts`, `schedule.ts`, `stopwatch-service.ts`, `habits-service.ts`, `getDb()`.
- Produces: `buildNightlyReportText(data): string`, `MonitoringDeps` interface + `createTestMonitoringDeps(overrides): { deps: MonitoringDeps; spies: ... }`, `evaluateMonitoringTick(now: Date, deps: MonitoringDeps): Promise<MonitorTickOutcome>`, `handleTelegramUpdate(update: TelegramUpdate, deps: MonitoringDeps): Promise<void>`, `verifyCronAuthorization(header: string | null, secret: string): boolean`, `verifyTelegramSecret(header: string | null, secret: string): boolean`.

- [ ] **Step 1: Write failing tests for friend report privacy and the full monitoring state machine (Review Focus #5)**

```ts
// src/lib/__tests__/report-builder.test.ts
import { describe, expect, it } from 'vitest';
import { buildNightlyReportText } from '../report-builder';

describe('nightly friend report builder', () => {
  it('formats study XP, blocks, neglect logs, manual edits, and excludes all worship habits', () => {
    const text = buildNightlyReportText({
      dateKey: '2026-11-29',
      soloXpSeconds: 18000,
      targetMinutes: 360,
      wakeLabel: '04:45',
      sleepLabel: '21:15',
      isExcused: false,
      excuseReason: null,
      autoPausedAtReport: false,
      blockMinutes: { block_1: 180, block_2: 30, block_3: 90 },
      neglectLogs: [{ timeLabel: '07:25', blockCode: 'block_1', minutesMissed: 15, reason: 'تجاهل متابعة 15 دقيقة' }],
      manualAdjustments: [{ minutes: 20, reason: 'نسيت تشغيل العداد بعد الراحة' }],
    });
    expect(text).toContain('05:00');
    expect(text).toContain('07:25');
    expect(text).toContain('نسيت تشغيل العداد بعد الراحة');
    expect(text).not.toMatch(/الفجر|أذكار|قرآن|الوتر|المسجد|دعاء/);
  });
});
```

```ts
// src/lib/__tests__/monitoring.test.ts
import { describe, expect, it } from 'vitest';
import {
  createTestMonitoringDeps, evaluateMonitoringTick,
  verifyCronAuthorization, verifyTelegramSecret,
} from '../monitoring-engine';

describe('monitoring state machine & endpoint guards', () => {
  it('rejects missing CRON_SECRET and invalid Telegram webhook secret (Review Focus #5)', () => {
    expect(verifyCronAuthorization(null, 'secret-123')).toBe(false);
    expect(verifyCronAuthorization('Bearer secret-123', 'secret-123')).toBe(true);
    expect(verifyTelegramSecret('bad', 'tg-sec')).toBe(false);
    expect(verifyTelegramSecret('tg-sec', 'tg-sec')).toBe(true);
  });

  it('pings at 10m idle in Block 1 and escalates + alerts friend at 15m unanswered', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      lastActivityAt: new Date('2026-11-29T03:48:00Z'), // 05:48 Cairo, 12m idle at 06:00 Cairo
      pingSentAt: null,
    });
    const res1 = await evaluateMonitoringTick(new Date('2026-11-29T04:00:00Z'), deps);
    expect(res1.action).toBe('ping_sent');
    expect(spies.sendUser).toHaveBeenCalledTimes(1);
    expect(spies.sendFriend).not.toHaveBeenCalled();

    const escalated = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      pingSentAt: new Date('2026-11-29T04:00:00Z'),
      pingBlockCode: 'block_1',
    });
    const res2 = await evaluateMonitoringTick(new Date('2026-11-29T04:16:00Z'), escalated.deps);
    expect(res2.action).toBe('escalated');
    expect(escalated.spies.insertNeglect).toHaveBeenCalledWith(expect.objectContaining({ blockCode: 'block_1', friendAlerted: true }));
    expect(escalated.spies.sendFriend).toHaveBeenCalledTimes(1);
  });

  it('cancels pending ping on boundary exit and expires unanswered excuse prompt after 10m (Review Focus #5)', async () => {
    const boundary = createTestMonitoringDeps({
      strictWindow: null, // now inside prayer buffer / Block 4
      pingSentAt: new Date('2026-11-29T09:30:00Z'),
      pingBlockCode: 'block_1',
    });
    const bRes = await evaluateMonitoringTick(new Date('2026-11-29T09:46:00Z'), boundary.deps);
    expect(bRes.action).toBe('ping_cancelled_boundary');
    expect(boundary.spies.clearPendingPing).toHaveBeenCalledTimes(1);
    expect(boundary.spies.insertNeglect).not.toHaveBeenCalled();
    expect(boundary.spies.sendFriend).not.toHaveBeenCalled();

    const expiredExcuse = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      awaitingExcuseReason: true,
      excusePromptSentAt: new Date('2026-11-29T04:00:00Z'),
      pingSentAt: new Date('2026-11-29T03:55:00Z'),
      pingBlockCode: 'block_1',
    });
    const eRes = await evaluateMonitoringTick(new Date('2026-11-29T04:12:00Z'), expiredExcuse.deps);
    expect(expiredExcuse.spies.clearExpiredExcusePrompt).toHaveBeenCalledTimes(1);
    expect(eRes.action).toBe('escalated');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run src/lib/__tests__/report-builder.test.ts src/lib/__tests__/monitoring.test.ts` -> Expected: FAIL.

- [ ] **Step 3: Implement `telegram.ts`, `push.ts`, `report-builder.ts`, `monitoring-engine.ts`, and API routes**
  - Implement all 9 steps of Section 5.5 in `monitoring-engine.ts` using dependency injection so tests run fast in-memory without live Neon/Telegram calls.
  - In `/api/telegram/webhook`: handle `/start <pair_token>` pairing, inline callback data (`start_study`, `break_15`, `lesson_60`, `excuse_prompt`, `runaway_ok`, `runaway_stop`), and text replies when `awaiting_excuse_reason === true` (saving `is_excused = true`, `excuse_reason = text`, clearing prompt, replying with confirmation).

- [ ] **Step 4: Run tests to verify they pass and commit**
  Run: `npx vitest run src/lib/__tests__/report-builder.test.ts src/lib/__tests__/monitoring.test.ts` -> Expected: PASS.
  Commit: `git add src/lib src/app/api && git commit -m "feat: add strict Telegram monitoring engine, webhook handler, Web Push, and nightly friend report"`

---

### Task 8: Calendar-First Arabic RTL UI (Layout C), PiP/Focus Stopwatch, Habits, Reports & E2E Verification

**Files:**
- Create: `accountability-app/public/sw.js`
- Create: `accountability-app/src/app/layout.tsx`
- Create: `accountability-app/src/app/globals.css`
- Create: `accountability-app/src/app/login/page.tsx`
- Create: `accountability-app/src/app/page.tsx`
- Create: `accountability-app/src/components/DashboardClient.tsx`
- Create: `accountability-app/src/components/TopStatusBar.tsx`
- Create: `accountability-app/src/components/CalendarCanvas.tsx`
- Create: `accountability-app/src/components/BlockModal.tsx`
- Create: `accountability-app/src/components/StopwatchSidebar.tsx`
- Create: `accountability-app/src/components/FocusOverlay.tsx`
- Create: `accountability-app/src/components/HabitsView.tsx`
- Create: `accountability-app/src/components/ReportsAndSettingsView.tsx`
- Test: `accountability-app/tests/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: All REST endpoints (`/api/calendar`, `/api/stopwatch/*`, `/api/habits/*`, `/api/tasks/top3/*`, `/api/day/excuse`, `/api/reports/preview`, `/api/settings`, `/api/subjects`, `/api/push/subscribe`).

- [ ] **Step 1: Write Playwright E2E smoke test covering login, El Mahmoudia prayer schedule, stopwatch, and habits**
  Write `tests/e2e/smoke.spec.ts` asserting Arabic RTL `dir="rtl"`, login flow, Calendar-First layout (`يوم` / `أسبوع` toggle), Live Stopwatch Start -> Lap -> Pause updating XP, and Habits view showing preserved Dua verbatim + Quran pages stepper.

- [ ] **Step 2: Build Arabic RTL shell, Login page, and Layout C Dashboard components**
  - `layout.tsx`: `<html lang="ar" dir="rtl">` with `Cairo` & `Tajawal`, dark theme default + light toggle.
  - `TopStatusBar.tsx`: El Mahmoudia 5 prayer pills + countdown, Daily Solo XP progress, Bedtime target, summer nap banner when `needsNapWarning`, Day Excuse modal requiring written reason.
  - `CalendarCanvas.tsx` (~75% desktop): Day/Week hour-grid rendering the 5 dynamic Blocks (Block 1 highlighted critical, Block 4 amber Protected Rest), prayer lines, `study_plan` & recurring `lesson` blocks, and green actual `study_sessions` segments.
  - `StopwatchSidebar.tsx` (~25% desktop, compact sticky bar on mobile): tabular `HH:MM:SS`, subject selector, Play/Pause/Lap, Document Picture-in-Picture (`window.documentPictureInPicture`) with floating mini-bar fallback, Fullscreen `FocusOverlay.tsx`, Manual Adjustment modal (requiring reason, disabled when day locked), and compact Habits preview.
  - `HabitsView.tsx`: 5 prayers (+ mosque flag), Qiyam/Witr, Adhkar, Quran pages stepper, verbatim Dua card, sports/phone, Top 3 Tomorrow Tasks, custom habit creator.
  - `ReportsAndSettingsView.tsx`: Weekly XP chart, live Nightly Report preview (showing zero worship data), immutable `neglect_logs` table, El Mahmoudia/custom city & offsets, Telegram `/start` pairing tokens, Web Push enable button, subjects/habits editor.

- [ ] **Step 3: Run full Vitest suite, type-check, and production build**
  Run: `npx vitest run && npm exec tsc -- --noEmit && npm run build`
  Expected: All unit tests pass, zero TypeScript errors, clean `next build`.

- [ ] **Step 4: Run Playwright smoke check (with local/test DB or dev server) and verify `README.md` deployment checklist**
  Document `.env.example` and concise deployment steps in `README.md` (Vercel + Neon + BotFather `/setWebhook` + `cron-job.org` 5-min trigger), verify Playwright passes, and commit: `git add . && git commit -m "feat: build Mizan Calendar-First Arabic RTL UI, PiP/Focus stopwatch, habits, and reports"`

---

## Self-Review Check (Completed)
- **Spec Coverage:** Every section of the approved design doc (Sections 1–7, including El Mahmoudia coordinates, Summer clamping, Block 1 morning grace, Excuse written-reason rule, Post-report locking, Private worship exclusion, Layout C desktop/mobile, PiP/Focus stopwatch, Telegram pairing & webhook) maps directly to Tasks 1–8.
- **Step Scan:** Every task defines exact file paths, interface boundaries, concrete tests, and verification commands without `"TBD"` gaps or full-file transcript dumps.
- **Type Consistency:** `BlockCode`, `PrayerMinutes`, `ScheduleResult`, `getDb()`, and endpoint paths match consistently across Tasks 1–8.
- **Review Focus Coverage:** All 5 high-risk failure modes are explicitly pinned to tests in Tasks 2, 3, 5, and 7.
