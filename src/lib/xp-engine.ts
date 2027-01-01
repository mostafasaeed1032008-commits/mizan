import { desc, eq, sql } from 'drizzle-orm';
import { getDb, xpLedger, xpState, type Database, type XpSourceType } from '@/db';
import { resolveLogicalDayKey } from './logical-day';
import { addDaysToDateKey } from './time';

export interface XpSummary {
  totalXp: number;
  level: number;
  levelTitle: string;
  currentLevelXp: number;
  nextLevelXp: number;
  currentStreakDays: number;
  bestStreakDays: number;
  todayEarnedXp: number;
}

export interface XpLedgerItem {
  id: string;
  date: string;
  sourceType: XpSourceType;
  deltaXp: number;
  reasonAr: string;
  createdAt: string;
}

export interface AwardXpInput {
  idempotencyKey: string;
  dateKey: string;
  sourceType: XpSourceType;
  sourceId?: string | null;
  deltaXp: number;
  reasonAr: string;
}

const LEVEL_TITLES: ReadonlyArray<{ minLevel: number; title: string }> = [
  { minLevel: 15, title: 'بطل الميزان' },
  { minLevel: 10, title: 'مقاتل التركيز' },
  { minLevel: 6, title: 'مثابر' },
  { minLevel: 3, title: 'مجتهد' },
  { minLevel: 1, title: 'مبتدئ منضبط' },
];

export function resolveLevelTitle(level: number): string {
  for (const tier of LEVEL_TITLES) {
    if (level >= tier.minLevel) {
      return tier.title;
    }
  }
  return 'مبتدئ منضبط';
}

export function xpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.trunc(level));
  return 100 + (safeLevel - 1) * 50;
}

/** Computes level, title, and within-level XP progress from cumulative `totalXp`. */
export function computeLevelFromTotalXp(totalXp: number): {
  level: number;
  levelTitle: string;
  currentLevelXp: number;
  nextLevelXp: number;
} {
  let remaining = Math.max(0, Math.trunc(totalXp));
  let level = 1;
  while (remaining >= xpRequiredForLevel(level)) {
    remaining -= xpRequiredForLevel(level);
    level += 1;
  }
  return {
    level,
    levelTitle: resolveLevelTitle(level),
    currentLevelXp: remaining,
    nextLevelXp: xpRequiredForLevel(level),
  };
}

async function ensureXpStateRow(db: Database): Promise<typeof xpState.$inferSelect> {
  await db
    .insert(xpState)
    .values({ id: 1 })
    .onConflictDoNothing({ target: xpState.id });

  const [row] = await db.select().from(xpState).where(eq(xpState.id, 1)).limit(1);
  if (row) return row;

  return {
    id: 1,
    totalXp: 0,
    level: 1,
    currentLevelXp: 0,
    nextLevelXp: 100,
    currentStreakDays: 0,
    bestStreakDays: 0,
    lastActiveDate: null,
    updatedAt: new Date(),
  };
}

function computeNextStreak(
  currentStreak: number,
  bestStreak: number,
  lastActiveDate: string | null,
  eventDateKey: string
): { currentStreakDays: number; bestStreakDays: number; lastActiveDate: string } {
  if (!lastActiveDate) {
    return {
      currentStreakDays: 1,
      bestStreakDays: Math.max(1, bestStreak),
      lastActiveDate: eventDateKey,
    };
  }
  if (eventDateKey <= lastActiveDate) {
    return {
      currentStreakDays: Math.max(1, currentStreak),
      bestStreakDays: Math.max(1, bestStreak, currentStreak),
      lastActiveDate,
    };
  }
  const yesterday = addDaysToDateKey(eventDateKey, -1);
  const nextStreak = lastActiveDate === yesterday ? currentStreak + 1 : 1;
  return {
    currentStreakDays: nextStreak,
    bestStreakDays: Math.max(bestStreak, nextStreak),
    lastActiveDate: eventDateKey,
  };
}

async function readTodayEarnedXp(db: Database, dateKey: string): Promise<number> {
  const rows = await db
    .select()
    .from(xpLedger)
    .where(eq(xpLedger.date, dateKey));
  return rows.reduce(
    (sum, r) => (r.date === dateKey ? sum + (Number.isFinite(r.deltaXp) ? r.deltaXp : 0) : sum),
    0
  );
}

function toSummary(
  stateRow: typeof xpState.$inferSelect,
  todayEarnedXp: number
): XpSummary {
  const levelInfo = computeLevelFromTotalXp(stateRow.totalXp);
  return {
    totalXp: stateRow.totalXp,
    level: levelInfo.level,
    levelTitle: levelInfo.levelTitle,
    currentLevelXp: levelInfo.currentLevelXp,
    nextLevelXp: levelInfo.nextLevelXp,
    currentStreakDays: stateRow.currentStreakDays,
    bestStreakDays: stateRow.bestStreakDays,
    todayEarnedXp,
  };
}

/** Loads current owner XP summary and today's earned XP from Neon Postgres. */
export async function getXpSummary(
  dateKey?: string,
  db: Database = getDb()
): Promise<XpSummary> {
  const effectiveDateKey = dateKey ?? (await resolveLogicalDayKey(new Date(), { db }));
  const stateRow = await ensureXpStateRow(db);
  const todayEarnedXp = await readTodayEarnedXp(db, effectiveDateKey);
  return toSummary(stateRow, todayEarnedXp);
}

