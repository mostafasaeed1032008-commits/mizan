import { describe, expect, it } from 'vitest';
import { earnedStickers, milestoneRuns, subjects, type Database } from '@/db';
import {
  MilestonesValidationError,
  completeSolveMilestone,
  getSolveMilestonesState,
  startNewMilestoneRun,
} from '../milestones-service';
import { MEME_STICKER_CATALOG, pickRewardSticker } from '../stickers';

function createInMemoryMilestonesDb() {
  const subjectRows = [
    { id: '11111111-1111-4111-8111-111111111111', key: 'chemistry', name: 'كيمياء', color: '#10b981', sortOrder: 1, isArchived: false },
    { id: '22222222-2222-4222-8222-222222222222', key: 'physics', name: 'فيزياء', color: '#3b82f6', sortOrder: 2, isArchived: false },
  ];
  const runRows: Array<typeof milestoneRuns.$inferSelect> = [];
  const stickerRows: Array<typeof earnedStickers.$inferSelect> = [];
  let seq = 1;
  const nextId = () => `33333333-3333-4333-8333-${String(seq++).padStart(12, '0')}`;

  const getRows = (t: unknown): unknown[] => {
    if (t === subjects) return subjectRows;
    if (t === milestoneRuns) return runRows;
    if (t === earnedStickers) return stickerRows;
    return [];
  };

  const makeSelect = (table: unknown) => {
    const chain = {
      from: (t: unknown) => makeSelect(t),
      where: () => chain,
      orderBy: () => chain,
      limit: (n: number) => Promise.resolve(getRows(table).slice(0, n)),
      then: (res: (v: unknown[]) => unknown) => Promise.resolve(getRows(table)).then(res),
    };
    return chain;
  };

  const db = {
    select: () => makeSelect(null),
    insert: (table: unknown) => ({
      values: (val: Record<string, unknown>) => {
        const makeRow = () => {
          if (table === milestoneRuns) {
            const row = {
              id: nextId(),
              date: String(val.date),
              subjectId: (val.subjectId as string | null) ?? null,
              stage1Done: Boolean(val.stage1Done ?? false),
              stage2Done: Boolean(val.stage2Done ?? false),
              stage3Done: Boolean(val.stage3Done ?? false),
              bonusDone: Boolean(val.bonusDone ?? false),
              isActive: Boolean(val.isActive ?? true),
              createdAt: (val.createdAt as Date) ?? new Date(),
              updatedAt: (val.updatedAt as Date) ?? new Date(),
            };
            runRows.push(row);
            return row;
          }
          if (table === earnedStickers) {
            const row = {
              id: nextId(),
              runId: (val.runId as string | null) ?? null,
              subjectId: (val.subjectId as string | null) ?? null,
              stickerKey: String(val.stickerKey),
              stage: Number(val.stage),
              rarity: val.rarity as 'common' | 'trending' | 'legendary',
              date: String(val.date),
              unlockedAt: (val.unlockedAt as Date) ?? new Date(),
            };
            stickerRows.push(row);
            return row;
          }
          return null;
        };
        const created = makeRow();
        return {
          onConflictDoNothing: () => ({
            returning: () => Promise.resolve(created ? [created] : []),
          }),
          returning: () => Promise.resolve(created ? [created] : []),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          if (table === milestoneRuns) {
            for (const r of runRows) {
              Object.assign(r, patch);
            }
          }
          return {
            returning: () => Promise.resolve(table === milestoneRuns ? [...runRows.slice(-1)] : []),
          };
        },
      }),
    }),
  } as unknown as Database;

  return { db, runRows, stickerRows };
}

describe('meme sticker catalog & solve milestone progression', () => {
  it('contains rich distinct TikTok/WhatsApp meme stickers across all rarity tiers and unlocks Stage 4 exclusive bonus stickers', () => {
    expect(MEME_STICKER_CATALOG.length).toBeGreaterThanOrEqual(30);
    const keys = MEME_STICKER_CATALOG.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);

    const s1 = pickRewardSticker(1, new Set(), new Set(), () => 0);
    expect(s1.rarity).toBe('common');

    const s4 = pickRewardSticker(4, new Set(), new Set(), () => 0);
    expect(s4.rarity).toBe('legendary');
    expect(s4.minStage).toBe(4);
  });

  it('enforces 1->2->3->Bonus(100%) sequential progression, blocks double-claim, and starts fresh rounds without losing stickers', async () => {
    const { db, stickerRows } = createInMemoryMilestonesDb();
    const subjectId = '11111111-1111-4111-8111-111111111111';
    const now = new Date('2026-12-02T19:00:00Z');

    // Cannot skip straight to stage 2 or Bonus before completing prior stages
    await expect(
      completeSolveMilestone({ subjectId, stage: 2 }, { db, now })
    ).rejects.toThrow(MilestonesValidationError);
    await expect(
      completeSolveMilestone({ subjectId, stage: 4 }, { db, now })
    ).rejects.toThrow(MilestonesValidationError);

    const step1 = await completeSolveMilestone({ subjectId, stage: 1 }, { db, now });
    expect(step1.run.stage1Done).toBe(true);
    expect(step1.unlockedSticker.stage).toBe(1);
    expect(step1.unlockedSticker.subjectName).toBe('كيمياء');

    // Duplicate stage 1 on same active run fails cleanly
    await expect(
      completeSolveMilestone({ subjectId, stage: 1 }, { db, now })
    ).rejects.toThrow(MilestonesValidationError);

    const step2 = await completeSolveMilestone({ subjectId, stage: 2 }, { db, now });
    expect(step2.run.stage2Done).toBe(true);

    // Stage 4 Bonus STILL locked until Stage 3 (100% base) completes
    await expect(
      completeSolveMilestone({ subjectId, stage: 4 }, { db, now })
    ).rejects.toThrow(MilestonesValidationError);

    const step3 = await completeSolveMilestone({ subjectId, stage: 3 }, { db, now });
    expect(step3.run.stage3Done).toBe(true);

    const step4 = await completeSolveMilestone({ subjectId, stage: 4 }, { db, now });
    expect(step4.run.bonusDone).toBe(true);
    expect(step4.unlockedSticker.rarity).toBe('legendary');
    expect(stickerRows).toHaveLength(4);

    // Starting a new run resets progress to 0/3 while preserving all 4 earned stickers permanently!
    const nextState = await startNewMilestoneRun({ subjectId }, { db, now });
    expect(nextState.earnedStickers).toHaveLength(4);
    const activeChem = nextState.activeRuns.find((r) => r.subjectId === subjectId && r.isActive);
    expect(activeChem?.stage1Done).toBe(false);

    const readBack = await getSolveMilestonesState({ db });
    expect(readBack.earnedStickers).toHaveLength(4);
    expect(readBack.uniqueUnlockedCount).toBe(4);
  });
});
