-- Mizan Muhasaba Phases 2-4 additive, idempotent Neon Postgres migration.
-- Apply manually ONLY after owner approval (`psql` / Neon SQL Editor).

-- 1. Phase 2 monitoring_state additive columns
ALTER TABLE monitoring_state
  ADD COLUMN IF NOT EXISTS awaiting_muhasaba_journal boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS muhasaba_prompt_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_friend_delivery_error text,
  ADD COLUMN IF NOT EXISTS last_friend_delivery_at timestamptz,
  ADD COLUMN IF NOT EXISTS friend_consent_status text NOT NULL DEFAULT 'none';

-- 2. Phase 2 urge_events (100% owner-private)
CREATE TABLE IF NOT EXISTS urge_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL DEFAULT 'rumination',
  outcome text NOT NULL,
  rewarded boolean NOT NULL DEFAULT false,
  rewarded_minutes integer NOT NULL DEFAULT 0,
  trigger_tag text,
  minutes_to_recover integer,
  note text
);
CREATE INDEX IF NOT EXISTS urge_events_date_idx ON urge_events (date);

-- 3. Phase 2 consequence_state singleton (id = 1)
CREATE TABLE IF NOT EXISTS consequence_state (
  id integer PRIMARY KEY DEFAULT 1,
  leisure_balance_min integer NOT NULL DEFAULT 0,
  strict_lock_until timestamptz,
  pending_kaffara_json jsonb,
  future_self_pledge text NOT NULL DEFAULT 'قوم فورًا من مكانك — 5 دقايق بعيد عن الشاشة تساوي أيام ندم.',
  dead_man_enabled boolean NOT NULL DEFAULT true,
  dead_man_threshold_days integer NOT NULL DEFAULT 2,
  pass_threshold_pct integer NOT NULL DEFAULT 60,
  min_standards_covered integer NOT NULL DEFAULT 4,
  excuse_dead_man_monthly_cap integer NOT NULL DEFAULT 3,
  min_day_cap_per_week integer NOT NULL DEFAULT 2,
  max_rewarded_resists_per_day integer NOT NULL DEFAULT 2,
  dead_man_last_alert_date text,
  night_curfew_offset_min integer NOT NULL DEFAULT 30,
  pending_rule_changes_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  friend_delivery_fail_count integer NOT NULL DEFAULT 0,
  friend_last_delivery_error text,
  friend_last_delivery_error_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO consequence_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 4. Phase 2 process-only friend_alert_events
CREATE TABLE IF NOT EXISTS friend_alert_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  short_id text NOT NULL UNIQUE,
  alert_type text NOT NULL,
  date_range_key text NOT NULL,
  telegram_message_id integer,
  status text NOT NULL DEFAULT 'sent',
  consumed_at timestamptz,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Phase 3 muhasaba_strategies
CREATE TABLE IF NOT EXISTS muhasaba_strategies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  adoption_stage text NOT NULL DEFAULT 'idea',
  linked_standard_id uuid REFERENCES muhasaba_standards (id) ON DELETE SET NULL,
  steps_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  is_archived boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Phase 3 muhasaba_strategy_notes
CREATE TABLE IF NOT EXISTS muhasaba_strategy_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_id uuid REFERENCES muhasaba_strategies (id) ON DELETE SET NULL,
  standard_id uuid REFERENCES muhasaba_standards (id) ON DELETE SET NULL,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  source_label text,
  body_md text NOT NULL DEFAULT '',
  tags_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  linked_slugs_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS muhasaba_strategy_notes_strategy_idx ON muhasaba_strategy_notes (strategy_id);
CREATE INDEX IF NOT EXISTS muhasaba_strategy_notes_standard_idx ON muhasaba_strategy_notes (standard_id);

-- 7. Composite PK upgrade for mobile_daily_telemetry: (date) -> (date, device_id)
-- Safe only when existing rows have non-null device_id (or drops orphaned NULL device_id rows cleanly).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
     AND tc.table_schema = kcu.table_schema
    WHERE tc.table_name = 'mobile_daily_telemetry'
      AND tc.constraint_type = 'PRIMARY KEY'
    GROUP BY tc.constraint_name
    HAVING count(*) = 1
  ) THEN
    DELETE FROM mobile_daily_telemetry WHERE device_id IS NULL;
    ALTER TABLE mobile_daily_telemetry ALTER COLUMN device_id SET NOT NULL;
    ALTER TABLE mobile_daily_telemetry DROP CONSTRAINT IF EXISTS mobile_daily_telemetry_pkey;
    ALTER TABLE mobile_daily_telemetry ADD CONSTRAINT mobile_daily_telemetry_pkey PRIMARY KEY (date, device_id);
  END IF;
END $$;
