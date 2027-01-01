# ميزان (Mizan) — Personal Daily Accountability & Time-Blocking App

تطبيق ويب شخصي باللغة العربية (`dir="rtl"`) يجمع بين تقويم يومي وأسبوعي مرتبط ديناميكياً بمواقيت الصلاة في **المحمودية، البحيرة، مصر** (البلوكات الخمسة)، وساعة مذاكرة سحابية (`Solo XP Stopwatch`) مع وضع التركيز والنافذة العائمة (`Document Picture-in-Picture`)، وتتبع خاص للعبادات والعادات اليومية، ومتابعة صارمة عبر بوت تيليجرام وتقارير ليلية لصديق موثوق.

---

## Tech Stack ($0/month Cloud Architecture)

- **Framework:** Next.js (App Router, TypeScript, Tailwind CSS v4, Node.js runtime — no Edge runtime)
- **Database:** Neon Serverless Postgres + Drizzle ORM (`src/db/schema.ts`)
- **Prayer Engine:** Aladhan API (`method=5`, Egyptian General Authority of Survey) with pure-JS `adhan` library offline fallback
- **Notifications & Automation:** Telegram Bot Webhook (`/api/telegram/webhook`) + Web Push VAPID (`/api/push/subscribe`, `public/sw.js`) + authenticated 5-minute monitoring while the dashboard is open (`/api/monitoring/tick`)
- **Testing:** Vitest unit/integration tests + Playwright E2E smoke tests

---

## 1. Environment Variables (`.env.example`)

Copy `.env.example` to `.env.local` (or configure in Vercel Project Settings):

```bash
cp .env.example .env.local
```

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon Postgres connection string (`?sslmode=require`) |
| `APP_PASSCODE_HASH` | Legacy production scrypt hash (`scrypt$<salt>$<hash>`); used only while `MIZAN_AUTH_PROVIDER=legacy` |
| `APP_PASSCODE` | Legacy plain passcode convenience fallback for local dev/testing only |
| `AUTH_SECRET` | Random secret (>= 32 chars) for legacy HMAC-SHA256 session cookies (`mizan_session`) |
| `MIZAN_AUTH_PROVIDER` | `legacy` by default; set to `supabase` only after staging Supabase Auth is configured |
| `MIZAN_OWNER_EMAIL` | The single existing owner account allowed to use Supabase OTP during the staged migration |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key; never put a service-role key in the browser or Android app |
| `NEXT_PUBLIC_SUPABASE_AUTH_ENABLED` | Set to `true` with `MIZAN_AUTH_PROVIDER=supabase` to show email OTP login |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key used by `/api/v1/sync/push` and `/api/v1/sync/ack`; never expose it to the browser or APK |
| `NEXT_PUBLIC_APP_URL` | Optional public HTTPS app URL used for Telegram WebApp buttons (falls back to `VERCEL_URL`) |
| `CRON_SECRET` | Secret token verified via `Authorization: Bearer <CRON_SECRET>` on `/api/cron/monitor` |
| `TELEGRAM_BOT_TOKEN` | Bot token from `@BotFather` |
| `TELEGRAM_WEBHOOK_SECRET` | Secret verified via `X-Telegram-Bot-Api-Secret-Token` header on `/api/telegram/webhook` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Optional Web Push VAPID public key |
| `VAPID_PRIVATE_KEY` | Optional Web Push VAPID private key |
| `VAPID_SUBJECT` | Contact URI for Web Push (e.g., `mailto:admin@example.com`) |

Generate `APP_PASSCODE_HASH` locally with Node:

```bash
node -e "const c=require('crypto'),s=c.randomBytes(16).toString('hex'),h=c.scryptSync('YOUR_PIN',s,64).toString('hex');console.log('scrypt$'+s+'$'+h)"
```

Generate optional Web Push VAPID keys:

```bash
npx web-push generate-vapid-keys
```

