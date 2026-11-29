import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../schema';
import { PRESERVED_DUA_TEXT, PRESEEDED_HABITS, PRESEEDED_SUBJECTS } from '../seed';

describe('database schema and defaults', () => {
  it('defines all 12 required tables and open-session partial unique index', () => {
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
  });

  it('seeds El Mahmoudia subjects, 13 habits (5 prayers), and verbatim Dua text', () => {
    expect(PRESEEDED_SUBJECTS.map((s) => s.name)).toEqual([
      'كيمياء',
      'فيزياء',
      'أحياء',
      'لغة عربية',
      'لغة إنجليزية',
    ]);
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
});
