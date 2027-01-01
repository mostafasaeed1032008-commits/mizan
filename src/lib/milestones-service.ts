import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  earnedStickers,
  getDb,
  milestoneRuns,
  subjects,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { resolveLogicalDayKey } from './logical-day';
import { MEME_STICKER_CATALOG, pickRewardSticker } from './stickers';
import { awardXpEvent, runXpHookBestEffort } from './xp-engine';
import type {
  EarnedStickerItem,
  MilestonesStatePayload,
  SolveMilestoneRun,
} from './ui-types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MilestoneStage = 1 | 2 | 3 | 4;

export interface MilestonesServiceOptions {
  db?: Database;
  now?: Date;
  randomFn?: () => number;
}

/** Error thrown when milestone progression or sticker parameters fail validation. */
export class MilestonesValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'MilestonesValidationError';
  }
}

function normalizeSubjectId(subjectId: unknown): string | null {
  if (subjectId === undefined || subjectId === null || subjectId === '') {
    return null;
  }
  if (typeof subjectId !== 'string' || !UUID_RE.test(subjectId)) {
    throw new MilestonesValidationError('subjectId must be a valid UUID or null');
  }
  return subjectId;
}

function assertStage(stage: unknown): MilestoneStage {
  if (stage !== 1 && stage !== 2 && stage !== 3 && stage !== 4) {
    throw new MilestonesValidationError('stage must be 1, 2, 3, or 4');
  }
  return stage;
}

