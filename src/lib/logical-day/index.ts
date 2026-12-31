import { eq } from 'drizzle-orm';
import { appSettings, dailyReports, type Database } from '@/db';
import type { PrayerDayResult } from '@/lib/prayer-day-service';
import { computeAdhanFallback, type PrayerConfig } from '@/lib/prayer-times';
import { computeShiftedBlocks } from '@/lib/schedule';
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  getCairoDateKey,
  getCairoMinutes,
} from '@/lib/time';

/**
 * Single source of truth for the logical day ("اليوم الفجري"):
 * a day starts at Fajr in Africa/Cairo and ends at the following Fajr, so the
 * window 00:00 → Fajr still belongs to the previous day. A manual
 * «ابدأ من الآن» shift window overrides the canonical Fajr day while it is
 * active (or pending its nightly report). Every service/route must resolve its
 * day key through this module instead of calling `getCairoDateKey` directly.
 */

/** A logical day started manually via «ابدأ من الآن» and the Fajr that ends it. */
export interface ShiftedDayWindow {
  dateKey: string;
  startedAt: Date;
  endsAt: Date;
}

export type ShiftedDaySettings = Pick<
  typeof appSettings.$inferSelect,
  'shiftedDayDate' | 'shiftedDayStartedAt' | 'shiftedDayEndsAt'
>;

/** Error thrown when a shifted-day request is invalid. */
export class ShiftedDayError extends Error {
  readonly status: number = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ShiftedDayError';
  }
}

/** Thrown when the current logical day is already locked by its nightly report. */
export class ShiftedDayLockedError extends ShiftedDayError {
  readonly status = 403;

  constructor(message: string) {
    super(message);
    this.name = 'ShiftedDayLockedError';
  }
}

/** Thrown when a previous shifted window has ended but its report was not sent yet. */
export class ShiftedDayPendingError extends ShiftedDayError {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = 'ShiftedDayPendingError';
  }
}

export const DEFAULT_FALLBACK_PRAYER_CFG: PrayerConfig = {
  lat: 31.1839,
  lng: 30.5242,
  method: 5,
  globalOffsetMin: 0,
};

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Parses the persisted shifted-day fields, returning null when no window was ever started. */
export function parseStoredShiftedDay(
  settings: Partial<ShiftedDaySettings> | null | undefined
): ShiftedDayWindow | null {
  if (!settings?.shiftedDayDate) return null;
  const startedAt = toDate(settings.shiftedDayStartedAt);
  const endsAt = toDate(settings.shiftedDayEndsAt);
  if (!startedAt || !endsAt || endsAt.getTime() <= startedAt.getTime()) return null;
  return { dateKey: settings.shiftedDayDate, startedAt, endsAt };
}

/** Returns the shifted window only while `now` is inside it. */
export function getActiveShiftedDay(
  window: ShiftedDayWindow | null,
  now: Date
): ShiftedDayWindow | null {
  if (!window) return null;
  const nowMs = now.getTime();
  return window.startedAt.getTime() <= nowMs && nowMs < window.endsAt.getTime() ? window : null;
}

/**
 * Returns a shifted window whose Fajr passed but whose report was not sent yet,
 * limited to the following Cairo day so stale windows cannot trap the app.
 */
export function getPendingShiftedDay(
  window: ShiftedDayWindow | null,
  now: Date
): ShiftedDayWindow | null {
  if (!window) return null;
  if (now.getTime() < window.endsAt.getTime()) return null;
  if (getCairoDateKey(now) !== addDaysToDateKey(window.dateKey, 1)) return null;
  return window;
}

/**
 * Canonical Fajr-to-Fajr date key for a moment in Africa/Cairo.
 * Before today's Fajr the previous calendar day is still the active logical day.
 */
export function getFajrDateKey(now: Date, todayFajrMin: number): string {
  const cairoDateKey = getCairoDateKey(now);
  return getCairoMinutes(now) < todayFajrMin
    ? addDaysToDateKey(cairoDateKey, -1)
    : cairoDateKey;
}

