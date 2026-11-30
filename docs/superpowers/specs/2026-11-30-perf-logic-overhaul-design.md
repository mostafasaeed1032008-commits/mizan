# Mizan v2.0 — Performance, Logic Integrity & Notion-Grade UX Design

**Date:** 2026-11-30  
**Benchmarks:** Notion Calendar & Amie (24h timeline, overlap layout, clean visual hierarchy, quick-create ergonomics), Toggl Track (instant timer-block sync, single source of truth for elapsed time), Linear (0ms Optimistic UI with safe rollback).

## Goals & Architectural Changes

### 1. Server-Side Latency Elimination
- **Process-level `ensureSeeded(db)` cache (`WeakMap<Database, Promise<void>>`)**: Prevents running 3 sequential `INSERT ... ON CONFLICT DO NOTHING` roundtrips on every HTTP request (and 24+ redundant queries in Week view). Isolates test mock DB instances automatically via `WeakMap` and clears on failure.
- **`ensurePrayerDay` in-memory TTL cache (`WeakMap<Database, Map<string, ...>>`)**: Avoids repeated `app_settings` + `prayer_days` queries across simultaneous requests, explicitly invalidated on `PATCH /api/settings`, `POST /api/day/excuse`, and `forceRefresh`.

### 2. Core Domain Logic Fixes
- **Strict CalendarBlockId Validation (`stopwatch-service.ts`)**: When `calendarBlockId` is explicitly supplied, validate both `kind === 'study_plan'` AND that the block applies to the target `dateKey` (matching exact `date` or weekday recurrence), including when the stopwatch is already running.
- **Extreme Schedule Guard (`schedule.ts`)**: Guarantee `block_3.endMin >= block_3.startMin` and `block_4.startMin >= block_3.endMin` under tight summer/setting edge cases.
- **24-Hour Calendar & Overlap Columns (`calendar-sync.ts`, `CalendarCanvas.tsx`)**:
  - Render full `00:00..24:00` grid so pre-Fajr sleep/wake transitions and midnight sessions are visible (auto-scrolled cleanly to `now - 90m` or `wakeMin - 30m`).
  - Add pure `computeIntervalOverlapLayout()` so overlapping `study_plan` / `lesson` blocks and overlapping `study_sessions` render side-by-side (`colIndex / colCount`) instead of hiding beneath each other.
- **Unified Live Stopwatch Timing (`calendar-sync.ts`, `DashboardClient.tsx`)**: Compute `effectiveNowMs` consistently using server snapshot skew so Sidebar, FocusOverlay, TopStatusBar, and CalendarCanvas display identical second-by-second totals with zero jump-back after network latency.
- **Independent Today Context**: Preserve `todayCalDayCache` in `DashboardClient` so browsing another day/week never drops the active block sync meter or today's subject breakdown.
- **Nightly Report Accounting Completeness (`report-builder.ts`, `report-image.ts`)**: Track `extraMinutes` (sessions logged in `block_4` / `block_5`) cleanly when `> 0` so Block breakdown sums reconcile with `Solo XP`, plus truncate overly long subject labels on Canvas export.

### 3. Perceived Latency = 0ms (Optimistic UI & Render Isolation)
- **Optimistic Stopwatch (`Start` / `Pause` / `Lap`) & Direct Snapshot Sync**: Immediately update `activeSession`, `sessions`, and `todayCalDay` locally in `0ms`, synchronize with server snapshot without blocking behind redundant `/api/settings` or `/api/push/subscribe` calls, and update `reportPreview` lightly in background.
- **Optimistic Habits & Tasks + Debounced Quran Stepper**: Instant UI toggle on prayers/habits/Top-3 tasks with clean rollback + error banner / 401 redirect on server failure; 400ms debounced input for typed Quran page counts.
- **Ticker Re-render Isolation**: Memoize date formatting (`Intl.DateTimeFormat`) and static calendar day grids (`React.memo`), isolate per-second prayer countdown into a leaf component, and tick `DashboardClient` every 15s when the stopwatch is paused (1s only when running).

### 4. Notion-Grade Calendar & Modal Ergonomics
- Click precision at 30-minute granularity on the timeline, quick duration chips (`30د`, `45د`, `60د`, `90د`, `120د`) + exact `24:00` preservation in `BlockModal`, interactive session detail popover in the 1:1 Actual track, and cleaner card density.
