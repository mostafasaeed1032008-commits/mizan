import { and, asc, eq, isNull, lte } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  dailyActivities,
  dailyReports,
  getDb,
  monitoringState,
  neglectLogs,
  studySessions,
  type ActivityKind,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { expandRecurringBlocksForDate } from './calendar-service';
import { ensurePrayerDay } from './prayer-day-service';
import { computeActiveStrictWindows } from './schedule';
import {
  addDaysToDateKey,
  computeBoundedSessionSeconds,
  getCairoDateKey,
  getCairoMinutes,
} from './time';
import type {
  DailyActivitiesSnapshot,
  DailyActivityItem,
  DailyTimeLedger,
} from './ui-types';

export class ActivityValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ActivityValidationError';
  }
}

export class MealLimitError extends Error {
  readonly status = 409;
  constructor(message: string = 'تم استهلاك الحد الأقصى للوجبات اليوم (3 وجبات)') {
    super(message);
    this.name = 'MealLimitError';
  }
}

export class ActivityLockedError extends Error {
  readonly status = 403;
  constructor(message: string = 'تم إغلاق اليوم بعد إرسال التقرير الليلي') {
    super(message);
    this.name = 'ActivityLockedError';
  }
}

export interface ActivityServiceOptions {
  db?: Database;
  now?: Date;
  fetchImpl?: typeof fetch;
}

export interface StartActivityInput {
  kind: ActivityKind;
  title?: string;
  note?: string | null;
  durationMin?: number;
  source?: 'web' | 'telegram';
}

const DEFAULT_DURATIONS: Record<ActivityKind, number> = {
  meal: 25,
  prayer: 15,
  side_task: 30,
  break: 15,
  lesson: 60,
};

const DEFAULT_TITLES: Record<ActivityKind, string> = {
  meal: 'وجبة',
  prayer: 'وقت صلاة',
  side_task: 'مساعدة الأهل / مهمة جانبية',
  break: 'استراحة قصيرة',
  lesson: 'حصة / درس',
};

function validateDateKey(dateKey?: string): string | undefined {
  if (!dateKey) return undefined;
  try {
    return addDaysToDateKey(dateKey, 0);
  } catch (err) {
    throw new ActivityValidationError(
      err instanceof Error ? err.message : `Invalid dateKey "${dateKey}"`
    );
  }
}

function mapActivityRow(
  row: typeof dailyActivities.$inferSelect,
  now: Date
): DailyActivityItem {
  const isActive =
    row.endedAt === null && row.plannedEndAt.getTime() > now.getTime();
  return {
    id: row.id,
    date: row.date,
    kind: row.kind,
    title: row.title,
    note: row.note,
    durationMin: row.durationMin,
    startedAt: row.startedAt.toISOString(),
    plannedEndAt: row.plannedEndAt.toISOString(),
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    source: row.source,
    isActive,
  };
}

/**
 * Closes any open `daily_activities` rows whose `plannedEndAt <= now`
 * by setting `endedAt = plannedEndAt` so the time ledger stays accurate.
 */
export async function closeExpiredActivities(
  db: Database,
  now: Date
): Promise<void> {
  const expired = await db
    .select()
    .from(dailyActivities)
    .where(and(isNull(dailyActivities.endedAt), lte(dailyActivities.plannedEndAt, now)));

  for (const row of expired) {
    const endAt =
      row.plannedEndAt.getTime() >= row.startedAt.getTime()
        ? row.plannedEndAt
        : row.startedAt;
    await db
      .update(dailyActivities)
      .set({ endedAt: endAt })
      .where(and(eq(dailyActivities.id, row.id), isNull(dailyActivities.endedAt)));
  }
}

function computeActivityDurationMin(
  row: typeof dailyActivities.$inferSelect,
  now: Date
): number {
  const startMs = row.startedAt.getTime();
  const effectiveEndMs = row.endedAt
    ? row.endedAt.getTime()
    : Math.min(now.getTime(), row.plannedEndAt.getTime());
  return Math.max(0, Math.round((effectiveEndMs - startMs) / 60_000));
}

/**
 * Loads today's tracked activities, 3-meals/day allowance status, and the
 * "Where Did My Day Go?" accountability time ledger.
 */
