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
| `APP_PASSCODE_HASH` | Production scrypt hash (`scrypt$<salt>$<hash>`); generate with snippet below |
| `APP_PASSCODE` | Plain passcode convenience fallback for local dev/testing only |
| `AUTH_SECRET` | Random secret (>= 32 chars) for HMAC-SHA256 session cookies (`mizan_session`) |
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

## 3. Production Deployment Checklist (Vercel + Neon + Telegram + cron-job.org)

### Step A: Neon Postgres
1. Create a free Neon Postgres project and copy its connection string into `DATABASE_URL`.
2. Push the Drizzle schema:
   ```bash
   DATABASE_URL="postgres://..." npx drizzle-kit push
   ```
   *(Initial app settings, 5 default subjects, and 13 private daily habits seed idempotently on first authenticated request.)*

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

### Step D: Continuous 24/7 Monitoring (`cron-job.org`) & AI Studio Publish vs. Vercel
The authenticated dashboard calls `/api/monitoring/tick` automatically while it is open, **and** Telegram bot commands (`/study`, `/subject`, `/stop`, `/meal`, `/family`, `/prayer`, `/status`, `/today`, `/yesterday`) respond instantaneously whenever the webhook is registered.

However, serverless platforms (both **Vercel Hobby** and **AI Studio Cloud Run Publish**) only wake up on incoming HTTP requests—so if you close the browser tab during a study block, you need a free external 5-minute pinger (such as [cron-job.org](https://cron-job.org)):

- **URL:** `https://<YOUR_DEPLOYED_DOMAIN>/api/cron/monitor`
- **Schedule:** Every 5 minutes (`*/5 * * * *`)
- **Method:** `GET` (or `POST`)
- **Header:** `Authorization: Bearer <CRON_SECRET>`

#### Publishing Directly from AI Studio vs. Vercel
- **AI Studio Publish (Cloud Run):** Fully reliable for daily use **once** you configure `DATABASE_URL` (Neon Postgres), `APP_PASSCODE_HASH` (or `APP_PASSCODE`), `AUTH_SECRET`, `CRON_SECRET`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_WEBHOOK_SECRET` in AI Studio **Secrets**, set your Telegram webhook to the published `.run.app` URL, and add the 5-minute `cron-job.org` job above. Zero GitHub push or Vercel redeploy hops needed after edits.
- **GitHub + Vercel:** Every project file remains cleanly structured and portable—download/push to GitHub anytime and import into Vercel with the same environment variables.

#### What the Smart Monitoring Engine Evaluates
1. Evaluates active strict study windows (`Block 1`, `Block 2` when `monitorBlock2Always` is enabled or inside `study_plan`, and `Block 3`), automatically respecting prayer buffers (`15m`), scheduled lessons, approved excuses, and active tracked activities (`meal` up to `3/day`, `prayer`, `side_task` like helping family, `break`).
2. Sends an interactive Telegram ping + Web Push after `idlePingThresholdMin` minutes (default `5m`) with 1-tap buttons to start studying, switch subject, log a meal (`X/3`), log family help (`30m`), log prayer (`15m`), or break (`15m`).
3. Escalates to **both** the user and paired friend (when `friendAlertAllBlocks` is active, default `true`) after `15m` unanswered, runs 180m runaway stopwatch checks, and dispatches the nightly screenshot report before sleep.
