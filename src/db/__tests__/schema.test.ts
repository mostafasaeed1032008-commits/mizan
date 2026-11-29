import { describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../schema';
import type { Database } from '../index';
import { PRESERVED_DUA_TEXT, PRESEEDED_HABITS, PRESEEDED_SUBJECTS, ensureSeeded } from '../seed';

describe('database schema and defaults', () => {
  it('defines all 12 required tables, open-session partial unique index, and unique subject key', () => {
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
    ];
    expect(tables).toHaveLength(12);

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

  it('seeds El Mahmoudia subjects with unique keys, 13 habits (5 prayers), and verbatim Dua text', () => {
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
    expect(PRESEEDED_HABITS).toHaveLength(13);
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
});
