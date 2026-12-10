import { eq, inArray } from 'drizzle-orm';
import { appSettings, getDb, prayerDays, type Database } from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  resolveDailyPrayerTimes,
  type PrayerConfig,
  type PrayerMinutes,
} from './prayer-times';
import {
  computeFiveBlocks,
  type DailyBlock,
  type PrayerBuffer,
  type ScheduleConfig,
  type ScheduleResult,
} from './schedule';
import { addDaysToDateKey } from './time';

interface CachedBlocksPayload {
  overnightSleepMin: number;
  needsNapWarning: boolean;
  blocks: DailyBlock[];
  prayerBuffers: PrayerBuffer[];
  settingsSignature: string;
}

export interface PrayerDayResult extends ScheduleResult {
  date: string;
  prayers: PrayerMinutes;
  /** True when the day was started manually via «ابدأ من الآن» and ends at Fajr. */
  isShiftedDay?: boolean;
  isExcused: boolean;
  excuseReason: string | null;
  excusedAt: string | null;
}

export interface EnsurePrayerDayOptions {
  db?: Database;
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
  prefetchedSettings?: typeof appSettings.$inferSelect;
  prefetchedRows?: Map<string, typeof prayerDays.$inferSelect>;
}

function buildSettingsSignature(
  prayerCfg: PrayerConfig,
  scheduleCfg: ScheduleConfig
): string {
  return JSON.stringify({
    lat: prayerCfg.lat,
    lng: prayerCfg.lng,
    method: prayerCfg.method,
    globalOffsetMin: prayerCfg.globalOffsetMin,
    offsets: prayerCfg.offsets ?? {},
    wakeOffsetMin: scheduleCfg.wakeOffsetMin,
    sleepTargetMin: scheduleCfg.sleepTargetMin,
  });
}

function parseCachedBlocksPayload(raw: unknown): CachedBlocksPayload | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.overnightSleepMin !== 'number' ||
    typeof obj.needsNapWarning !== 'boolean' ||
    !Array.isArray(obj.blocks) ||
    !Array.isArray(obj.prayerBuffers) ||
    typeof obj.settingsSignature !== 'string'
  ) {
    return null;
  }
  return {
    overnightSleepMin: obj.overnightSleepMin,
    needsNapWarning: obj.needsNapWarning,
    blocks: obj.blocks as DailyBlock[],
    prayerBuffers: obj.prayerBuffers as PrayerBuffer[],
    settingsSignature: obj.settingsSignature,
  };
}

function mapRowToResult(
  row: typeof prayerDays.$inferSelect,
  cached: CachedBlocksPayload
): PrayerDayResult {
  return {
    date: row.date,
    prayers: {
      fajr: row.fajrMin,
      sunrise: row.sunriseMin,
      dhuhr: row.dhuhrMin,
      asr: row.asrMin,
      maghrib: row.maghribMin,
      isha: row.ishaMin,
    },
    wakeMin: row.wakeMin,
    sleepMin: row.sleepMin,
    overnightSleepMin: cached.overnightSleepMin,
    needsNapWarning: cached.needsNapWarning,
    blocks: cached.blocks,
    prayerBuffers: cached.prayerBuffers,
    isExcused: row.isExcused,
    excuseReason: row.excuseReason,
    excusedAt: row.excusedAt ? row.excusedAt.toISOString() : null,
  };
}

async function resolveTomorrowFajrMin(
  db: Database,
  tomorrowKey: string,
  prayerCfg: PrayerConfig,
  settingsSignature: string,
  forceRefresh: boolean,
  fetchImpl?: typeof fetch,
  prefetchedRows?: Map<string, typeof prayerDays.$inferSelect>
): Promise<number> {
  if (!forceRefresh) {
    let tomorrowRow = prefetchedRows?.get(tomorrowKey);
    if (!tomorrowRow) {
      const [queried] = await db
        .select({
          fajrMin: prayerDays.fajrMin,
          blocksJson: prayerDays.blocksJson,
        })
        .from(prayerDays)
        .where(eq(prayerDays.date, tomorrowKey))
        .limit(1);
      if (queried) {
        tomorrowRow = queried as typeof prayerDays.$inferSelect;
      }
    }

    if (tomorrowRow) {
      const tomorrowCached = parseCachedBlocksPayload(tomorrowRow.blocksJson);
      if (tomorrowCached && tomorrowCached.settingsSignature === settingsSignature) {
        return tomorrowRow.fajrMin;
      }
    }
  }

  const tomorrowPrayers = await resolveDailyPrayerTimes(
    tomorrowKey,
    prayerCfg,
    fetchImpl
  );
  return tomorrowPrayers.fajr;
}

/**
 * Loads or computes & caches the prayer times and 5-Block schedule for `dateKey`
 * in `prayer_days`, reusing cached tomorrow Fajr when available and keeping
 * excuse state intact across recalculations.
 */
