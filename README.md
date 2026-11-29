# ميزان (Mizan) — Personal Daily Accountability & Time-Blocking App

تطبيق ويب شخصي باللغة العربية (`dir="rtl"`) يجمع بين تقويم يومي وأسبوعي مرتبط ديناميكياً بمواقيت الصلاة في **المحمودية، البحيرة، مصر** (البلوكات الخمسة)، وساعة مذاكرة سحابية (`Solo XP Stopwatch`) مع وضع التركيز والنافذة العائمة (`Document Picture-in-Picture`)، وتتبع خاص للعبادات والعادات اليومية، ومتابعة صارمة عبر بوت تيليجرام وتقارير ليلية لصديق موثوق.

---

## Tech Stack ($0/month Cloud Architecture)

- **Framework:** Next.js (App Router, TypeScript, Tailwind CSS v4, Node.js runtime — no Edge runtime)
- **Database:** Neon Serverless Postgres + Drizzle ORM (`src/db/schema.ts`)
- **Prayer Engine:** Aladhan API (`method=5`, Egyptian General Authority of Survey) with pure-JS `adhan` library offline fallback
- **Notifications & Automation:** Telegram Bot Webhook (`/api/telegram/webhook`) + Web Push VAPID (`/api/push/subscribe`, `public/sw.js`) + external 5-minute cron (`/api/cron/monitor`)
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

### Step D: External 5-Minute Cron (`cron-job.org`)
Because Vercel Hobby supports only once-daily cron jobs, configure a free 5-minute trigger on [cron-job.org](https://cron-job.org) (or Upstash QStash):
- **URL:** `https://<YOUR_VERCEL_DOMAIN>/api/cron/monitor`
- **Schedule:** Every 5 minutes (`*/5 * * * *`)
- **Method:** `GET` (or `POST`)
- **Header:** `Authorization: Bearer <CRON_SECRET>`

This evaluates active strict study windows (`Block 1`, `Block 3`, and explicit `study_plan` slots inside `Block 2`), skips `Block 4` protected rest and scheduled lessons, triggers 10m idle pings / 15m neglect escalations, watches for 180m runaway stopwatch sessions, and locks & dispatches the Nightly Report before sleep.
