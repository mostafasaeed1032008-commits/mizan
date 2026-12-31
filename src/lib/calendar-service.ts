import { and, asc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  getDb,
  studySessions,
  subjects,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  applyShiftedDayToPrayerDay,
  getLogicalDayEndFromPrayerDay,
  parseStoredShiftedDay,
  resolveLogicalDayKey,
} from './logical-day';
import { ensurePrayerDaysBatch, type PrayerDayResult } from './prayer-day-service';
import {
  addDaysToDateKey,
  computeBoundedSessionEnd,
  getCairoDateKey,
  getCairoMinutes,
} from './time';

export const MAX_CALENDAR_RANGE_DAYS = 42;

export type CalendarBlockKind = 'study_plan' | 'lesson' | 'workout' | 'focus' | 'sleep' | 'other';

const VALID_KINDS = new Set<CalendarBlockKind>([
  'study_plan',
  'lesson',
  'workout',
  'focus',
  'sleep',
  'other',
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CalendarBlockRow {
  id: string;
  date: string | null;
  recurrenceDays: number[] | null;
  title: string;
  kind: CalendarBlockKind;
  subjectId: string | null;
  startMin: number;
  endMin: number;
  endDayOffset?: number;
  blockingMode?: 'auto' | 'none' | 'remind_only' | 'focus' | 'hard_block';
  suppressesMonitoring: boolean;
  notes: string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  deletedAt?: Date | string | null;
}

export interface CalendarBlockInput {
  date?: string | null;
  recurrenceDays?: number[] | null;
  title: string;
  kind?: CalendarBlockKind;
  subjectId?: string | null;
  startMin: number;
  endMin: number;
  endDayOffset?: number;
  blockingMode?: 'auto' | 'none' | 'remind_only' | 'focus' | 'hard_block';
  suppressesMonitoring?: boolean;
  notes?: string | null;
}

export interface CalendarBlockPatchInput {
  date?: string | null;
  recurrenceDays?: number[] | null;
  title?: string;
  kind?: CalendarBlockKind;
  subjectId?: string | null;
  startMin?: number;
  endMin?: number;
  endDayOffset?: number;
  blockingMode?: 'auto' | 'none' | 'remind_only' | 'focus' | 'hard_block';
  suppressesMonitoring?: boolean;
  notes?: string | null;
}

export interface CalendarStudySessionItem {
  id: string;
  date: string;
  subjectId: string | null;
  calendarBlockId: string | null;
  blockCode: BlockCode;
  startedAt: string;
  endedAt: string | null;
  source: 'stopwatch' | 'manual';
  manualReason: string | null;
  notes: string | null;
  startMin: number;
  endMin: number;
  durationMin: number;
  isActive: boolean;
}

export interface CalendarDayPayload {
  date: string;
  prayerDay: PrayerDayResult;
  blocks: CalendarBlockRow[];
  sessions: CalendarStudySessionItem[];
}

export interface CalendarRangePayload {
  startDate: string;
  endDate: string;
  subjects: Array<typeof subjects.$inferSelect>;
  calendarBlocks: CalendarBlockRow[];
  days: CalendarDayPayload[];
  /** The logical day currently in effect (shifted-day aware). */
  effectiveDateKey?: string;
}

export interface CalendarServiceOptions {
  db?: Database;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/** Error thrown on invalid calendar query parameters or block payloads. */
export class CalendarValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'CalendarValidationError';
  }
}

function validateDateKey(dateKey: string): { year: number; month: number; day: number } {
  try {
    addDaysToDateKey(dateKey, 0);
  } catch (err) {
    throw new CalendarValidationError(
      err instanceof Error ? err.message : `Invalid dateKey "${dateKey}"`
    );
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  return { year: y, month: m, day: d };
}

function getCairoDayOfWeek(dateKey: string): number {
  const { year, month, day } = validateDateKey(dateKey);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

const VALID_BLOCKING_MODES = new Set(['auto', 'none', 'remind_only', 'focus', 'hard_block']);

function validateAndNormalizeBlockInput(input: CalendarBlockInput): {
  date: string | null;
  recurrenceDays: number[] | null;
  title: string;
  kind: CalendarBlockKind;
  subjectId: string | null;
  startMin: number;
  endMin: number;
  endDayOffset: number;
  blockingMode: 'auto' | 'none' | 'remind_only' | 'focus' | 'hard_block';
  suppressesMonitoring: boolean;
  notes: string | null;
} {
  if (typeof input.title !== 'string' || input.title.trim().length === 0) {
    throw new CalendarValidationError('title must be a non-empty string');
  }
  const title = input.title.trim();

  const kind: CalendarBlockKind = input.kind ?? 'study_plan';
  if (!VALID_KINDS.has(kind)) {
    throw new CalendarValidationError(`Invalid kind "${String(input.kind)}"`);
  }

  const endDayOffset = input.endDayOffset ?? 0;
  if (endDayOffset !== 0 && endDayOffset !== 1) {
    throw new CalendarValidationError('endDayOffset must be 0 or 1');
  }

  if (
    !Number.isInteger(input.startMin) ||
    !Number.isInteger(input.endMin) ||
    input.startMin < 0 ||
    input.startMin > 1439 ||
    input.endMin < 0 ||
    input.endMin > 1440 ||
    (endDayOffset === 0 && input.startMin >= input.endMin)
  ) {
    throw new CalendarValidationError(
      'startMin and endMin must be integers with 0 <= startMin < endMin <= 1440'
    );
  }

  const blockingMode = input.blockingMode ?? 'auto';
  if (!VALID_BLOCKING_MODES.has(blockingMode)) {
    throw new CalendarValidationError(`Invalid blockingMode "${String(input.blockingMode)}"`);
  }

  const hasDate = input.date !== undefined && input.date !== null;
  const hasRecurrence = input.recurrenceDays !== undefined && input.recurrenceDays !== null;

  if (hasDate && hasRecurrence) {
    throw new CalendarValidationError('Provide either date or recurrenceDays, not both');
  }
  if (!hasDate && !hasRecurrence) {
    throw new CalendarValidationError('Provide either date or non-empty recurrenceDays');
  }

  let normalizedDate: string | null = null;
  let normalizedRecurrence: number[] | null = null;

  if (hasDate) {
    if (typeof input.date !== 'string') {
      throw new CalendarValidationError('date must be a YYYY-MM-DD string');
    }
    validateDateKey(input.date);
    normalizedDate = input.date;
  } else {
    if (!Array.isArray(input.recurrenceDays) || input.recurrenceDays.length === 0) {
      throw new CalendarValidationError('recurrenceDays must be a non-empty array of weekdays (0..6)');
    }
    for (const day of input.recurrenceDays) {
      if (!Number.isInteger(day) || day < 0 || day > 6) {
        throw new CalendarValidationError('recurrenceDays entries must be integers in 0..6');
      }
    }
    normalizedRecurrence = [...new Set(input.recurrenceDays)].sort((a, b) => a - b);
  }

  let subjectId: string | null = null;
  if (input.subjectId !== undefined && input.subjectId !== null && input.subjectId !== '') {
    if (typeof input.subjectId !== 'string' || !UUID_RE.test(input.subjectId)) {
      throw new CalendarValidationError('subjectId must be a valid UUID or null');
    }
    subjectId = input.subjectId;
  }

  let notes: string | null = null;
  if (input.notes !== undefined && input.notes !== null) {
    if (typeof input.notes !== 'string') {
      throw new CalendarValidationError('notes must be a string or null');
    }
    notes = input.notes;
  }

  // Recurring/one-off lessons always suppress monitoring so private classes are never flagged as neglect
  const suppressesMonitoring = kind === 'lesson' ? true : Boolean(input.suppressesMonitoring ?? false);

  return {
    date: normalizedDate,
    recurrenceDays: normalizedRecurrence,
    title,
    kind,
    subjectId,
    startMin: input.startMin,
    endMin: input.endMin,
    endDayOffset,
    blockingMode,
    suppressesMonitoring,
    notes,
  };
}

/**
 * Expands one-off blocks matching `dateKey` and recurring weekly blocks matching
 * the Cairo day-of-week for `dateKey`, sorted by start time (excluding tombstones).
 */
export function expandRecurringBlocksForDate(
  blocks: CalendarBlockRow[],
  dateKey: string
): CalendarBlockRow[] {
  const dayOfWeek = getCairoDayOfWeek(dateKey);
  return blocks
    .filter(
      (b) =>
        !b.deletedAt &&
        (b.date === dateKey ||
          (b.date === null &&
            Array.isArray(b.recurrenceDays) &&
            b.recurrenceDays.includes(dayOfWeek)))
    )
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}

function mapStudySessionToCalendar(
  row: typeof studySessions.$inferSelect,
  now: Date,
  effectiveDateKey: string,
  dayEndAt: Date | null
): CalendarStudySessionItem {
  // Unclosed sessions from past logical days are capped at that day's Fajr end
  // (never overflowing into the next logical day); open sessions on the current
  // logical day are shown up to `now`.
  const effectiveEnd = computeBoundedSessionEnd(
    row.date,
    row.startedAt,
    row.endedAt,
    now,
    effectiveDateKey,
    null,
    dayEndAt
  );
  const startDateKey = getCairoDateKey(row.startedAt);
  const endDateKey = getCairoDateKey(effectiveEnd);

  const startMin =
    startDateKey < row.date
      ? 0
      : startDateKey > row.date
        ? 1440
        : getCairoMinutes(row.startedAt);
  const endMin =
    endDateKey > row.date
      ? 1440
      : endDateKey < row.date
        ? 0
        : getCairoMinutes(effectiveEnd);
  const durationMin = Math.max(
    0,
    Math.round((effectiveEnd.getTime() - row.startedAt.getTime()) / 60_000)
  );

  return {
    id: row.id,
    date: row.date,
    subjectId: row.subjectId,
    calendarBlockId: row.calendarBlockId ?? null,
    blockCode: row.blockCode,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    source: row.source,
    manualReason: row.manualReason,
    notes: row.notes,
    startMin,
    endMin,
    durationMin,
    isActive: row.endedAt === null,
  };
}

/**
 * Loads the merged day/week/month calendar payload across `[startDate..endDate]` (max 42 days),
 * combining 5-Block prayer schedules, expanded calendar blocks, Cairo-time study sessions,
 * and ordered study subjects.
 */
export async function getCalendarRangePayload(
  startDate: string,
  endDate: string,
  options: CalendarServiceOptions = {}
): Promise<CalendarRangePayload> {
  validateDateKey(startDate);
  validateDateKey(endDate);
  if (startDate > endDate) {
    throw new CalendarValidationError('startDate must be less than or equal to endDate');
  }

  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    dates.push(cursor);
    if (dates.length > MAX_CALENDAR_RANGE_DAYS) {
      throw new CalendarValidationError(
        `Date range cannot exceed ${MAX_CALENDAR_RANGE_DAYS} days`
      );
    }
    cursor = addDaysToDateKey(cursor, 1);
  }

  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  await ensureSeeded(db);

  const [prayerDaysResult, rawBlocks, rawSessions, subjectRows, settingsRows] = await Promise.all([
    ensurePrayerDaysBatch(dates, { db, fetchImpl: options.fetchImpl }),
    db
      .select()
      .from(calendarBlocks)
      .where(
        or(
          and(gte(calendarBlocks.date, startDate), lte(calendarBlocks.date, endDate)),
          isNull(calendarBlocks.date)
        )
      ),
    db
      .select()
      .from(studySessions)
      .where(and(gte(studySessions.date, startDate), lte(studySessions.date, endDate))),
    db
      .select()
      .from(subjects)
      .orderBy(asc(subjects.sortOrder), asc(subjects.name)),
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
  ]);

  const settingsRow = settingsRows[0];
  const storedShifted = parseStoredShiftedDay(settingsRow);
  const effectiveDateKey = await resolveLogicalDayKey(now, {
    db,
    prefetchedSettings: settingsRow,
    fetchImpl: options.fetchImpl,
  });

  const prayerDayByDate = new Map<string, PrayerDayResult>();
  dates.forEach((dateKey, idx) => prayerDayByDate.set(dateKey, prayerDaysResult[idx]));

  const sessionsByDate = new Map<string, CalendarStudySessionItem[]>();
  for (const session of rawSessions) {
    const dayEndAt = getLogicalDayEndFromPrayerDay(
      session.date,
      prayerDayByDate.get(session.date) ?? null,
      settingsRow
    );
    const mapped = mapStudySessionToCalendar(session, now, effectiveDateKey, dayEndAt);
    const list = sessionsByDate.get(session.date);
    if (list) {
      list.push(mapped);
    } else {
      sessionsByDate.set(session.date, [mapped]);
    }
  }
  for (const list of sessionsByDate.values()) {
    list.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  }

  const days: CalendarDayPayload[] = dates.map((dateKey, idx) => ({
    date: dateKey,
    prayerDay: storedShifted
      ? applyShiftedDayToPrayerDay(prayerDaysResult[idx], storedShifted)
      : prayerDaysResult[idx],
    blocks: expandRecurringBlocksForDate(rawBlocks, dateKey),
    sessions: sessionsByDate.get(dateKey) ?? [],
  }));

  return {
    startDate,
    endDate,
    subjects: subjectRows,
    calendarBlocks: rawBlocks,
    days,
    effectiveDateKey,
  };
}

/** Creates a validated one-off or recurring calendar block. */
export async function createCalendarBlock(
  input: CalendarBlockInput,
  options: Pick<CalendarServiceOptions, 'db'> = {}
): Promise<CalendarBlockRow> {
  const normalized = validateAndNormalizeBlockInput(input);
  const db = options.db ?? getDb();
  await ensureSeeded(db);

  const [inserted] = await db
    .insert(calendarBlocks)
    .values(normalized)
    .returning();

  if (!inserted) {
    throw new Error('Failed to create calendar block');
  }
  return inserted;
}

/** Updates an existing calendar block by ID, returning null if not found. */
export async function updateCalendarBlock(
  id: string,
  input: CalendarBlockPatchInput,
  options: Pick<CalendarServiceOptions, 'db'> = {}
): Promise<CalendarBlockRow | null> {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new CalendarValidationError('Calendar block id is required');
  }

  const db = options.db ?? getDb();
  const [existing] = await db
    .select()
    .from(calendarBlocks)
    .where(eq(calendarBlocks.id, id))
    .limit(1);

  if (!existing) {
    return null;
  }

  let nextDate: string | null = existing.date;
  let nextRecurrence: number[] | null = existing.recurrenceDays;

  const hasDateKey = 'date' in input && input.date !== undefined;
  const hasRecurrenceKey = 'recurrenceDays' in input && input.recurrenceDays !== undefined;

  if (hasDateKey && hasRecurrenceKey) {
    nextDate = input.date ?? null;
    nextRecurrence = input.recurrenceDays ?? null;
  } else if (hasDateKey) {
    nextDate = input.date ?? null;
    if (nextDate !== null) {
      nextRecurrence = null;
    }
  } else if (hasRecurrenceKey) {
    nextRecurrence = input.recurrenceDays ?? null;
    if (nextRecurrence !== null) {
      nextDate = null;
    }
  }

  const nextKind = input.kind !== undefined ? input.kind : existing.kind;
  const nextSuppressesMonitoring =
    nextKind === 'lesson'
      ? true
      : input.suppressesMonitoring !== undefined
        ? input.suppressesMonitoring
        : existing.kind === 'lesson'
          ? false
          : existing.suppressesMonitoring;

  const normalized = validateAndNormalizeBlockInput({
    date: nextDate,
    recurrenceDays: nextRecurrence,
    title: input.title !== undefined ? input.title : existing.title,
    kind: nextKind,
    subjectId: input.subjectId !== undefined ? input.subjectId : existing.subjectId,
    startMin: input.startMin !== undefined ? input.startMin : existing.startMin,
    endMin: input.endMin !== undefined ? input.endMin : existing.endMin,
    endDayOffset:
      input.endDayOffset !== undefined ? input.endDayOffset : existing.endDayOffset,
    blockingMode:
      input.blockingMode !== undefined ? input.blockingMode : existing.blockingMode,
    suppressesMonitoring: nextSuppressesMonitoring,
    notes: input.notes !== undefined ? input.notes : existing.notes,
  });

  const [updated] = await db
    .update(calendarBlocks)
    .set({ ...normalized, updatedAt: new Date() })
    .where(eq(calendarBlocks.id, id))
    .returning();

  return updated ?? null;
}

/** Soft-deletes a calendar block by ID (`deletedAt = now`) so mobile sync receives tombstones. */
export async function deleteCalendarBlock(
  id: string,
  options: Pick<CalendarServiceOptions, 'db'> = {}
): Promise<boolean> {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new CalendarValidationError('Calendar block id is required');
  }

  const db = options.db ?? getDb();
  const now = new Date();
  const deleted = await db
    .update(calendarBlocks)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(calendarBlocks.id, id), isNull(calendarBlocks.deletedAt)))
    .returning();

  return deleted.length > 0;
}