function mapRunRow(row: typeof milestoneRuns.$inferSelect): SolveMilestoneRun {
  return {
    id: row.id,
    date: row.date,
    subjectId: row.subjectId ?? null,
    stage1Done: row.stage1Done,
    stage2Done: row.stage2Done,
    stage3Done: row.stage3Done,
    bonusDone: row.bonusDone,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapStickerRow(
  row: typeof earnedStickers.$inferSelect,
  subjectMap: Map<string, typeof subjects.$inferSelect>
): EarnedStickerItem {
  const subj = row.subjectId ? subjectMap.get(row.subjectId) ?? null : null;
  return {
    id: row.id,
    runId: row.runId ?? null,
    subjectId: row.subjectId ?? null,
    subjectName: subj?.name ?? 'حل عام',
    subjectColor: subj?.color ?? '#10b981',
    stickerKey: row.stickerKey,
    stage: (row.stage as MilestoneStage) || 1,
    rarity: row.rarity,
    date: row.date,
    unlockedAt: row.unlockedAt.toISOString(),
  };
}

function assembleStatePayload(
  runRows: ReadonlyArray<typeof milestoneRuns.$inferSelect>,
  stickerRows: ReadonlyArray<typeof earnedStickers.$inferSelect>,
  subjectRows: ReadonlyArray<typeof subjects.$inferSelect>,
  catalogTotal: number
): MilestonesStatePayload {
  const subjectMap = new Map(subjectRows.map((s) => [s.id, s]));
  const activeRuns = runRows
    .filter((r) => r.isActive)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .map(mapRunRow);

  const mappedStickers = [...stickerRows]
    .sort((a, b) => b.unlockedAt.getTime() - a.unlockedAt.getTime())
    .map((row) => mapStickerRow(row, subjectMap));

  const uniqueKeys = new Set(mappedStickers.map((s) => s.stickerKey));

  return {
    activeRuns,
    earnedStickers: mappedStickers,
    catalogTotal,
    uniqueUnlockedCount: uniqueKeys.size,
  };
}

/** Loads active problem-solving runs and the permanent meme-sticker album. */
export async function getSolveMilestonesState(
  options: MilestonesServiceOptions = {}
): Promise<MilestonesStatePayload> {
  const db = options.db ?? getDb();
  await ensureSeeded(db);

  const [subjectRows, runRows, stickerRows] = await Promise.all([
    db.select().from(subjects),
    db
      .select()
      .from(milestoneRuns)
      .where(eq(milestoneRuns.isActive, true))
      .orderBy(desc(milestoneRuns.updatedAt)),
    db.select().from(earnedStickers).orderBy(desc(earnedStickers.unlockedAt)),
  ]);

  return assembleStatePayload(runRows, stickerRows, subjectRows, MEME_STICKER_CATALOG.length);
}

/**
 * Completes a solve milestone stage (`1 -> 2 -> 3 -> 4 Bonus`) for `subjectId` without
 * requiring pre-set timers or question counts, awarding a curated meme sticker.
 */
export async function completeSolveMilestone(
  input: { subjectId?: string | null; stage: unknown },
  options: MilestonesServiceOptions = {}
): Promise<{
  state: MilestonesStatePayload;
  run: SolveMilestoneRun;
  unlockedSticker: EarnedStickerItem;
}> {
  const subjectId = normalizeSubjectId(input.subjectId);
  const stage = assertStage(input.stage);
  const now = options.now ?? new Date();
  const db = options.db ?? getDb();
  const todayKey = await resolveLogicalDayKey(now, { db });

  await ensureSeeded(db);

  const [subjectRows, activeRows, existingStickers] = await Promise.all([
    db.select().from(subjects),
    db
      .select()
      .from(milestoneRuns)
      .where(eq(milestoneRuns.isActive, true))
      .orderBy(desc(milestoneRuns.updatedAt)),
    db.select().from(earnedStickers).orderBy(desc(earnedStickers.unlockedAt)),
  ]);

  const subjectMap = new Map(subjectRows.map((s) => [s.id, s]));
  if (subjectId && !subjectMap.has(subjectId)) {
    throw new MilestonesValidationError('المادة المختارة غير موجودة');
  }

  let currentRun =
    activeRows.find((r) => r.isActive && (r.subjectId ?? null) === subjectId) ?? null;

  const s1 = currentRun?.stage1Done ?? false;
  const s2 = currentRun?.stage2Done ?? false;
  const s3 = currentRun?.stage3Done ?? false;
  const s4 = currentRun?.bonusDone ?? false;

  if (stage === 1 && s1) {
    throw new MilestonesValidationError('تم إنهاء المرحلة الأولى في هذه الجولة بالفعل');
  }
  if (stage === 2) {
    if (!s1) throw new MilestonesValidationError('أنهِ المرحلة الأولى أولاً');
    if (s2) throw new MilestonesValidationError('تم إنهاء المرحلة الثانية في هذه الجولة بالفعل');
  }
  if (stage === 3) {
    if (!s2) throw new MilestonesValidationError('أنهِ المرحلة الثانية أولاً');
    if (s3) throw new MilestonesValidationError('تم إنهاء المرحلة الثالثة في هذه الجولة بالفعل');
  }
  if (stage === 4) {
    if (!s1 || !s2 || !s3) {
      throw new MilestonesValidationError('أكمل المراحل الثلاث (100%) لفتح المرحلة الرابعة البونص');
    }
    if (s4) throw new MilestonesValidationError('تم إنهاء المرحلة الرابعة البونص في هذه الجولة بالفعل');
  }

  const nextFlags = {
    stage1Done: s1 || stage === 1,
    stage2Done: s2 || stage === 2,
    stage3Done: s3 || stage === 3,
    bonusDone: s4 || stage === 4,
    updatedAt: now,
  };

  if (currentRun) {
    const [updated] = await db
      .update(milestoneRuns)
      .set(nextFlags)
      .where(eq(milestoneRuns.id, currentRun.id))
      .returning();
    if (updated) {
      currentRun = updated;
    } else {
      Object.assign(currentRun, nextFlags);
    }
  } else {
    const [inserted] = await db
      .insert(milestoneRuns)
      .values({
        date: todayKey,
        subjectId,
        ...nextFlags,
        isActive: true,
        createdAt: now,
      })
      .returning();
    if (!inserted) {
      throw new Error('Failed to create solve milestone run');
    }
    currentRun = inserted;
  }

  const subjectOwnedKeys = new Set(
    existingStickers
      .filter((s) => (s.subjectId ?? null) === subjectId)
      .map((s) => s.stickerKey)
  );
  const allOwnedKeys = new Set(existingStickers.map((s) => s.stickerKey));
  const picked = pickRewardSticker(stage, subjectOwnedKeys, allOwnedKeys, options.randomFn);

  const [insertedSticker] = await db
    .insert(earnedStickers)
    .values({
      runId: currentRun.id,
      subjectId,
      stickerKey: picked.key,
      stage,
      rarity: picked.rarity,
      date: todayKey,
      unlockedAt: now,
    })
    .onConflictDoNothing()
    .returning();

  if (!insertedSticker) {
    throw new MilestonesValidationError('تم منح ملصق هذه المرحلة في هذه الجولة بالفعل');
  }

  const [freshRuns, freshStickers] = await Promise.all([
    db
      .select()
      .from(milestoneRuns)
      .where(eq(milestoneRuns.isActive, true))
      .orderBy(desc(milestoneRuns.updatedAt)),
    db.select().from(earnedStickers).orderBy(desc(earnedStickers.unlockedAt)),
  ]);

  const state = assembleStatePayload(
    freshRuns,
    freshStickers,
    subjectRows,
    MEME_STICKER_CATALOG.length
  );

  const stageXp = stage === 4 ? 30 : stage === 3 ? 20 : stage === 2 ? 15 : 10;
  // Tie milestone XP to (logicalDay, subject, stage) so resetting rounds cannot
  // farm infinite XP for the same subject/stage within the same day (E-10/B-08).
  await runXpHookBestEffort(() =>
    awardXpEvent(
      {
        idempotencyKey: `milestone:${todayKey}:${subjectId ?? 'general'}:stage${stage}`,
        dateKey: todayKey,
        sourceType: 'milestone',
        sourceId: currentRun.id,
        deltaXp: stageXp,
        reasonAr: stage === 4 ? 'إنجاز مرحلة البونص 100%' : `إنجاز مرحلة حل #${stage}`,
      },
      db
    )
  );

  return {
    state,
    run: mapRunRow(currentRun),
    unlockedSticker: mapStickerRow(insertedSticker, subjectMap),
  };
}

/** Starts a fresh 0/3 solving milestone round for `subjectId` while keeping all earned stickers. */
export async function startNewMilestoneRun(
  input: { subjectId?: string | null },
  options: MilestonesServiceOptions = {}
): Promise<MilestonesStatePayload> {
  const subjectId = normalizeSubjectId(input.subjectId);
  const now = options.now ?? new Date();
  const db = options.db ?? getDb();
  const todayKey = await resolveLogicalDayKey(now, { db });

  await ensureSeeded(db);

  const matchCond =
    subjectId === null
      ? and(eq(milestoneRuns.isActive, true), isNull(milestoneRuns.subjectId))
      : and(eq(milestoneRuns.isActive, true), eq(milestoneRuns.subjectId, subjectId));

  await db
    .update(milestoneRuns)
    .set({ isActive: false, updatedAt: now })
    .where(matchCond);

  await db
    .insert(milestoneRuns)
    .values({
      date: todayKey,
      subjectId,
      stage1Done: false,
      stage2Done: false,
      stage3Done: false,
      bonusDone: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return getSolveMilestonesState({ ...options, db });
}
