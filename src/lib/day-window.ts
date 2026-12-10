import { eq } from 'drizzle-orm';
import { appSettings, dailyReports, getDb, type Database } from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  ensurePrayerDay,
  type EnsurePrayerDayOptions,
  type PrayerDayResult,
} from './prayer-day-service';
import { computeShiftedBlocks } from './schedule';
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  getCairoDateKey,
  getCairoMinutes,
} from './time';

/** A logical day started manually via «ابدأ من الآن» and the Fajr that ends it. */
export interface ShiftedDayWindow {
  dateKey: string;
  startedAt: Date;
  endsAt: Date;
}

type ShiftedDaySettings = Pick<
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

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Parses the persisted shifted-day fields, returning null when no window was ever started. */
export function parseStoredShiftedDay(
  settings: ShiftedDaySettings | null | undefined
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

/** Resolves the logical date key: the shifted day while active, otherwise the Cairo calendar day. */
export function resolveEffectiveDateKey(
  now: Date,
  activeShiftedDay: ShiftedDayWindow | null
): string {
  return activeShiftedDay?.dateKey ?? getCairoDateKey(now);
}

function daysBetweenDateKeys(fromKey: string, toKey: string): number {
  const fromMs = Date.parse(`${fromKey}T00:00:00Z`);
  const toMs = Date.parse(`${toKey}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Minutes since the start of the logical day. After midnight inside a shifted
 * window this returns values above 1440 so the window's blocks keep matching.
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

async function readSettings(db: Database): Promise<typeof appSettings.$inferSelect | null> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1);
  return row ?? null;
}

/** Resolves today's logical date key from the database. */
export async function getEffectiveDateKey(
  now: Date = new Date(),
  options: { db?: Database; prefetchedSettings?: typeof appSettings.$inferSelect | null } = {}
): Promise<string> {
  const db = options.db ?? getDb();
  const settings = options.prefetchedSettings ?? (await readSettings(db));
  return resolveEffectiveDateKey(now, getActiveShiftedDay(parseStoredShiftedDay(settings), now));
}

/** Loads the prayer day for `dateKey`, applying the shifted window when it belongs to that day. */
export async function ensureEffectivePrayerDay(
  dateKey: string,
  options: EnsurePrayerDayOptions & { now?: Date } = {}
): Promise<PrayerDayResult> {
  const db = options.db ?? getDb();
  const settings = options.prefetchedSettings ?? (await readSettings(db));
  const base = await ensurePrayerDay(dateKey, options);
  const stored = parseStoredShiftedDay(settings);
  return stored ? applyShiftedDayToPrayerDay(base, stored) : base;
}

/**
 * Starts the logical day from the current moment until the next Fajr.
 * The day must already be past Fajr; pre-Fajr presses belong to the previous night.
 */
export async function startShiftedDayNow(
  now: Date = new Date(),
  options: { db?: Database; fetchImpl?: typeof fetch } = {}
): Promise<{ window: ShiftedDayWindow; alreadyActive: boolean }> {
  const db = options.db ?? getDb();
  await ensureSeeded(db);

  const settings = await readSettings(db);
  if (!settings) {
    throw new ShiftedDayError('تعذر تحميل إعدادات التطبيق');
  }

  const stored = parseStoredShiftedDay(settings);
  if (stored && now.getTime() < stored.endsAt.getTime()) {
    return { window: stored, alreadyActive: true };
  }

  if (stored && now.getTime() >= stored.endsAt.getTime()) {
    const [oldReport] = await db
      .select({ id: dailyReports.id })
      .from(dailyReports)
      .where(eq(dailyReports.date, stored.dateKey))
      .limit(1);
    if (!oldReport) {
      throw new ShiftedDayPendingError(
        'لسه فيه يوم سابق مستني تقريره الليلي. حدّث الصفحة أو استنى دقيقة وجرّب تاني.'
      );
    }
  }

  const calendarKey = getCairoDateKey(now);
  const today = await ensurePrayerDay(calendarKey, {
    db,
    fetchImpl: options.fetchImpl,
  });
  if (getCairoMinutes(now) < today.prayers.fajr) {
    throw new ShiftedDayError(
      'إحنا لسه قبل الفجر — «ابدأ من الآن» بيفتح يوم جديد بعد صلاة الفجر. تقدر تستخدم العداد العادي دلوقتي.'
    );
  }

  const [todayReport] = await db
    .select({ id: dailyReports.id })
    .from(dailyReports)
    .where(eq(dailyReports.date, calendarKey))
    .limit(1);
  if (todayReport) {
    throw new ShiftedDayLockedError(
      'تم إرسال تقرير اليوم بالفعل، فمش ممكن نفتحه من جديد. استنى الفجر وابدأ يوم جديد.'
    );
  }

  const tomorrowKey = addDaysToDateKey(calendarKey, 1);
  const tomorrow = await ensurePrayerDay(tomorrowKey, {
    db,
    fetchImpl: options.fetchImpl,
  });
  const endsAt = cairoDateTimeToUtc(tomorrowKey, tomorrow.prayers.fajr);

  await db
    .update(appSettings)
    .set({
      shiftedDayDate: calendarKey,
      shiftedDayStartedAt: now,
      shiftedDayEndsAt: endsAt,
    })
    .where(eq(appSettings.id, 1));

  return {
    window: { dateKey: calendarKey, startedAt: now, endsAt },
    alreadyActive: false,
  };
}
