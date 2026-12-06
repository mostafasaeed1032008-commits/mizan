import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import {
  appSettings,
  getDb,
  sleepLogs,
  workoutSessions,
  type Database,
  type WorkoutIntensity,
  type WorkoutType,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { addDaysToDateKey, getCairoDateKey } from './time';
import type { SleepLogItem, WorkoutSessionItem } from './ui-types';
import { awardXpEvent, runXpHookBestEffort } from './xp-engine';

const VALID_WORKOUT_TYPES = new Set<WorkoutType>([
  'gym',
  'boxing',
  'running',
  'home',
  'mobility',
  'custom',
]);
const VALID_INTENSITIES = new Set<WorkoutIntensity>(['low', 'medium', 'high']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validation error for sleep and workout logging. */
export class HealthValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'HealthValidationError';
  }
}

function assertDateKey(dateKey: unknown): string {
  if (typeof dateKey !== 'string') {
    throw new HealthValidationError('dateKey must be a YYYY-MM-DD string');
  }
  try {
    return addDaysToDateKey(dateKey, 0);
  } catch (err) {
    throw new HealthValidationError(
      err instanceof Error ? err.message : `Invalid dateKey "${dateKey}"`
    );
  }
}

function mapSleepRow(row: typeof sleepLogs.$inferSelect): SleepLogItem {
  return {
    id: row.id,
    date: row.date,
    bedtimeAt: row.bedtimeAt.toISOString(),
    wakeAt: row.wakeAt.toISOString(),
    durationMin: row.durationMin,
    qualityRating: row.qualityRating,
    notes: row.notes,
  };
}

