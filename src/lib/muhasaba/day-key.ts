import type { Database } from '@/db';
import { ensurePrayerDay, type PrayerDayResult } from '@/lib/prayer-day-service';
import { computeAdhanFallback, type PrayerConfig } from '@/lib/prayer-times';
import { addDaysToDateKey, getCairoDateKey, getCairoMinutes } from '@/lib/time';

const DEFAULT_FALLBACK_PRAYER_CFG: PrayerConfig = {
  lat: 31.1839,
  lng: 30.5242,
  method: 5,
  globalOffsetMin: 0,
};

/**
 * Pure Fajr-to-Fajr logical date resolver for the Muhasaba Engine.
 * Before today's Fajr in Africa/Cairo, returns yesterday's dateKey.
 */
export function getMuhasabaDateKey(now: Date, todayFajrMin: number): string {
  const cairoDateKey = getCairoDateKey(now);
  const cairoMinutes = getCairoMinutes(now);
  if (cairoMinutes < todayFajrMin) {
    return addDaysToDateKey(cairoDateKey, -1);
  }
  return cairoDateKey;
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
 * Resolves the active Muhasaba Fajr-to-Fajr `dateKey` and today's `fajrMin`
 * via `ensurePrayerDay`, falling back cleanly to local `adhan` computation.
 */
export async function resolveMuhasabaDateKey(
  now: Date = new Date(),
  options: ResolveMuhasabaDateKeyOptions = {},
): Promise<{ dateKey: string; fajrMin: number }> {
  const cairoDateKey = getCairoDateKey(now);
  const ensureFn = options.ensurePrayerDayImpl ?? ensurePrayerDay;
  let fajrMin: number;

  try {
    const day = await ensureFn(cairoDateKey, options.db ? { db: options.db } : {});
    fajrMin = day.prayers.fajr;
  } catch {
    const fallbackCfg = options.fallbackCfg ?? DEFAULT_FALLBACK_PRAYER_CFG;
    fajrMin = computeAdhanFallback(cairoDateKey, fallbackCfg).fajr;
  }

  return {
    dateKey: getMuhasabaDateKey(now, fajrMin),
    fajrMin,
  };
}
