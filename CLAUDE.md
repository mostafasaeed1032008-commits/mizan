# CLAUDE.md — Mizan (ميزان) UI/UX Guide

This file gives Claude Code the context it needs to redesign and polish the **Mizan** web app UI/UX without breaking behavior.

## 0. Current mission

The owner wants a **world-class UI/UX pass** on the whole web app: clearer hierarchy, better density, more polished RTL Arabic typography, stronger mobile ergonomics, cleaner long pages/modals, accessible contrast/focus/motion, and a cohesive visual system — while keeping the app's identity (mihrab arch, forest green + warm gold + paper, quiet UI where the numbers speak).

- Full brief + acceptance criteria: `docs/ui-ux-redesign-brief.md`
- Baseline screenshots (48 PNGs + gallery): `mizan-web-ui-screenshots.zip` (extract to a temp folder and open `index.html`)
- Shortcut command: `/ui-ux` (`.claude/commands/ui-ux.md`)

> **Current state (2026-12-30):** The **Mizan Muhasaba Engine** (Phases 1–4) is now implemented on top of the redesign: `muhasaba_*` tables + seed, `/api/muhasaba/*` routes, `/api/v1/mobile/*` Neon bridge, Telegram Dead-Man/friend/consequence logic, strategies & linked notes, yearly summary, and the new **`المحاسبة`** tab (sub-tabs: يومي / المعايير والدواير / الاستراتيجيات + yearly summary + consequences panel).
> - Product brief: `mizan-muhasaba-system.md`
> - Spec: `docs/superpowers/specs/2026-12-30-mizan-muhasaba-engine-design.md`
> - Phase 1 plan: `docs/superpowers/plans/2026-12-30-mizan-muhasaba-phase1-plan.md`
> - Migrations `drizzle/0003_muhasaba_phase1.sql` and `drizzle/0004_muhasaba_phases2_4.sql` are already applied on the owner's Neon DB (7 standards, 25 branches seeded).

## 1. Product snapshot

- **Mizan (ميزان)** is a personal Arabic (RTL) daily accountability, Muhasaba & time-blocking PWA.
- Core loop: 5 prayer-anchored day blocks → cloud stopwatch / study sessions → daily habits, prayers, Quran, top-3 tasks → daily **محاسبة** journal with 7 standards & 25 branches (AI JSON evaluation, minimal 3-tap check-in, sub-problems/archive, strategies/notes, yearly summary) → nightly minimal report card shared as PNG / WhatsApp / Telegram → streak, achievements & sticker album.
- Main bottom/dock tabs: `calendar` (اليوم), `habits` (العادات), `journal` (المحاسبة), `achievements` (الإنجازات), `reports` (التقارير). The `'journal'` key still hosts `MuhasabaView`; legacy `JournalView`/`roadmap.ts` remain only for `localStorage` import.
- Themes: dark (default) and light, persisted in settings. Fonts: Alexandria (`--font-cairo`, main), Tajawal (`--font-tajawal`), Amiri (`--font-amiri`), Amiri Quran (`--font-quran`), Aref Ruqaa (`--font-aref`).
- Stack: **Next.js 16.4.6** App Router, React 19.3, Tailwind CSS v4, Drizzle ORM + Neon Postgres, `adhan`, `web-push`, `lucide-react`; tests with Vitest + Playwright.

## 2. Non-negotiable rules

1. **Read `AGENTS.md` and the relevant Next.js 16 docs in `node_modules/next/dist/docs/` before writing Next.js code.** APIs/conventions differ from older Next.js.
2. **Preserve all existing behavior, API contracts, routes, and Arabic product copy** unless the brief explicitly allows copy changes. Keep every `data-testid` and accessible name used by `tests/e2e/smoke.spec.ts` (or update the test intentionally in the same change).
3. **RTL Arabic first.** Use logical properties (`start/end`, `ms/me`, `ps/pe`), correct numeral/date formatting, no LTR assumptions, no clipped Arabic diacritics/descenders.
4. **Dark + light themes must both look intentional.** All new colors must come from tokens in `src/app/globals.css` and `src/app/mizan.css`; never hardcode light-only or dark-only colors. Muhasaba-specific styles live in `src/app/muhasaba.css` (`.mu-*`) and reuse the same tokens.
5. **Mobile is first-class** (390×844 baseline, bottom dock, sticky compact stopwatch bar; verify 360px width too) alongside desktop 1440px. Touch targets ≥ 44px where practical.
6. **Do not touch secrets or real data.**
   - `.env.local` contains real credentials / production DB URL. Never print, commit, or copy its values.
   - Do not mutate real user data while taking screenshots or testing (avoid clicking save/start/toggle that persists, or mock routes read-only).
   - Existing uncommitted changes in the working tree are the owner's current work: **do not revert, discard, or "clean" them**. Don't commit unless asked.
   - Database changes must go through additive/idempotent SQL migrations in `drizzle/` (never destructive `drizzle-kit push --force` on production). Do not run Vercel deploys without owner approval.