Use the public and private keys from the same generated pair in the matching environment variables. Web Push requires HTTPS in production; after changing Vercel environment variables, redeploy the app.
The authenticated push-status endpoint checks that the public/private keys match and reports missing, invalid, or mismatched configuration without exposing the private key. The dashboard separately shows whether the current browser is subscribed; the device count is the total saved subscriptions.

### Staged Supabase email OTP

The Supabase login path is restricted to `MIZAN_OWNER_EMAIL`; the app can create that first Auth user through an emailed OTP, but rejects every other email. Configure the staging email template to include the numeric `{{ .Token }}` value, then set the Supabase URL, publishable key, `MIZAN_OWNER_EMAIL`, `MIZAN_AUTH_PROVIDER=supabase`, and `NEXT_PUBLIC_SUPABASE_AUTH_ENABLED=true` together. The old passcode login is disabled when Supabase mode is active. Do not enable this on production until the owner OTP flow, database migration, RLS policies, backup, and restore procedure have been verified; the current Neon tables are still single-user and have not yet been migrated to RLS.

The additive Supabase staging schema for owner profiles, device registration,
and opt-in daily category totals is documented in
[`docs/supabase-sync-foundation.md`](docs/supabase-sync-foundation.md). It is
not applied by the existing Neon/Drizzle setup and does not change the active
database connection.

---

## 2. Local Setup & Verification

```bash
npm install
npx drizzle-kit push
npm run dev
```

Run full verification checks:

```bash
npm test                     # Vitest unit & service tests
npx next typegen             # Next.js route types generation
npm exec tsc -- --noEmit     # Strict TypeScript check
npm run lint                 # ESLint
npm run build                # Production build
npx playwright test          # E2E smoke suite against production server
```

---

## 3. Mizan Muhasaba Engine (المرحلة 1–4)

The app now includes the unified **Mizan Muhasaba Engine** (see `mizan-muhasaba-system.md`, spec `docs/superpowers/specs/2026-12-30-mizan-muhasaba-engine-design.md`, plan `docs/superpowers/plans/2026-12-30-mizan-muhasaba-phase1-plan.md`):

- **Daily Muhasaba (`المحاسبة` tab):** logical Fajr-to-Fajr Cairo day, journal draft, prompt + copy, strict AI JSON evaluation, 3-tap minimal check-in, sub-problems with auto-archive on resolve, legacy `localStorage` import banner.
- **Standards & circles:** 7 standards (`worship`, `character`, `social`, `study`, `income`, `health`, `self_control`) and 25 branches seeded idempotently; editable titles/description/archive, immutable `slug`. Averages exclude `unmentioned`/`not_applicable`; no fake scores for minimal days.
- **Strategies & notes:** `muhasaba_strategies` + `muhasaba_strategy_notes` with Markdown and `[[wikilinks]]`/backlinks.
- **Consequences & Telegram:** `urge_events`, `consequence_state`, `friend_alert_events`, Dead-Man's Switch, 72h Anti-Disarm, single-bot journal prompt/minimal check-in/friend alerts in `monitoring-engine.ts` + `telegram.ts`.
- **Mobile bridge (Neon-only):** `/api/v1/mobile/{pair/code,pair,devices,devices/[id],policy,events}` — Bearer device auth via `mobile-auth.ts`, single round-trip events with `mobile_applied_ops` idempotency, `platform: 'android' | 'windows'`, `mobile_daily_telemetry` PK `(date, device_id)`.
- **Yearly summary:** `/api/muhasaba/yearly` + `YearlySummaryTab`.