/**
 * @deprecated Legacy synchronous resolver (Cairo midnight). It cannot know
 * today's Fajr, so it only accounts for an active shifted window. Use
 * `resolveLogicalDay` for all production code.
 */
export function resolveEffectiveDateKey(
  now: Date,
  activeShiftedDay: ShiftedDayWindow | null
): string {
  return activeShiftedDay?.dateKey ?? getCairoDateKey(now);
}

export type LogicalDaySource = 'fajr' | 'shift';

export interface LogicalDayState {
  /** The unified date key (Fajr-to-Fajr, or the active/pending shifted day). */
  key: string;
  source: LogicalDaySource;
  /** Today's Cairo Fajr in minutes since midnight (used for the boundary). */
  fajrMin: number;
  /** When the active logical day ends (next Fajr / shifted Fajr), if known. */
  dayEndsAt: Date | null;
  activeShifted: ShiftedDayWindow | null;
  pendingShifted: ShiftedDayWindow | null;
}

export interface ResolveLogicalDayPureInput {
  now: Date;
  todayFajrMin: number;
  storedShifted?: ShiftedDayWindow | null;
  /** True when the pending shifted day's report has already been reserved. */
  pendingReportExists?: boolean;
}

/**
 * Pure logical-day decision table: active shift → pending shift (until its
 * report is reserved) → canonical Fajr-to-Fajr day.
 */
export function resolveLogicalDayState(input: ResolveLogicalDayPureInput): LogicalDayState {
  const { now, todayFajrMin, storedShifted = null, pendingReportExists = false } = input;

  const activeShifted = getActiveShiftedDay(storedShifted, now);
  if (activeShifted) {
    return {
      key: activeShifted.dateKey,
      source: 'shift',
      fajrMin: todayFajrMin,
      dayEndsAt: activeShifted.endsAt,
      activeShifted,
      pendingShifted: null,
    };
  }

  const pendingShifted = getPendingShiftedDay(storedShifted, now);
  if (pendingShifted && !pendingReportExists) {
    return {
      key: pendingShifted.dateKey,
      source: 'shift',
      fajrMin: todayFajrMin,
      dayEndsAt: pendingShifted.endsAt,
      activeShifted: null,
      pendingShifted,
    };
  }

  return {
    key: getFajrDateKey(now, todayFajrMin),
    source: 'fajr',
    fajrMin: todayFajrMin,
    dayEndsAt: null,
    activeShifted: null,
    pendingShifted,
  };
}

