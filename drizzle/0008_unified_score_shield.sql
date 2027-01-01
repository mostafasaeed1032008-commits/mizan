-- Wave 9 (Unified Score + Shield + Ecosystem Integration) additive & idempotent migration.
-- Safe to re-run; preserves all existing tables and rows without destructive changes.

-- 1) Singleton DAI scoring & adaptive debt/shield configuration (id = 1).
CREATE TABLE IF NOT EXISTS score_config (
  id integer PRIMARY KEY DEFAULT 1,
  weights_json jsonb NOT NULL DEFAULT '{"prayers":25,"study":30,"habits":15,"topTasks":10,"muhasaba":10,"discipline":10}'::jsonb,
  study_target_min integer NOT NULL DEFAULT 360,
  pass_threshold integer NOT NULL DEFAULT 60,
  debt_per_point double precision NOT NULL DEFAULT 1,
  max_daily_repay integer NOT NULL DEFAULT 30,
  base_leisure_cap_min integer NOT NULL DEFAULT 60,
  floor_leisure_cap_min integer NOT NULL DEFAULT 10,
  bonus_cap_min integer NOT NULL DEFAULT 15,
  curfew_offsets_json jsonb NOT NULL DEFAULT '{"standard":0,"weak":30,"failing":60}'::jsonb,
  blocklist_tier_rules_json jsonb NOT NULL DEFAULT '{"allowDomains":[],"focusBlockDomains":["youtube.com/shorts","instagram.com","tiktok.com","facebook.com","x.com","twitter.com","reddit.com"]}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2) Computed daily achievement index (DAI v1) snapshots & lock state.
CREATE TABLE IF NOT EXISTS achievement_daily (
  date text PRIMARY KEY,
  score integer NOT NULL DEFAULT 0,
  tier text NOT NULL DEFAULT 'weak',
  breakdown_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  shortfall_pts integer NOT NULL DEFAULT 0,
  debt_added_min integer NOT NULL DEFAULT 0,
  debt_repaid_min integer NOT NULL DEFAULT 0,
  debt_forgiven_min integer NOT NULL DEFAULT 0,
  debt_balance_after integer NOT NULL DEFAULT 0,
  policy_version text,
  status text NOT NULL DEFAULT 'provisional',
  version integer NOT NULL DEFAULT 1,
  computed_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz
);

-- 3) Append-only audit trail for DAI recomputes, corrections, locks, and rule changes.
CREATE TABLE IF NOT EXISTS achievement_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date text NOT NULL,
  kind text NOT NULL,
  reason text NOT NULL DEFAULT '',
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS achievement_audit_date_idx ON achievement_audit (date);

-- 4) Append-only discipline debt ledger.
CREATE TABLE IF NOT EXISTS discipline_debt_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date text NOT NULL,
  delta_min integer NOT NULL,
  reason text NOT NULL,
  balance_after integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS discipline_debt_ledger_date_idx ON discipline_debt_ledger (date);

-- 5) Idempotent shield events (tamper, heartbeat, policy_ack, false_positive, block summary).
CREATE TABLE IF NOT EXISTS shield_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL REFERENCES mobile_devices(id) ON DELETE cascade,
  op_id uuid NOT NULL UNIQUE,
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shield_events_device_occurred_idx ON shield_events (device_id, occurred_at);

-- 6) Aggregate-only daily laptop/companion shield telemetry; composite PK (date, device_id).
CREATE TABLE IF NOT EXISTS shield_daily_telemetry (
  date text NOT NULL,
  device_id uuid NOT NULL REFERENCES mobile_devices(id) ON DELETE cascade,
  focus_min integer NOT NULL DEFAULT 0,
  distraction_min integer NOT NULL DEFAULT 0,
  communication_min integer NOT NULL DEFAULT 0,
  games_min integer NOT NULL DEFAULT 0,
  other_min integer NOT NULL DEFAULT 0,
  keyword_blocks integer NOT NULL DEFAULT 0,
  media_blocks integer NOT NULL DEFAULT 0,
  tab_closes integer NOT NULL DEFAULT 0,
  tamper_attempts integer NOT NULL DEFAULT 0,
  hosts_active boolean,
  extension_active boolean,
  agent_version text,
  rules_version text,
  policy_version_acked text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date, device_id)
);
CREATE INDEX IF NOT EXISTS shield_daily_telemetry_date_idx ON shield_daily_telemetry (date);

-- 7) Additive shield metadata columns on mobile_devices.
ALTER TABLE mobile_devices ADD COLUMN IF NOT EXISTS policy_version text;
ALTER TABLE mobile_devices ADD COLUMN IF NOT EXISTS shield_version text;
ALTER TABLE mobile_devices ADD COLUMN IF NOT EXISTS last_heartbeat_at timestamptz;
ALTER TABLE mobile_devices ADD COLUMN IF NOT EXISTS protection_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE mobile_devices ADD COLUMN IF NOT EXISTS metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 8) Separate discipline debt balance on singleton consequence_state.
ALTER TABLE consequence_state ADD COLUMN IF NOT EXISTS debt_balance_min integer NOT NULL DEFAULT 0;
