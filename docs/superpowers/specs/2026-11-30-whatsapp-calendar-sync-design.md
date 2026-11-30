# Mizan v1.1 Design Spec: WhatsApp Report Sharing, Sleek Calendar & 1:1 Stopwatch–Block Sync

**Date:** 2026-11-30  
**Status:** Approved by user ("تمام انطلق")  
**Scope:** Incremental enhancement over Mizan v1 inside `accountability-app` without altering the 12-table architecture, strict post-report day lock, or private-habit exclusion guarantees.

---

## 1. Goals & User Intent

1. **One-Click WhatsApp Report Sharing (`إرسال التقرير واتساب`):**
   - Provide an effortless 1-click button to open WhatsApp pre-filled with the formatted Arabic nightly report text (`reportPreview.previewText`), allowing the user to pick one or multiple friends/groups immediately (`https://wa.me/?text=...`), plus optional saved WhatsApp friend contacts (`أرقام صحابك على واتساب`) for 1-click direct chats (`https://wa.me/<phone>?text=...`).
   - Strictly preserve the v1 privacy firewall: WhatsApp share text reads exclusively from the friend-safe nightly report payload (`Solo XP`, 5-Block times, excuse status, neglect logs, manual adjustments) — never worship habits, prayers, Qiyam, Adhkar, Quran pages, Dua, or Top 3 tasks.

2. **Sleek Modern Calendar Redesign (`شكل الكالندر الرايق`):**
   - Replace overlapping full-box background borders inside the timeline with a refined Apple Calendar / Notion Calendar aesthetic:
     - Airier hour height (`76px/hr` in Day view, `64px/hr` in Week view) with subtle hour and 30-minute guide lines.
     - 5-Block schedule overview moved into a clean header context strip plus whisper-soft atmospheric lane tints + `3px` accent rails on the timeline edge, eliminating background text collisions.
     - Crisp dual-track Day columns (`المخطط والدروس` vs `المذاكرة الفعلية XP`) with glass/elevated cards, color accent strips, and dark/light parity.
     - Live `"الآن"` current-time horizontal indicator needle across today's column with initial smooth auto-scroll to the active time window.
     - Preserve `section[aria-label="التقويم التفاعلي"]` with `relative z-0 isolate` and all existing `data-testid` hooks for Playwright mobile/desktop stability.

3. **Real-Time 1:1 Stopwatch ↔ Calendar Block Synchronization:**
   - Optional `studySessions.calendarBlockId` foreign key (nullable UUID, `onDelete: 'set null'`) linking sessions either via direct Play click on a planned block card or automatic time-window + subject match when starting from the stopwatch sidebar/bar/focus overlay.
   - **Exact 1:1 Geometric Time Scale:** Live and completed study session bars on the calendar use exact fractional `Africa/Cairo` minutes driven by live `nowMs`, growing smoothly every second at exact pixel height proportional to hour height (`(minutes / 60) * hourHeightPx`), with a minimal `4px` anchor line and attached floating live pill for sub-25-minute sessions so true visual proportion is never distorted by a `22px` minimum box.
   - **Live Planned-Block & 5-Block Progress Synchronization:** Planned `study_plan` cards and `StopwatchSidebar` share pure deterministic math (`src/lib/calendar-sync.ts`) showing live accumulated seconds vs planned target (`e.g. 00:45 / 02:00 • 38%`), remaining time, and active `● متزامن الآن` indicator, while keeping honest real-world `startedAt`..`endedAt` timestamps.

---

## 2. Architecture & Schema Changes

### Database Columns (Same 12 Tables)
1. `appSettings.whatsappFriendsJson`: `jsonb('whatsapp_friends_json').$type<WhatsAppFriendContact[]>().notNull().default([])`
   - `WhatsAppFriendContact = { id: string; name: string; phone: string }`
2. `studySessions.calendarBlockId`: `uuid('calendar_block_id').references(() => calendarBlocks.id, { onDelete: 'set null' })`

### Key Modules
- **`src/lib/whatsapp.ts`**: Pure WhatsApp phone normalizer (auto-converting Egyptian `01xxxxxxxxx` → `201xxxxxxxxx`, supporting 8–15 digit international numbers) and URL builder (`buildWhatsAppShareUrl`).
- **`src/lib/calendar-sync.ts`**: Pure Cairo fractional time helpers, live session injection (`mergeLiveStopwatchIntoDaySessions`), direct + non-double-counted overlap block progress math (`computeBlockSyncSummaries`), and 5-Block breakdown calculation.
- **`src/lib/stopwatch-service.ts` & `src/lib/calendar-service.ts`**: Support optional `calendarBlockId` in `startStopwatch`, `lapStopwatch` atomic CTE, `addManualAdjustment`, and `CalendarStudySessionItem`.
- **`src/components/CalendarCanvas.tsx` & `StopwatchSidebar.tsx` & `TopStatusBar.tsx` & `ReportsAndSettingsView.tsx`**: Sleek UI overhaul + live sync + 1-click WhatsApp triggers.

---

## 3. Non-Goals & Constraints
- No paid WhatsApp Business API integration (browser-native `wa.me` links cover immediate multi-friend/group sharing cleanly).
- Never auto-modify/shift user's planned block start/end times in DB when starting stopwatch — accountability records true study timestamps honestly alongside live block completion progress.
- All unit tests, TypeScript check, ESLint, Next production build, Playwright E2E, live Neon `drizzle-kit push`, and live Vercel production deploy + HTTP verification must pass before completion.
