import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  dailyReports,
  getDb,
  studySessions,
  subjects,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { expandRecurringBlocksForDate } from './calendar-service';
import { selectMatchingStudyPlanBlockId } from './calendar-sync';
import {
  applyShiftedDayToPrayerDay,
  getLogicalMinutes,
  parseStoredShiftedDay,
  resolveLogicalDay,
  resolveLogicalDayEndForDate,
} from './logical-day';
import { ensurePrayerDay, type PrayerDayResult } from './prayer-day-service';
import { runXpHookBestEffort, syncStudyDayXp } from './xp-engine';
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  computeBoundedSessionEnd,
  computeBoundedSessionSeconds,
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

/** Thrown when a concurrent state change conflicts with the requested stopwatch transition. */
export class ConflictError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export interface StopwatchServiceOptions {
  db?: Database;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Explicit end of the logical day, used when finalizing a shifted day at Fajr. */
  dayEndAt?: Date;
}

export interface StopwatchSessionInput {
  subjectId?: string | null;
  calendarBlockId?: string | null;
  notes?: string | null;
}

export interface ManualAdjustmentInput {
  dateKey: string;
  subjectId?: string | null;
  calendarBlockId?: string | null;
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
  calendarBlockId: string | null;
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
  shiftedDayActive?: boolean;
  shiftedDayStartedAt?: string | null;
  shiftedDayEndsAt?: string | null;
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

function normalizeOptionalCalendarBlockId(calendarBlockId: unknown): string | null | undefined {
  if (calendarBlockId === undefined) {
    return undefined;
  }
  if (calendarBlockId === null || calendarBlockId === '') {
    return null;
  }
  if (typeof calendarBlockId !== 'string' || !UUID_RE.test(calendarBlockId)) {
    throw new ValidationError('calendarBlockId must be a valid UUID or null');
  }
  return calendarBlockId;
}

async function resolveCalendarBlockIdForSession(
  db: Database,
  dateKey: string,
  minuteOfDay: number,
  subjectId: string | null,
  explicitCalendarBlockId: string | null | undefined
): Promise<string | null> {
  if (explicitCalendarBlockId === null) {
    return null;
  }

  if (explicitCalendarBlockId !== undefined) {
    const [row] = await db
      .select()
      .from(calendarBlocks)
      .where(eq(calendarBlocks.id, explicitCalendarBlockId))
      .limit(1);

    if (!row) {
      throw new ValidationError('Referenced calendarBlockId does not exist');
    }
    if (row.kind !== 'study_plan') {
      throw new ValidationError('Stopwatch can only link to a study_plan calendar block');
    }
    if (expandRecurringBlocksForDate([row], dateKey).length === 0) {
      throw new ValidationError('Referenced calendarBlockId does not apply to this date');
    }
    return row.id;
  }

  const candidateRows = await db
    .select()
    .from(calendarBlocks)
    .where(or(eq(calendarBlocks.date, dateKey), isNull(calendarBlocks.date)));
  const expanded = expandRecurringBlocksForDate(candidateRows, dateKey);
  return selectMatchingStudyPlanBlockId(expanded, minuteOfDay, subjectId);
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

function computeOrphanCloseDate(
  orphanDateKey: string,
  startedAt: Date,
  now: Date,
  reportSentAt: Date | null | undefined,
  dayEndAt: Date
): Date {
  // Bound as a past logical day: cap at its Fajr end (or `reportSentAt` if earlier).
  return computeBoundedSessionEnd(
    orphanDateKey,
    startedAt,
    null,
    now,
    addDaysToDateKey(orphanDateKey, 1),
    reportSentAt,
    dayEndAt
  );
}

async function closeOrphanOpenSession(
  db: Database,
  openRow: typeof studySessions.$inferSelect,
  now: Date,
  dayEndAt: Date
): Promise<void> {
  const [reportRow] = await db
    .select({ sentAt: dailyReports.sentAt })
    .from(dailyReports)
    .where(eq(dailyReports.date, openRow.date))
    .limit(1);

  const closeAt = computeOrphanCloseDate(
    openRow.date,
    openRow.startedAt,
    now,
    reportRow?.sentAt ?? null,
    dayEndAt
  );

  await db
    .update(studySessions)
    .set({ endedAt: closeAt })
    .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)));
}

