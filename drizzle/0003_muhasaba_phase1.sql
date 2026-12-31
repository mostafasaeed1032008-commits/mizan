-- Mizan Muhasaba Engine — Phase 1 (Additive & Idempotent for Neon Postgres)
-- Safe to run repeatedly on an existing database without touching legacy tables.

CREATE TABLE IF NOT EXISTS muhasaba_standards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  color_token text NOT NULL DEFAULT 'emerald',
  sort_order integer NOT NULL DEFAULT 0,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS muhasaba_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  standard_id uuid NOT NULL REFERENCES muhasaba_standards(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS muhasaba_branches_standard_idx
  ON muhasaba_branches (standard_id);

CREATE TABLE IF NOT EXISTS daily_muhasaba_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date text NOT NULL UNIQUE,
  entry_mode text NOT NULL DEFAULT 'full_ai',
  minimal_checkin_json jsonb,
  journal_text text NOT NULL DEFAULT '',
  ai_summary text,
  what_worked text,
  biggest_excuse text,
  tomorrow_action text,
  priority_standard_id uuid REFERENCES muhasaba_standards(id) ON DELETE SET NULL,
  follow_up_questions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw_ai_json jsonb,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS muhasaba_branch_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES daily_muhasaba_reports(id) ON DELETE CASCADE,
  date text NOT NULL,
  branch_id uuid NOT NULL REFERENCES muhasaba_branches(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'unmentioned',
  score integer,
  note text,
  ai_question text
);

CREATE UNIQUE INDEX IF NOT EXISTS muhasaba_branch_scores_report_branch_idx
  ON muhasaba_branch_scores (report_id, branch_id);

CREATE INDEX IF NOT EXISTS muhasaba_branch_scores_date_idx
  ON muhasaba_branch_scores (date);

CREATE TABLE IF NOT EXISTS muhasaba_sub_problems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  standard_id uuid REFERENCES muhasaba_standards(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active',
  progress integer NOT NULL DEFAULT 0,
  opened_date text NOT NULL,
  resolved_date text,
  is_archived boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS muhasaba_sub_problems_archived_idx
  ON muhasaba_sub_problems (is_archived, status);