7. **Keep the Muhasaba engine isolated:** pure logic in `src/lib/muhasaba/`, DB engine in `engine.ts`, UI in `src/components/muhasaba/`, routes in `src/app/api/muhasaba/` + `src/app/api/v1/mobile/`. Strictly exclude `unmentioned` / `not_applicable` from averages, never fake scores for minimal days, and keep `slug` immutable after creation.
8. **Verify before claiming done**: `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and relevant Playwright smoke tests.

## 3. Repo map (UI/UX relevant)

- `src/app/layout.tsx` — fonts, RTL `<html lang="ar" dir="rtl">`, metadata, viewport; imports `globals.css` + `mizan.css`.
- `src/app/globals.css` — theme tokens + `mz-*` component classes (header, tabs, calendar, mihrab stopwatch, cards, modals, dock, report card, animations, responsive rules). `src/app/mizan.css` holds the Mizan Design System v2 tokens/layout layer. Read both before adding styles.
- `src/app/muhasaba.css` — isolated `.mu-*` styles for the Muhasaba views (same design tokens, dark/light aware).
- `src/app/login/page.tsx` — passcode / Supabase OTP login screen.
- `src/components/DashboardClient.tsx` — main shell, tabs (`calendar`/`focus`, `habits`, `journal` → `MuhasabaView`, `achievements`, `reports`), data fetching, modals orchestration, mobile dock, streak source of truth (`computeStreakSummary`).
- `src/components/TopStatusBar.tsx` — brand/date, arch tabs, actions, next-prayer thread, XP tally, excuse modal, more menu.
- `src/components/TodayHero.tsx`, `TodayAgenda.tsx`, `DayStrip.tsx`, `DayThread.tsx`, `SleepRhythmCard.tsx`, `QuoteCard.tsx` — redesigned Today dashboard widgets.
- `src/components/CalendarCanvas.tsx` — day/week/month calendar, dynamic prayer blocks, sessions, add/edit block entry, session inspector.
- `src/components/StopwatchSidebar.tsx` — desktop sidebar / mobile compact bar / mobile focus card, mihrab score ring, milestones strip, manual adjustment modal.
- `src/components/ScoreRing.tsx`, `SolveMilestonesStrip.tsx`, `XpChip.tsx`, `PrayerGate.tsx` — supporting widgets.
- `src/components/HabitsView.tsx` — prayers, Quran, adhkar, wellness habits, top-3 tasks, custom habit creation.
- `src/components/AchievementsView.tsx` — streak/medals/stickers + numeric resolved-problems card (old Roadmap block removed).
- `src/components/ReportsAndSettingsView.tsx` — monitoring, weekly chart, neglect log, nightly report preview, archive, Telegram/WhatsApp/push settings, settings & subjects/habits management accordions.
- `src/components/ReportShareCard.tsx` — minimal shareable report card (dark/light variants, PNG/Telegram/WhatsApp actions).
- `src/components/StoryView.tsx` — "حكاية المحراب" chapters, SVG scene, dialogue, unlock states (still present; no longer a main dock tab).
- `src/components/StickerAlbumModal.tsx`, `StickerArtwork.tsx`, `BlockModal.tsx`, `FocusOverlay.tsx` — album, block form, fullscreen focus mode.
- `src/components/muhasaba/` — `MuhasabaView` (shell/sub-tabs), `MuhasabaDailyTab` (journal, minimal 3-tap check-in, AI JSON evaluation), `StandardsCirclesTab` (7 SVG standard rings + editable branches), `SubProblemsSection` (active/archive), `ConsequencesPanel`, `StrategiesTab`, `YearlySummaryTab`, `LegacyImportBanner`, `circle-geometry.ts`.
- `src/lib/muhasaba/` — `types.ts`, `day-key.ts` (Fajr→Fajr Cairo logical day), `scoring.ts`, `prompt.ts` (prompt builder + strict JSON validator), `engine.ts` (DB operations + idempotent legacy `localStorage` importer), `consequences.ts`, `urge-missions.ts`, `strategies.ts`, `yearly.ts`.
- `src/app/api/muhasaba/` — authenticated routes: `standards`, `branches`, `report`, `problems`, `import-local`, `consequences`, `strategies`, `yearly`.
- `src/app/api/v1/mobile/` — Neon-only mobile bridge: `pair/code`, `pair`, `devices`, `devices/[id]`, `policy`, `events` (Bearer device token, single round-trip events, ops/telemetry).
- `src/db/schema.ts` + `src/db/seed-muhasaba.ts` — Drizzle schema incl. `muhasaba_*`, `urge_events`, `consequence_state`, `friend_alert_events`, `mobile_applied_ops`; idempotent seed for 7 standards / 25 branches.
- `src/lib/monitoring-engine.ts`, `src/lib/telegram.ts`, `src/lib/mobile-auth.ts`, `src/lib/android-bridge.ts` — Telegram single-bot flows (journal prompt, minimal check-in, friend alerts, Dead-Man, consequences) and mobile device auth/bridge.
- `src/lib/journal.ts`, `src/lib/roadmap.ts`, `src/components/JournalView.tsx` — legacy `localStorage` journal/roadmap, kept read-only for import compatibility.
- `src/lib/ui-types.ts`, `src/lib/calendar-sync.ts`, `src/lib/report-image.ts`, `src/lib/time.ts`, `src/lib/prayer-gate.ts`, `src/lib/streak.ts`, `src/lib/sleep-rhythm.ts`, `src/lib/unified-report.ts` — formatting/types/helpers used by UI.
- `drizzle/` — SQL migrations: `0001_mizan_unified.sql`, `0002_shifted_day_start_now.sql`, `0003_muhasaba_phase1.sql`, `0004_muhasaba_phases2_4.sql` (all additive/idempotent; 0003/0004 already applied to owner DB).
- `tests/e2e/smoke.spec.ts` — Playwright smoke tests with stateful API mocks; shows selectors and key flows.

## 4. Running & visual QA

```bash
npm install
npm run dev                # Next dev server (uses .env.local; ask owner for passcode if needed)
npm test                   # Vitest
npx tsc --noEmit
npm run lint
npm run build
npx playwright test        # starts production server on :3100 with test passcode 1234 via playwright.config.ts
```

**Screenshot setup without touching real credentials:** `playwright.config.ts` already injects `APP_PASSCODE=1234`, empty `APP_PASSCODE_HASH`, and a test `AUTH_SECRET` for its own server. For standalone screenshot runs against `next start -p 3100`, temporarily create `.env.production.local` (higher priority than `.env.local` in Next 16) with:

```
APP_PASSCODE_HASH=
APP_PASSCODE=1234
AUTH_SECRET=playwright-test-secret-32-chars-minimum!
```

Delete `.env.production.local` immediately after capturing. Never commit it. Existing helper: `.qa-visual.mjs` (Playwright, assumes `http://localhost:3100` and a local Chromium path — adjust for your machine/temp output). The delivered baseline gallery is `mizan-web-ui-screenshots.zip`.

