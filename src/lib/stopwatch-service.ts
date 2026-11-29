import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  appSettings,
  dailyReports,
  getDb,
  studySessions,
  subjects,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { ensurePrayerDay, type PrayerDayResult } from './prayer-day-service';
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  getCairoDateKey,
  getCairoMinutes,
} from './time';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Thrown when a study edit is attempted on a past or already-reported locked day. */
export class DayLockedError extends Error {
  readonly status = 403;

  constructor(message: string = 'Day is locked for study edits') {
    super(message);
    this.name = 'DayLockedError';
  }
}

/** Thrown when stopwatch or manual adjustment input fails validation. */
export class ValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export interface StopwatchServiceOptions {
  db?: Database;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface StopwatchSessionInput {
  subjectId?: string | null;
  notes?: string | null;
}

export interface ManualAdjustmentInput {
  dateKey: string;
  subjectId?: string | null;
  startMin: number;
  endMin: number;
  reason: string;
  notes?: string | null;
}

export interface SessionTimingLike {
  startedAt: Date;
  endedAt: Date | null;
}

export interface StopwatchSessionItem {
  id: string;
  date: string;
  subjectId: string | null;
  subjectName: string | null;
  subjectColor: string | null;
  blockCode: BlockCode;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  source: 'stopwatch' | 'manual';
  manualReason: string | null;
  notes: string | null;
  lastHeartbeatAt: string;
  isActive: boolean;
}

export interface StopwatchSnapshot {
  dateKey: string;
  isLocked: boolean;
  dailyXpTargetMin: number;
  todayXpSeconds: number;
  currentBlockCode: BlockCode | null;
  isBlock4Protected: boolean;
  activeSession: StopwatchSessionItem | null;
  sessions: StopwatchSessionItem[];
}

export interface LockCloseResult {
  autoPaused: boolean;
  snapshot: StopwatchSnapshot;
}

/** Sums elapsed non-negative integer seconds across closed and live open study sessions. */
export function computeTodayXpSeconds(
  sessions: ReadonlyArray<SessionTimingLike>,
  now: Date = new Date()
): number {
  const nowMs = now.getTime();
  let totalSeconds = 0;

  for (const session of sessions) {
    const startMs = session.startedAt.getTime();
    const endMs = session.endedAt ? session.endedAt.getTime() : nowMs;
    const elapsedSeconds = Math.max(0, Math.floor((endMs - startMs) / 1000));
    totalSeconds += elapsedSeconds;
  }

  return totalSeconds;
}

/** Ensures a date is neither in the past nor locked by a sent nightly report. */
export function assertDayMutable(
  dateKey: string,
  todayDateKey: string,
  hasDailyReport: boolean
): void {
  if (dateKey < todayDateKey) {
    throw new DayLockedError(`Date ${dateKey} is locked because it is in the past`);
  }
  if (hasDailyReport === true) {
    throw new DayLockedError(
      `Date ${dateKey} is locked because the nightly report has already been sent`
    );
  }
}

/** Validates and normalizes manual XP adjustment bounds and required non-empty reason. */
export function validateManualAdjustment(input: {
  startMin: number;
  endMin: number;
  reason: string;
}): { startMin: number; endMin: number; reason: string } {
  if (typeof input.reason !== 'string' || input.reason.trim().length === 0) {
    throw new ValidationError('Manual adjustment reason is required');
  }

  if (
    !Number.isInteger(input.startMin) ||
    !Number.isInteger(input.endMin) ||
    input.startMin < 0 ||
    input.endMin > 1440 ||
    input.startMin >= input.endMin
  ) {
    throw new ValidationError(
      'startMin and endMin must be integers with 0 <= startMin < endMin <= 1440'
    );
  }

  return {
    startMin: input.startMin,
    endMin: input.endMin,
    reason: input.reason.trim(),
  };
}

/** Resolves the active 5-Block code for a Cairo minute-of-day (0..1439) using prayer schedule blocks. */
export function resolveBlockCodeForMinute(
  prayerDay: PrayerDayResult,
  minuteOfDay: number
): BlockCode {
  const sorted = [...prayerDay.blocks].sort((a, b) => a.startMin - b.startMin);
  if (sorted.length === 0) {
    return 'block_1';
  }

  for (const block of sorted) {
    if (minuteOfDay >= block.startMin && minuteOfDay < block.endMin) {
      return block.code;
    }
  }

  if (minuteOfDay < sorted[0].startMin) {
    return 'block_5';
  }

  let matched: BlockCode = 'block_5';
  for (const block of sorted) {
    if (minuteOfDay >= block.startMin) {
      matched = block.code;
    }
  }
  return matched;
}

/** Extracts a PostgreSQL error code from direct or wrapped Drizzle/Neon errors. */
export function getPgErrorCode(err: unknown): string | null {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    if ('code' in current && typeof (current as { code?: unknown }).code === 'string') {
      return (current as { code: string }).code;
    }
    current = 'cause' in current ? (current as { cause?: unknown }).cause : null;
  }
  return null;
}

