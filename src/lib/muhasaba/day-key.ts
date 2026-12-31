import { getDb, type Database } from '@/db';
import {
  DEFAULT_FALLBACK_PRAYER_CFG,
  getFajrDateKey,
  resolveLogicalDay,
} from '@/lib/logical-day';
import type { PrayerDayResult } from '@/lib/prayer-day-service';
import type { PrayerConfig } from '@/lib/prayer-times';

/**
 * Pure Fajr-to-Fajr logical date resolver (kept for callers/tests of the
 * Muhasaba engine; the canonical implementation lives in `@/lib/logical-day`).
 * Before today's Fajr in Africa/Cairo, returns yesterday's dateKey.
 */
export function getMuhasabaDateKey(now: Date, todayFajrMin: number): string {
  return getFajrDateKey(now, todayFajrMin);
}

export interface ResolveMuhasabaDateKeyOptions {
  db?: Database;
  fallbackCfg?: PrayerConfig;
  ensurePrayerDayImpl?: (
    dateKey: string,
    options?: { db?: Database },
  ) => Promise<Pick<PrayerDayResult, 'prayers'>>;
}

/**
 * Resolves the unified logical date key (Fajr-to-Fajr plus shifted-day override)
 * and today's `fajrMin`. Kept as a thin compatibility wrapper over
 * `resolveLogicalDay`; new code should import `resolveLogicalDay` directly.
 */
export async function resolveMuhasabaDateKey(
  now: Date = new Date(),
  options: ResolveMuhasabaDateKeyOptions = {},
): Promise<{ dateKey: string; fajrMin: number }> {
  // Unit tests inject a custom ensurePrayerDayImpl without a database; in that
  // case do not touch the default DB just to read shifted-day settings.
  const useDefaultDb = !options.db && !options.ensurePrayerDayImpl;
  const db = options.db ?? (useDefaultDb ? getDb() : undefined);
  const logical = await resolveLogicalDay(now, {
    db,
    ensurePrayerDayImpl: options.ensurePrayerDayImpl,
    fallbackCfg: options.fallbackCfg ?? DEFAULT_FALLBACK_PRAYER_CFG,
  });
  return { dateKey: logical.key, fajrMin: logical.fajrMin };
}