Database migrations are additive and idempotent in `drizzle/0003_muhasaba_phase1.sql` and `drizzle/0004_muhasaba_phases2_4.sql` (already applied to the owner's Neon DB: 7 standards, 25 branches, `consequence_state` singleton). On a fresh database apply them in order (or run `npx drizzle-kit push`) after the base schema. Never run destructive migrations against production.

---

## 4. Production Deployment Checklist (Vercel + Neon + Telegram + cron-job.org)

### Step A: Neon Postgres
1. Create a free Neon Postgres project and copy its connection string into `DATABASE_URL`.
2. Push the Drizzle schema (or apply `drizzle/0001` → `0004` in order):
   ```bash
   DATABASE_URL="postgres://..." npx drizzle-kit push
   ```
   *(Initial app settings, 5 default subjects, and 16 private daily habits — including breakfast, lunch, and dinner — seed idempotently on first authenticated request. Muhasaba standards/branches seed via `ensureMuhasabaSeeded` / `drizzle/0003_muhasaba_phase1.sql`.)*

### Step B: Vercel Deployment
1. Import the repository into Vercel (set Root Directory to `accountability-app` if deploying from the parent repository).
2. Add all environment variables (`DATABASE_URL`, `APP_PASSCODE_HASH`, `AUTH_SECRET`, `CRON_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and optional VAPID keys).
3. Deploy to production and verify `/login` accepts your passcode.

### Step C: Telegram BotFather & Webhook Setup
1. Create a bot via `@BotFather` (`/newbot`) and copy the bot token to `TELEGRAM_BOT_TOKEN`.
2. Register the Telegram webhook pointing to your deployed Vercel domain with your secret token:
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{
       "url": "https://<YOUR_VERCEL_DOMAIN>/api/telegram/webhook",
       "secret_token": "<TELEGRAM_WEBHOOK_SECRET>"
     }'
   ```
3. Log in to Mizan, open **📊 التقارير والإعدادات**, generate pairing codes under **ربط بوت تيليجرام**, and send `/start <pairTokenUser>` from your Telegram account and `/start <pairTokenFriend>` from your trusted friend's Telegram account.

### Step D: Monitoring cadence
The authenticated dashboard calls `/api/monitoring/tick` every 5 minutes while it is open. This works on Vercel Hobby but stops when the dashboard is closed. Vercel Hobby cron jobs run only once per day, so always-on monitoring requires a plan or scheduler that supports frequent invocations.

For an explicitly configured always-on scheduler, call `/api/cron/monitor`:
- **URL:** `https://<YOUR_VERCEL_DOMAIN>/api/cron/monitor`
- **Schedule:** Every 5 minutes (`*/5 * * * *`)
- **Method:** `GET` (or `POST`)
- **Header:** `Authorization: Bearer <CRON_SECRET>`

This evaluates active strict study windows (`Block 1`, `Block 3`, and explicit `study_plan` slots inside `Block 2`), skips `Block 4` protected rest and scheduled lessons, triggers 10m idle pings / 15m neglect escalations, watches for 180m runaway stopwatch sessions (by session age), retries pending nightly report deliveries, and locks & dispatches the Nightly Report before sleep.

`vercel.json` defines daily fallback jobs only:
- `/api/cron/monitor` at `15 19 * * *` (UTC, ~21:15 Cairo winter)
- `/api/cron/catchup` at `0 4 * * *` (UTC, ~06:00 Cairo winter / 07:00 summer, post-Fajr catch-up & shifted-day finalization)

### Database migration order (additive & idempotent)
Apply SQL files in `drizzle/` in order against Neon Postgres (take a backup first): `0001_mizan_unified.sql` → `0002_shifted_day_start_now.sql` → `0003_muhasaba_phase1.sql` → `0004_muhasaba_phases2_4.sql` → `0005_fix_mobile_telemetry_fk.sql` (manual telemetry FK fix) → `0006_monitoring_reliability.sql` (tick lease, report delivery state, webhook dedupe, neglect/alert uniqueness, persistent friend consent) → `0007_wave2_constraints_and_indexes.sql` (unique active milestone run per subject, unique sticker per run/stage, telemetry date index) → `0008_unified_score_shield.sql` (DAI v1 `score_config`, `achievement_daily`, `achievement_audit`, `discipline_debt_ledger`, `shield_events`, `shield_daily_telemetry`, device heartbeat/metadata columns, and `consequence_state.debt_balance_min`).
