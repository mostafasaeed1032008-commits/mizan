import { sql } from 'drizzle-orm';
import type { Database } from './index';

const extendedSchemaByDb = new WeakMap<Database, Promise<void>>();

/**
 * Idempotently upgrades an existing Neon Postgres database with the
 * `daily_activities` table and new `app_settings` accountability columns so
 * deployments never fail even if `drizzle-kit push` has not been run yet.
 */
export async function ensureExtendedSchema(db: Database): Promise<void> {
  const candidate = db as { execute?: unknown; $client?: unknown };
  if (typeof candidate.execute !== 'function' || typeof candidate.$client !== 'function') {
    return;
  }

  const cached = extendedSchemaByDb.get(db);
  if (cached) {
    return cached;
  }

  const run = (async () => {
    await db.execute(
      sql`ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS max_daily_meals integer NOT NULL DEFAULT 3`
    );
    await db.execute(
      sql`ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS idle_ping_minutes integer NOT NULL DEFAULT 5`
    );
    await db.execute(
      sql`ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS friend_alert_all_blocks boolean NOT NULL DEFAULT true`
    );
    await db.execute(
      sql`ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS monitor_block2_always boolean NOT NULL DEFAULT true`
    );
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS daily_activities (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        date text NOT NULL,
        kind text NOT NULL,
        title text NOT NULL,
        note text,
        duration_min integer NOT NULL,
        started_at timestamptz NOT NULL DEFAULT now(),
        planned_end_at timestamptz NOT NULL,
        ended_at timestamptz,
        source text NOT NULL DEFAULT 'web'
      )
    `);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS daily_activities_date_idx ON daily_activities (date)`
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS daily_activities_open_idx ON daily_activities (ended_at)`
    );
  })().catch((err) => {
    extendedSchemaByDb.delete(db);
    throw err;
  });

  extendedSchemaByDb.set(db, run);
  return run;
}