export async function getDailyActivitiesSnapshot(
  dateKey?: string,
  options: ActivityServiceOptions = {}
): Promise<DailyActivitiesSnapshot> {
  const now = options.now ?? new Date();
  const todayKey = getCairoDateKey(now);
  const targetDateKey = validateDateKey(dateKey) ?? todayKey;
  const db = options.db ?? getDb();

  await ensureSeeded(db);
  await closeExpiredActivities(db, now);

  const [
    settingsRows,
    prayerDay,
    activityRows,
    sessionRows,
    rawBlocks,
    neglectRows,
    reportRows,
  ] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
    ensurePrayerDay(targetDateKey, { db, fetchImpl: options.fetchImpl }),
    db
      .select()
      .from(dailyActivities)
      .where(eq(dailyActivities.date, targetDateKey))
      .orderBy(asc(dailyActivities.startedAt)),
    db.select().from(studySessions).where(eq(studySessions.date, targetDateKey)),
    db.select().from(calendarBlocks),
    db.select().from(neglectLogs).where(eq(neglectLogs.date, targetDateKey)),
    db
      .select({ id: dailyReports.id, sentAt: dailyReports.sentAt })
      .from(dailyReports)
      .where(eq(dailyReports.date, targetDateKey))
      .limit(1),
  ]);

  const settings = settingsRows[0];
  const maxDailyMeals = settings?.maxDailyMeals ?? 3;
  const reportSentAt = reportRows[0]?.sentAt ?? null;
  const isLocked = targetDateKey < todayKey || Boolean(reportRows[0]);

  const mappedActivities = activityRows.map((r) => mapActivityRow(r, now));
  const activeActivity = mappedActivities.find((a) => a.isActive) ?? null;
  const mealsUsedToday = mappedActivities.filter((a) => a.kind === 'meal').length;
  const mealsRemaining = Math.max(0, maxDailyMeals - mealsUsedToday);

  let studySeconds = 0;
  for (const session of sessionRows) {
    studySeconds += computeBoundedSessionSeconds(
      session.date,
      session.startedAt,
      session.endedAt,
      now,
      todayKey,
      reportSentAt
    );
  }
  const studyMinutes = Math.round(studySeconds / 60);

  let mealMinutes = 0;
  let explicitPrayerMinutes = 0;
  let sideTaskMinutes = 0;
  let breakMinutes = 0;
  let activityLessonMinutes = 0;

  for (const row of activityRows) {
    const mins = computeActivityDurationMin(row, now);
    if (row.kind === 'meal') mealMinutes += mins;
    else if (row.kind === 'prayer') explicitPrayerMinutes += mins;
    else if (row.kind === 'side_task') sideTaskMinutes += mins;
    else if (row.kind === 'break') breakMinutes += mins;
    else if (row.kind === 'lesson') activityLessonMinutes += mins;
  }

  const dayBlocks = expandRecurringBlocksForDate(rawBlocks, targetDateKey);
  const nowMinutes = targetDateKey === todayKey ? getCairoMinutes(now) : 1440;
  let calendarLessonMinutes = 0;
  for (const block of dayBlocks) {
    if (block.kind === 'lesson') {
      const effectiveEnd = Math.min(block.endMin, nowMinutes);
      if (effectiveEnd > block.startMin) {
        calendarLessonMinutes += effectiveEnd - block.startMin;
      }
    }
  }
  const lessonMinutes = calendarLessonMinutes + activityLessonMinutes;

  let prayerBufferMinutes = 0;
  for (const buf of prayerDay.prayerBuffers) {
    const effectiveEnd = Math.min(buf.endMin, nowMinutes);
    if (effectiveEnd > buf.startMin) {
      prayerBufferMinutes += effectiveEnd - buf.startMin;
    }
  }
  const prayerMinutes = prayerBufferMinutes + explicitPrayerMinutes;

  const neglectMinutes = neglectRows.reduce((sum, n) => sum + n.minutesMissed, 0);

  const studySubBlocks = dayBlocks
    .filter((b) => b.kind === 'study_plan')
    .map((b) => ({ startMin: b.startMin, endMin: b.endMin }));
  const lessons = dayBlocks
    .filter((b) => b.suppressesMonitoring || b.kind === 'lesson')
    .map((b) => ({ startMin: b.startMin, endMin: b.endMin }));

  const strictWindows = computeActiveStrictWindows(prayerDay, studySubBlocks, lessons, {
    morningGraceMin: settings?.morningGraceMin ?? 50,
    monitorBlock2Always: settings?.monitorBlock2Always ?? true,
  });

  let elapsedStrictMinutes = 0;
  for (const w of strictWindows) {
    const effectiveEnd = Math.min(w.endMin, nowMinutes);
    if (effectiveEnd > w.startMin) {
      elapsedStrictMinutes += effectiveEnd - w.startMin;
    }
  }

  const elapsedActiveMinutes = elapsedStrictMinutes + lessonMinutes + prayerBufferMinutes;
  const accountedMinutes =
    studyMinutes +
    lessonMinutes +
    mealMinutes +
    prayerMinutes +
    sideTaskMinutes +
    breakMinutes;
  const unaccountedMinutes = Math.max(0, elapsedActiveMinutes - accountedMinutes);

  const ledger: DailyTimeLedger = {
    studyMinutes,
    lessonMinutes,
    mealMinutes,
    prayerMinutes,
    sideTaskMinutes,
    breakMinutes,
    neglectMinutes,
    unaccountedMinutes,
    elapsedActiveMinutes,
  };

  return {
    dateKey: targetDateKey,
    isLocked,
    mealsUsedToday,
    maxDailyMeals,
    mealsRemaining,
    activeActivity,
    activities: mappedActivities,
    ledger,
  };
}

/**
 * Starts a tracked legitimate activity (meal up to 3/day, prayer, family/side task,
 * break, or quick lesson), pausing any running stopwatch session and suppressing
 * idle monitoring alerts during the activity's planned window.
 */
