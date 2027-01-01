import { describe, expect, it } from 'vitest';
import {
  ANTI_DISARM_COOLING_MS,
  applyMaturedRuleChanges,
  classifyRuleChanges,
  completeKaffaraTask,
  countPriorMinimalDaysInWeek,
  evaluateDeadManSwitch,
  recordUrgeEvent,
  requestRuleChange,
  STRICT_LOCK_DURATION_MS,
} from '../consequences';
import { MuhasabaValidationError } from '../engine';
import { findForbiddenMobileKey } from '@/app/api/v1/mobile/events/route';
import {
  appSettings,
  consequenceState,
  dailyMuhasabaReports,
  muhasabaBranches,
  muhasabaBranchScores,
  muhasabaStandards,
  prayerDays,
  urgeEvents,
} from '@/db/schema';
import type { Database } from '@/db';

function makeConsequenceFakeDb(initialState: Record<string, unknown> = {}) {
  const now = new Date('2026-12-30T10:00:00.000Z');
  const state: Record<string, unknown> = {
    id: 1,
    leisureBalanceMin: 30,
    strictLockUntil: null,
    pendingKaffaraJson: null,
    futureSelfPledge: 'قوم',
    deadManEnabled: true,
    deadManThresholdDays: 2,
    passThresholdPct: 60,
    minStandardsCovered: 4,
    excuseDeadManMonthlyCap: 3,
    minDayCapPerWeek: 2,
    maxRewardedResistsPerDay: 2,
    deadManLastAlertDate: null,
    nightCurfewOffsetMin: 30,
    pendingRuleChangesJson: [],
    friendDeliveryFailCount: 0,
    friendLastDeliveryError: null,
    friendLastDeliveryErrorAt: null,
    updatedAt: now,
    ...initialState,
  };
  const urges: Array<Record<string, unknown>> = [];
  const settings: Record<string, unknown> = {
    id: 1,
    friendTelegramChatId: '999888777',
    pairTokenFriend: 'pair-tok',
  };

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const list = () => {
          if (table === consequenceState) return [{ ...state }];
          if (table === appSettings) return [{ ...settings }];
          return [...urges];
        };
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: (n: number) => Promise.resolve(list().slice(0, n)),
          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve(list()).then(res, rej),
        };
        return chain;
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => ({
        onConflictDoNothing: async () => undefined,
        returning: async () => {
          if (table === urgeEvents) {
            const row = { id: `u-${urges.length + 1}`, ...vals };
            urges.push(row);
            return [row];
          }
          return [{ ...state }];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          if (table === appSettings) {
            Object.assign(settings, patch);
            return Promise.resolve([{ ...settings }]);
          }
          return {
            returning: async () => {
              if (table === consequenceState) {
                const nextPatch = { ...patch };
                const balExpr = patch.leisureBalanceMin as
                  | { queryChunks?: unknown[] }
                  | number
                  | undefined;
                if (
                  balExpr &&
                  typeof balExpr === 'object' &&
                  Array.isArray(balExpr.queryChunks)
                ) {
                  const numChunk = balExpr.queryChunks.find(
                    (c) => typeof c === 'number',
                  );
                  const delta = typeof numChunk === 'number' ? numChunk : 0;
                  nextPatch.leisureBalanceMin = Math.min(
                    180,
                    Number(state.leisureBalanceMin) + delta,
                  );
                }
                Object.assign(state, nextPatch);
                return [{ ...state }];
              }
              return [];
            },
          };
        },
      }),
    }),
  } as unknown as Database;

  return { db, state, urges, settings };
}

