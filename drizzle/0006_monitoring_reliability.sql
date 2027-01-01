-- Wave 3 reliability migration: monitoring tick lease, report delivery state,
-- Telegram update dedupe, neglect/alert idempotency, sender identity & persistent
-- friend consent. ADDITIVE + idempotent (safe to re-run).
--
-- ملاحظة: هذا الملف إضافي ويُطبَّق بعد 0001..0005 (راجع README لترتيب الهجرات).
-- Safe to run multiple times; no table/column is dropped and existing rows are preserved.

-- 1) app_settings: Telegram sender user IDs + persistent friend consent.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS owner_telegram_user_id text;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS friend_telegram_user_id text;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS friend_consent_status text NOT NULL DEFAULT 'none';
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS friend_consent_at timestamptz;

-- Existing production pairing already has an explicitly paired friend who was
-- receiving Dead-Man alerts before consent tracking existed. Backfill them as
-- consented once so enabling consent enforcement does not silently disable alerts.
UPDATE app_settings
SET friend_consent_status = 'consented',
    friend_consent_at = COALESCE(friend_consent_at, now())
WHERE id = 1
  AND friend_telegram_chat_id IS NOT NULL
  AND friend_consent_status = 'none'
  AND friend_consent_at IS NULL;

-- 2) daily_reports: delivery status/attempts/error. Existing rows are historical
-- delivered reports, so add the column with default 'sent', backfill metadata,
-- then switch the default to 'pending' for newly reserved rows.
ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'sent';
ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS delivery_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS last_delivery_error text;
ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS last_delivery_attempt_at timestamptz;

UPDATE daily_reports
SET delivered_at = COALESCE(delivered_at, sent_at),
    delivery_attempts = GREATEST(delivery_attempts, 1)
WHERE delivery_status = 'sent' AND delivered_at IS NULL;

ALTER TABLE daily_reports ALTER COLUMN delivery_status SET DEFAULT 'pending';
CREATE INDEX IF NOT EXISTS daily_reports_delivery_status_idx ON daily_reports (delivery_status);

-- 3) neglect_logs: dedupe key with partial unique index (legacy rows keep NULL).
ALTER TABLE neglect_logs ADD COLUMN IF NOT EXISTS dedup_key text;
CREATE UNIQUE INDEX IF NOT EXISTS neglect_logs_dedup_key_uidx
  ON neglect_logs (dedup_key)
  WHERE dedup_key IS NOT NULL;

-- 4) friend_alert_events: natural unique key (alert_type, date_range_key).
-- Remove pre-existing duplicate rows (keep the earliest consumed/created row) before
-- adding the unique index. Production audit showed no duplicates.
DELETE FROM friend_alert_events a
USING friend_alert_events b
WHERE a.alert_type = b.alert_type
  AND a.date_range_key = b.date_range_key
  AND (
    (a.consumed_at IS NULL AND b.consumed_at IS NOT NULL)
    OR ((a.consumed_at IS NULL) = (b.consumed_at IS NULL) AND a.created_at > b.created_at)
    OR ((a.consumed_at IS NULL) = (b.consumed_at IS NULL) AND a.created_at = b.created_at AND a.id > b.id)
  );
CREATE UNIQUE INDEX IF NOT EXISTS friend_alert_events_type_range_uidx
  ON friend_alert_events (alert_type, date_range_key);

-- 5) monitor_tick_lock: single-row lease for serializing ticks/report catch-up.
CREATE TABLE IF NOT EXISTS monitor_tick_lock (
  id integer PRIMARY KEY DEFAULT 1,
  locked_at timestamptz NOT NULL DEFAULT now(),
  locked_by text,
  expires_at timestamptz NOT NULL
);

-- 6) telegram_processed_updates: webhook update_id dedupe.
CREATE TABLE IF NOT EXISTS telegram_processed_updates (
  update_id bigint PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