export async function startDailyActivity(
  input: StartActivityInput,
  options: ActivityServiceOptions = {}
): Promise<DailyActivitiesSnapshot> {
  const now = options.now ?? new Date();
  const todayKey = getCairoDateKey(now);
  const db = options.db ?? getDb();

  await ensureSeeded(db);
  await closeExpiredActivities(db, now);

  const [reportRow] = await db
    .select({ id: dailyReports.id })
    .from(dailyReports)
    .where(eq(dailyReports.date, todayKey))
    .limit(1);
  if (reportRow) {
    throw new ActivityLockedError();
  }

  const validKinds: ActivityKind[] = ['meal', 'prayer', 'side_task', 'break', 'lesson'];
  if (!validKinds.includes(input.kind)) {
    throw new ActivityValidationError('نوع النشاط غير صالح');
  }

  const durationMin = Math.trunc(
    input.durationMin ?? DEFAULT_DURATIONS[input.kind]
  );
  if (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 180) {
    throw new ActivityValidationError('مدة النشاط يجب أن تكون بين 5 و180 دقيقة');
  }

  const [settingsRow] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const maxDailyMeals = settingsRow?.maxDailyMeals ?? 3;

  const existingToday = await db
    .select()
    .from(dailyActivities)
    .where(eq(dailyActivities.date, todayKey));

  const mealsUsed = existingToday.filter((a) => a.kind === 'meal').length;
  if (input.kind === 'meal' && mealsUsed >= maxDailyMeals) {
    throw new MealLimitError(
      `تم تسجيل ${mealsUsed} من ${maxDailyMeals} وجبات اليوم بالفعل. لا يمكن تسجيل وجبة إضافية.`
    );
  }

  // Close any open stopwatch session at `now`
  const openStopwatch = await db
    .select()
    .from(studySessions)
    .where(isNull(studySessions.endedAt))
    .limit(1);
  if (openStopwatch[0]) {
    const closeAt =
      now.getTime() < openStopwatch[0].startedAt.getTime()
        ? openStopwatch[0].startedAt
        : now;
    await db
      .update(studySessions)
      .set({ endedAt: closeAt, lastHeartbeatAt: closeAt })
      .where(and(eq(studySessions.id, openStopwatch[0].id), isNull(studySessions.endedAt)));
  }

  // Close any currently open activity at `now`
  for (const row of existingToday) {
    if (row.endedAt === null) {
      const closeAt =
        now.getTime() < row.startedAt.getTime() ? row.startedAt : now;
      await db
        .update(dailyActivities)
        .set({ endedAt: closeAt })
        .where(and(eq(dailyActivities.id, row.id), isNull(dailyActivities.endedAt)));
    }
  }

  let defaultTitle = DEFAULT_TITLES[input.kind];
  if (input.kind === 'meal') {
    const mealNames = ['وجبة الفطار', 'وجبة الغداء', 'وجبة العشاء'];
    defaultTitle = mealNames[mealsUsed] ?? `وجبة رقم ${mealsUsed + 1}`;
  }
  const title = input.title?.trim() ? input.title.trim().slice(0, 80) : defaultTitle;
  const note = input.note?.trim() ? input.note.trim().slice(0, 240) : null;
  const plannedEndAt = new Date(now.getTime() + durationMin * 60_000);

  await db.insert(dailyActivities).values({
    date: todayKey,
    kind: input.kind,
    title,
    note,
    durationMin,
    startedAt: now,
    plannedEndAt,
    endedAt: null,
    source: input.source ?? 'web',
  });

  // Clear pending idle alert / excuse prompt in monitoring_state
  await db
    .insert(monitoringState)
    .values({ date: todayKey })
    .onConflictDoNothing({ target: monitoringState.date });
  await db
    .update(monitoringState)
    .set({
      pingSentAt: null,
      pingBlockCode: null,
      pingTelegramMsgId: null,
      awaitingExcuseReason: false,
      excusePromptSentAt: null,
      breakUntil: input.kind === 'break' ? plannedEndAt : null,
    })
    .where(eq(monitoringState.date, todayKey));

  return getDailyActivitiesSnapshot(todayKey, { ...options, db, now });
}

/**
 * Ends the currently open daily activity immediately so the user can return to studying.
 */
export async function stopCurrentActivity(
  options: ActivityServiceOptions = {}
): Promise<DailyActivitiesSnapshot> {
  const now = options.now ?? new Date();
  const todayKey = getCairoDateKey(now);
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const openRows = await db
    .select()
    .from(dailyActivities)
    .where(isNull(dailyActivities.endedAt));

  for (const row of openRows) {
    const closeAt =
      now.getTime() < row.startedAt.getTime() ? row.startedAt : now;
    await db
      .update(dailyActivities)
      .set({ endedAt: closeAt })
      .where(and(eq(dailyActivities.id, row.id), isNull(dailyActivities.endedAt)));
  }

  await db
    .update(monitoringState)
    .set({ breakUntil: null })
    .where(eq(monitoringState.date, todayKey));

  return getDailyActivitiesSnapshot(todayKey, { ...options, db, now });
}