describe('consequences & Anti-Disarm & mobile denylist', () => {
  it('classifies tightening immediately and puts loosening (incl. min_day_cap_per_week, excuse cap, friend clear) into 72h cooling-off', () => {
    expect(ANTI_DISARM_COOLING_MS).toBe(72 * 60 * 60 * 1000);
    const current = {
      passThresholdPct: 60,
      minStandardsCovered: 4,
      deadManEnabled: true,
      deadManThresholdDays: 2,
      minDayCapPerWeek: 2,
      excuseDeadManMonthlyCap: 3,
    };

    const tighten = classifyRuleChanges(current, { passThresholdPct: 75, deadManThresholdDays: 1 });
    expect(tighten.requiresCoolingOff).toBe(false);
    expect(tighten.immediateChanges).toEqual({ passThresholdPct: 75, deadManThresholdDays: 1 });

    const loosen = classifyRuleChanges(
      current,
      {
        passThresholdPct: 50,
        minDayCapPerWeek: 4,
        excuseDeadManMonthlyCap: 5,
        deadManEnabled: false,
        friendTelegramChatId: null,
      },
      '999888777',
    );
    expect(loosen.requiresCoolingOff).toBe(true);
    expect(loosen.looseningChanges).toEqual({
      passThresholdPct: 50,
      minDayCapPerWeek: 4,
      excuseDeadManMonthlyCap: 5,
      deadManEnabled: false,
      friendTelegramChatId: null,
    });
  });

  it('caps rewarded resisted urges at 2/day while logging the 3rd privately with rewarded=false', async () => {
    const { db } = makeConsequenceFakeDb({ leisureBalanceMin: 0 });
    const t0 = new Date('2026-12-30T08:00:00.000Z');
    const t1 = new Date('2026-12-30T10:00:00.000Z');
    const t2 = new Date('2026-12-30T12:00:00.000Z');

    const r1 = await recordUrgeEvent({ dateKey: '2026-12-30', kind: 'rumination', outcome: 'resisted' }, { db, now: t0 });
    const r2 = await recordUrgeEvent({ dateKey: '2026-12-30', kind: 'rumination', outcome: 'resisted' }, { db, now: t1 });
    const r3 = await recordUrgeEvent({ dateKey: '2026-12-30', kind: 'rumination', outcome: 'resisted' }, { db, now: t2 });

    expect(r1.event.rewarded).toBe(true);
    expect(r2.event.rewarded).toBe(true);
    expect(r3.event.rewarded).toBe(false);
    expect(r3.event.rewardedMinutes).toBe(0);
    expect(r3.state.leisureBalanceMin).toBe(30);
  });

  it('slipped sets fixed 24h strictLockUntil, zeroes leisure, and completing Kaffara never unlocks early', async () => {
    const { db, state } = makeConsequenceFakeDb({ leisureBalanceMin: 45 });
    const now = new Date('2026-12-30T10:00:00.000Z');

    const slipped = await recordUrgeEvent(
      { dateKey: '2026-12-30', kind: 'rumination', outcome: 'slipped' },
      { db, now },
    );
    expect(slipped.state.leisureBalanceMin).toBe(0);
    const lockUntil = slipped.state.strictLockUntil as Date;
    expect(lockUntil.getTime() - now.getTime()).toBe(STRICT_LOCK_DURATION_MS);

    await completeKaffaraTask('wudu', { db, now });
    await completeKaffaraTask('move', { db, now });
    const afterAll = await completeKaffaraTask('reset', { db, now });

    expect(afterAll.pendingKaffaraJson).toBeNull();
    expect((state.strictLockUntil as Date).getTime()).toBe(lockUntil.getTime());
  });

  it('mobile events denylist rejects packageName, lastDomain, urls, windowTitle, journalText, and free-text note', () => {
    expect(findForbiddenMobileKey({ ops: [{ payload: { packageName: 'com.foo' } }] })).toBe('packageName');
    expect(findForbiddenMobileKey({ ops: [{ payload: { lastDomain: 'x.com' } }] })).toBe('lastDomain');
    expect(findForbiddenMobileKey({ ops: [{ payload: { note: 'free text' } }] })).toBe('note');
    expect(findForbiddenMobileKey({ dailyTelemetry: { windowTitle: 'tab' } })).toBe('windowTitle');
    expect(findForbiddenMobileKey({ ops: [{ payload: { journalText: 'secret' } }] })).toBe('journalText');
    expect(
      findForbiddenMobileKey({
        ops: [{ opType: 'urge_event', payload: { kind: 'rumination', outcome: 'resisted' } }],
      }),
    ).toBeNull();
  });

  it('applyMaturedRuleChanges applies matured friendTelegramChatId clear to appSettings and clears pairTokenFriend', async () => {
    const dueTime = new Date('2026-12-30T08:00:00.000Z');
    const futureTime = new Date('2027-01-05T08:00:00.000Z');
    const { db, state, settings } = makeConsequenceFakeDb({
      pendingRuleChangesJson: [
        {
          id: 'rc_due',
          changes: { friendTelegramChatId: null, passThresholdPct: 50 },
          requestedAt: '2026-12-27T08:00:00.000Z',
          effectiveAt: dueTime.toISOString(),
          notifiedFriend: true,
        },
        {
          id: 'rc_future',
          changes: { deadManEnabled: false },
          requestedAt: '2026-12-30T07:00:00.000Z',
          effectiveAt: futureTime.toISOString(),
          notifiedFriend: true,
        },
      ],
    });

    await applyMaturedRuleChanges(db, new Date('2026-12-30T10:00:00.000Z'));

    expect(state.passThresholdPct).toBe(50);
    expect(state.deadManEnabled).toBe(true);
    expect((state.pendingRuleChangesJson as Array<{ id: string }>).map((p) => p.id)).toEqual(['rc_future']);
    expect(settings.friendTelegramChatId).toBeNull();
    expect(settings.pairTokenFriend).toBeNull();
  });

  it('requestRuleChange persists an immediate new friendTelegramChatId to appSettings with no cooling-off', async () => {
    const { db, state, settings } = makeConsequenceFakeDb();

    const res = await requestRuleChange(
      { friendTelegramChatId: '12345' },
      { db, currentFriendChatId: null },
    );

    expect(res.appliedImmediately.friendTelegramChatId).toBe('12345');
    expect(res.pendingChange).toBeNull();
    expect(settings.friendTelegramChatId).toBe('12345');
    expect(settings.pairTokenFriend).toBe('pair-tok');
    expect(state.pendingRuleChangesJson).toEqual([]);
  });

  it('rejects malformed PATCH field types with MuhasabaValidationError instead of throwing TypeError or coercing', () => {
    const current = {
      passThresholdPct: 60,
      minStandardsCovered: 4,
      deadManEnabled: true,
      deadManThresholdDays: 2,
      minDayCapPerWeek: 2,
      excuseDeadManMonthlyCap: 3,
    };

    expect(() =>
      classifyRuleChanges(current, { futureSelfPledge: 123 as unknown as string }),
    ).toThrow(MuhasabaValidationError);
    expect(() =>
      classifyRuleChanges(current, {
        friendTelegramChatId: 12345 as unknown as string,
      }),
    ).toThrow(MuhasabaValidationError);
    expect(() =>
      classifyRuleChanges(current, { passThresholdPct: '75' as unknown as number }),
    ).toThrow(MuhasabaValidationError);
    expect(() =>
      classifyRuleChanges(current, { deadManThresholdDays: Number.NaN }),
    ).toThrow(MuhasabaValidationError);
    expect(() =>
      classifyRuleChanges(current, { deadManEnabled: 'true' as unknown as boolean }),
    ).toThrow(MuhasabaValidationError);
  });

  it('ranks minimal days per rolling 7-day window so only the 3rd+ exceeds cap=2 (E-02/D2-14)', async () => {
    const minimalDates = ['2026-12-27', '2026-12-28', '2026-12-29'];
    expect(countPriorMinimalDaysInWeek(minimalDates, '2026-12-27')).toBe(0);
    expect(countPriorMinimalDaysInWeek(minimalDates, '2026-12-28')).toBe(1);
    expect(countPriorMinimalDaysInWeek(minimalDates, '2026-12-29')).toBe(2);

    const state = {
      id: 1,
      leisureBalanceMin: 0,
      strictLockUntil: null,
      pendingKaffaraJson: null,
      futureSelfPledge: 'قوم',
      deadManEnabled: true,
      deadManThresholdDays: 2,
      passThresholdPct: 60,
      minStandardsCovered: 4,
      excuseDeadManMonthlyCap: 3,
      minDayCapPerWeek: 2,
      maxRewardedResistsPerDay: 2,
      deadManLastAlertDate: null,
      nightCurfewOffsetMin: 30,
      pendingRuleChangesJson: [],
      friendDeliveryFailCount: 0,
      friendLastDeliveryError: null,
      friendLastDeliveryErrorAt: null,
      updatedAt: new Date('2026-12-30T10:00:00Z'),
    };
    const reports = minimalDates.map((d, i) => ({ id: `r-${i}`, date: d, status: 'minimal' }));
    const db = {
      select: () => ({
        from: (table: unknown) => {
          const list = () => {
            if (table === consequenceState) return [state];
            if (table === dailyMuhasabaReports) return reports;
            if (table === prayerDays) return [];
            if (table === muhasabaStandards) return [{ id: 's1', slug: 'worship', isArchived: false, sortOrder: 0 }];
            if (table === muhasabaBranches) return [];
            if (table === muhasabaBranchScores) return [];
            return [];
          };
          const chain = {
            where: () => chain,
            orderBy: () => chain,
            limit: (n: number) => Promise.resolve(list().slice(0, n)),
            then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
              Promise.resolve(list()).then(res, rej),
          };
          return chain;
        },
      }),
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => undefined,
        }),
      }),
    } as unknown as Database;

    const result = await evaluateDeadManSwitch('2026-12-30', { db });
    const byDate = new Map(result.verdicts.map((v) => [v.dateKey, v]));
    // Only the 3rd minimal day (Dec 29) fails; Dec 28 and Dec 27 stay safe within cap=2.
    expect(byDate.get('2026-12-27')?.reason).toBe('minimal_within_cap');
    expect(byDate.get('2026-12-28')?.reason).toBe('minimal_within_cap');
    expect(byDate.get('2026-12-29')?.reason).toBe('minimal_over_cap');
    expect(result.consecutiveMissedDays).toBe(1);
    expect(result.triggered).toBe(false);
  });
});
