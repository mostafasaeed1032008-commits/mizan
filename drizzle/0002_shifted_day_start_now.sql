-- Mizan «ابدأ من الآن» shifted-day window (Additive & Idempotent for Neon Postgres)
-- Stores the logical day started manually and the Fajr timestamp that ends it.
-- Safe to run against an existing database without data loss.

ALTER TABLE app_settings
  ADD COLUMN IF NOT EXISTS shifted_day_date text,
  ADD COLUMN IF NOT EXISTS shifted_day_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS shifted_day_ends_at timestamptz;
