-- Wave 2 additive & idempotent constraints/indexes migration.
-- Verified zero duplicate rows on production Neon before creating unique indexes.
-- Safe to re-run; no table or column is dropped.

-- 1) Prevent multiple active solve milestone runs for the same subject.
CREATE UNIQUE INDEX IF NOT EXISTS milestone_runs_active_subject_uidx
  ON milestone_runs (subject_id)
  WHERE is_active = true AND subject_id IS NOT NULL;

-- 2) Prevent duplicate sticker awards for the same (run_id, stage).
CREATE UNIQUE INDEX IF NOT EXISTS earned_stickers_run_stage_uidx
  ON earned_stickers (run_id, stage)
  WHERE run_id IS NOT NULL;

-- 3) Index mobile daily telemetry by date for fast dashboard/reporting scans.
CREATE INDEX IF NOT EXISTS mobile_daily_telemetry_date_idx
  ON mobile_daily_telemetry (date);