async function resolveOrphanDayEnd(
  db: Database,
  orphanDateKey: string,
  settingsRow: typeof appSettings.$inferSelect | undefined,
  fetchImpl?: typeof fetch
): Promise<Date> {
  return resolveLogicalDayEndForDate(orphanDateKey, {
    db,
    prefetchedSettings: settingsRow,
    fetchImpl,
    ensurePrayerDayImpl: ensurePrayerDay,
  });
}

function extractExecutedRows(result: unknown): unknown[] {
  if (Array.isArray(result)) {
    return result;
  }
  if (
    result &&
    typeof result === 'object' &&
    'rows' in result &&
    Array.isArray((result as { rows?: unknown }).rows)
  ) {
    return (result as { rows: unknown[] }).rows;
  }
  return [];
}

async function findDailyReportForDate(
  db: Database,
  dateKey: string
): Promise<{ id: string; sentAt: Date | null } | null> {
  const [row] = await db
    .select({ id: dailyReports.id, sentAt: dailyReports.sentAt })
    .from(dailyReports)
    .where(eq(dailyReports.date, dateKey))
    .limit(1);
  return row ? { id: row.id, sentAt: row.sentAt ?? null } : null;
}

async function hasDailyReportForDate(db: Database, dateKey: string): Promise<boolean> {
  return Boolean(await findDailyReportForDate(db, dateKey));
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
  now: Date,
  todayDateKey: string,
  reportSentAt: Date | null,
  dayEndAt: Date | null = null
): StopwatchSessionItem {
  const subject = row.subjectId ? subjectMap.get(row.subjectId) ?? null : null;
  const durationSeconds = computeBoundedSessionSeconds(
    row.date,
    row.startedAt,
    row.endedAt,
    now,
    todayDateKey,
    reportSentAt,
    dayEndAt
  );

  return {
    id: row.id,
    date: row.date,
    subjectId: row.subjectId,
    calendarBlockId: row.calendarBlockId ?? null,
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
 * Loads the cloud stopwatch snapshot for `dateKey` (defaults to the effective logical day),
 * including lock status, XP total in seconds, current 5-Block metadata, and resolved subjects.
 * While a shifted «ابدأ من الآن» window is active, the logical day stays on its start date
 * across midnight and uses the compact window schedule.
 */
export async function getStopwatchSnapshot(
  dateKey?: string,
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const now = options.now ?? new Date();
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const settingsRow = settingsRows[0];
  const storedShifted = parseStoredShiftedDay(settingsRow);
  const logicalDay = await resolveLogicalDay(now, {
    db,
    prefetchedSettings: settingsRow,
    fetchImpl: options.fetchImpl,
  });
  const activeShifted = logicalDay.activeShifted;
  const todayDateKey = logicalDay.key;
  const prefetchedTodayPrayerDay =
    logicalDay.todayPrayerDay && logicalDay.todayPrayerDay.date === todayDateKey
      ? logicalDay.todayPrayerDay
      : null;
  const targetDateKey = dateKey !== undefined ? assertValidDateKey(dateKey) : todayDateKey;

  const isTargetToday = targetDateKey === todayDateKey;
  const [subjectRows, rawSessions, reportRow, basePrayerDay] = await Promise.all([
    db.select().from(subjects).orderBy(asc(subjects.sortOrder), asc(subjects.name)),
    db
      .select()
      .from(studySessions)
      .where(eq(studySessions.date, targetDateKey))
      .orderBy(asc(studySessions.startedAt)),
    findDailyReportForDate(db, targetDateKey),
    isTargetToday
      ? prefetchedTodayPrayerDay
        ? Promise.resolve(prefetchedTodayPrayerDay)
        : ensurePrayerDay(targetDateKey, { db, fetchImpl: options.fetchImpl })
      : Promise.resolve(null),
  ]);

  const dailyXpTargetMin = settingsRow?.dailyXpTargetMin ?? 360;
  const subjectMap = new Map(subjectRows.map((s) => [s.id, s]));
  const reportSentAt = reportRow?.sentAt ?? null;
  const prayerDay =
    basePrayerDay && storedShifted
      ? applyShiftedDayToPrayerDay(basePrayerDay, storedShifted)
      : basePrayerDay;

  const sortedRaw = [...rawSessions].sort(
    (a, b) => a.startedAt.getTime() - b.startedAt.getTime()
  );
  let pastDayEnd: Date | null = null;
  if (
    isTargetToday === false &&
    targetDateKey < todayDateKey &&
    sortedRaw.some((row) => row.endedAt === null)
  ) {
    pastDayEnd = await resolveOrphanDayEnd(db, targetDateKey, settingsRow, options.fetchImpl);
  }
  const sessions = sortedRaw.map((row) =>
    mapSessionRow(
      row,
      subjectMap,
      now,
      todayDateKey,
      reportSentAt,
      row.endedAt === null ? pastDayEnd : null
    )
  );
  const activeSession = isTargetToday ? (sessions.find((s) => s.isActive) ?? null) : null;
  const todayXpSeconds = sessions.reduce((acc, s) => acc + s.durationSeconds, 0);

  const currentBlockCode = prayerDay
    ? resolveBlockCodeForMinute(prayerDay, getLogicalMinutes(now, todayDateKey))
    : null;
  const isBlock4Protected = isTargetToday && currentBlockCode === 'block_4';
  const isLocked = targetDateKey < todayDateKey || Boolean(reportRow);

  return {
    dateKey: targetDateKey,
    isLocked,
    dailyXpTargetMin,
    todayXpSeconds,
    currentBlockCode,
    isBlock4Protected,
    activeSession,
    sessions,
    shiftedDayActive: Boolean(activeShifted),
    shiftedDayStartedAt: activeShifted?.startedAt.toISOString() ?? null,
    shiftedDayEndsAt: activeShifted?.endsAt.toISOString() ?? null,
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

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const logicalDay = await resolveLogicalDay(now, {
    db,
    prefetchedSettings: settingsRows[0],
    fetchImpl: options.fetchImpl,
  });
  const activeShifted = logicalDay.activeShifted;
  const todayDateKey = logicalDay.key;
  const nowMinutes = getLogicalMinutes(now, todayDateKey);

  const subjectId = normalizeSubjectId(input.subjectId);
  const explicitCalendarBlockId = normalizeOptionalCalendarBlockId(input.calendarBlockId);
  const notes = normalizeNotes(input.notes);

  const hasTodayReport = await hasDailyReportForDate(db, todayDateKey);
  assertDayMutable(todayDateKey, todayDateKey, hasTodayReport);

  const existingOpen = await findOpenStudySession(db);
  if (existingOpen) {
    if (existingOpen.date === todayDateKey) {
      if (explicitCalendarBlockId !== undefined) {
        await resolveCalendarBlockIdForSession(
          db,
          todayDateKey,
          nowMinutes,
          subjectId,
          explicitCalendarBlockId
        );
      }
      return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
    }
    const orphanDayEnd = await resolveOrphanDayEnd(
      db,
      existingOpen.date,
      settingsRows[0],
      options.fetchImpl
    );
    await closeOrphanOpenSession(db, existingOpen, now, orphanDayEnd);
  }

  const [basePrayerDay, calendarBlockId] = await Promise.all([
    logicalDay.todayPrayerDay && logicalDay.todayPrayerDay.date === todayDateKey
      ? Promise.resolve(logicalDay.todayPrayerDay)
      : ensurePrayerDay(todayDateKey, {
          db,
          fetchImpl: options.fetchImpl,
        }),
    resolveCalendarBlockIdForSession(
      db,
      todayDateKey,
      nowMinutes,
      subjectId,
      explicitCalendarBlockId
    ),
  ]);
  const prayerDay =
    activeShifted && activeShifted.dateKey === todayDateKey
      ? applyShiftedDayToPrayerDay(basePrayerDay, activeShifted)
      : basePrayerDay;
  const blockCode = resolveBlockCodeForMinute(prayerDay, nowMinutes);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await db.insert(studySessions).values({
        date: todayDateKey,
        subjectId,
        calendarBlockId,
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
      // Close an orphaned earlier-date session discovered during a day-boundary race, then retry once
      const racerDayEnd = await resolveOrphanDayEnd(
        db,
        racerOpen.date,
        settingsRows[0],
        options.fetchImpl
      );
      await closeOrphanOpenSession(db, racerOpen, now, racerDayEnd);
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
  options: StopwatchServiceOptions & { expectedSessionId?: string } = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const todayDateKey = (
    await resolveLogicalDay(now, {
      db,
      prefetchedSettings: settingsRows[0],
      fetchImpl: options.fetchImpl,
    })
  ).key;

  const openRow = await findOpenStudySession(db);
  if (!openRow) {
    const hasTodayReport = await hasDailyReportForDate(db, todayDateKey);
    assertDayMutable(todayDateKey, todayDateKey, hasTodayReport);
    return getStopwatchSnapshot(todayDateKey, { ...options, db, now });
  }

  // Prevent a delayed pause request from closing a newer session created by lap (D1-11).
  if (options.expectedSessionId && openRow.id !== options.expectedSessionId) {
    throw new ConflictError('Active stopwatch session changed concurrently');
  }

  const hasOpenDayReport = await hasDailyReportForDate(db, openRow.date);
  assertDayMutable(openRow.date, todayDateKey, hasOpenDayReport);

  const effectiveEnd =
    now.getTime() < openRow.startedAt.getTime() ? openRow.startedAt : now;

  await db
    .update(studySessions)
    .set({ endedAt: effectiveEnd, lastHeartbeatAt: effectiveEnd })
    .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)));

  const snapshot = await getStopwatchSnapshot(openRow.date, { ...options, db, now });
  await runXpHookBestEffort(() =>
    syncStudyDayXp(snapshot.dateKey, snapshot.todayXpSeconds, snapshot.dailyXpTargetMin, db)
  );
  return snapshot;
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

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const logicalDay = await resolveLogicalDay(now, {
    db,
    prefetchedSettings: settingsRows[0],
    fetchImpl: options.fetchImpl,
  });
  const activeShifted = logicalDay.activeShifted;
  const todayDateKey = logicalDay.key;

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
  const explicitCalendarBlockId = normalizeOptionalCalendarBlockId(input.calendarBlockId);
  const notes = input.notes === undefined ? null : normalizeNotes(input.notes);

  const effectiveNow =
    now.getTime() < openRow.startedAt.getTime() ? openRow.startedAt : now;
  const effectiveMinutes = getLogicalMinutes(effectiveNow, openRow.date);

  const sameSubjectAsOpen = subjectId === openRow.subjectId;
  const targetBlockArg =
    explicitCalendarBlockId !== undefined
      ? explicitCalendarBlockId
      : sameSubjectAsOpen && openRow.calendarBlockId
        ? openRow.calendarBlockId
        : undefined;

  const [basePrayerDay, calendarBlockId] = await Promise.all([
    ensurePrayerDay(openRow.date, {
      db,
      fetchImpl: options.fetchImpl,
    }),
    resolveCalendarBlockIdForSession(
      db,
      openRow.date,
      effectiveMinutes,
      subjectId,
      targetBlockArg
    ),
  ]);
  const prayerDay =
    activeShifted && activeShifted.dateKey === openRow.date
      ? applyShiftedDayToPrayerDay(basePrayerDay, activeShifted)
      : basePrayerDay;
  const blockCode = resolveBlockCodeForMinute(prayerDay, effectiveMinutes);

  const effectiveNowIso = effectiveNow.toISOString();
  const cteQuery = sql`
    WITH closed AS (
      UPDATE study_sessions
      SET ended_at = ${effectiveNowIso}::timestamptz,
          last_heartbeat_at = ${effectiveNowIso}::timestamptz
      WHERE id = ${openRow.id}::uuid AND ended_at IS NULL
      RETURNING id
    )
    INSERT INTO study_sessions (
      date,
      subject_id,
      calendar_block_id,
      block_code,
      started_at,
      ended_at,
      source,
      manual_reason,
      notes,
      last_heartbeat_at
    )
    SELECT
      ${openRow.date}::text,
      ${subjectId}::uuid,
      ${calendarBlockId}::uuid,
      ${blockCode}::text,
      ${effectiveNowIso}::timestamptz,
      NULL,
      'stopwatch'::study_session_source,
      NULL,
      ${notes}::text,
      ${effectiveNowIso}::timestamptz
    FROM closed
    RETURNING id
  `;

  let execResult: unknown;
  try {
    execResult = await db.execute(cteQuery);
  } catch (error) {
    if (getPgErrorCode(error) === '23505') {
      throw new ConflictError('Stopwatch session state changed concurrently');
    }
    throw error;
  }

  const insertedRows = extractExecutedRows(execResult);
  if (insertedRows.length === 0) {
    throw new ConflictError('Active stopwatch session was closed concurrently');
  }

  const snapshot = await getStopwatchSnapshot(openRow.date, { ...options, db, now: effectiveNow });
  await runXpHookBestEffort(() =>
    syncStudyDayXp(snapshot.dateKey, snapshot.todayXpSeconds, snapshot.dailyXpTargetMin, db)
  );
  return snapshot;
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

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const logicalDay = await resolveLogicalDay(now, {
    db,
    prefetchedSettings: settingsRows[0],
    fetchImpl: options.fetchImpl,
  });
  const activeShifted = logicalDay.activeShifted;
  const todayDateKey = logicalDay.key;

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
  const explicitCalendarBlockId = normalizeOptionalCalendarBlockId(input.calendarBlockId);
  const notes = normalizeNotes(input.notes);

  const startedAt = cairoDateTimeToUtc(dateKey, normalized.startMin);
  const endedAt = cairoDateTimeToUtc(dateKey, normalized.endMin);

  if (endedAt.getTime() > now.getTime()) {
    throw new ValidationError('Cannot log manual study time in the future');
  }

  const [basePrayerDay, calendarBlockId] = await Promise.all([
    ensurePrayerDay(dateKey, {
      db,
      fetchImpl: options.fetchImpl,
    }),
    resolveCalendarBlockIdForSession(
      db,
      dateKey,
      normalized.startMin,
      subjectId,
      explicitCalendarBlockId
    ),
  ]);
  const prayerDay =
    activeShifted && activeShifted.dateKey === dateKey
      ? applyShiftedDayToPrayerDay(basePrayerDay, activeShifted)
      : basePrayerDay;
  const blockCode = resolveBlockCodeForMinute(prayerDay, normalized.startMin);

  await db.insert(studySessions).values({
    date: dateKey,
    subjectId,
    calendarBlockId,
    blockCode,
    startedAt,
    endedAt,
    source: 'manual',
    manualReason: normalized.reason,
    notes,
    lastHeartbeatAt: endedAt,
  });

  const snapshot = await getStopwatchSnapshot(dateKey, { ...options, db, now });
  await runXpHookBestEffort(() =>
    syncStudyDayXp(snapshot.dateKey, snapshot.todayXpSeconds, snapshot.dailyXpTargetMin, db)
  );
  return snapshot;
}

/** Updates `lastHeartbeatAt = now` on the currently open session (if any). */
export async function heartbeatStopwatch(
  now: Date = new Date(),
  options: StopwatchServiceOptions = {}
): Promise<StopwatchSnapshot> {
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const todayDateKey = (
    await resolveLogicalDay(now, {
      db,
      prefetchedSettings: settingsRows[0],
      fetchImpl: options.fetchImpl,
    })
  ).key;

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
    const dayEndAt =
      options.dayEndAt ??
      (await resolveLogicalDayEndForDate(validDateKey, {
        db,
        fetchImpl: options.fetchImpl,
        ensurePrayerDayImpl: ensurePrayerDay,
      }));
    const boundedEnd = new Date(Math.min(dayEndAt.getTime(), now.getTime()));
    const effectiveEnd =
      boundedEnd.getTime() < openForDay.startedAt.getTime() ? openForDay.startedAt : boundedEnd;
    const updated = await db
      .update(studySessions)
      .set({ endedAt: effectiveEnd, lastHeartbeatAt: effectiveEnd })
      .where(and(eq(studySessions.id, openForDay.id), isNull(studySessions.endedAt)))
      .returning();
    autoPaused = updated.length > 0;
  }

  const snapshot = await getStopwatchSnapshot(validDateKey, { ...options, db, now });
  if (autoPaused) {
    await runXpHookBestEffort(() =>
      syncStudyDayXp(snapshot.dateKey, snapshot.todayXpSeconds, snapshot.dailyXpTargetMin, db)
    );
  }
  return { autoPaused, snapshot };
}