function mapWorkoutRow(row: typeof workoutSessions.$inferSelect): WorkoutSessionItem {
  return {
    id: row.id,
    date: row.date,
    workoutType: row.workoutType,
    title: row.title,
    durationMin: row.durationMin,
    intensity: row.intensity,
    calendarBlockId: row.calendarBlockId,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Logs or updates daily sleep duration/quality and awards +20 XP once when hitting sleep target. */
export async function upsertSleepLog(
  input: {
    dateKey: string;
    bedtimeIso: string;
    wakeIso: string;
    qualityRating: number;
    notes?: string | null;
  },
  db: Database = getDb()
): Promise<SleepLogItem> {
  const dateKey = assertDateKey(input.dateKey);
  const bedtimeAt = new Date(input.bedtimeIso);
  const wakeAt = new Date(input.wakeIso);
  if (Number.isNaN(bedtimeAt.getTime()) || Number.isNaN(wakeAt.getTime())) {
    throw new HealthValidationError('bedtimeIso and wakeIso must be valid ISO timestamps');
  }

  const durationMin = Math.round((wakeAt.getTime() - bedtimeAt.getTime()) / 60_000);
  if (!Number.isFinite(durationMin) || durationMin <= 0 || durationMin > 960) {
    throw new HealthValidationError('Sleep duration must be between 1 and 960 minutes');
  }

  if (
    !Number.isInteger(input.qualityRating) ||
    input.qualityRating < 1 ||
    input.qualityRating > 5
  ) {
    throw new HealthValidationError('qualityRating must be an integer between 1 and 5');
  }

  const notes =
    typeof input.notes === 'string' && input.notes.trim().length > 0
      ? input.notes.trim().slice(0, 500)
      : null;
  const now = new Date();

  const [saved] = await db
    .insert(sleepLogs)
    .values({
      date: dateKey,
      bedtimeAt,
      wakeAt,
      durationMin,
      qualityRating: input.qualityRating,
      notes,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: sleepLogs.date,
      set: {
        bedtimeAt,
        wakeAt,
        durationMin,
        qualityRating: input.qualityRating,
        notes,
        updatedAt: now,
      },
    })
    .returning();

  if (!saved) {
    throw new Error('Failed to save sleep log');
  }

  const [settingsRow] = await db
    .select({ sleepTargetMin: appSettings.sleepTargetMin })
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const sleepTargetMin = settingsRow?.sleepTargetMin ?? 450;

  if (durationMin >= Math.max(180, sleepTargetMin - 30)) {
    await runXpHookBestEffort(() =>
      awardXpEvent(
        {
          idempotencyKey: `sleep_target:${dateKey}`,
          dateKey,
          sourceType: 'sleep_target',
          sourceId: saved.id,
          deltaXp: 20,
          reasonAr: `تحقيق هدف النوم (${Math.floor(durationMin / 60)}س ${durationMin % 60}د)`,
        },
        db
      )
    );
  }

  return mapSleepRow(saved);
}

/** Records a completed workout session and awards tiered server-authoritative XP (+20/+35/+50). */
export async function createWorkoutSession(
  input: {
    dateKey: string;
    workoutType: WorkoutType;
    title: string;
    durationMin: number;
    intensity: WorkoutIntensity;
    calendarBlockId?: string | null;
    notes?: string | null;
  },
  db: Database = getDb()
): Promise<WorkoutSessionItem> {
  const dateKey = assertDateKey(input.dateKey);
  if (!VALID_WORKOUT_TYPES.has(input.workoutType)) {
    throw new HealthValidationError('Invalid workoutType');
  }
  if (!VALID_INTENSITIES.has(input.intensity)) {
    throw new HealthValidationError('Invalid workout intensity');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title.length < 1 || title.length > 160) {
    throw new HealthValidationError('Workout title must be 1..160 characters');
  }
  if (!Number.isInteger(input.durationMin) || input.durationMin < 1 || input.durationMin > 360) {
    throw new HealthValidationError('durationMin must be an integer between 1 and 360');
  }

  let calendarBlockId: string | null = null;
  if (input.calendarBlockId !== undefined && input.calendarBlockId !== null && input.calendarBlockId !== '') {
    if (typeof input.calendarBlockId !== 'string' || !UUID_RE.test(input.calendarBlockId)) {
      throw new HealthValidationError('calendarBlockId must be a valid UUID or null');
    }
    calendarBlockId = input.calendarBlockId;
  }

  const notes =
    typeof input.notes === 'string' && input.notes.trim().length > 0
      ? input.notes.trim().slice(0, 500)
      : null;

  const [created] = await db
    .insert(workoutSessions)
    .values({
      date: dateKey,
      workoutType: input.workoutType,
      title,
      durationMin: input.durationMin,
      intensity: input.intensity,
      calendarBlockId,
      notes,
    })
    .returning();

  if (!created) {
    throw new Error('Failed to save workout session');
  }

  const xpDelta = created.durationMin >= 60 ? 50 : created.durationMin >= 30 ? 35 : 20;
  await runXpHookBestEffort(() =>
    awardXpEvent(
      {
        idempotencyKey: `workout:${created.id}`,
        dateKey,
        sourceType: 'workout',
        sourceId: created.id,
        deltaXp: xpDelta,
        reasonAr: `تمرين ${created.title} (${created.durationMin} د)`,
      },
      db
    )
  );

  return mapWorkoutRow(created);
}

/** Deletes a workout session by UUID. */
export async function deleteWorkoutSession(
  id: string,
  db: Database = getDb()
): Promise<boolean> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new HealthValidationError('Valid workout session id is required');
  }
  const deleted = await db
    .delete(workoutSessions)
    .where(eq(workoutSessions.id, id))
    .returning();
  return deleted.length > 0;
}

/** Loads sleep logs and workouts for a bounded `[startDate..endDate]` range. */
export async function getSleepAndWorkoutsForRange(
  startDate: string = addDaysToDateKey(getCairoDateKey(), -13),
  endDate: string = getCairoDateKey(),
  db: Database = getDb()
): Promise<{ sleepLogs: SleepLogItem[]; workouts: WorkoutSessionItem[] }> {
  const start = assertDateKey(startDate);
  const end = assertDateKey(endDate);
  if (start > end) {
    throw new HealthValidationError('startDate must be <= endDate');
  }

  await ensureSeeded(db);

  const [sleepRows, workoutRows] = await Promise.all([
    db
      .select()
      .from(sleepLogs)
      .where(and(gte(sleepLogs.date, start), lte(sleepLogs.date, end)))
      .orderBy(desc(sleepLogs.date)),
    db
      .select()
      .from(workoutSessions)
      .where(and(gte(workoutSessions.date, start), lte(workoutSessions.date, end)))
      .orderBy(desc(workoutSessions.createdAt), asc(workoutSessions.date)),
  ]);

  return {
    sleepLogs: sleepRows.map(mapSleepRow),
    workouts: workoutRows.map(mapWorkoutRow),
  };
}
