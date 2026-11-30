# Mizan v2.0 Implementation Plan

1. **Task 1 — Server Query Caching (`ensureSeeded` & `ensurePrayerDay` + `stopwatch-service` validation)**
   - RED: Unit tests verifying `ensureSeeded` executes once per DB instance (and retries if rejected), `ensurePrayerDay` reuses TTL cache and invalidates on settings/excuse mutations, and `startStopwatch` rejects non-matching-date `calendarBlockId`.
   - GREEN: Implement `WeakMap` caches in `src/db/seed.ts` and `src/lib/prayer-day-service.ts`, wire invalidation into `src/app/api/settings/route.ts` and `src/lib/habits-service.ts`, and harden `resolveCalendarBlockIdForSession` + `schedule.ts` edge clamp.

2. **Task 2 — Calendar Overlap Layout & Unified Live Timing (`calendar-sync.ts`)**
   - RED: Unit tests for `computeIntervalOverlapLayout` (non-overlapping, partial overlap, 3-way transitive overlap) and `computeLiveStopwatchSnapshot` (exact skew-adjusted seconds + closed vs active reconciliation).
   - GREEN: Implement pure helpers in `src/lib/calendar-sync.ts`.

3. **Task 3 — Report Extra-Block Accounting & Canvas Truncation (`report-builder.ts`, `report-image.ts`)**
   - RED: Unit tests for `extraMinutes` when sessions occur in `block_4`/`block_5` and long subject name clamping.
   - GREEN: Update `report-builder.ts`, `report-image.ts`, and `ReportShareCard.tsx`.

4. **Task 4 — Frontend 0ms Optimistic UI, Ticker Isolation & Direct Sync (`DashboardClient.tsx`, `TopStatusBar.tsx`, `HabitsView.tsx`, `StopwatchSidebar.tsx`)**
   - Implement optimistic state transitions + rollback in `DashboardClient.tsx`, debounced Quran numeric input in `HabitsView.tsx`, isolated `<NextPrayerCountdown>` + memoized date formatting in `TopStatusBar.tsx`, and smart 15s idle / 1s active tick.

5. **Task 5 — Notion-Grade 24h Calendar & Ergonomic `BlockModal` (`CalendarCanvas.tsx`, `BlockModal.tsx`)**
   - Full `00:00..24:00` timeline, `React.memo` static layers, side-by-side overlap columns for both tracks, 30-min click slot precision, session inspection popover, quick duration presets and `24:00` fix in `BlockModal.tsx`.

6. **Task 6 — Full Verification Suite & Production Deploy**
   - Expand E2E checks in `tests/e2e/smoke.spec.ts` (including 500ms-throttled API responsiveness / overlap checks), run `npm test`, `tsc --noEmit`, `lint`, `build`, `playwright test`, merge to `main`, deploy to Vercel, and verify live production endpoints.
