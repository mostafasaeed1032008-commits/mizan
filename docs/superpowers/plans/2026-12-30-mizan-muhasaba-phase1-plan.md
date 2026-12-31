# Mizan Muhasaba Engine — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and wire Phase 1 of the unified **Mizan Muhasaba Engine** in `accountability-app` — migrating daily journaling, AI evaluation, the 7 editable standards & branches (RTL SVG circles), and sub-problems (with archive) into Neon Postgres without breaking existing study/habit/prayer/report flows.

**Architecture:** Additive Drizzle schema (`muhasaba_*` prefix, zero edits to existing 14+ core tables), isolated pure engine (`src/lib/muhasaba/{types,day-key,scoring,prompt}.ts`) + DB engine & idempotent legacy importer (`src/lib/muhasaba/engine.ts`), authenticated REST routes (`/api/muhasaba/*` using `isAuthenticatedRequest()`), and isolated RTL React/CSS components (`src/app/muhasaba.css`, `src/components/muhasaba/*`) swapped cleanly into the existing `'journal'` tab (relabeled **`المحاسبة`**) while removing the inline `Roadmap` block from `AchievementsView`.

**Tech Stack:** Next.js `16.4.6` (App Router), React `19.3.0`, TypeScript, Drizzle ORM `0.45.4` + Neon Postgres, `adhan` (via `src/lib/prayer-times.ts`), Vitest `^5.1.2` (`node` env, `@` alias → `./src`), Mizan Design System v2 CSS variables (`src/app/mizan.css`), zero new npm packages.

**Spec:** [`accountability-app/docs/superpowers/specs/2026-12-30-mizan-muhasaba-engine-design.md`](../specs/2026-12-30-mizan-muhasaba-engine-design.md)

## Global Constraints

- **No edits outside Phase 1 scope:** Do NOT add `urge_events`, `consequence_state`, `friend_alert_events`, Telegram webhook changes, `/api/v1/mobile/*`, strategies (`muhasaba_strategies*`), or yearly summary (`yearly.ts`) in Phase 1.
- **No Supabase confusion:** All Phase 1 persistence goes exclusively to **Neon Postgres** via `getDb()` (`src/db/index.ts`). Do NOT touch `/api/v1/sync/*` or `src/lib/supabase/*`.
- **No new npm dependencies:** Hand-crafted lightweight RTL SVG circles; zero charting, markdown, or animation packages.
- **No destructive changes to legacy files:** Keep `src/lib/roadmap.ts`, `src/lib/journal.ts`, `src/components/JournalView.tsx`, and all 14 existing core tables intact until the owner confirms legacy import in Phase 4. Do NOT alter `src/db/__tests__/schema.test.ts` (keep existing table exports untouched).
- **Exact approved Arabic copy & defaults:**
  - Tab label: **`المحاسبة`** (replaces `'تدوين'` in desktop and mobile nav; keep tab ID `'journal'` internally to minimize churn).
  - Exact 7 standards & slugs (matching `LIFE_ROLES` in `src/lib/roadmap.ts`): `worship` (`العبادات`), `character` (`المعاملات`), `social` (`الاجتماعية`), `study` (`المذاكرة والإنجاز`), `income` (`الرزق والسعي`), `health` (`الصحة والنوم`), `self_control` (`ضبط النفس والنفسية`).
  - Core-pillar gate (flexible): at least `1` branch with `state = 'scored'` in **`worship`** OR **`study`** OR **`self_control`** — NEVER cap paper study by `stopwatch = 0`.
  - Minimal day (`⚡ يوم حد أدنى — 30 ثانية`): 3 taps only (**الصلوات**: `تمام`/`نص`/`قصّرت`; **المذاكرة أو الشغل**: `أنجزت`/`قليل`/`لأ`; **ضبط النفس**: optional & 100% private). All branches stay `unmentioned` (never fake `10/10` scores). Configurable default weekly cap: `min_day_cap_per_week = 2` days/week.
  - Strictly exclude `unmentioned` and `not_applicable` from ALL averages (never treat as `0`).
  - Keep `slug` immutable once created so historical scores survive renaming any standard or branch.
  - `src/app/muhasaba.css` reuses Mizan Design System v2 tokens (`--bg-canvas`, `--bg-surface`, `--bg-surface-elevated`, `--bg-surface-hover`, `--border-subtle`, `--border-strong`, `--shadow-card`, `--text-primary`, `--text-secondary`, `--text-muted`, `--text-faint`, `--mz-night`, `--mz-clay`, `--mz-gold`, `--mz-green`, `--mz-ink`, `--mz-paper`, `--accent-*`, `--tone-*`, `var(--font-cairo)`).
- **Dirty working tree & Vercel quota discipline:** Do NOT run blanket `git commit -A` / `git add .` in this dirty working tree, and do NOT run any Vercel deploy until Phase 1 is complete and approved by the owner.

## Review Focus

1. **Before-Fajr clock & Cairo boundary:** At `01:30` `Africa/Cairo` (and DST-shifted dates), `getMuhasabaDateKey` must return *yesterday's* logical `dateKey`; at exact `nowCairoMin === fajrMin`, it flips cleanly to *today's* `dateKey`. *(Pinned in Task 2: `day-key.test.ts`.)*
2. **Average poisoning by `unmentioned`, `not_applicable`, or `minimal` check-in:** Mixing `scored` `[8, 6, 7, 7]` with `unmentioned` / `not_applicable` branches — or recording a `minimal` 3-tap day — must never inject `0` or fake `10` into averages; a standard with zero `scored` branches returns `null` (rendered `—`, never `0`). *(Pinned in Task 2: `scoring.test.ts` & Task 3: `engine.test.ts`.)*
3. **Malformed/out-of-range AI JSON & score-wiping draft append:** AI output wrapped in prose + markdown fences with `score: 0`, `score: 11`, invalid `state`/`status`, or non-finite `progress` must fail cleanly without mutating DB state; appending draft text onto an already `evaluated` day must preserve existing `muhasaba_branch_scores` and `status = 'evaluated'`. *(Pinned in Task 2: `prompt.test.ts` & Task 3: `engine.test.ts`.)*
4. **Legacy `localStorage` import idempotency & dirty payloads:** Running `POST /api/muhasaba/import-local` twice must create zero duplicates; legacy `'overcome'` must map to `'resolved'` with `isArchived = true` and `resolvedDate = updatedDateKey`; `SavedAiAnalysis` must never fabricate branch scores; multiple `JournalEntry` rows on the same `dateKey` must concatenate with `\n\n`; malformed entries are skipped with accurate counts rather than throwing `500`. *(Pinned in Task 3: `engine.test.ts` & Task 4: `routes.test.ts`.)*
5. **Immutable `slug` & `360px` mobile dock overflow:** Editing a standard or branch title must never alter its `slug` (even if the payload attempts to send a new `slug`); `"المحاسبة"` (8 Arabic chars) in `.mz-dock` must fit cleanly at `360px` width without horizontal scroll or colliding icons (note existing duplicate `font-size: 15px` overriding `0.78rem` in `src/app/mizan.css:565,572`). *(Pinned in Task 3: `engine.test.ts`, Task 4: `routes.test.ts`, Task 5: `circles-layout.test.ts` & Task 6 visual verification.)*

