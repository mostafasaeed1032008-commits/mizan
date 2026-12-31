import { eq } from 'drizzle-orm';
import { appSettings, dailyReports, getDb, type Database } from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  applyShiftedDayToPrayerDay,
  getPendingShiftedDay,
  parseStoredShiftedDay,
  resolveLogicalDay,
  ShiftedDayError,
  ShiftedDayLockedError,
  ShiftedDayPendingError,
  type ShiftedDayWindow,
} from './logical-day';
import {
  ensurePrayerDay,
  type EnsurePrayerDayOptions,
  type PrayerDayResult,
} from './prayer-day-service';
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  getCairoDateKey,
  getCairoMinutes,
} from './time';

// Backwards-compatible re-exports for existing imports.
export {
  applyShiftedDayToPrayerDay,
  getActiveShiftedDay,
  getLogicalMinutes,
  getPendingShiftedDay,
  parseStoredShiftedDay,
  resolveEffectiveDateKey,
  ShiftedDayError,
  ShiftedDayLockedError,
  ShiftedDayPendingError,
  type ShiftedDayWindow,
} from './logical-day';

/** Resolves today's unified logical date key (Fajr-to-Fajr, shifted window aware). */
export async function getEffectiveDateKey(
  now: Date = new Date(),
  options: {
    db?: Database;
    prefetchedSettings?: typeof appSettings.$inferSelect | null;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<string> {
  const db = options.db ?? getDb();
  const logical = await resolveLogicalDay(now, {
    db,
    prefetchedSettings: options.prefetchedSettings,
    fetchImpl: options.fetchImpl,
  });
  return logical.key;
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

async function readSettings(db: Database): Promise<typeof appSettings.$inferSelect | null> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1);
  return row ?? null;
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
      // Only keep blocking while the window is still pending on its following
      // Cairo day (the nightly report is due imminently). A stale orphan window
      // from an earlier day must never trap «ابدأ من الآن» with a 409 forever.
      const pendingOrphan = getPendingShiftedDay(stored, now);
      if (pendingOrphan) {
        throw new ShiftedDayPendingError(
          'لسه فيه يوم سابق مستني تقريره الليلي. حدّث الصفحة أو استنى دقيقة وجرّب تاني.'
        );
      }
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
