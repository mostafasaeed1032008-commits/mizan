import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import {
  dailyReports,
  dailyTopTasks,
  getDb,
  habitLogs,
  habits,
  monitoringState,
  prayerDays,
  type Database,
} from '@/db';
import { ensureSeeded, PRESERVED_DUA_TEXT } from '@/db/seed';
import { resolveLogicalDayKey } from './logical-day';
import { ensurePrayerDay } from './prayer-day-service';
import {
  addDaysToDateKey,
  formatMinutesToHHMM,
  getCairoMinutes,
} from './time';
import { getPrayerAdhanMinForHabitKey } from './ui-types';
import { awardXpEvent, runXpHookBestEffort } from './xp-engine';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Error thrown when habit, Top 3 task, or excuse inputs fail validation. */
export class HabitsValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'HabitsValidationError';
  }
}

export type ExcuseLockedReason = 'not_today' | 'report_sent' | 'locked';

/** Error thrown when excuse-day changes are attempted for a locked or non-today date. */
export class ExcuseLockedError extends Error {
  readonly status = 403;
  readonly reason: ExcuseLockedReason;

  constructor(
    message: string = 'Excuse day is locked',
    reason: ExcuseLockedReason = 'locked'
  ) {
    super(message);
    this.name = 'ExcuseLockedError';
    this.reason = reason;
  }
}

/** Error thrown when attempting to complete future-date tasks/habits or pre-Adhan prayers. */
export class FutureActionLockedError extends Error {
  readonly status = 403;

  constructor(message: string = 'لا يمكن تسجيل إنجاز ليوم أو وقت لم يأتِ بعد') {
    super(message);
    this.name = 'FutureActionLockedError';
  }
}

/** Error thrown when a referenced habit or top task record does not exist. */
export class NotFoundError extends Error {
  readonly status = 404;

  constructor(message: string = 'Record not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface HabitsServiceOptions {
  db?: Database;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface DailyHabitItem {
  id: string;
  key: string;
  title: string;
  category: 'prayer' | 'worship' | 'wellness' | 'custom';
  targetLabel: string | null;
  tracksCount: boolean;
  tracksMosque: boolean;
  isActive: boolean;
  sortOrder: number;
  completed: boolean;
  countValue: number;
  inMosque: boolean;
  completedAt: string | null;
}

export interface TopTaskItem {
  id: string;
  forDate: string;
  position: number;
  title: string;
  completed: boolean;
}

export interface DailyHabitsAndTasksPayload {
  dateKey: string;
  tomorrowDateKey: string;
  preservedDuaText: string;
  habits: DailyHabitItem[];
  allHabits: DailyHabitItem[];
  todayTasks: TopTaskItem[];
  tomorrowTasks: TopTaskItem[];
}

export interface ToggleHabitLogInput {
  dateKey: string;
  habitId: string;
  completed: boolean;
  countValue?: number | null;
  inMosque?: boolean;
}

export interface ToggleHabitLogResult extends DailyHabitItem {
  date: string;
}

export interface CreateCustomHabitInput {
  title: string;
  targetLabel?: string | null;
  tracksCount?: boolean;
}

export interface UpdateHabitInput {
  title?: string;
  targetLabel?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

export interface ToggleTopTaskInput {
  completed?: boolean;
  title?: string;
}

export interface SetDayExcuseInput {
  dateKey: string;
  isExcused: boolean;
  reason?: string | null;
}

export interface SetDayExcuseResult {
  dateKey: string;
  isExcused: boolean;
  excuseReason: string | null;
  excusedAt: string | null;
}

function validateDateKey(dateKey: unknown): string {
  if (typeof dateKey !== 'string') {
    throw new HabitsValidationError('dateKey must be a YYYY-MM-DD string');
  }
  try {
    return addDaysToDateKey(dateKey, 0);
  } catch (err) {
    throw new HabitsValidationError(
      err instanceof Error ? err.message : `Invalid dateKey "${dateKey}"`
    );
  }
}

function assertUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new HabitsValidationError(`${field} must be a valid UUID`);
  }
  return value;
}

/**
 * Validates excuse-day toggle input: requires a non-empty reason when enabling,
 * returns `null` when disabling.
 */
export function validateExcuseInput(
  isExcused: boolean,
  reason?: string | null
): string | null {
  if (!isExcused) {
    return null;
  }
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (trimmed.length === 0) {
    throw new HabitsValidationError('Excuse reason is required');
  }
  return trimmed;
}

/**
 * Normalizes Quran page count: returns `0` when unchecked, otherwise an integer >= 1.
 */
export function normalizeQuranCount(
  countValue: number | undefined | null,
  completed: boolean
): number {
  if (!completed) {
    return 0;
  }
  if (countValue === undefined || countValue === null || !Number.isFinite(countValue)) {
    return 1;
  }
  return Math.max(1, Math.floor(countValue));
}

/**
 * Trims, filters non-empty titles, and truncates to at most 3 Top priority tasks.
 */
export function normalizeTopThreeTitles(titles: string[]): string[] {
  return titles
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t) => t.length > 0)
    .slice(0, 3);
}