**Baseline screenshots cover:** desktop dark (login, calendar week/evening/month/day, add-block modal, session details, excuse modal, more menu, manual adjust, sticker album, fullscreen focus, habits, reports, expanded settings, subjects/habits manager, report share modal, story + 2 chapters, prayer gate) and desktop light (calendar, month, habits, reports, report modal, story), plus mobile dark/light views (all tabs, full pages, more menu, report modal, prayer gate). Special states like the prayer gate were captured with read-only API route mocks (not real data changes).

## 5. How to work on the UI/UX

1. Read `docs/ui-ux-redesign-brief.md`, inspect the baseline gallery, then skim `globals.css` + the components you plan to change.
2. Do a short written audit first: top strengths to keep, top 10 UX/visual problems with screen references, and a phased plan (P0 quick wins → P1 structural polish → P2 signature details).
3. Work in coherent phases; after each phase capture the affected screens in **desktop dark + light and mobile dark + light** and compare against baseline. Check both 1440×1000 and 390×844, plus long-page/full-page views and modals.
4. Prefer improving the shared token/class layer in `globals.css` and reusable components over one-off overrides. Remove dead CSS/duplicate inline utility blobs when safe.
5. Check accessibility: contrast (WCAG AA), visible `:focus-visible`, keyboard/Escape/overlay behavior, `prefers-reduced-motion`, semantic labels/roles, 200% zoom/reflow, no horizontal overflow on mobile.
6. Keep performance sane: avoid adding heavy deps, avoid re-render loops, keep server/client boundaries, don't fetch more data.
7. Finish with the full verification suite and a concise change summary with before/after screenshot paths.