function assertValidDateKey(dateKey: string): string {
  if (typeof dateKey !== 'string') {
    throw new ValidationError('dateKey must be a YYYY-MM-DD string');
  }
  try {
    addDaysToDateKey(dateKey, 0);
  } catch (err) {
    throw new ValidationError(
      err instanceof Error ? err.message : `Invalid dateKey "${dateKey}"`
    );
  }
  return dateKey;
}

function normalizeSubjectId(subjectId: unknown): string | null {
  if (subjectId === undefined || subjectId === null || subjectId === '') {
    return null;
  }
  if (typeof subjectId !== 'string' || !UUID_RE.test(subjectId)) {
    throw new ValidationError('subjectId must be a valid UUID or null');
  }
  return subjectId;
}

function normalizeNotes(notes: unknown): string | null {
  if (notes === undefined || notes === null) {
    return null;
  }
  if (typeof notes !== 'string') {
    throw new ValidationError('notes must be a string or null');
  }
  const trimmed = notes.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function computeOrphanCloseDate(orphanDateKey: string, startedAt: Date, now: Date): Date {
  // 23:59:59 in Africa/Cairo on orphanDateKey
  const endOfDayMs = cairoDateTimeToUtc(orphanDateKey, 1439).getTime() + 59_000;
  const clampedMs = Math.max(startedAt.getTime(), Math.min(endOfDayMs, now.getTime()));
  return new Date(clampedMs);
}

async function hasDailyReportForDate(db: Database, dateKey: string): Promise<boolean> {
  const [row] = await db
    .select({ id: dailyReports.id })
    .from(dailyReports)
    .where(eq(dailyReports.date, dateKey))
    .limit(1);
  return Boolean(row);
}

async function findOpenStudySession(
  db: Database
): Promise<typeof studySessions.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(studySessions)
    .where(isNull(studySessions.endedAt))
    .limit(1);
  return row ?? null;
}

function mapSessionRow(
  row: typeof studySessions.$inferSelect,
  subjectMap: Map<string, typeof subjects.$inferSelect>,
  now: Date
): StopwatchSessionItem {
  const subject = row.subjectId ? subjectMap.get(row.subjectId) ?? null : null;
  const endMs = (row.endedAt ?? now).getTime();
  const durationSeconds = Math.max(0, Math.floor((endMs - row.startedAt.getTime()) / 1000));

  return {
    id: row.id,
    date: row.date,
    subjectId: row.subjectId,
    subjectName: subject ? subject.name : null,
    subjectColor: subject ? subject.color : null,
    blockCode: row.blockCode,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    durationSeconds,
    source: row.source,
    manualReason: row.manualReason,
    notes: row.notes,
    lastHeartbeatAt: row.lastHeartbeatAt.toISOString(),
    isActive: row.endedAt === null,
  };
}

/**
 * Loads the cloud stopwatch snapshot for `dateKey` (defaults to today in Africa/Cairo),
 * including lock status, XP total in seconds, current 5-Block metadata, and resolved subjects.
 */
export async function getStopwatchSnapshot(
  dateKey?: string,
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const now = options.now ?? new Date();
  const todayDateKey = getCairoDateKey(now);
  const targetDateKey = dateKey !== undefined ? assertValidDateKey(dateKey) : todayDateKey;
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const isTargetToday = targetDateKey === todayDateKey;
  const [settingsRows, subjectRows, rawSessions, hasReport, prayerDay] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
    db.select().from(subjects).orderBy(asc(subjects.sortOrder), asc(subjects.name)),
    db
      .select()
      .from(studySessions)
      .where(eq(studySessions.date, targetDateKey))
      .orderBy(asc(studySessions.startedAt)),
    hasDailyReportForDate(db, targetDateKey),
    isTargetToday
      ? ensurePrayerDay(targetDateKey, { db, fetchImpl: options.fetchImpl })
      : Promise.resolve(null),
  ]);

  const settingsRow = settingsRows[0];
  const dailyXpTargetMin = settingsRow?.dailyXpTargetMin ?? 360;
  const subjectMap = new Map(subjectRows.map((s) => [s.id, s]));

  const sortedRaw = [...rawSessions].sort(
    (a, b) => a.startedAt.getTime() - b.startedAt.getTime()
  );
  const sessions = sortedRaw.map((row) => mapSessionRow(row, subjectMap, now));
  const activeSession = sessions.find((s) => s.isActive) ?? null;
  const todayXpSeconds = computeTodayXpSeconds(sortedRaw, now);

  const currentBlockCode = prayerDay
    ? resolveBlockCodeForMinute(prayerDay, getCairoMinutes(now))
    : null;
  const isBlock4Protected = isTargetToday && currentBlockCode === 'block_4';
  const isLocked = targetDateKey < todayDateKey || hasReport;

  return {
    dateKey: targetDateKey,
    isLocked,
    dailyXpTargetMin,
    todayXpSeconds,
    currentBlockCode,
    isBlock4Protected,
    activeSession,
    sessions,
  };
}

