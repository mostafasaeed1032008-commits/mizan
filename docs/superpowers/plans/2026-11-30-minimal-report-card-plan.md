# Mizan v1.2 Minimal Report Card Implementation Plan

> **For agentic workers:** Executing inline via `superpowers:executing-plans` on `feat/mizan-v1.2`, followed by read-only whole-branch review, verification, merge, and Vercel production deploy.

**Goal:** Render a minimal visual nightly accountability card and export it as a Retina PNG screenshot ready to download, copy to clipboard, or share to WhatsApp.

**Spec:** [2026-11-30-minimal-report-card-design.md](../specs/2026-11-30-minimal-report-card-design.md)

## Review Focus
1. Canvas 2D PNG exporter separates pure layout/metrics logic (`computeReportCardMetrics`, `buildSubjectStudyBreakdown`) from DOM Canvas drawing so non-browser Vitest tests verify math, block shares, subject aggregation, and privacy exclusion cleanly.
2. Bidirectional Arabic RTL + tabular numeric labels (`HH:MM / HH:MM`, `YYYY-MM-DD`) render cleanly without glyph reversal and safely handle missing `document.fonts` or `ClipboardItem` APIs in older/headless browsers.
3. No private habit/prayer/Top-3 fields enter `ReportShareCard` or PNG output even when user logged habits on the same date.
4. Screenshot modal in `TopStatusBar` / `DashboardClient` closes cleanly on Escape/backdrop click and preserves existing top bar controls without crowding mobile widths.

---

### Task 1: Pure Report Card Metrics, Subject Aggregation & PNG Renderer (`src/lib/report-image.ts`)
- Write failing unit tests in `src/lib/__tests__/report-image.test.ts` covering `buildSubjectStudyBreakdown`, `computeReportCardMetrics`, `formatReportImageFilename`, and privacy sanity checks.
- Run Vitest -> observe RED failure.
- Implement `src/lib/report-image.ts` (pure calculation helpers + Retina Canvas 2D card renderer + Clipboard/Download/Share helpers).
- Verify Vitest GREEN.

### Task 2: Visual `ReportShareCard` Component (`src/components/ReportShareCard.tsx`)
- Build sleek minimal Apple/Raycast-inspired RTL card (Dark & Light card toggle, Hero Solo XP stat + progress track, Subject breakdown chips, 3-Block breakdown bars, Wake/Sleep & Integrity badges) plus Share Image / Copy Image / Download PNG toolbar with helpful status feedback.

### Task 3: Integrate in `ReportsAndSettingsView`, `TopStatusBar` & `DashboardClient` + Tests & Production Deploy
- Wire subject breakdown + screenshot card & quick modal cleanly in `DashboardClient`, `TopStatusBar`, and `ReportsAndSettingsView`.
- Add Playwright E2E assertions in `tests/e2e/smoke.spec.ts` verifying visual report card rendering, theme switch, download/copy/share actions without private worship data, and quick modal trigger.
- Run full `npm test && npx next typegen && npm exec tsc -- --noEmit && npm run lint && npm run build && npx playwright test`.
- Dispatch fresh read-only final reviewer, fix any Critical/Important findings via TDD, merge to `main`, deploy live with `vercel --prod --yes`, and verify live production URLs.