---

## File Map (Parallel Swarm Friendly)

| Task | Owns (Create / Modify) | Depends On |
|---|---|---|
| **Task 1: Schema, Seed & Types** | Modify `src/db/schema.ts`; Create `src/db/seed-muhasaba.ts`, `src/lib/muhasaba/types.ts`, `src/db/__tests__/muhasaba-schema.test.ts` | None |
| **Task 2: Pure Engine Core** | Create `src/lib/muhasaba/{day-key,scoring,prompt}.ts` + `__tests__/{day-key,scoring,prompt}.test.ts` | Task 1 (`types.ts`) |
| **Task 3: DB Engine & Legacy Importer** | Create `src/lib/muhasaba/engine.ts` + `__tests__/engine.test.ts` | Tasks 1 & 2 |
| **Task 4: REST API Routes** | Create `src/app/api/muhasaba/{standards,branches,report,problems,import-local}/route.ts` + `__tests__/routes.test.ts` | Task 3 |
| **Task 5: Isolated Muhasaba UI & CSS** | Create `src/app/muhasaba.css`, `src/components/muhasaba/{MuhasabaView,MuhasabaDailyTab,StandardsCirclesTab,SubProblemsSection,LegacyImportBanner}.tsx`, `__tests__/circles-layout.test.ts` | Task 1 (`types.ts`) & Task 4 API contract |
| **Task 6: Nav & Achievements Wiring + Verification** | Modify `src/components/TopStatusBar.tsx`, `src/components/DashboardClient.tsx`, `src/components/AchievementsView.tsx` | Task 5 |