function daysBetweenDateKeys(fromKey: string, toKey: string): number {
  const fromMs = Date.parse(`${fromKey}T00:00:00Z`);
  const toMs = Date.parse(`${toKey}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Minutes since the start of the logical day. After midnight inside a shifted
 * window (or a Fajr-to-Fajr day) this returns values above 1440 so the window's
 * blocks keep matching.
 */
export function getLogicalMinutes(now: Date, dateKey: string): number {
  const dayOffset = Math.max(0, daysBetweenDateKeys(dateKey, getCairoDateKey(now)));
  return dayOffset * 1440 + getCairoMinutes(now);
}

/**
 * Replaces the cached 5-block schedule with the compact shifted schedule:
 * wake = press time, sleep = following Fajr, prayers and lessons still excluded.
 */
export function applyShiftedDayToPrayerDay(
  prayerDay: PrayerDayResult,
  window: ShiftedDayWindow
): PrayerDayResult {
  if (prayerDay.date !== window.dateKey) return prayerDay;

  const startDayOffset = daysBetweenDateKeys(window.dateKey, getCairoDateKey(window.startedAt));
  const endDayOffset = daysBetweenDateKeys(window.dateKey, getCairoDateKey(window.endsAt));
  const startMin = startDayOffset * 1440 + getCairoMinutes(window.startedAt);
  const endMin = endDayOffset * 1440 + getCairoMinutes(window.endsAt);
  if (endMin <= startMin) return prayerDay;

  const { blocks, prayerBuffers } = computeShiftedBlocks(
    prayerDay.prayers,
    startMin,
    endMin
  );

  return {
    ...prayerDay,
    wakeMin: startMin,
    sleepMin: endMin,
    overnightSleepMin: 0,
    needsNapWarning: false,
    blocks,
    prayerBuffers,
    isShiftedDay: true,
  };
}

export interface ResolveLogicalDayOptions {
  db?: Database;
  prefetchedSettings?: typeof appSettings.$inferSelect | null;
  /**
   * Optional prayer-day source (e.g. cached prayer_days row / test double).
   * When omitted, Fajr is computed locally with `adhan` (fast, no network or
   * extra DB round-trip) using the saved coordinates/method/offsets.
   */
  ensurePrayerDayImpl?: (
    dateKey: string,
    options?: {
      db?: Database;
      fetchImpl?: typeof fetch;
      prefetchedSettings?: typeof appSettings.$inferSelect;
    }
  ) => Promise<Pick<PrayerDayResult, 'prayers'>>;
  fallbackCfg?: PrayerConfig;
  fetchImpl?: typeof fetch;
  /** Set to false to skip the pending-shift report lookup (pure tests). */
  checkPendingReport?: boolean;
}

export type PrayerSettingsLike = Partial<
  Pick<
    typeof appSettings.$inferSelect,
    'lat' | 'lng' | 'prayerMethod' | 'globalOffsetMin' | 'prayerOffsetsJson'
  >
> &
  Partial<ShiftedDaySettings>;

function prayerConfigFromSettings(
  settings: PrayerSettingsLike | null | undefined
): PrayerConfig {
  if (!settings) return DEFAULT_FALLBACK_PRAYER_CFG;
  return {
    lat: typeof settings.lat === 'number' ? settings.lat : DEFAULT_FALLBACK_PRAYER_CFG.lat,
    lng: typeof settings.lng === 'number' ? settings.lng : DEFAULT_FALLBACK_PRAYER_CFG.lng,
    method:
      typeof settings.prayerMethod === 'number'
        ? settings.prayerMethod
        : DEFAULT_FALLBACK_PRAYER_CFG.method,
    globalOffsetMin:
      typeof settings.globalOffsetMin === 'number'
        ? settings.globalOffsetMin
        : DEFAULT_FALLBACK_PRAYER_CFG.globalOffsetMin,
    offsets: settings.prayerOffsetsJson ?? undefined,
  };
}

function safeAdhanFajr(dateKey: string, cfg: PrayerConfig): number | null {
  try {
    const fajr = computeAdhanFallback(dateKey, cfg).fajr;
    return Number.isFinite(fajr) ? fajr : null;
  } catch {
    return null;
  }
}

/**
 * End timestamp of the logical day identified by `dateKey`: the shifted window's
 * Fajr when `dateKey` was started via «ابدأ من الآن», otherwise the following
 * Cairo day's Fajr computed locally with adhan (using saved coordinates/method).
 */
export function getLogicalDayEnd(
  dateKey: string,
  settings?: PrayerSettingsLike | null
): Date {
  const stored = settings ? parseStoredShiftedDay(settings) : null;
  if (stored && stored.dateKey === dateKey) {
    return stored.endsAt;
  }
  const tomorrowKey = addDaysToDateKey(dateKey, 1);
  const cfg = prayerConfigFromSettings(settings);
  const fajrMin = safeAdhanFajr(tomorrowKey, cfg) ?? 300;
  return cairoDateTimeToUtc(tomorrowKey, fajrMin);
}

/**
 * Like `getLogicalDayEnd` but reuses the day's cached 5-block schedule to derive
 * tomorrow's Fajr (matching the schedule served by `ensurePrayerDay`).
 */
export function getLogicalDayEndFromPrayerDay(
  dateKey: string,
  basePrayerDay: Pick<PrayerDayResult, 'blocks' | 'prayers' | 'wakeMin'> | null | undefined,
  settings?: PrayerSettingsLike | null
): Date {
  const stored = settings ? parseStoredShiftedDay(settings) : null;
  if (stored && stored.dateKey === dateKey) {
    return stored.endsAt;
  }
  if (basePrayerDay) {
    const sleepBlock = basePrayerDay.blocks.find((block) => block.code === 'block_5');
    if (sleepBlock) {
      const wakeOffsetMin = basePrayerDay.prayers.fajr - basePrayerDay.wakeMin;
      const tomorrowFajrMin = sleepBlock.endMin - 1440 + wakeOffsetMin;
      if (
        Number.isFinite(tomorrowFajrMin) &&
        tomorrowFajrMin >= 0 &&
        tomorrowFajrMin < 1440
      ) {
        return cairoDateTimeToUtc(addDaysToDateKey(dateKey, 1), tomorrowFajrMin);
      }
    }
  }
  return getLogicalDayEnd(dateKey, settings);
}

/**
 * Async day-end resolver that prefers the persisted prayer schedule for
 * `dateKey` (so the cap matches the same Fajr used by the 5-block day) and
 * falls back to local adhan when unavailable.
 */
export async function resolveLogicalDayEndForDate(
  dateKey: string,
  options: ResolveLogicalDayOptions = {}
): Promise<Date> {
  const db = options.db;
  let settings: PrayerSettingsLike | null | undefined = options.prefetchedSettings;
  if (settings === undefined && db) {
    try {
      const [row] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .limit(1);
      settings = row ?? null;
    } catch {
      settings = null;
    }
  }
  const stored = settings ? parseStoredShiftedDay(settings) : null;
  if (stored && stored.dateKey === dateKey) {
    return stored.endsAt;
  }
  const ensureFn = options.ensurePrayerDayImpl;
  if (ensureFn) {
    const ensureOptions: {
      db?: Database;
      fetchImpl?: typeof fetch;
      prefetchedSettings?: typeof appSettings.$inferSelect;
    } = {};
    if (db) ensureOptions.db = db;
    if (options.fetchImpl) ensureOptions.fetchImpl = options.fetchImpl;
    if (options.prefetchedSettings) ensureOptions.prefetchedSettings = options.prefetchedSettings;
    try {
      const ensured = await ensureFn(dateKey, ensureOptions);
      if (isFullPrayerDay(ensured)) {
        return getLogicalDayEndFromPrayerDay(dateKey, ensured, settings);
      }
    } catch {
      // fall through to adhan
    }
  }
  return getLogicalDayEnd(dateKey, settings);
}

export interface LogicalDay extends LogicalDayState {
  cairoDateKey: string;
  /** Full prayer-day payload for the Cairo date when the resolver loaded one. */
  todayPrayerDay: PrayerDayResult | null;
}

function isFullPrayerDay(value: unknown): value is PrayerDayResult {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'date' in value &&
      'blocks' in value &&
      'prayers' in value &&
      Array.isArray((value as { blocks?: unknown }).blocks)
  );
}

/** Derives tomorrow's Fajr minutes from a standard (non-shifted) cached schedule. */
export function deriveTomorrowFajrMin(prayerDay: PrayerDayResult): number | null {
  const sleepBlock = prayerDay.blocks.find((block) => block.code === 'block_5');
  if (!sleepBlock) return null;
  const wakeOffsetMin = prayerDay.prayers.fajr - prayerDay.wakeMin;
  const tomorrowFajrMin = sleepBlock.endMin - 1440 + wakeOffsetMin;
  if (!Number.isFinite(tomorrowFajrMin) || tomorrowFajrMin < 0 || tomorrowFajrMin >= 1440) {
    return null;
  }
  return tomorrowFajrMin;
}

/**
 * Resolves the unified logical day for `now` using app settings (shifted window),
 * the cached/calculated prayer day for today's Cairo date, and the pending-report
 * check. Falls back to the local adhan calculation when prayer data is unavailable.
 */
export async function resolveLogicalDay(
  now: Date = new Date(),
  options: ResolveLogicalDayOptions = {}
): Promise<LogicalDay> {
  const db = options.db;
  let settings: typeof appSettings.$inferSelect | null | undefined = options.prefetchedSettings;

  if (settings === undefined && db) {
    try {
      const [row] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .limit(1);
      settings = row ?? null;
    } catch {
      settings = null;
    }
  }

  const storedShifted = parseStoredShiftedDay(settings ?? null);
  const cairoDateKey = getCairoDateKey(now);
  const cfg = options.fallbackCfg ?? prayerConfigFromSettings(settings);
  const ensureFn = options.ensurePrayerDayImpl;
  const ensureOptions: {
    db?: Database;
    fetchImpl?: typeof fetch;
    prefetchedSettings?: typeof appSettings.$inferSelect;
  } = {};
  if (db) ensureOptions.db = db;
  if (options.fetchImpl) ensureOptions.fetchImpl = options.fetchImpl;
  if (options.prefetchedSettings) ensureOptions.prefetchedSettings = options.prefetchedSettings;

  let fajrMin: number | null = null;
  let ensured: unknown = null;
  if (ensureFn) {
    try {
      ensured = await ensureFn(cairoDateKey, ensureOptions);
      const prayers = (ensured as { prayers?: { fajr?: number } }).prayers;
      if (prayers && typeof prayers.fajr === 'number' && Number.isFinite(prayers.fajr)) {
        fajrMin = prayers.fajr;
      }
    } catch {
      fajrMin = null;
    }
  }
  if (fajrMin === null) {
    fajrMin = safeAdhanFajr(cairoDateKey, cfg) ?? safeAdhanFajr(cairoDateKey, DEFAULT_FALLBACK_PRAYER_CFG) ?? 300;
  }

  let pendingReportExists = false;
  const pendingCandidate = getPendingShiftedDay(storedShifted, now);
  if (
    pendingCandidate &&
    db &&
    options.checkPendingReport !== false &&
    typeof db.select === 'function'
  ) {
    try {
      const [reportRow] = await db
        .select({ id: dailyReports.id })
        .from(dailyReports)
        .where(eq(dailyReports.date, pendingCandidate.dateKey))
        .limit(1);
      pendingReportExists = Boolean(reportRow);
    } catch {
      pendingReportExists = false;
    }
  }

  const state = resolveLogicalDayState({
    now,
    todayFajrMin: fajrMin,
    storedShifted,
    pendingReportExists,
  });

  const todayPrayerDay = isFullPrayerDay(ensured) ? ensured : null;
  let dayEndsAt = state.dayEndsAt;

  if (!dayEndsAt && state.source === 'fajr') {
    if (state.key < cairoDateKey) {
      // Pre-Fajr: the logical day ends at today's Fajr.
      dayEndsAt = cairoDateTimeToUtc(cairoDateKey, fajrMin);
    } else {
      const tomorrowKey = addDaysToDateKey(cairoDateKey, 1);
      let tomorrowFajrMin =
        todayPrayerDay && todayPrayerDay.date === cairoDateKey
          ? deriveTomorrowFajrMin(todayPrayerDay)
          : null;
      if (tomorrowFajrMin === null) {
        tomorrowFajrMin = safeAdhanFajr(tomorrowKey, cfg);
      }
      if (tomorrowFajrMin !== null) {
        dayEndsAt = cairoDateTimeToUtc(tomorrowKey, tomorrowFajrMin);
      }
    }
  }

  return {
    ...state,
    dayEndsAt,
    cairoDateKey,
    todayPrayerDay,
  };
}

/** Convenience wrapper returning only the unified logical day key. */
export async function resolveLogicalDayKey(
  now: Date = new Date(),
  options: ResolveLogicalDayOptions = {}
): Promise<string> {
  return (await resolveLogicalDay(now, options)).key;
}
