# Mizan v1.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add one-click WhatsApp nightly report sharing (with optional saved friend contacts), redesign `CalendarCanvas` into an Apple/Notion Calendar-inspired layout, and implement true 1:1 second-by-second visual + planned-block synchronization between the cloud stopwatch and the calendar.

**Architecture:** Extend `appSettings` with `whatsappFriendsJson` and `studySessions` with nullable `calendarBlockId` while preserving the 12-table Drizzle schema. Extract pure, unit-tested logic into `src/lib/whatsapp.ts` and `src/lib/calendar-sync.ts`, plumb `calendarBlockId` cleanly through `stopwatch-service` and `calendar-service`, and upgrade the React UI (`CalendarCanvas`, `StopwatchSidebar`, `ReportsAndSettingsView`, `TopStatusBar`, `DashboardClient`, `FocusOverlay`) to render live fractional heights, live block progress meters, a moving current-time indicator, and 1-click WhatsApp actions.

**Tech Stack:** Next.js 16.4.6 App Router, React 19, TypeScript, Tailwind CSS v4, Drizzle ORM + Neon Postgres, Vitest, Playwright.

**Spec:** [2026-11-30-whatsapp-calendar-sync-design.md](../specs/2026-11-30-whatsapp-calendar-sync-design.md)

## Global Constraints

- Preserve the exact 12 Drizzle tables (`src/db/__tests__/schema.test.ts` asserts `tables.length === 12`).
- Private worship/wellness habits and Top 3 tasks must never appear in WhatsApp report links (`buildWhatsAppShareUrl` uses only `reportPreview.previewText`).
- Preserve `section[aria-label="التقويم التفاعلي"]` with `relative z-0 isolate` and all existing `data-testid` selectors relied upon by `tests/e2e/smoke.spec.ts`.
- Never log or expose secret environment values; push updated Drizzle schema to Neon before Vercel production deploy.

## Review Focus

1. WhatsApp phone normalization handles Egyptian mobile numbers (`010...`, `011...`, `012...`, `015...`), `+20` prefixes, spaces/dashes, and rejects malformed phones with HTTP 400.
2. Planned block progress computation never double-counts a single session across overlapping `study_plan` blocks and honors explicit `calendarBlockId` links even outside scheduled timestamps.
3. Invalid/nonexistent `calendarBlockId` sent to `/api/stopwatch/start` or `/api/stopwatch/lap` yields HTTP 400 (`ValidationError`), never a PostgreSQL 500 error.
4. Sub-minute / multi-hour live session heights clamp strictly within `[0, 1440]` Cairo minutes with `0px <= exactHeight <= gridHeight`, preventing negative heights or misleading `22px` minimum inflation.
5. Clicking Play directly on a calendar block is disabled on locked days (`isStopwatchLocked`) and passes `{ subjectId, calendarBlockId }` atomically.

---

### Task 1: Schema Columns, WhatsApp Utility & Settings API Support

**Files:**
- Create: `src/lib/whatsapp.ts`
- Create: `src/lib/__tests__/whatsapp.test.ts`
- Modify: `src/db/schema.ts`
- Modify: `src/lib/ui-types.ts`
- Modify: `src/app/api/settings/route.ts`
- Modify: test row fixtures in `src/lib/__tests__/calendar-service.test.ts`, `src/lib/__tests__/habits-service.test.ts`, `src/lib/__tests__/prayer-day-service.test.ts`, `src/lib/__tests__/report-builder.test.ts`, `src/lib/__tests__/stopwatch.test.ts`

**Interfaces:**
- Produces `WhatsAppFriendContact` (`{ id: string; name: string; phone: string }`) in `src/db/schema.ts` & `src/lib/ui-types.ts`.
- Produces `normalizeWhatsAppPhone(raw: string): string`, `isValidWhatsAppPhone(raw: string): boolean`, `buildWhatsAppShareUrl(reportText: string, phone?: string | null): string` in `src/lib/whatsapp.ts`.

- [ ] **Step 1: Write failing unit tests in `src/lib/__tests__/whatsapp.test.ts`**
- [ ] **Step 2: Run `npm test -- src/lib/__tests__/whatsapp.test.ts` to verify failure**
- [ ] **Step 3: Implement `src/lib/whatsapp.ts`, add `whatsappFriendsJson` + `calendarBlockId` columns in `src/db/schema.ts`, update `src/lib/ui-types.ts`, update test row fixtures, and validate `whatsappFriendsJson` in `src/app/api/settings/route.ts`**
- [ ] **Step 4: Run `npm test` and verify passing + schema table count test passes**

---

### Task 2: Stopwatch ↔ Calendar Block Linkage (`calendarBlockId`) & Sync Geometry (`src/lib/calendar-sync.ts`)