/**
 * Starts the cloud stopwatch for today (Cairo time) idempotently, closing any orphaned
 * open session from an earlier date cleanly before inserting.
 */
export async function startStopwatch(
  input: StopwatchSessionInput = {},
  now: Date = new Date(),
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();
  const todayDateKey = getCairoDateKey(now);

  await ensureSeeded(db);

  const subjectId = normalizeSubjectId(input.subjectId);
  const notes = normalizeNotes(input.notes);

  const hasTodayReport = await hasDailyReportForDate(db, todayDateKey);
  assertDayMutable(todayDateKey, todayDateKey, hasTodayReport);

  const existingOpen = await findOpenStudySession(db);
  if (existingOpen) {
    if (existingOpen.date === todayDateKey) {
      return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
    }
    const closeAt = computeOrphanCloseDate(existingOpen.date, existingOpen.startedAt, now);
    await db
      .update(studySessions)
      .set({ endedAt: closeAt })
      .where(and(eq(studySessions.id, existingOpen.id), isNull(studySessions.endedAt)));
  }

  const prayerDay = await ensurePrayerDay(todayDateKey, {
    db,
    fetchImpl: options.fetchImpl,
  });
  const blockCode = resolveBlockCodeForMinute(prayerDay, getCairoMinutes(now));

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await db.insert(studySessions).values({
        date: todayDateKey,
        subjectId,
        blockCode,
        startedAt: now,
        endedAt: null,
        source: 'stopwatch',
        manualReason: null,
        notes,
        lastHeartbeatAt: now,
      });
      break;
    } catch (error) {
      if (getPgErrorCode(error) !== '23505') {
        throw error;
      }
      const racerOpen = await findOpenStudySession(db);
      if (!racerOpen || racerOpen.date === todayDateKey || attempt === 1) {
        return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
      }
      // Close an orphaned earlier-date session discovered during a midnight race, then retry once
      const closeAt = computeOrphanCloseDate(racerOpen.date, racerOpen.startedAt, now);
      await db
        .update(studySessions)
        .set({ endedAt: closeAt })
        .where(and(eq(studySessions.id, racerOpen.id), isNull(studySessions.endedAt)));
    }
  }

  return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
}

/**
 * Pauses the currently running stopwatch session after checking day mutability.
 * Idempotent if no session is running on an unlocked day.
 */
export async function pauseStopwatch(
  now: Date = new Date(),
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();
  const todayDateKey = getCairoDateKey(now);

  await ensureSeeded(db);

  const openRow = await findOpenStudySession(db);
  if (!openRow) {
    const hasTodayReport = await hasDailyReportForDate(db, todayDateKey);
    assertDayMutable(todayDateKey, todayDateKey, hasTodayReport);
    return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
  }

  const hasOpenDayReport = await hasDailyReportForDate(db, openRow.date);
  assertDayMutable(openRow.date, todayDateKey, hasOpenDayReport);

  const effectiveEnd =
    now.getTime() < openRow.startedAt.getTime() ? openRow.startedAt : now;

  await db
    .update(studySessions)
    .set({ endedAt: effectiveEnd, lastHeartbeatAt: effectiveEnd })
    .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)));

  return getStopwatchSnapshot(openRow.date, { ...options, db, now });
}

/**
 * Atomically closes the currently running session at `now` and opens a new session
 * at `now` (updating subjectId/notes). Throws ValidationError if no session is running.
 */