/**
 * Loads private daily habits merged with completion logs for `dateKey`, the preserved Dua,
 * and Top 3 priority tasks for both `dateKey` and tomorrow (`dateKey + 1`).
 */
export async function getDailyHabitsAndTasks(
  dateKey: string,
  options: HabitsServiceOptions = {}
): Promise<DailyHabitsAndTasksPayload> {
  const validDate = validateDateKey(dateKey);
  const tomorrowDateKey = addDaysToDateKey(validDate, 1);
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const [habitRows, logRows, taskRows] = await Promise.all([
    db.select().from(habits).orderBy(asc(habits.sortOrder), asc(habits.title)),
    db.select().from(habitLogs).where(eq(habitLogs.date, validDate)),
    db
      .select()
      .from(dailyTopTasks)
      .where(inArray(dailyTopTasks.forDate, [validDate, tomorrowDateKey]))
      .orderBy(asc(dailyTopTasks.position)),
  ]);

  const logsByHabitId = new Map(logRows.map((row) => [row.habitId, row]));

  const allHabits: DailyHabitItem[] = habitRows.map((habit) => {
    const log = logsByHabitId.get(habit.id);
    return {
      id: habit.id,
      key: habit.key,
      title: habit.title,
      category: habit.category,
      targetLabel: habit.targetLabel,
      tracksCount: habit.tracksCount,
      tracksMosque: habit.tracksMosque,
      isActive: habit.isActive,
      sortOrder: habit.sortOrder,
      completed: log?.completed ?? false,
      countValue: log?.countValue ?? 0,
      inMosque: log?.inMosque ?? false,
      completedAt: log?.completedAt ? log.completedAt.toISOString() : null,
    };
  });

  const activeHabits = allHabits.filter((h) => h.isActive);
  const todayTasks = taskRows.filter((t) => t.forDate === validDate);
  const tomorrowTasks = taskRows.filter((t) => t.forDate === tomorrowDateKey);

  return {
    dateKey: validDate,
    tomorrowDateKey,
    preservedDuaText: PRESERVED_DUA_TEXT,
    habits: activeHabits,
    allHabits,
    todayTasks,
    tomorrowTasks,
  };
}

/**
 * Atomically upserts a private habit completion log for `(dateKey, habitId)`.
 * Habits remain editable after the nightly report is sent.
 */
