import { describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../schema';
import type { Database } from '../index';
import { PRESERVED_DUA_TEXT, PRESEEDED_HABITS, PRESEEDED_SUBJECTS, ensureSeeded } from '../seed';

describe('database schema and defaults', () => {
  it('defines all 14 required tables, open-session partial unique index, and unique subject key', () => {
    const tables = [
      schema.appSettings,
      schema.prayerDays,
      schema.subjects,
      schema.calendarBlocks,
      schema.studySessions,
      schema.habits,
      schema.habitLogs,
      schema.dailyTopTasks,
      schema.monitoringState,
      schema.neglectLogs,
      schema.dailyReports,
      schema.pushSubscriptions,
      schema.milestoneRuns,
      schema.earnedStickers,
    ];
    expect(tables).toHaveLength(14);

    const sessionCfg = getTableConfig(schema.studySessions);
    expect(
      sessionCfg.indexes.some((idx) => idx.config.unique && idx.config.where !== undefined),
    ).toBe(true);

    const habitLogsCfg = getTableConfig(schema.habitLogs);
    expect(
      habitLogsCfg.indexes.some((idx) => idx.config.unique && idx.config.columns.length === 2),
    ).toBe(true);

    const subjectsCfg = getTableConfig(schema.subjects);
    const keyCol = subjectsCfg.columns.find((c) => c.name === 'key');
    expect(keyCol?.isUnique).toBe(true);
  });

  it('seeds El Mahmoudia subjects with unique keys, 16 habits (5 prayers, 3 meals), and verbatim Dua text', () => {
    expect(PRESEEDED_SUBJECTS.map((s) => s.name)).toEqual([
      'كيمياء',
      'فيزياء',
      'أحياء',
      'لغة عربية',
      'لغة إنجليزية',
    ]);
    const subjectKeys = PRESEEDED_SUBJECTS.map((s) => s.key);
    expect(new Set(subjectKeys).size).toBe(5);
    expect(subjectKeys.every((k) => k.length > 0)).toBe(true);
    expect(PRESERVED_DUA_TEXT).toBe(
      '«اللهم بارك لي في وقتي، وأعنّي على ذكرك وشكرك وحسن عبادتك، ووفّقني لما تحب وترضى، وانفعني بما علّمتني وعلّمني ما ينفعني، وارزقني الإخلاص والقبول، واجعل علمي نافعًا وعملي صالحًا»',
    );
    expect(PRESEEDED_HABITS).toHaveLength(16);
    expect(PRESEEDED_HABITS.filter((h) => h.category === 'prayer')).toHaveLength(5);
    expect(
      PRESEEDED_HABITS.filter((h) => h.category === 'prayer').every((h) => h.tracksMosque),
    ).toBe(true);
    const quran = PRESEEDED_HABITS.find((h) => h.tracksCount);
    expect(quran?.title).toBe('ورد القرآن اليومي');
    expect(quran?.targetLabel).toBe('صفحة واحدة يوميًا على الأقل');
  });

  it('seeds appSettings, subjects, and habits atomically via onConflictDoNothing without select-before-insert', async () => {
    const insertedTargets: Array<{ table: unknown; conflictTarget: unknown }> = [];
    const selectSpy = vi.fn();

    const fakeDb = {
      select: selectSpy,
      insert: (table: unknown) => ({
        values: () => ({
          onConflictDoNothing: async (opts: { target: unknown }) => {
            insertedTargets.push({ table, conflictTarget: opts.target });
          },
        }),
      }),
    } as unknown as Database;

    await ensureSeeded(fakeDb);

    expect(selectSpy).not.toHaveBeenCalled();
    expect(insertedTargets).toEqual([
      { table: schema.appSettings, conflictTarget: schema.appSettings.id },
      { table: schema.subjects, conflictTarget: schema.subjects.key },
      { table: schema.habits, conflictTarget: schema.habits.key },
    ]);
  });

  it('caches seeding completion per Database instance and retries after transient errors', async () => {
    let insertCount = 0;
    let shouldFail = true;

    const flakyDb = {
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => {
            insertCount += 1;
            if (shouldFail) {
              throw new Error('transient network error');
            }
          },
        }),
      }),
    } as unknown as Database;

    await expect(ensureSeeded(flakyDb)).rejects.toThrow('transient network error');
    const insertsAfterFail = insertCount;
    expect(insertsAfterFail).toBeGreaterThanOrEqual(1);

    // Clear failure -> next call retries and succeeds, then 3rd call hits WeakMap cache (0 inserts)
    shouldFail = false;
    await ensureSeeded(flakyDb);
    const insertsAfterSuccess = insertCount;
    expect(insertsAfterSuccess).toBe(insertsAfterFail + 3);

    await ensureSeeded(flakyDb);
    expect(insertCount).toBe(insertsAfterSuccess);
  });

  it('defines unified mobile bridge, sleep, workout, server XP, and friend approval tables', () => {
    expect(schema.calendarBlockKindEnum.enumValues).toEqual([
      'study_plan',
      'lesson',
      'other',
      'workout',
      'focus',
      'sleep',
    ]);

    const calendarCfg = getTableConfig(schema.calendarBlocks);
    expect(calendarCfg.columns.some((c) => c.name === 'end_day_offset')).toBe(true);
    expect(calendarCfg.columns.some((c) => c.name === 'blocking_mode')).toBe(true);
    expect(calendarCfg.columns.some((c) => c.name === 'updated_at')).toBe(true);
    expect(calendarCfg.columns.some((c) => c.name === 'deleted_at')).toBe(true);

    const unifiedTables = [
      schema.mobileDevices,
      schema.mobilePairingCodes,
      schema.mobileDailyTelemetry,
      schema.mobileAppliedOps,
      schema.sleepLogs,
      schema.workoutSessions,
      schema.xpLedger,
      schema.xpState,
      schema.friendApprovalRequests,
    ];
    expect(unifiedTables).toHaveLength(9);

    const telemetryCfg = getTableConfig(schema.mobileDailyTelemetry);
    expect(telemetryCfg.columns.some((c) => c.name === 'package_name')).toBe(false);
    expect(telemetryCfg.columns.some((c) => c.name === 'selected_packages')).toBe(false);

    const xpLedgerCfg = getTableConfig(schema.xpLedger);
    const idempotencyCol = xpLedgerCfg.columns.find((c) => c.name === 'idempotency_key');
    expect(idempotencyCol?.isUnique).toBe(true);
  });
});