export async function lapStopwatch(
  input: StopwatchSessionInput = {},
  now: Date = new Date(),
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();
  const todayDateKey = getCairoDateKey(now);

  await ensureSeeded(db);

  const openRow = await findOpenStudySession(db);
  if (!openRow) {
    throw new ValidationError('No active stopwatch session is running');
  }

  const hasOpenDayReport = await hasDailyReportForDate(db, openRow.date);
  assertDayMutable(openRow.date, todayDateKey, hasOpenDayReport);

  const subjectId =
    input.subjectId === undefined
      ? openRow.subjectId
      : normalizeSubjectId(input.subjectId);
  const notes = input.notes === undefined ? null : normalizeNotes(input.notes);

  const effectiveNow =
    now.getTime() < openRow.startedAt.getTime() ? openRow.startedAt : now;

  const prayerDay = await ensurePrayerDay(openRow.date, {
    db,
    fetchImpl: options.fetchImpl,
  });
  const blockCode = resolveBlockCodeForMinute(prayerDay, getCairoMinutes(effectiveNow));

  const updateQuery = db
    .update(studySessions)
    .set({ endedAt: effectiveNow, lastHeartbeatAt: effectiveNow })
    .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)))
    .returning();

  const insertQuery = db
    .insert(studySessions)
    .values({
      date: openRow.date,
      subjectId,
      blockCode,
      startedAt: effectiveNow,
      endedAt: null,
      source: 'stopwatch',
      manualReason: null,
      notes,
      lastHeartbeatAt: effectiveNow,
    })
    .returning();

  if (typeof (db as { batch?: unknown }).batch === 'function') {
    const [closedRows, insertedRows] = (await db.batch([updateQuery, insertQuery])) as [
      Array<typeof studySessions.$inferSelect>,
      Array<typeof studySessions.$inferSelect>,
    ];
    if (closedRows.length === 0) {
      if (insertedRows[0]) {
        await db.delete(studySessions).where(eq(studySessions.id, insertedRows[0].id));
      }
      throw new ValidationError('No active stopwatch session is running');
    }
  } else {
    const closedRows = await updateQuery;
    if (closedRows.length === 0) {
      throw new ValidationError('No active stopwatch session is running');
    }
    await insertQuery;
  }

  return getStopwatchSnapshot(openRow.date, { ...options, db, now: effectiveNow });
}

/**
 * Inserts a manual XP adjustment session on an unlocked today date with a required
 * non-empty reason and Cairo-local start/end minute bounds.
 */
export async function addManualAdjustment(
  input: ManualAdjustmentInput,
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const todayDateKey = getCairoDateKey(now);

  await ensureSeeded(db);

  const dateKey = assertValidDateKey(input.dateKey);
  const hasReport = await hasDailyReportForDate(db, dateKey);
  assertDayMutable(dateKey, todayDateKey, hasReport);

  if (dateKey > todayDateKey) {
    throw new ValidationError('Cannot add manual study adjustment for a future date');
  }

  const normalized = validateManualAdjustment({
    startMin: input.startMin,
    endMin: input.endMin,
    reason: input.reason,
  });
  const subjectId = normalizeSubjectId(input.subjectId);
  const notes = normalizeNotes(input.notes);

  const startedAt = cairoDateTimeToUtc(dateKey, normalized.startMin);
  const endedAt = cairoDateTimeToUtc(dateKey, normalized.endMin);

  const prayerDay = await ensurePrayerDay(dateKey, {
    db,
    fetchImpl: options.fetchImpl,
  });
  const blockCode = resolveBlockCodeForMinute(prayerDay, normalized.startMin);

  await db.insert(studySessions).values({
    date: dateKey,
    subjectId,
    blockCode,
    startedAt,
    endedAt,
    source: 'manual',
    manualReason: normalized.reason,
    notes,
    lastHeartbeatAt: endedAt,
  });

  return getStopwatchSnapshot(dateKey, { ...options, db, now });
}

/** Updates `lastHeartbeatAt = now` on the currently open session (if any). */
export async function heartbeatStopwatch(
  now: Date = new Date(),
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();
  const todayDateKey = getCairoDateKey(now);

  await ensureSeeded(db);

  const openRow = await findOpenStudySession(db);
  if (openRow && openRow.date >= todayDateKey) {
    const hasReport = await hasDailyReportForDate(db, openRow.date);
    if (!hasReport) {
      await db
        .update(studySessions)
        .set({ lastHeartbeatAt: now })
        .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)));
    }
  }

  return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
}

/**
 * Auto-pauses any open study session for `dateKey` right before saving `daily_reports`
 * so the nightly report locks exact finalized XP seconds.
 */
export async function lockAndCloseAtReportTime(
  dateKey: string,
  now: Date = new Date(),
  options: StopwatchServiceOptions = {}
): Promise<LockCloseResult> {
  const db = options.db ?? getDb();
  const validDateKey = assertValidDateKey(dateKey);

  await ensureSeeded(db);

  const [openForDay] = await db
    .select()
    .from(studySessions)
    .where(and(eq(studySessions.date, validDateKey), isNull(studySessions.endedAt)))
    .limit(1);

  let autoPaused = false;
  if (openForDay) {
    const effectiveEnd =
      now.getTime() < openForDay.startedAt.getTime() ? openForDay.startedAt : now;
    const updated = await db
      .update(studySessions)
      .set({ endedAt: effectiveEnd, lastHeartbeatAt: effectiveEnd })
      .where(and(eq(studySessions.id, openForDay.id), isNull(studySessions.endedAt)))
      .returning();
    autoPaused = updated.length > 0;
  }

  const snapshot = await getStopwatchSnapshot(validDateKey, { ...options, db, now });
  return { autoPaused, snapshot };
}
