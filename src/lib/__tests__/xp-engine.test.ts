import { describe, expect, it } from 'vitest';
import { xpLedger, xpState, type Database } from '@/db';
import {
  awardXpEvent,
  computeLevelFromTotalXp,
  getXpSummary,
  syncStudyDayXp,
} from '../xp-engine';

interface LedgerEntry {
  id: string;
  idempotencyKey: string;
  date: string;
  sourceType: string;
  sourceId: string | null;
  deltaXp: number;
  reasonAr: string;
  createdAt: Date;
}

function createFakeXpDb() {
  const ledger: LedgerEntry[] = [];
  let stateRow = {
    id: 1,
    totalXp: 0,
    level: 1,
    currentLevelXp: 0,
    nextLevelXp: 100,
    currentStreakDays: 0,
    bestStreakDays: 0,
    lastActiveDate: null as string | null,
    updatedAt: new Date(),
  };
  let seq = 0;

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const makeChain = () => ({
          where: () => makeChain(),
          orderBy: () => makeChain(),
          limit: async () => (table === xpState ? [{ ...stateRow }] : [...ledger]),
          then: (resolve: (rows: unknown[]) => unknown) =>
            Promise.resolve(table === xpState ? [{ ...stateRow }] : [...ledger]).then(resolve),
        });
        return makeChain();
      },
    }),
    insert: (table: unknown) => ({
      values: (val: Record<string, unknown>) => ({
        onConflictDoNothing: () => {
          if (table === xpState) {
            return {
              returning: async () => [{ ...stateRow }],
              then: (resolve: (v: unknown[]) => unknown) =>
                Promise.resolve([{ ...stateRow }]).then(resolve),
            };
          }
          if (table === xpLedger) {
            const exists = ledger.some((r) => r.idempotencyKey === val.idempotencyKey);
            if (exists) {
              return {
                returning: async () => [],
                then: (resolve: (v: unknown[]) => unknown) => Promise.resolve([]).then(resolve),
              };
            }
            const created: LedgerEntry = {
              id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
              idempotencyKey: String(val.idempotencyKey),
              date: String(val.date),
              sourceType: String(val.sourceType),
              sourceId: (val.sourceId as string | null) ?? null,
              deltaXp: Number(val.deltaXp),
              reasonAr: String(val.reasonAr),
              createdAt: new Date(),
            };
            ledger.push(created);
            return {
              returning: async () => [created],
              then: (resolve: (v: unknown[]) => unknown) => Promise.resolve([created]).then(resolve),
            };
          }
          return {
            returning: async () => [],
            then: (resolve: (v: unknown[]) => unknown) => Promise.resolve([]).then(resolve),
          };
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          if (table === xpState) {
            const nextPatch = { ...patch };
            const totalExpr = patch.totalXp as { queryChunks?: unknown[] } | number | undefined;
            if (totalExpr && typeof totalExpr === 'object' && Array.isArray(totalExpr.queryChunks)) {
              const numericChunk = totalExpr.queryChunks.find(
                (chunk) => typeof chunk === 'number'
              );
              const delta = typeof numericChunk === 'number' ? numericChunk : 0;
              nextPatch.totalXp = Math.max(0, stateRow.totalXp + delta);
            }
            stateRow = { ...stateRow, ...nextPatch };
          }
          return {
            returning: async () => [{ ...stateRow }],
            then: (resolve: (v: unknown[]) => unknown) =>
              Promise.resolve([{ ...stateRow }]).then(resolve),
          };
        },
      }),
    }),
    _ledger: ledger,
    _getState: () => stateRow,
  } as unknown as Database & {
    _ledger: LedgerEntry[];
    _getState: () => typeof stateRow;
  };

  return db;
}