/** Lists recent XP ledger entries for the owner dashboard. */
export async function getRecentXpEntries(
  limit: number = 20,
  db: Database = getDb()
): Promise<XpLedgerItem[]> {
  const rows = await db
    .select()
    .from(xpLedger)
    .orderBy(desc(xpLedger.createdAt))
    .limit(Math.max(1, Math.min(100, limit)));

  return rows.map((row) => ({
    id: row.id,
    date: row.date,
    sourceType: row.sourceType,
    deltaXp: row.deltaXp,
    reasonAr: row.reasonAr,
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * Server-authoritative idempotent XP award. Replaying the same `idempotencyKey`
 * is a safe no-op and never double-credits points.
 */
export async function awardXpEvent(
  input: AwardXpInput,
  db: Database = getDb()
): Promise<{ awarded: boolean; summary: XpSummary }> {
  const deltaXp = Math.trunc(input.deltaXp);
  if (!Number.isFinite(deltaXp) || deltaXp === 0) {
    const summary = await getXpSummary(input.dateKey, db);
    return { awarded: false, summary };
  }

  let stateRow = await ensureXpStateRow(db);
  const inserted = await db
    .insert(xpLedger)
    .values({
      idempotencyKey: input.idempotencyKey,
      date: input.dateKey,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      deltaXp,
      reasonAr: input.reasonAr,
    })
    .onConflictDoNothing({ target: xpLedger.idempotencyKey })
    .returning();

  if (!Array.isArray(inserted) || inserted.length === 0) {
    const todayEarnedXp = await readTodayEarnedXp(db, input.dateKey);
    return { awarded: false, summary: toSummary(stateRow, todayEarnedXp) };
  }

  const streak =
    deltaXp > 0
      ? computeNextStreak(
          stateRow.currentStreakDays,
          stateRow.bestStreakDays,
          stateRow.lastActiveDate,
          input.dateKey
        )
      : {
          currentStreakDays: stateRow.currentStreakDays,
          bestStreakDays: stateRow.bestStreakDays,
          lastActiveDate: stateRow.lastActiveDate,
        };

  // Atomic relative increment prevents lost XP under concurrent awards (T2.4/E-09).
  const [updated] = await db
    .update(xpState)
    .set({
      totalXp: sql`GREATEST(0, ${xpState.totalXp} + ${deltaXp})`,
      currentStreakDays: streak.currentStreakDays,
      bestStreakDays: streak.bestStreakDays,
      lastActiveDate: streak.lastActiveDate,
      updatedAt: new Date(),
    })
    .where(eq(xpState.id, 1))
    .returning();

  if (updated) {
    stateRow = updated;
    const levelInfo = computeLevelFromTotalXp(stateRow.totalXp);
    if (
      stateRow.level !== levelInfo.level ||
      stateRow.currentLevelXp !== levelInfo.currentLevelXp ||
      stateRow.nextLevelXp !== levelInfo.nextLevelXp
    ) {
      const [levelUpdated] = await db
        .update(xpState)
        .set({
          level: levelInfo.level,
          currentLevelXp: levelInfo.currentLevelXp,
          nextLevelXp: levelInfo.nextLevelXp,
        })
        .where(eq(xpState.id, 1))
        .returning();
      if (levelUpdated) {
        stateRow = levelUpdated;
      }
    }
  }

  const todayEarnedXp = await readTodayEarnedXp(db, input.dateKey);
  return { awarded: true, summary: toSummary(stateRow, todayEarnedXp) };
}

/**
 * Credits incremental 5-minute study XP blocks (`1 XP` / 5 min) plus a one-time
 * `+20 XP` bonus when daily study reaches `dailyTargetMin`.
 */
export async function syncStudyDayXp(
  dateKey: string,
  totalStudySeconds: number,
  dailyTargetMin: number,
  db: Database = getDb()
): Promise<XpSummary> {
  const safeSeconds = Math.max(0, Math.floor(totalStudySeconds));
  const targetStudyBlocks = Math.floor(safeSeconds / 300);

  if (targetStudyBlocks > 0) {
    const dayRows = await db
      .select()
      .from(xpLedger)
      .where(eq(xpLedger.date, dateKey));
    const alreadyStudyXp = dayRows
      .filter((r) => r.date === dateKey && r.sourceType === 'study_minute')
      .reduce((sum, r) => sum + r.deltaXp, 0);

    if (targetStudyBlocks > alreadyStudyXp) {
      const delta = targetStudyBlocks - alreadyStudyXp;
      await awardXpEvent(
        {
          idempotencyKey: `study_5m:${dateKey}:up_to_${targetStudyBlocks}`,
          dateKey,
          sourceType: 'study_minute',
          deltaXp: delta,
          reasonAr: `مذاكرة موثقة (+${delta * 5} دقيقة)`,
        },
        db
      );
    }
  }

  if (dailyTargetMin > 0 && safeSeconds >= dailyTargetMin * 60) {
    await awardXpEvent(
      {
        idempotencyKey: `study_target:${dateKey}`,
        dateKey,
        // Distinct source so the one-time +20 bonus is never summed into the
        // incremental 5-minute study-block baseline (which would block XP for
        // extra minutes after the daily target — audit finding E-01).
        sourceType: 'study_target_bonus',
        deltaXp: 20,
        reasonAr: 'تحقيق هدف المذاكرة اليومي',
      },
      db
    );
  }

  return getXpSummary(dateKey, db);
}

/**
 * Best-effort wrapper for service hooks so minimal in-memory test DBs that omit
 * XP tables continue working without breaking core domain tests.
 */
export async function runXpHookBestEffort(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.warn(
      '[xp-hook] non-fatal XP sync failure:',
      error instanceof Error ? error.message : String(error)
    );
  }
}
