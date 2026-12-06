-- Mizan Unified Migration (Additive & Idempotent for Neon Postgres)
-- Safe to run against an existing accountability-app Neon database without data loss.

DO $$
BEGIN
  ALTER TYPE calendar_block_kind ADD VALUE IF NOT EXISTS 'workout';
  ALTER TYPE calendar_block_kind ADD VALUE IF NOT EXISTS 'focus';
  ALTER TYPE calendar_block_kind ADD VALUE IF NOT EXISTS 'sleep';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE calendar_blocks
  ADD COLUMN IF NOT EXISTS end_day_offset integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS blocking_mode text NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE TABLE IF NOT EXISTS mobile_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  platform text NOT NULL DEFAULT 'android',
  token_hash text NOT NULL UNIQUE,
  app_version text,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mobile_pairing_codes (
  code_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mobile_daily_telemetry (
  date text PRIMARY KEY,
  device_id uuid REFERENCES mobile_devices(id) ON DELETE SET NULL,
  total_screen_min integer NOT NULL DEFAULT 0,
  distracting_min integer NOT NULL DEFAULT 0,
  useful_min integer NOT NULL DEFAULT 0,
  budget_limit_min integer NOT NULL DEFAULT 60,
  pickups_count integer NOT NULL DEFAULT 0,
  self_control_saves_count integer NOT NULL DEFAULT 0,
  tamper_count integer NOT NULL DEFAULT 0,
  armed boolean NOT NULL DEFAULT false,
  protection_ok boolean NOT NULL DEFAULT false,
  category_totals_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mobile_applied_ops (
  op_id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES mobile_devices(id) ON DELETE CASCADE,
  op_type text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sleep_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date text NOT NULL UNIQUE,
  bedtime_at timestamptz NOT NULL,
  wake_at timestamptz NOT NULL,
  duration_min integer NOT NULL,
  quality_rating integer NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workout_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date text NOT NULL,
  workout_type text NOT NULL DEFAULT 'custom',
  title text NOT NULL,
  duration_min integer NOT NULL,
  intensity text NOT NULL DEFAULT 'medium',
  calendar_block_id uuid REFERENCES calendar_blocks(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workout_sessions_date_idx ON workout_sessions(date);

CREATE TABLE IF NOT EXISTS xp_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  date text NOT NULL,
  source_type text NOT NULL,
  source_id text,
  delta_xp integer NOT NULL,
  reason_ar text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS xp_ledger_date_idx ON xp_ledger(date);

CREATE TABLE IF NOT EXISTS xp_state (
  id integer PRIMARY KEY DEFAULT 1,
  total_xp integer NOT NULL DEFAULT 0,
  level integer NOT NULL DEFAULT 1,
  current_level_xp integer NOT NULL DEFAULT 0,
  next_level_xp integer NOT NULL DEFAULT 100,
  current_streak_days integer NOT NULL DEFAULT 0,
  best_streak_days integer NOT NULL DEFAULT 0,
  last_active_date text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO xp_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS friend_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid REFERENCES mobile_devices(id) ON DELETE SET NULL,
  change_type text NOT NULL,
  description_ar text NOT NULL,
  reason_ar text NOT NULL,
  payload_json jsonb NOT NULL,
  payload_hash text NOT NULL,
  otp_hash text NOT NULL,
  telegram_message_id integer,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  status text NOT NULL DEFAULT 'ACTIVE',
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