describe('xp-engine', () => {
  it('computes progressive level thresholds and Arabic titles deterministically', () => {
    expect(computeLevelFromTotalXp(0)).toEqual({
      level: 1,
      levelTitle: 'مبتدئ منضبط',
      currentLevelXp: 0,
      nextLevelXp: 100,
    });
    expect(computeLevelFromTotalXp(99)).toEqual({
      level: 1,
      levelTitle: 'مبتدئ منضبط',
      currentLevelXp: 99,
      nextLevelXp: 100,
    });
    // Level 1 takes 100 XP, Level 2 takes 150 XP -> total 250 reaches Level 3
    expect(computeLevelFromTotalXp(250)).toEqual({
      level: 3,
      levelTitle: 'مجتهد',
      currentLevelXp: 0,
      nextLevelXp: 200,
    });
  });

  it('awards XP idempotently by idempotencyKey and tracks daily streaks', async () => {
    const db = createFakeXpDb();

    const first = await awardXpEvent(
      {
        idempotencyKey: 'workout:w1',
        dateKey: '2026-12-05',
        sourceType: 'workout',
        sourceId: 'w1',
        deltaXp: 35,
        reasonAr: 'تمرين لمدة 40 دقيقة',
      },
      db
    );
    expect(first.awarded).toBe(true);
    expect(first.summary.totalXp).toBe(35);
    expect(first.summary.currentStreakDays).toBe(1);
    expect(first.summary.bestStreakDays).toBe(1);

    // Replay same key -> must not double count
    const replay = await awardXpEvent(
      {
        idempotencyKey: 'workout:w1',
        dateKey: '2026-12-05',
        sourceType: 'workout',
        sourceId: 'w1',
        deltaXp: 35,
        reasonAr: 'تمرين لمدة 40 دقيقة',
      },
      db
    );
    expect(replay.awarded).toBe(false);
    expect(replay.summary.totalXp).toBe(35);

    // Consecutive next day advances streak to 2
    const day2 = await awardXpEvent(
      {
        idempotencyKey: 'sleep_target:2026-12-06',
        dateKey: '2026-12-06',
        sourceType: 'sleep_target',
        deltaXp: 20,
        reasonAr: 'تحقيق هدف النوم',
      },
      db
    );
    expect(day2.awarded).toBe(true);
    expect(day2.summary.totalXp).toBe(55);
    expect(day2.summary.currentStreakDays).toBe(2);
    expect(day2.summary.bestStreakDays).toBe(2);
  });

  it('syncs study minutes into incremental 5-min XP blocks plus daily target bonus without duplicates', async () => {
    const db = createFakeXpDb();

    // 25 min -> 5 blocks (5 XP)
    const after25 = await syncStudyDayXp('2026-12-06', 25 * 60, 60, db);
    expect(after25.totalXp).toBe(5);

    // 60 min -> 12 blocks total (+7 delta = 12 XP) + 20 target bonus = 32 XP
    const after60 = await syncStudyDayXp('2026-12-06', 60 * 60, 60, db);
    expect(after60.totalXp).toBe(32);

    // Re-sync same 60 min -> stays 32 XP
    const replay = await syncStudyDayXp('2026-12-06', 60 * 60, 60, db);
    expect(replay.totalXp).toBe(32);

    const summary = await getXpSummary('2026-12-06', db);
    expect(summary.todayEarnedXp).toBe(32);
  });

  it('keeps awarding study-block XP after the target bonus (E-01 regression)', async () => {
    const db = createFakeXpDb();
    const date = '2026-12-07';
    const targetMin = 60;

    // Reach target: 12 blocks (12 XP) + one-time 20 bonus = 32 XP.
    await syncStudyDayXp(date, 60 * 60, targetMin, db);

    // 15 extra minutes -> 3 more blocks. The bonus must not be counted as
    // already-awarded block XP, otherwise `15 > (12 + 20)` is false and these
    // minutes award 0 XP (the original bug).
    const after75 = await syncStudyDayXp(date, 75 * 60, targetMin, db);
    expect(after75.totalXp).toBe(35);

    // Idempotent replay of the same payload stays at 35.
    const replay = await syncStudyDayXp(date, 75 * 60, targetMin, db);
    expect(replay.totalXp).toBe(35);

    const blockXp = db._ledger
      .filter((r) => r.sourceType === 'study_minute')
      .reduce((sum, r) => sum + r.deltaXp, 0);
    const bonusRows = db._ledger.filter((r) => r.sourceType === 'study_target_bonus');
    expect(blockXp).toBe(15);
    expect(bonusRows).toHaveLength(1);
    expect(bonusRows[0].deltaXp).toBe(20);

    const summary = await getXpSummary(date, db);
    expect(summary.todayEarnedXp).toBe(35);
  });
});