**Files:**
- Create: `src/lib/calendar-sync.ts`
- Create: `src/lib/__tests__/calendar-sync.test.ts`
- Modify: `src/lib/stopwatch-service.ts`
- Modify: `src/lib/calendar-service.ts`
- Modify: `src/lib/__tests__/stopwatch.test.ts`
- Modify: `src/lib/__tests__/calendar-service.test.ts`

**Interfaces:**
- Produces in `src/lib/calendar-sync.ts`:
  - `getCairoTimeComponents(ms: number)`
  - `mergeLiveStopwatchIntoDaySessions(dayDateKey, sessions, activeSession, nowMs)`
  - `computeBlockSyncSummaries(blocks, sessions, fiveBlocks, nowMs, todayDateKey, dayDateKey)`
  - `resolveCurrentActiveSyncTarget(summaries, activeSession, fiveBlocks, nowMin)`
- Modifies `StopwatchSessionInput`, `StopwatchSessionItem`, `CalendarStudySessionItem` to carry `calendarBlockId: string | null`.
- Modifies `startStopwatch` & `lapStopwatch` to validate optional `calendarBlockId` and auto-match an enclosing active `study_plan` block when omitted.

- [ ] **Step 1: Write failing unit tests in `src/lib/__tests__/calendar-sync.test.ts` plus service linkage tests in `stopwatch.test.ts` & `calendar-service.test.ts`**
- [ ] **Step 2: Run Vitest on those test files to confirm expected failures**
- [ ] **Step 3: Implement `src/lib/calendar-sync.ts`, `stopwatch-service.ts` `calendarBlockId` support (matching + explicit validation + CTE update), and `calendar-service.ts` mapping**
- [ ] **Step 4: Run full `npm test` and verify all existing + new tests pass**

---

### Task 3: Sleek Apple/Notion-Inspired Calendar Canvas & Live 1:1 Timeline Growth

**Files:**
- Modify: `src/app/globals.css`
- Modify: `src/components/CalendarCanvas.tsx`
- Modify: `src/components/StopwatchSidebar.tsx`
- Modify: `src/components/FocusOverlay.tsx`
- Modify: `src/components/DashboardClient.tsx`

**Interfaces:**
- `CalendarCanvasProps` adds `nowMs: number`, `activeSession: StopwatchSessionItem | null`, `selectedSubjectId: string`, `onQuickStartBlock: (block: CalendarBlockRow) => void`, `onPauseStopwatch: () => void`.
- `StopwatchSidebarProps` adds optional `activeBlockSummary` & `fiveBlockSummary` from `calendar-sync.ts`.

- [ ] **Step 1: Add refined glass/hairline/now-line CSS tokens to `src/app/globals.css` (dark & light mode parity)**
- [ ] **Step 2: Upgrade `CalendarCanvas.tsx` with:**
  - `76px/hr` (Day) & `64px/hr` (Week) grid + 30-min hairlines
  - Header 5-Block progress strip + whisper-soft lane tints & accent rails (`data-testid="dynamic-block-${code}"` kept intact)
  - Live `"الآن"` line (`data-testid="calendar-now-line"`) + smooth initial auto-scroll to active window
  - Dual-track Day layout: planned cards with live horizontal/fill completion meter + sync badge (`● متزامن الآن`) & Start/Pause trigger; actual sessions lane with **exact proportional pixel heights** (`Math.max(4, rawPx)`) + smart floating label pill for short intervals
- [ ] **Step 3: Add synchronized active block progress card in `StopwatchSidebar.tsx` and subtle active block badge in `FocusOverlay.tsx`, wired cleanly from `DashboardClient.tsx`**

---

### Task 4: One-Click WhatsApp Sharing & Contacts Manager + Full Verification & Production Deploy

**Files:**
- Modify: `src/components/ReportsAndSettingsView.tsx`
- Modify: `src/components/TopStatusBar.tsx`
- Modify: `src/components/DashboardClient.tsx`
- Modify: `tests/e2e/smoke.spec.ts`

- [ ] **Step 1: Add saved WhatsApp friends manager and 1-click WhatsApp share buttons (`wa.me/?text=...` + per-friend direct `wa.me/<phone>?text=...`) in `ReportsAndSettingsView.tsx` and compact 1-click `واتساب التقرير` link in `TopStatusBar.tsx`**
- [ ] **Step 2: Extend `tests/e2e/smoke.spec.ts` to cover:**
  - Live proportional active session rendering + `"الآن"` time needle + planned block progress bar syncing when stopwatch starts from a block
  - WhatsApp friend contact add/save + 1-click `wa.me` share URL encoding nightly report text without private worship items
- [ ] **Step 3: Run full verification suite: `npm test`, `npx next typegen && npm exec tsc -- --noEmit`, `npm run lint`, `npm run build`, and `npx playwright test`**
- [ ] **Step 4: Push Drizzle schema to Neon (`drizzle-kit push`), deploy to Vercel (`vercel --prod --yes`), verify live endpoints, and commit cleanly to git**