*(Tasks 2 and 5 can proceed in parallel once Task 1's `types.ts` contract lands; Task 3 follows Task 2; Task 4 follows Task 3; Task 6 follows Task 5.)*

---

### Task 1: Phase 1 DB Schema, Idempotent Seed & Shared Types

**Files:**
- Modify: `accountability-app/src/db/schema.ts` (append Phase 1 tables & relations at end of file; do NOT modify lines 1–491)
- Create: `accountability-app/src/db/seed-muhasaba.ts`
- Create: `accountability-app/src/lib/muhasaba/types.ts`
- Test: `accountability-app/src/db/__tests__/muhasaba-schema.test.ts`

**Interfaces:**
- Consumes: Drizzle helpers in `src/db/schema.ts` (`uuid`, `text`, `integer`, `boolean`, `jsonb`, `timestamp`, `uniqueIndex`, `index`, `relations`), `Database` from `src/db/index.ts`.
- Produces:
  - Schema tables:
    - `muhasabaStandards` (`muhasaba_standards`: `id`, `slug` unique, `title`, `description`, `colorToken`, `sortOrder`, `isArchived`, `createdAt`, `updatedAt`)
    - `muhasabaBranches` (`muhasaba_branches`: `id`, `standardId` FK cascade, `slug` unique, `title`, `description`, `sortOrder`, `isArchived`, `createdAt`, `updatedAt`)
    - `dailyMuhasabaReports` (`daily_muhasaba_reports`: `id`, `date` unique, `entryMode` `'full_ai'|'minimal'`, `minimalCheckinJson`, `journalText`, `aiSummary`, `whatWorked`, `biggestExcuse`, `tomorrowAction`, `priorityStandardId` nullable FK set null, `followUpQuestionsJson`, `rawAiJson`, `status` `'draft'|'evaluated'|'minimal'`, `createdAt`, `updatedAt`)
    - `muhasabaBranchScores` (`muhasaba_branch_scores`: `id`, `reportId` FK cascade, `date`, `branchId` FK cascade, `state` `'scored'|'unmentioned'|'not_applicable'`, `score` nullable int, `note` nullable, `aiQuestion` nullable; unique index on `(reportId, branchId)`)
    - `muhasabaSubProblems` (`muhasaba_sub_problems`: `id`, `title`, `standardId` nullable FK set null, `status` `'active'|'improving'|'worsened'|'resolved'`, `progress` int default 0, `openedDate`, `resolvedDate` nullable, `isArchived` bool default false, `notes` nullable, `createdAt`, `updatedAt`)
  - `src/db/seed-muhasaba.ts`: `PRESEEDED_MUHASABA_STANDARDS`, `ensureMuhasabaSeeded(db?: Database): Promise<void>` (idempotent via `onConflictDoNothing({ target: slug })`).
  - `src/lib/muhasaba/types.ts`:
    - `MuhasabaEntryMode = 'full_ai' | 'minimal'`
    - `MuhasabaReportStatus = 'draft' | 'evaluated' | 'minimal'`
    - `MuhasabaBranchState = 'scored' | 'unmentioned' | 'not_applicable'`
    - `MuhasabaProblemStatus = 'active' | 'improving' | 'worsened' | 'resolved'`
    - `MinimalPrayerChoice = 'done' | 'partial' | 'missed'` (`تمام` / `نص` / `قصّرت`)
    - `MinimalWorkChoice = 'done' | 'little' | 'no'` (`أنجزت` / `قليل` / `لأ`)
    - `MinimalCheckinPayload = { prayers: MinimalPrayerChoice; workOrStudy: MinimalWorkChoice; selfControl?: 'clean' | 'struggled' | 'skip' }`
    - `CORE_PILLAR_STANDARD_SLUGS = ['worship', 'study', 'self_control'] as const`
    - `MIN_DAY_CAP_PER_WEEK_DEFAULT = 2`
    - DTOs: `MuhasabaStandardDTO`, `MuhasabaBranchDTO`, `MuhasabaSubProblemDTO`, `MuhasabaBranchScoreDTO`, `DailyMuhasabaReportDTO`, `LegacyImportPayload`, `LegacyImportResult`.

- [ ] **Step 1: Write failing schema & seed test in `src/db/__tests__/muhasaba-schema.test.ts`**

```ts
import { describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../schema';
import type { Database } from '../index';
import { PRESEEDED_MUHASABA_STANDARDS, ensureMuhasabaSeeded } from '../seed-muhasaba';

describe('muhasaba phase 1 schema & seed', () => {
  it('defines the 5 muhasaba tables with required unique/FK constraints', () => {
    const stdCfg = getTableConfig(schema.muhasabaStandards);
    expect(stdCfg.name).toBe('muhasaba_standards');
    expect(stdCfg.columns.find((c) => c.name === 'slug')?.isUnique).toBe(true);

    const brCfg = getTableConfig(schema.muhasabaBranches);
    expect(brCfg.name).toBe('muhasaba_branches');
    expect(brCfg.columns.find((c) => c.name === 'slug')?.isUnique).toBe(true);
    expect(brCfg.foreignKeys.length).toBeGreaterThanOrEqual(1);

    const repCfg = getTableConfig(schema.dailyMuhasabaReports);
    expect(repCfg.name).toBe('daily_muhasaba_reports');
    expect(repCfg.columns.find((c) => c.name === 'date')?.isUnique).toBe(true);

    const scoreCfg = getTableConfig(schema.muhasabaBranchScores);
    expect(scoreCfg.name).toBe('muhasaba_branch_scores');
    expect(scoreCfg.indexes.some((i) => i.config.unique && i.config.columns.length === 2)).toBe(true);

    const probCfg = getTableConfig(schema.muhasabaSubProblems);
    expect(probCfg.name).toBe('muhasaba_sub_problems');
  });

  it('seeds exactly 7 approved standards with matching LIFE_ROLES slugs and approved branches', () => {
    expect(PRESEEDED_MUHASABA_STANDARDS.map((s) => s.slug)).toEqual([
      'worship', 'character', 'social', 'study', 'income', 'health', 'self_control',
    ]);
    const totalBranches = PRESEEDED_MUHASABA_STANDARDS.reduce((n, s) => n + s.branches.length, 0);
    expect(totalBranches).toBe(25); // 5+4+4+3+3+3+3
    expect(PRESEEDED_MUHASABA_STANDARDS[0].branches.map((b) => b.title)).toEqual([
      'الصلاة', 'القرآن والورد اليومي', 'أذكار الصباح والمساء', 'صلاة النوافل', 'الصلة بالله',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[3].branches.map((b) => b.title)).toEqual([
      'المذاكرة', 'الحل والتطبيق', 'الالتزام بالخطة',
    ]);
  });

  it('ensureMuhasabaSeeded is idempotent using onConflictDoNothing', async () => {
    const onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
    const values = vi.fn().mockReturnValue({ onConflictDoNothing });
    const insert = vi.fn().mockReturnValue({ values });
    const select = vi.fn().mockReturnValue({
      from: vi.fn().mockResolvedValue(
        PRESEEDED_MUHASABA_STANDARDS.map((s, idx) => ({ id: `std-${idx}`, slug: s.slug })),
      ),
    });
    const fakeDb = { insert, select } as unknown as Database;
    await ensureMuhasabaSeeded(fakeDb);
    expect(onConflictDoNothing).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/__tests__/muhasaba-schema.test.ts` (cwd: `accountability-app`)
Expected: FAIL — missing `muhasabaStandards`, `seed-muhasaba`.

- [ ] **Step 3: Create `src/lib/muhasaba/types.ts`**

Export all unions, constants (`CORE_PILLAR_STANDARD_SLUGS`, `MIN_DAY_CAP_PER_WEEK_DEFAULT`, `PROBLEM_STATUS_LABELS`), and DTOs listed in **Interfaces** above. Keep zero runtime dependencies (`node:` / React / DB free).

- [ ] **Step 4: Append the 5 Phase-1 Drizzle tables & relations to `src/db/schema.ts`**

Follow existing conventions (`uuid('id').defaultRandom().primaryKey()`, snake_case SQL cols, `timestamp(..., { withTimezone: true }).notNull().defaultNow()`, `jsonb(...).$type<T>()`). Do NOT alter any existing export. Add `uniqueIndex('muhasaba_branch_scores_report_branch_idx').on(t.reportId, t.branchId)` and `index('muhasaba_branch_scores_date_idx').on(t.date)`.

- [ ] **Step 5: Create `src/db/seed-muhasaba.ts`**

Define `PRESEEDED_MUHASABA_STANDARDS` with the exact 7 standards & 25 approved branches from spec §4 (stable ASCII slugs: e.g. `prayer`, `quran`, `adhkar`, `nawafil`, `connection_with_allah`; `ethics`, `honesty`, `trustworthiness`, `anger_control`; `parents`, `family`, `friends`, `boundaries`; `studying`, `practice_solving`, `plan_adherence`; `work`, `income_skill`, `budgeting`; `sleep`, `nutrition`, `movement`; `distraction_resistance`, `chastity`, `mental_clarity`) and `colorToken` matching Mizan tones (`emerald`, `blue`, `indigo`, `gold`, `amber`, `teal`, `purple`). Implement `ensureMuhasabaSeeded(db?: Database)` inserting standards via `onConflictDoNothing()`, querying `{ id, slug }`, then inserting branches via `onConflictDoNothing()`.

- [ ] **Step 6: Verify tests pass and existing 14-table test stays green**

Run: `npx vitest run src/db/__tests__/muhasaba-schema.test.ts src/db/__tests__/schema.test.ts` (cwd: `accountability-app`)
Expected: PASS (both files).

---

### Task 2: Pure Muhasaba Engine Core (`day-key.ts`, `scoring.ts`, `prompt.ts`)

**Files:**
- Create: `accountability-app/src/lib/muhasaba/day-key.ts`
- Create: `accountability-app/src/lib/muhasaba/scoring.ts`
- Create: `accountability-app/src/lib/muhasaba/prompt.ts`
- Test: `accountability-app/src/lib/muhasaba/__tests__/day-key.test.ts`
- Test: `accountability-app/src/lib/muhasaba/__tests__/scoring.test.ts`
- Test: `accountability-app/src/lib/muhasaba/__tests__/prompt.test.ts`

**Interfaces:**
- Consumes: `getCairoDateKey`, `getCairoMinutes`, `addDaysToDateKey` (`src/lib/time.ts`), `computeAdhanFallback`, `type PrayerConfig` (`src/lib/prayer-times.ts`), `ensurePrayerDay` (`src/lib/prayer-day-service.ts`), types from `src/lib/muhasaba/types.ts`.
- Produces:
  - `day-key.ts`:
    - `getMuhasabaDateKey(now: Date, todayFajrMin: number): string` (pure; if `getCairoMinutes(now) < todayFajrMin` → `addDaysToDateKey(getCairoDateKey(now), -1)`, else `getCairoDateKey(now)`).
    - `resolveMuhasabaDateKey(now?: Date, options?: { db?: Database; fallbackCfg?: PrayerConfig }): Promise<{ dateKey: string; fajrMin: number }>` (reads `ensurePrayerDay(cairoDateKey, { db })` with `computeAdhanFallback` fallback).
  - `scoring.ts`:
    - `computeStandardAverage(scores: ReadonlyArray<{ state: MuhasabaBranchState; score: number | null }>): number | null` (averages `state === 'scored'` with finite `1..10` ONLY; returns `null` when empty, rounded to 1 decimal).
    - `computeDayEvaluationSummary(params: { branchScores: ReadonlyArray<{ standardSlug: string; state: MuhasabaBranchState; score: number | null }>; activeStandardsCount: number; passThresholdPct?: number; minStandardsCovered?: number }): DayEvaluationSummary` (`{ avgScore: number | null; pct: number | null; scoredBranchesCount: number; standardsCovered: number; passesCorePillarGate: boolean; isPassing: boolean }`).
      - `passesCorePillarGate`: `true` iff at least one `state === 'scored'` branch belongs to `CORE_PILLAR_STANDARD_SLUGS` (`worship | study | self_control`). No `stopwatch = 0` check!
    - `computeBranchCoverageStats(rows: ReadonlyArray<{ state: MuhasabaBranchState; score: number | null }>, totalDays: number): { avgScore: number | null; scoredDays: number; totalDays: number; coveragePct: number }`.
    - `isMinimalDayWithinWeeklyCap(usedMinimalDaysThisWeek: number, capPerWeek?: number): boolean` (default `MIN_DAY_CAP_PER_WEEK_DEFAULT = 2`; returns `usedMinimalDaysThisWeek < capPerWeek` before adding a new minimal day).
  - `prompt.ts`:
    - `buildMuhasabaPrompt(input: MuhasabaPromptInput): string` (injects `dateKey`, `journalText`, active standards + branches with stable `slug`, habits facts snapshot, active sub-problems with UUID/title/status/progress, firm-yet-realistic accountability coach framing, and exact JSON schema contract from spec §5.6).
    - `parseMuhasabaAiResponse(rawInput: string, validBranchSlugs: ReadonlySet<string>, validStandardSlugs: ReadonlySet<string>): { ok: true; value: ParsedMuhasabaAiResponse } | { ok: false; error: string }`.

- [ ] **Step 1: Write failing unit tests covering happy paths + Review Focus #1, #2, #3**

In `day-key.test.ts`:
- `returns previous dateKey at 01:30 Cairo when fajrMin is 310 (05:10)`
- `flips to current dateKey at exact fajrMin (05:10)`
- `handles Cairo DST summer offset (+1h) consistently via getCairoMinutes`
- `rolls back across month boundary (2026-05-01 02:00 Cairo → 2026-04-30)`

In `scoring.test.ts`:
- `excludes unmentioned and not_applicable from standard and day averages (never counts as 0)`
- `returns null (not 0) when a standard has zero scored branches`
- `computes day pct = avg(scored) * 10 and passesCorePillarGate when worship, study, OR self_control has >=1 scored branch`
- `fails core-pillar gate when 4 non-core standards are scored 10/10 but worship/study/self_control are all unmentioned`
- `computes branch coverage accurately (e.g. 18 scored of 30 days → 60%)`
- `minimal-day cap allows exactly 2/week by default and blocks the 3rd from counting as pass`

In `prompt.test.ts`:
- `injects habits facts, active sub-problems, and branch slugs into the prompt`
- `extracts fenced JSON wrapped in Arabic prose`
- `rejects score 0, score 11, non-integer score, unknown branch slug, invalid state, and non-finite progress with descriptive Arabic error`
- `accepts unmentioned branch with null score and question string`
- `clamps/rejects invalid subProblems status cleanly`

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/lib/muhasaba/__tests__/day-key.test.ts src/lib/muhasaba/__tests__/scoring.test.ts src/lib/muhasaba/__tests__/prompt.test.ts` (cwd: `accountability-app`)
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement `day-key.ts`, `scoring.ts`, and `prompt.ts`**

Match exact signatures above. In `parseMuhasabaAiResponse`, strip fenced ` ```json ... ``` ` (or outer `{...}`), strictly reject `score < 1 || score > 10 || !Number.isInteger(score)` when `state === 'scored'`, force `score = null` when `state !== 'scored'`, reject unknown `state`/`status`, and return `{ ok: false, error }` instead of silently coercing bad scores to `0`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/lib/muhasaba/__tests__/day-key.test.ts src/lib/muhasaba/__tests__/scoring.test.ts src/lib/muhasaba/__tests__/prompt.test.ts` (cwd: `accountability-app`)
Expected: PASS.

---

### Task 3: DB Engine & Legacy Importer (`src/lib/muhasaba/engine.ts`)

**Files:**
- Create: `accountability-app/src/lib/muhasaba/engine.ts`
- Test: `accountability-app/src/lib/muhasaba/__tests__/engine.test.ts`

**Interfaces:**
- Consumes: Task 1 tables/seed/types + Task 2 `day-key.ts`, `scoring.ts`, `prompt.ts` + existing `habits`, `habitLogs`, `prayerDays` (`src/db/schema.ts`).
- Produces (`MuhasabaValidationError` status `400`, `MuhasabaNotFoundError` status `404`):
  - `listStandardsWithBranches(options?: { db?: Database; includeArchived?: boolean }): Promise<MuhasabaStandardDTO[]>`
  - `createStandard(input, db?): Promise<MuhasabaStandardDTO>`
  - `updateStandard(id, patch: { title?; description?; colorToken?; sortOrder?; isArchived? }, db?): Promise<MuhasabaStandardDTO>` (**ignores any `slug` key — keeps `slug` immutable!**)
  - `createBranch(input, db?): Promise<MuhasabaBranchDTO>`
  - `updateBranch(id, patch: { title?; description?; sortOrder?; isArchived? }, db?): Promise<MuhasabaBranchDTO>` (**ignores any `slug` key — keeps `slug` immutable!**)
  - `getDailyMuhasabaReport(dateKey: string, db?: Database): Promise<DailyMuhasabaReportDTO | null>`
  - `listPastMuhasabaReports(limit?: number, db?: Database): Promise<DailyMuhasabaReportDTO[]>` (max 90)
  - `upsertMuhasabaDraft(dateKey: string, journalText: string, mode?: 'replace'|'append', db?: Database): Promise<DailyMuhasabaReportDTO>` (**never wipes existing `evaluated` scores or reverts `status` from `'evaluated'` to `'draft'` when appending!**)
  - `applyMuhasabaEvaluation(dateKey: string, rawAiOutput: string, db?: Database): Promise<DailyMuhasabaReportDTO>` (parses via `parseMuhasabaAiResponse`, upserts report + `muhasabaBranchScores` + updates/creates `muhasabaSubProblems`, auto-archives `resolved` → `isArchived = true` + `resolvedDate = dateKey`; runs atomically or throws before any write on invalid JSON!)
  - `saveMinimalCheckin(dateKey: string, checkin: MinimalCheckinPayload, db?: Database): Promise<DailyMuhasabaReportDTO>` (**sets `entryMode = 'minimal'`, `status = 'minimal'`, leaves ALL branches `unmentioned` / writes zero `scored` rows!**)
  - `listSubProblems(filter: { archived?: 'active'|'archived'|'all' }, db?): Promise<MuhasabaSubProblemDTO[]>`
  - `getResolvedSubProblemsCount(db?): Promise<number>`
  - `createSubProblem(input, db?): Promise<MuhasabaSubProblemDTO>`
  - `updateSubProblem(id, patch, db?): Promise<MuhasabaSubProblemDTO>` (transitioning `status` to `'resolved'` auto-sets `progress = 100`, `isArchived = true`, `resolvedDate = patch.resolvedDate ?? todayDateKey`; reopening sets `isArchived = false`, `resolvedDate = null`)
  - `loadHabitsSnapshotForPrompt(dateKey: string, db?: Database): Promise<string[]>` (reads `habits` + `habitLogs` + `prayerDays.isExcused` cleanly by `dateKey`)
  - `importLocalMuhasabaData(payload: LegacyImportPayload, todayDateKey: string, db?: Database): Promise<LegacyImportResult>` (handles all 4 legacy keys from `src/lib/roadmap.ts` & `src/lib/journal.ts`:
    1. `roadmapNodes` (`mizan:roadmap:v1`): maps `'overcome'` → `'resolved'` with `isArchived: true`, `resolvedDate: updatedDateKey`; dedupes by `(title, openedDate)`.
    2. `journalDrafts` (`mizan:journal-drafts:v1`): merges non-empty drafts per `dateKey` without overwriting non-empty existing `journalText`.
    3. `aiAnalyses` (`mizan:ai-analyses:v1`): saves summary/biggestExcuse/tomorrowAction onto `daily_muhasaba_reports` with **zero fabricated `muhasaba_branch_scores`**!
    4. `journalEntries` (`mizan:journal:v1`): groups multiple entries by `dateKey`, sorts by `createdAt`, concatenates with `\n\n`, idempotently skips already-imported dates/exact content.)

- [ ] **Step 1: Write failing mocked-DB tests in `src/lib/muhasaba/__tests__/engine.test.ts`**

Cover:
- `updateStandard and updateBranch preserve immutable slug even when payload tries to change it`
- `upsertMuhasabaDraft in append mode preserves status='evaluated' and existing branch scores`
- `applyMuhasabaEvaluation leaves unmentioned branches without numeric scores and auto-archives resolved sub-problems`
- `applyMuhasabaEvaluation makes zero DB writes when AI JSON is invalid`
- `saveMinimalCheckin writes entryMode='minimal' with zero scored branch rows (never fakes 10/10)`
- `importLocalMuhasabaData imports all 4 legacy keys, maps overcome->resolved+archived, concatenates same-day journal entries, creates zero fake branch scores for SavedAiAnalysis, skips malformed rows, and is idempotent on second run`

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/muhasaba/__tests__/engine.test.ts` (cwd: `accountability-app`)
Expected: FAIL — `engine.ts` not found.

- [ ] **Step 3: Implement `src/lib/muhasaba/engine.ts`**

Call `ensureMuhasabaSeeded(db)` inside read entry points (`listStandardsWithBranches`, `getDailyMuhasabaReport`, `applyMuhasabaEvaluation`) so first load self-seeds idempotently without manual CLI scripts. Never coerce invalid `score` values or write `0` for `unmentioned`. Validate UUIDs with the same `UUID_RE` pattern used in `src/lib/habits-service.ts`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/lib/muhasaba/__tests__/engine.test.ts` (cwd: `accountability-app`)
Expected: PASS.

---

### Task 4: Authenticated REST API Routes (`/api/muhasaba/*`)

**Files:**
- Create: `accountability-app/src/app/api/muhasaba/standards/route.ts`
- Create: `accountability-app/src/app/api/muhasaba/branches/route.ts`
- Create: `accountability-app/src/app/api/muhasaba/report/route.ts`
- Create: `accountability-app/src/app/api/muhasaba/problems/route.ts`
- Create: `accountability-app/src/app/api/muhasaba/import-local/route.ts`
- Test: `accountability-app/src/app/api/muhasaba/__tests__/routes.test.ts`

**Interfaces:**
- Consumes: `isAuthenticatedRequest` (`src/lib/auth.ts`), `resolveMuhasabaDateKey` (`src/lib/muhasaba/day-key.ts`), `buildMuhasabaPrompt` (`src/lib/muhasaba/prompt.ts`), all functions/errors from `src/lib/muhasaba/engine.ts`.
- Produces (every handler starts with `if (!(await isAuthenticatedRequest())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });`):
  - `GET /api/muhasaba/standards?includeArchived=true|false` → `{ standards }`
  - `POST /api/muhasaba/standards` → `{ standard }` (`201`)
  - `PATCH /api/muhasaba/standards` (`{ id, title?, description?, colorToken?, sortOrder?, isArchived? }`) → `{ standard }` (rejects `400` on missing `id`; silently ignores `slug`)
  - `POST /api/muhasaba/branches` → `{ branch }` (`201`)
  - `PATCH /api/muhasaba/branches` (`{ id, title?, description?, sortOrder?, isArchived? }`) → `{ branch }` (ignores `slug`)
  - `GET /api/muhasaba/report?date=YYYY-MM-DD` (defaults to `resolveMuhasabaDateKey()`) → `{ dateKey, fajrMin, report, standards, activeProblems, pastReports, promptText, resolvedProblemsCount }`
  - `PUT /api/muhasaba/report` (`{ dateKey?, journalText, mode?: 'replace'|'append' }`) → `{ report }`
  - `POST /api/muhasaba/report` (`{ dateKey?, action: 'evaluate', rawAiOutput } | { dateKey?, action: 'minimal', checkin }`) → `{ report, evaluationSummary }`
  - `GET /api/muhasaba/problems?archived=active|archived|all` → `{ problems, resolvedCount }`
  - `POST /api/muhasaba/problems` → `{ problem }` (`201`)
  - `PATCH /api/muhasaba/problems` → `{ problem }`
  - `POST /api/muhasaba/import-local` (`LegacyImportPayload`) → `LegacyImportResult`

- [ ] **Step 1: Write failing route tests in `src/app/api/muhasaba/__tests__/routes.test.ts`**

Mock `@/lib/auth` (`isAuthenticatedRequest`) and `@/lib/muhasaba/engine` to assert:
- All 5 route files return `401` when unauthenticated.
- `PATCH /api/muhasaba/standards` and `/branches` strip any `slug` field and return `400` on invalid UUID/empty title.
- `POST /api/muhasaba/report` rejects bad `action`, forwards valid `evaluate` / `minimal` payloads, and maps `MuhasabaValidationError` → `400`, `MuhasabaNotFoundError` → `404`.
- `POST /api/muhasaba/import-local` accepts valid 4-key payload and rejects non-object body with `400`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/app/api/muhasaba/__tests__/routes.test.ts` (cwd: `accountability-app`)
Expected: FAIL — route modules not found.

- [ ] **Step 3: Implement the 5 route handlers**

Keep each handler concise: auth check → parse/validate JSON → call `engine.ts` → map typed errors (`MuhasabaValidationError` / `MuhasabaNotFoundError`) to `400`/`404` JSON, unexpected errors to `{ error: 'Internal server error' }` (`500`) without leaking stack traces.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/app/api/muhasaba/__tests__/routes.test.ts` (cwd: `accountability-app`)
Expected: PASS.

---

### Task 5: Isolated Muhasaba UI & Styling (`muhasaba.css` + `src/components/muhasaba/*`)

**Files:**
- Create: `accountability-app/src/app/muhasaba.css`
- Create: `accountability-app/src/components/muhasaba/circle-geometry.ts` (pure SVG radial-layout helper — zero React)
- Create: `accountability-app/src/components/muhasaba/LegacyImportBanner.tsx`
- Create: `accountability-app/src/components/muhasaba/MuhasabaDailyTab.tsx`
- Create: `accountability-app/src/components/muhasaba/StandardsCirclesTab.tsx`
- Create: `accountability-app/src/components/muhasaba/SubProblemsSection.tsx`
- Create: `accountability-app/src/components/muhasaba/MuhasabaView.tsx`
- Test: `accountability-app/src/components/muhasaba/__tests__/circles-layout.test.ts`

**Interfaces:**
- Consumes: REST endpoints from Task 4, DTOs from `src/lib/muhasaba/types.ts`, legacy `localStorage` loaders from `src/lib/roadmap.ts` & `src/lib/journal.ts` (read-only inside `LegacyImportBanner`), Mizan Design System v2 CSS variables from `src/app/mizan.css`.
- Produces:
  - `MuhasabaView({ todayDateKey?: string; onResolvedCountChange?: (count: number) => void })` (renders 2 clean Phase-1 sub-tabs: **`يومي`** and **`المعايير والمشاكل`** — zero dead/broken `الاستراتيجيات` tab since that ships in Phase 3!).
  - `circle-geometry.ts`: `computeBranchOrbitPositions(count: number, cx: number, cy: number, radius: number): Array<{ x: number; y: number }>` + `formatBranchBadge(state: MuhasabaBranchState, score: number | null): string` (`'—'` for `unmentioned`/`not_applicable`, never `'0'`).
  - `muhasaba.css`: all `.mu-*` classes scoped cleanly using Mizan v2 tokens (`var(--bg-surface)`, `var(--border-subtle)`, `var(--text-primary)`, `var(--mz-green)`, `var(--mz-gold)`, `var(--mz-clay)`, `var(--tone-*)`, `var(--font-cairo)`) + targeted `@media (max-width: 1023px)` override for `.mz-dock button` (`font-size: 12.5px; padding: 0 2px;`) and `.mz-dock` (`padding-inline: 8px; gap: 2px;`) so `"المحاسبة"` fits comfortably at `360px` width without overflowing (resolves the duplicate `font-size: 15px` override at `src/app/mizan.css:565,572`).

- [ ] **Step 1: Write failing geometry & badge test in `src/components/muhasaba/__tests__/circles-layout.test.ts`**

Assert:
- `computeBranchOrbitPositions(5, 110, 110, 78)` returns 5 finite coordinates evenly spaced at radius `78` around `(110, 110)`.
- `computeBranchOrbitPositions(0, ...)` returns `[]`.
- `formatBranchBadge('unmentioned', null) === '—'`, `formatBranchBadge('not_applicable', null) === '—'`, `formatBranchBadge('scored', 8) === '8'`, and `formatBranchBadge('unmentioned', 0) === '—'` (never leaks `0`!).

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run src/components/muhasaba/__tests__/circles-layout.test.ts` (cwd: `accountability-app`)
Expected: FAIL — `circle-geometry.ts` not found.

- [ ] **Step 3: Implement `circle-geometry.ts` and `src/app/muhasaba.css`**

Keep all SVG math deterministic and RTL-safe. In `muhasaba.css`, support both `html[data-theme="dark"]` and `html[data-theme="light"]` automatically via existing CSS variables.

- [ ] **Step 4: Implement `LegacyImportBanner.tsx`, `MuhasabaDailyTab.tsx`, `StandardsCirclesTab.tsx`, `SubProblemsSection.tsx`, `MuhasabaView.tsx`**

Key UX details:
- `MuhasabaDailyTab`:
  - Auto-labeled logical Fajr-to-Fajr `dateKey` badge (e.g. `يوم المحاسبة: 2026-12-30`).
  - Draft textarea saved via `PUT /api/muhasaba/report` (with clear saved timestamp).
  - Compact collapsible **`⚡ يوم حد أدنى (30 ثانية)`** panel: 3 tap groups (`الصلوات`: `تمام`/`نص`/`قصّرت`; `المذاكرة أو الشغل`: `أنجزت`/`قليل`/`لأ`; `ضبط النفس (اختياري وخاص 100%)`), clear note explaining *"تبقى الفروع غير مقيّمة (—) بلا درجات مُلفّقة — حد أسبوعي افتراضي: يومين/أسبوع"*.
  - `نسخ التدوين + الـPrompt` button (copies `promptText` from API with clipboard fallback).
  - `لصق JSON رد الـAI` textarea + submit calling `POST /api/muhasaba/report` (`action: 'evaluate'`); displays Arabic error inline on invalid JSON.
  - Evaluation summary card (`whatWorked`, `biggestExcuse`, `unmentioned` follow-up questions, `tomorrowAction`, day average + coverage `X/7 معايير`).
- `StandardsCirclesTab`:
  - Responsive grid of hand-crafted SVG rings (7 standards; center shows average `X.X` or `—`, orbit dots/bubbles show branches).
  - Clicking a standard expands inline editor to **rename/edit description/archive** standard or **add/rename/archive** branches (never exposes or mutates `slug`).
  - `+ معيار جديد` form.
- `SubProblemsSection`:
  - Toggle between **`النشطة`** (`active` / `improving` / `worsened`) and **`الأرشيف`** (resolved problems + browse past `daily_muhasaba_reports` dates read-only).
  - Quick create + status/progress update (`resolved` automatically moves item to Archive!).
- `LegacyImportBanner`:
  - Detects non-empty values in any of the 4 legacy keys (`mizan:roadmap:v1`, `mizan:journal-drafts:v1`, `mizan:ai-analyses:v1`, `mizan:journal:v1`).
  - One-click `استيراد بياناتي القديمة لقاعدة البيانات` → calls `POST /api/muhasaba/import-local`, displays exact summary counts, and leaves legacy keys intact (with a reassuring note that cleanup happens after owner confirmation in Phase 4).

- [ ] **Step 5: Run geometry test**

Run: `npx vitest run src/components/muhasaba/__tests__/circles-layout.test.ts` (cwd: `accountability-app`)
Expected: PASS.

---

### Task 6: Navigation & Achievements Wiring + Phase 1 Verification

**Files:**
- Modify: `accountability-app/src/components/TopStatusBar.tsx:121-127`
- Modify: `accountability-app/src/components/DashboardClient.tsx:82-88,2250-2263` (plus top imports)
- Modify: `accountability-app/src/components/AchievementsView.tsx:1-60,176-205`

**Interfaces:**
- Consumes: `MuhasabaView` (`src/components/muhasaba/MuhasabaView.tsx`), `src/app/muhasaba.css`.
- Produces:
  - Desktop & mobile tab labeled **`المحاسبة`** (internal `ActiveTab` key stays `'journal'` to avoid unnecessary churn).
  - `AchievementsViewProps` gains optional `resolvedProblemsCount?: number` (defaults gracefully to `0`). Replaces the `loadRoadmapNodes()`/`خارطة التطور (Roadmap)` block with a concise numeric card (`المشاكل المتخطّاة: X` + subtle link hint *"إدارة المشاكل والأرشيف داخل تبويب المحاسبة"*).

- [ ] **Step 1: Update `TopStatusBar.tsx` label (`'تدوين'` → `'المحاسبة'`, `ariaLabel: 'المحاسبة اليومية والمعايير'`)**
- [ ] **Step 2: Update `DashboardClient.tsx`**
  - Import `@/app/muhasaba.css` and `MuhasabaView`.
  - Update `MOBILE_TABS` label `'تدوين'` → `'المحاسبة'`.
  - Track `resolvedProblemsCount` state (initial fetch lightweight `GET /api/muhasaba/problems?archived=archived` or updated via `MuhasabaView`'s `onResolvedCountChange`).
  - Replace `<JournalView todayDateKey={todayDateKey} />` with `<MuhasabaView todayDateKey={todayDateKey} onResolvedCountChange={setResolvedProblemsCount} />`.
  - Pass `resolvedProblemsCount={resolvedProblemsCount}` to `<AchievementsView />`.
- [ ] **Step 3: Update `AchievementsView.tsx`**
  - Remove `loadRoadmapNodes` import, state, and `خارطة التطور (Roadmap)` `<ol className="mz-roadmap">` block.
  - Render a compact summary card displaying `resolvedProblemsCount` (matching existing `.mz-ach-*` styles).
- [ ] **Step 4: Run full Phase 1 static & unit verification (NO Vercel deploy, NO blind `git commit`)**

Run (cwd: `accountability-app`):
```powershell
npx tsc --noEmit
npx vitest run src/db/__tests__/schema.test.ts src/db/__tests__/muhasaba-schema.test.ts src/lib/muhasaba/__tests__/day-key.test.ts src/lib/muhasaba/__tests__/scoring.test.ts src/lib/muhasaba/__tests__/prompt.test.ts src/lib/muhasaba/__tests__/engine.test.ts src/app/api/muhasaba/__tests__/routes.test.ts src/components/muhasaba/__tests__/circles-layout.test.ts
npx eslint src/db/schema.ts src/db/seed-muhasaba.ts src/lib/muhasaba src/app/api/muhasaba src/components/muhasaba src/components/TopStatusBar.tsx src/components/DashboardClient.tsx src/components/AchievementsView.tsx
```
Expected: All 3 commands exit `0` with zero TypeScript errors, all unit/route/schema tests PASS, and zero ESLint errors on touched files.

- [ ] **Step 5: Visual & viewport verification (`360px` mobile + desktop)**
  - Run local dev server / Playwright check in dark & light themes:
    1. Mobile `360px`: confirm `.mz-dock` displays all 5 labels (`اليوم`, `العادات`, `المحاسبة`, `الإنجازات`, `التقارير`) on one row with zero horizontal overflow or clipping.
    2. Desktop & mobile: inspect `المحاسبة` → `يومي` (draft + `يوم حد أدنى` 3-tap panel + AI JSON paste + error state), `المعايير والمشاكل` (7 RTL SVG rings + orbit dots showing `—` for `unmentioned` + archive toggle), and `الإنجازات` (clean medals/stickers + resolved-problems count card without old Roadmap).
  - Verify `vercel.json` still has only the 2 existing crons (`19:15` & `22:10 UTC`).
  - Ask owner to verify legacy `localStorage` import before considering Phase 1 ready for a single Vercel deploy.

---

## Roadmap Note (Out of Phase 1 Scope — Separate Future Plans)

- **Phase 2 (`accountability-app`):** Single unified Telegram bot fixes (disable legacy `block_1`, nightly friend reports, friend `/today`/`/yesterday`/`/report`; friend `callback_query` routing before owner with `from.id` + `message.chat.id` checks and `<=64-byte` idempotent `friend_alert_events` above `reportAlreadySent`; `catchUpMissedPreviousDayReport` zero-activity = failed; closed Fajr-to-Fajr days inside existing 2 Vercel Hobby crons; Telegram `403` persistence + Web Push to owner), `Anti-Disarm` 72h cooling-off + immediate neutral notice to current friend + reject `userTelegramChatId === friendTelegramChatId`, `urge_events` + `consequence_state` (`resisted` reward cap `2/day`, fixed 24h `strict_lock_until` + non-unlocking Kaffara, 1-tap `⚠️ بدأت أسرح` with no 3-min server timer, non-punitive physical bedtime reminder, `3/mo` Dead-Man excuse cap), friend protocol (`أ`: 100% silent passing days, NO «سرحان»/NO `strict_lock` leak, `/stop_partner`), **plus** Neon-only `/api/v1/mobile/*` bridge (`pair/code`, `pair`, `devices`, `policy`, single round-trip `events` with `denylist` + `mobile_applied_ops` + `>=48h` Doze grace) and the 3 existing Neon/auth fixes (`mobile_daily_telemetry` PK → `(date, device_id)`, `pairMobileDevice()` `platform?: 'android'|'windows'`, `authenticateMobileDevice()` updating `lastSeenAt`). *(Phase 2 `strict_lock_until` remains self-enforced on web until Android/Windows shields integrate.)*
- **Android APK Rollout (`mizan-android`, matching Phase 2):**
  - **v1.8.0 (Minimal Bridge):** Switch `SyncClient`/`SyncWorker` from Supabase to Neon `/api/v1/mobile/*` (`SecureTokenStore` AES-256-GCM, `60m–3h` interval + event trigger), disable direct 2-bot Telegram spam & retire plaintext bot tokens after pairing, retire `NightlyReportWorker` 15m schedule, add 1-tap `⚠️ بدأت أسرح` QS `TileService` + notification action (`DevicePolicyManager.lockNow()` + async `urge_event`). Keeps `SM_A025F` idle PSS `~24–26 MB`.
  - **v1.9.0 (Enforcement + Curfew):** Wire server `strict_lock_until` (monotonic + `BOOT_COUNT`) & `leisure_balance_min` (note `0..60m` clamp) into `GuardEngine`, add local `AlarmManager` bedtime curfew (`nightCurfewAt` → Fajr), late-night Telegram gate, and fix `com.samsung.android.settings` / `Store.java:467`.
- **Phase 3 (`accountability-app`):** `muhasaba_strategies` + `muhasaba_strategy_notes` + `strategies.ts` + 3rd sub-tab `الاستراتيجيات` (Notion-lite cards + safe Markdown & `[[wikilinks]]` + backlinks).
- **Phase 4 (`accountability-app`):** `yearly.ts` monthly/yearly coverage summary (separating `minimal` days count), final RTL polish, and removing legacy `journal.ts`/`roadmap.ts` after owner confirms import.
- **Phase 5 (Optional Future):** Official **Meta Cloud API** WhatsApp channel for friend alerts (NO unofficial QR libraries).

---

## Self-Review Checklist

1. **Spec coverage:** Phase 1 schema (5 tables), seed (exact 7 standards & 25 approved branches), `scoring.ts` (`unmentioned`/`not_applicable` excluded, flexible core-pillar gate, no `stopwatch = 0` cap), `day-key.ts` (Fajr-to-Fajr), `prompt.ts` (habits injection + strict JSON validator), `engine.ts` (CRUD preserving `slug`, draft append preserving `evaluated`, `minimal` 3-tap check-in with zero fake scores & `2/week` default cap, auto-archive `resolved`, 4-key legacy import), REST routes (`/api/muhasaba/*`), isolated RTL SVG UI + `muhasaba.css`, nav swap + `AchievementsView` cleanup — **all covered**. Phase 2–5 explicitly separated in Roadmap Note.
2. **Step scan:** Every test step specifies exact test names & assertions; every code step names exact file path, function signature, parameters, return types, and spec values; verification commands are copy-pasteable PowerShell-safe invocations.
3. **Type consistency:** `MuhasabaEntryMode`, `MuhasabaReportStatus`, `MuhasabaBranchState`, `MuhasabaProblemStatus`, `MinimalCheckinPayload`, `CORE_PILLAR_STANDARD_SLUGS`, `MIN_DAY_CAP_PER_WEEK_DEFAULT`, `ensureMuhasabaSeeded`, `getMuhasabaDateKey`, `resolveMuhasabaDateKey`, `computeStandardAverage`, `computeDayEvaluationSummary`, `isMinimalDayWithinWeeklyCap`, `buildMuhasabaPrompt`, `parseMuhasabaAiResponse`, `importLocalMuhasabaData` match verbatim across Tasks 1–6.
4. **Review Focus:** All 5 failure modes map directly to tests in Tasks 2, 3, 4, 5, and Task 6 visual verification.
5. **Proportion:** Concise plan using signatures and test assertions instead of full source transcripts; zero unverified assumptions (all existing file paths, line numbers, exports, CSS variables, and table invariants verified directly from disk / `#18`).
