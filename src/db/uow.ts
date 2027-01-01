import type { BatchItem } from 'drizzle-orm/batch';
import type { Database } from './index';

/** Extracts a PostgreSQL error code from direct or wrapped Drizzle errors. */
export function getPgErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string') return causeCode;
  }
  return null;
}

/** True when an error is a PostgreSQL unique constraint violation (`23505`). */
export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23505';
}

/**
 * Runs a non-empty list of Drizzle HTTP queries in a single atomic Neon batch
 * transaction (`db.batch`). Falls back to sequential execution only when a test
 * double does not implement `.batch`.
 */
export async function runAtomicBatch<
  const T extends readonly [BatchItem<'pg'>, ...BatchItem<'pg'>[]],
>(db: Database, items: T): Promise<unknown[]> {
  if (typeof (db as { batch?: unknown }).batch === 'function') {
    return (await db.batch(items)) as unknown[];
  }
  const results: unknown[] = [];
  for (const item of items) {
    results.push(await item);
  }
  return results;
}
