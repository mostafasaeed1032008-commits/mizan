# Mizan v1.2 Design Spec: Minimal Shareable Report Screenshot Card

**Date:** 2026-11-30  
**Status:** Approved by user ("انطلق")  
**Scope:** Add a minimal, visual daily accountability report card (`ReportShareCard`) with native high-DPI Retina PNG export (`src/lib/report-image.ts`) supporting Download PNG, Copy Image to Clipboard, and Web Share API image sharing (+ desktop clipboard-to-WhatsApp guidance), accessible both in `ReportsAndSettingsView` and via a quick modal trigger in `TopStatusBar`.

## Architecture Decisions
1. **Canvas 2D Native PNG Export (No `html2canvas`)**:
   - Tailwind v4 emits `oklch(...)` CSS colors that break DOM-scraping libraries (`html2canvas`). Rendering via native Canvas 2D (`renderReportCardToBlob`) after awaiting `document.fonts?.ready` shapes Arabic RTL ligatures natively with zero crashes, isolates dark/light card themes cleanly, and renders in `< 50ms` offline at `1280px` width (`2x` DPR).
2. **Strict Privacy Firewall & Read-Only Contract**:
   - Reads only friend-safe `NightlyReportPreviewPayload` fields plus optional same-day study subject durations (computed from `study_sessions` + `subjects`, strictly omitting private worship/habits/Top 3 tasks).
   - Preserves existing `data-testid="nightly-report-preview"` plain text block alongside the new card so copy/WhatsApp text flows remain intact.
3. **1-Click Send UX Across Desktop & Mobile**:
   - `مشاركة الصورة` checks `navigator.canShare({ files })` -> opens native OS share sheet on supported devices; when unsupported (e.g., Windows Chrome desktop), automatically copies the PNG to clipboard (or falls back to download) and guides user to paste directly into WhatsApp.