export async function toggleHabitLog(
  input: ToggleHabitLogInput,
  options: HabitsServiceOptions = {}
): Promise<ToggleHabitLogResult> {
  const validDate = validateDateKey(input.dateKey);
  const habitId = assertUuid(input.habitId, 'habitId');
  if (typeof input.completed !== 'boolean') {
    throw new HabitsValidationError('completed must be a boolean');
  }
  if (
    input.countValue !== undefined &&
    input.countValue !== null &&
    typeof input.countValue !== 'number'
  ) {
    throw new HabitsValidationError('countValue must be a number');
  }

  const now = options.now ?? new Date();
  const db = options.db ?? getDb();
  const todayKey = await resolveLogicalDayKey(now, {
    db,
    fetchImpl: options.fetchImpl,
  });
  const isMarkingPositive =
    input.completed || Boolean(input.inMosque) || (input.countValue ?? 0) > 0;
  if (validDate > todayKey && isMarkingPositive) {
    throw new FutureActionLockedError('لا يمكن تسجيل إنجاز عادات أو صلوات ليوم لم يأتِ بعد');
  }

  await ensureSeeded(db);

  const [habit] = await db
    .select()
    .from(habits)
    .where(eq(habits.id, habitId))
    .limit(1);

  if (!habit) {
    throw new NotFoundError('Habit not found');
  }

  if (validDate === todayKey && habit.category === 'prayer' && isMarkingPositive) {
    const [cachedPrayerRow] = await db
      .select()
      .from(prayerDays)
      .where(eq(prayerDays.date, validDate))
      .limit(1);
    const prayers = cachedPrayerRow
      ? {
          fajr: cachedPrayerRow.fajrMin,
          dhuhr: cachedPrayerRow.dhuhrMin,
          asr: cachedPrayerRow.asrMin,
          maghrib: cachedPrayerRow.maghribMin,
          isha: cachedPrayerRow.ishaMin,
        }
      : (await ensurePrayerDay(validDate, { db, fetchImpl: options.fetchImpl })).prayers;

    const adhanMin = getPrayerAdhanMinForHabitKey(habit.key, prayers);
    if (adhanMin !== null && getCairoMinutes(now) < adhanMin) {
      throw new FutureActionLockedError(
        `لا يمكن تعليم صلاة ${habit.title} قبل دخول وقت أذانها (${formatMinutesToHHMM(adhanMin)})`
      );
    }
  }

  const countValue = habit.tracksCount
    ? normalizeQuranCount(input.countValue, input.completed)
    : 0;
  const inMosque = habit.tracksMosque && input.completed ? Boolean(input.inMosque) : false;
  const completedAt = input.completed ? (options.now ?? new Date()) : null;

  const [saved] = await db
    .insert(habitLogs)
    .values({
      date: validDate,
      habitId: habit.id,
      completed: input.completed,
      countValue,
      inMosque,
      completedAt,
    })
    .onConflictDoUpdate({
      target: [habitLogs.date, habitLogs.habitId],
      set: {
        completed: input.completed,
        countValue,
        inMosque,
        completedAt,
      },
    })
    .returning();

  if (!saved) {
    throw new Error('Failed to save habit log');
  }

  if (saved.completed) {
    const baseXp = habit.category === 'prayer' ? 8 : 5;
    await runXpHookBestEffort(async () => {
      await awardXpEvent(
        {
          idempotencyKey: `habit:${validDate}:${habit.id}`,
          dateKey: validDate,
          sourceType: 'habit',
          sourceId: habit.id,
          deltaXp: baseXp,
          reasonAr: `إنجاز: ${habit.title}`,
        },
        db
      );
      if (saved.inMosque) {
        await awardXpEvent(
          {
            idempotencyKey: `habit_mosque:${validDate}:${habit.id}`,
            dateKey: validDate,
            sourceType: 'habit',
            sourceId: habit.id,
            deltaXp: 2,
            reasonAr: `صلاة في المسجد: ${habit.title}`,
          },
          db
        );
      }
    });
  }

  return {
    id: habit.id,
    key: habit.key,
    title: habit.title,
    category: habit.category,
    targetLabel: habit.targetLabel,
    tracksCount: habit.tracksCount,
    tracksMosque: habit.tracksMosque,
    isActive: habit.isActive,
    sortOrder: habit.sortOrder,
    date: saved.date,
    completed: saved.completed,
    countValue: saved.countValue,
    inMosque: saved.inMosque,
    completedAt: saved.completedAt ? saved.completedAt.toISOString() : null,
  };
}