export async function ensurePrayerDay(
  dateKey: string,
  options: EnsurePrayerDayOptions = {}
): Promise<PrayerDayResult> {
  // Validates YYYY-MM-DD and calendar date validity up front
  const tomorrowKey = addDaysToDateKey(dateKey, 1);
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const needSettings = !options.prefetchedSettings;
  const needExisting = !options.prefetchedRows?.has(dateKey);
  const needTomorrowPrefetch =
    !options.forceRefresh &&
    Boolean(options.prefetchedRows) === false;

  const [queriedSettingsRows, queriedExistingRows, queriedTomorrowRows] = await Promise.all([
    needSettings
      ? db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1)
      : Promise.resolve([options.prefetchedSettings!]),
    needExisting
      ? db.select().from(prayerDays).where(eq(prayerDays.date, dateKey)).limit(1)
      : Promise.resolve([options.prefetchedRows!.get(dateKey)!]),
    needTomorrowPrefetch
      ? db.select().from(prayerDays).where(eq(prayerDays.date, tomorrowKey)).limit(1)
      : Promise.resolve([] as Array<typeof prayerDays.$inferSelect>),
  ]);

  const settingsRow = queriedSettingsRows[0];
  if (!settingsRow) {
    throw new Error('Failed to load app_settings singleton row');
  }

  const prayerCfg: PrayerConfig = {
    lat: settingsRow.lat,
    lng: settingsRow.lng,
    method: settingsRow.prayerMethod,
    globalOffsetMin: settingsRow.globalOffsetMin,
    offsets: settingsRow.prayerOffsetsJson,
  };
  const scheduleCfg: ScheduleConfig = {
    wakeOffsetMin: settingsRow.wakeOffsetMin,
    sleepTargetMin: settingsRow.sleepTargetMin,
  };
  const settingsSignature = buildSettingsSignature(prayerCfg, scheduleCfg);

  const existing = queriedExistingRows[0];

  if (existing && !options.forceRefresh) {
    const cached = parseCachedBlocksPayload(existing.blocksJson);
    if (cached && cached.settingsSignature === settingsSignature) {
      return mapRowToResult(existing, cached);
    }
  }

  const mergedPrefetch = options.prefetchedRows ?? new Map<string, typeof prayerDays.$inferSelect>();
  if (queriedTomorrowRows[0] && !mergedPrefetch.has(tomorrowKey)) {
    mergedPrefetch.set(tomorrowKey, queriedTomorrowRows[0]);
  }

  const [todayPrayers, tomorrowFajrMin] = await Promise.all([
    resolveDailyPrayerTimes(dateKey, prayerCfg, options.fetchImpl),
    resolveTomorrowFajrMin(
      db,
      tomorrowKey,
      prayerCfg,
      settingsSignature,
      Boolean(options.forceRefresh),
      options.fetchImpl,
      mergedPrefetch
    ),
  ]);

  const schedule = computeFiveBlocks(todayPrayers, tomorrowFajrMin, scheduleCfg);
  const blocksPayload: CachedBlocksPayload = {
    overnightSleepMin: schedule.overnightSleepMin,
    needsNapWarning: schedule.needsNapWarning,
    blocks: schedule.blocks,
    prayerBuffers: schedule.prayerBuffers,
    settingsSignature,
  };

  const now = new Date();
  const values = {
    date: dateKey,
    fajrMin: todayPrayers.fajr,
    sunriseMin: todayPrayers.sunrise,
    dhuhrMin: todayPrayers.dhuhr,
    asrMin: todayPrayers.asr,
    maghribMin: todayPrayers.maghrib,
    ishaMin: todayPrayers.isha,
    wakeMin: schedule.wakeMin,
    sleepMin: schedule.sleepMin,
    blocksJson: blocksPayload,
    updatedAt: now,
  };

  if (existing) {
    await db
      .update(prayerDays)
      .set({
        fajrMin: values.fajrMin,
        sunriseMin: values.sunriseMin,
        dhuhrMin: values.dhuhrMin,
        asrMin: values.asrMin,
        maghribMin: values.maghribMin,
        ishaMin: values.ishaMin,
        wakeMin: values.wakeMin,
        sleepMin: values.sleepMin,
        blocksJson: values.blocksJson,
        updatedAt: values.updatedAt,
      })
      .where(eq(prayerDays.date, dateKey));
  } else {
    await db
      .insert(prayerDays)
      .values(values)
      .onConflictDoNothing({ target: prayerDays.date });
  }

  if (existing) {
    return {
      date: dateKey,
      prayers: todayPrayers,
      ...schedule,
      isExcused: existing.isExcused,
      excuseReason: existing.excuseReason,
      excusedAt: existing.excusedAt ? existing.excusedAt.toISOString() : null,
    };
  }

  return {
    date: dateKey,
    prayers: todayPrayers,
    ...schedule,
    isExcused: false,
    excuseReason: null,
    excusedAt: null,
  };
}

/**
 * Resolves multiple calendar days in a single batch settings + prayer_days read
 * instead of executing N sequential settings and N*2 prayer_days roundtrips.
 */
export async function ensurePrayerDaysBatch(
  dateKeys: ReadonlyArray<string>,
  options: EnsurePrayerDayOptions = {}
): Promise<PrayerDayResult[]> {
  if (dateKeys.length === 0) return [];
  if (dateKeys.length === 1) {
    return [await ensurePrayerDay(dateKeys[0], options)];
  }

  const db = options.db ?? getDb();
  await ensureSeeded(db);

  const allNeededDates = Array.from(
    new Set([...dateKeys, addDaysToDateKey(dateKeys[dateKeys.length - 1], 1)])
  );

  const [settingsRows, prefetchedRowList] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
    db.select().from(prayerDays).where(inArray(prayerDays.date, allNeededDates)),
  ]);

  const settingsRow = settingsRows[0];
  if (!settingsRow) {
    throw new Error('Failed to load app_settings singleton row');
  }

  const prefetchedRows = new Map(prefetchedRowList.map((r) => [r.date, r]));

  return Promise.all(
    dateKeys.map((dateKey) =>
      ensurePrayerDay(dateKey, {
        ...options,
        db,
        prefetchedSettings: settingsRow,
        prefetchedRows,
      })
    )
  );
}
