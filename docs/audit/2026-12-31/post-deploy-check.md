# Post-deploy check — 2027-01-02 (Cairo)

Verified locally against production (`https://mizan-accountability.vercel.app`, commit `8d38666` on `main`).

## Verified green

- **App verification:** `npx tsc --noEmit` clean; `npm test` = 50 files / 303 tests passed; `npm run lint` = 0 errors; `npm run build` succeeded (all routes).
- **Production routes (unauthenticated probes):** `/login` 200; `/api/achievement`, `/api/achievement/recompute`, `/api/achievement/focus-mission`, `/api/cron/monitor`, `/api/telegram/webhook` all return 401 (new routes are deployed, auth still fail-closed); `/` redirects to login.
- **Neon migrations:** `0006`, `0007`, `0008` applied — `monitor_tick_lock`, `telegram_processed_updates`, `score_config`, `achievement_daily`, `achievement_audit`, `discipline_debt_ledger`, `shield_events`, `shield_daily_telemetry` exist; `consequence_state.debt_balance_min` present. No destructive changes; existing data preserved (`daily_reports` = 31 rows).
- **Fresh backup:** `.backups/neon-backup-2027-01-01T23-16-25-077Z.json.gz` (42 public tables, 967 rows; git-excluded, local only).
- **Telegram webhook:** host `mizan-accountability.vercel.app`, pending updates 0, no last error recorded.
- **Laptop shield (sibling folder, no git):** Go tests all packages ok; JS filter tests 0 failures; installed `mizan-shield.exe` hash matches the freshly built binary and the process is running. Smart filtering is in place: productive-domain allowlist (exact/subdomain, e.g. `github.com`, `stackoverflow.com`, MDN) has priority over keyword/title checks in the extension, Go filter, and window classifier; the Arabic `نيك` fragment false-positive issue is handled by the generated keyword data/tests.
- **Android (sibling repo `mizan-android`):** `gradlew testDebugUnitTest` = 95 tests, 0 failures. **Note:** the new shield/mobile-bridge work is still uncommitted in that repo — needs owner review/commit and an APK build before distribution.

## Pending owner actions / decisions

1. **Pair devices:** DONE for the laptop shield on 2027-01-02 — agent paired via one-time code through its loopback `/api/pair`, now sends heartbeat + policy ack + `shield_daily_telemetry` (hosts active, 76,843 blocked lines; `protection_status: degraded` because `extension_active` detection is false until Edge updates to extension 1.2.0 and the browser restarts). Signed CRX 1.2.0 rebuilt from the current repo files and published to the local update channel (`%LOCALAPPDATA%\MizanShield\keyword-filter\updates.xml`); Brave loads the repo extension directly. **Android pairing still pending** — install the APK and pair from the phone (code from ConsequencesPanel).
2. **External 5-minute cron:** confirm the external scheduler (cron-job.org or similar) calls `/api/cron/monitor` every 5 minutes with `Authorization: Bearer <CRON_SECRET>`. Vercel Hobby crons in `vercel.json` are daily fallbacks only.
3. **DAI defaults:** live scoring currently uses the code defaults because `score_config` has no row yet (360 min study target, weights 25/30/15/10/10/10, pass ≥60). First computed day: 2027-01-01 = 31 (failing, provisional). Tune them in `score_config` when ready; remember the 72h cooling-off design for loosening rules.
4. **Decisions still open:** Supabase/Windows sync fate (T14.3: complete or freeze), historical day-key normalization, and whether the friend receives the existing Dead-Man alerts only (current production behavior) — see master plan §16.
5. **Friend consent:** the already-paired friend was backfilled to `consented` by migration 0006 so existing Dead-Man alerts keep working; `/stop_partner` remains available.