/** Creates a private custom habit appended after existing habits. */
export async function createCustomHabit(
  input: CreateCustomHabitInput,
  options: HabitsServiceOptions = {}
): Promise<typeof habits.$inferSelect> {
  if (typeof input.title !== 'string' || input.title.trim().length === 0) {
    throw new HabitsValidationError('Habit title is required');
  }
  const title = input.title.trim();

  let targetLabel: string | null = null;
  if (input.targetLabel !== undefined && input.targetLabel !== null) {
    if (typeof input.targetLabel !== 'string') {
      throw new HabitsValidationError('targetLabel must be a string or null');
    }
    const trimmed = input.targetLabel.trim();
    targetLabel = trimmed.length > 0 ? trimmed : null;
  }

  const db = options.db ?? getDb();
  await ensureSeeded(db);

  const existing = await db.select().from(habits).orderBy(asc(habits.sortOrder));
  const maxSort = existing.reduce((max, row) => Math.max(max, row.sortOrder), 0);

  const [created] = await db
    .insert(habits)
    .values({
      key: `custom_${randomUUID()}`,
      title,
      category: 'custom',
      targetLabel,
      tracksCount: Boolean(input.tracksCount ?? false),
      tracksMosque: false,
      isActive: true,
      sortOrder: maxSort + 1,
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create custom habit');
  }

  return created;
}

/** Updates a habit's title, target label, active flag, or sort order. */
export async function updateHabit(
  id: string,
  patch: UpdateHabitInput,
  options: HabitsServiceOptions = {}
): Promise<typeof habits.$inferSelect> {
  const habitId = assertUuid(id, 'id');
  const updates: Partial<typeof habits.$inferInsert> = {};

  if (patch.title !== undefined) {
    if (typeof patch.title !== 'string' || patch.title.trim().length === 0) {
      throw new HabitsValidationError('Habit title must be a non-empty string');
    }
    updates.title = patch.title.trim();
  }

  if (patch.targetLabel !== undefined) {
    if (patch.targetLabel === null) {
      updates.targetLabel = null;
    } else if (typeof patch.targetLabel === 'string') {
      const trimmed = patch.targetLabel.trim();
      updates.targetLabel = trimmed.length > 0 ? trimmed : null;
    } else {
      throw new HabitsValidationError('targetLabel must be a string or null');
    }
  }

  if (patch.isActive !== undefined) {
    if (typeof patch.isActive !== 'boolean') {
      throw new HabitsValidationError('isActive must be a boolean');
    }
    updates.isActive = patch.isActive;
  }

  if (patch.sortOrder !== undefined) {
    if (!Number.isInteger(patch.sortOrder) || patch.sortOrder < 0) {
      throw new HabitsValidationError('sortOrder must be a non-negative integer');
    }
    updates.sortOrder = patch.sortOrder;
  }

  if (Object.keys(updates).length === 0) {
    throw new HabitsValidationError('No valid fields provided to update');
  }

  const db = options.db ?? getDb();
  const [updated] = await db
    .update(habits)
    .set(updates)
    .where(eq(habits.id, habitId))
    .returning();

  if (!updated) {
    throw new NotFoundError('Habit not found');
  }

  return updated;
}

/**
 * Atomically replaces the Top 3 priority tasks for `forDate`, upserting positions 1..N
 * and removing any extra positions > N.
 */
export async function upsertTopTasks(
  forDate: string,
  titles: string[],
  options: HabitsServiceOptions = {}
): Promise<TopTaskItem[]> {
  const validDate = validateDateKey(forDate);
  if (!Array.isArray(titles)) {
    throw new HabitsValidationError('titles must be an array of strings');
  }
  for (const item of titles) {
    if (typeof item !== 'string') {
      throw new HabitsValidationError('Each task title must be a string');
    }
  }

  const normalized = normalizeTopThreeTitles(titles);
  const db = options.db ?? getDb();

  for (let i = 0; i < normalized.length; i++) {
    const position = i + 1;
    const title = normalized[i];
    await db
      .insert(dailyTopTasks)
      .values({
        forDate: validDate,
        position,
        title,
        completed: false,
      })
      .onConflictDoUpdate({
        target: [dailyTopTasks.forDate, dailyTopTasks.position],
        set: { title },
      });
  }

  await db
    .delete(dailyTopTasks)
    .where(
      and(
        eq(dailyTopTasks.forDate, validDate),
        gt(dailyTopTasks.position, normalized.length)
      )
    );

  return db
    .select()
    .from(dailyTopTasks)
    .where(eq(dailyTopTasks.forDate, validDate))
    .orderBy(asc(dailyTopTasks.position));
}

/** Toggles completion or edits the title of a single Top 3 priority task. */
export async function toggleTopTask(
  id: string,
  patch: ToggleTopTaskInput,
  options: HabitsServiceOptions = {}
): Promise<TopTaskItem> {
  const taskId = assertUuid(id, 'id');
  const updates: Partial<typeof dailyTopTasks.$inferInsert> = {};

  if (patch.completed !== undefined) {
    if (typeof patch.completed !== 'boolean') {
      throw new HabitsValidationError('completed must be a boolean');
    }
    updates.completed = patch.completed;
  }

  if (patch.title !== undefined) {
    if (typeof patch.title !== 'string' || patch.title.trim().length === 0) {
      throw new HabitsValidationError('title must be a non-empty string');
    }
    updates.title = patch.title.trim();
  }

  if (Object.keys(updates).length === 0) {
    throw new HabitsValidationError('No valid fields provided to update');
  }

  const db = options.db ?? getDb();
  const [existing] = await db
    .select()
    .from(dailyTopTasks)
    .where(eq(dailyTopTasks.id, taskId))
    .limit(1);

  if (!existing) {
    throw new NotFoundError('Top task not found');
  }

  if (patch.completed === true) {
    const todayKey = await resolveLogicalDayKey(options.now ?? new Date(), { db });
    if (existing.forDate > todayKey) {
      throw new FutureActionLockedError('لا يمكن تعليم مهام يوم لم يأتِ بعد كمكتملة');
    }
  }

  const [updated] = await db
    .update(dailyTopTasks)
    .set(updates)
    .where(eq(dailyTopTasks.id, taskId))
    .returning();

  if (!updated) {
    throw new NotFoundError('Top task not found');
  }

  if (updated.completed) {
    await runXpHookBestEffort(() =>
      awardXpEvent(
        {
          idempotencyKey: `top_task:${updated.id}`,
          dateKey: updated.forDate,
          sourceType: 'top_task',
          sourceId: updated.id,
          deltaXp: 10,
          reasonAr: `إنجاز مهمة يومية: ${updated.title}`,
        },
        db
      )
    );
  }

  return updated;
}

/**
 * Sets or clears today's sick/excuse state on `prayer_days`. Locked once the day
 * passes or after the nightly report has been sent. Enabling excuse clears pending
 * Telegram monitoring prompts for `dateKey`.
 */
export async function setDayExcuse(
  input: SetDayExcuseInput,
  options: HabitsServiceOptions = {}
): Promise<SetDayExcuseResult> {
  const validDate = validateDateKey(input.dateKey);
  if (typeof input.isExcused !== 'boolean') {
    throw new HabitsValidationError('isExcused must be a boolean');
  }

  const normalizedReason = validateExcuseInput(input.isExcused, input.reason);
  const now = options.now ?? new Date();
  const db = options.db ?? getDb();
  const todayKey = await resolveLogicalDayKey(now, {
    db,
    fetchImpl: options.fetchImpl,
  });

  if (validDate !== todayKey) {
    throw new ExcuseLockedError('Excuse day can only be updated for today', 'not_today');
  }

  const [existingReport] = await db
    .select({ id: dailyReports.id })
    .from(dailyReports)
    .where(eq(dailyReports.date, validDate))
    .limit(1);

  if (existingReport) {
    throw new ExcuseLockedError(
      'Day is locked after the nightly report was sent',
      'report_sent'
    );
  }

  await ensurePrayerDay(validDate, { db, fetchImpl: options.fetchImpl });

  const excusedAt = input.isExcused ? now : null;
  const [updated] = await db
    .update(prayerDays)
    .set({
      isExcused: input.isExcused,
      excuseReason: normalizedReason,
      excusedAt,
      updatedAt: now,
    })
    .where(eq(prayerDays.date, validDate))
    .returning();

  if (input.isExcused) {
    await db
      .update(monitoringState)
      .set({
        pingSentAt: null,
        pingBlockCode: null,
        pingTelegramMsgId: null,
        awaitingExcuseReason: false,
        excusePromptSentAt: null,
      })
      .where(eq(monitoringState.date, validDate));
  }

  return {
    dateKey: validDate,
    isExcused: updated?.isExcused ?? input.isExcused,
    excuseReason: updated?.excuseReason ?? normalizedReason,
    excusedAt: updated?.excusedAt
      ? updated.excusedAt.toISOString()
      : excusedAt
        ? excusedAt.toISOString()
        : null,
  };
}
