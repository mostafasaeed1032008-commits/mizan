import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRAYER_OFFSETS,
  appSettings,
  dailyReports,
  dailyTopTasks,
  habitLogs,
  habits,
  neglectLogs,
  prayerDays,
  studySessions,
  subjects,
  type Database,
} from '@/db';
import {
  assembleNightlyReportData,
  buildNightlyReportText,
  getNightlyReportPreview,
  getReportsArchive,
  resolveNightlyReportMinutes,
} from '../report-builder';

function createInMemoryReportDbWithHandles() {
  const settingsRow = {
    id: 1,
    cityName: 'المحمودية، البحيرة، مصر',
    lat: 31.1839,
    lng: 30.5242,
    prayerMethod: 5,
    globalOffsetMin: 0,
    prayerOffsetsJson: { ...DEFAULT_PRAYER_OFFSETS },
    wakeOffsetMin: 20,
    sleepTargetMin: 450,
    morningGraceMin: 50,
    dailyXpTargetMin: 360,
    reportMode: 'before_sleep' as const,
    reportFixedTime: '21:00',
    theme: 'dark' as const,
    userTelegramChatId: '11111',
    friendTelegramChatId: '22222',
    pairTokenUser: null,
    pairTokenFriend: null,
  };

  const settingsSignature = JSON.stringify({
    lat: settingsRow.lat,
    lng: settingsRow.lng,
    method: settingsRow.prayerMethod,
    globalOffsetMin: settingsRow.globalOffsetMin,
    offsets: settingsRow.prayerOffsetsJson,
    wakeOffsetMin: settingsRow.wakeOffsetMin,
    sleepTargetMin: settingsRow.sleepTargetMin,
  });

  const prayerRow = {
    date: '2026-11-29',
    fajrMin: 305,
    sunriseMin: 390,
    dhuhrMin: 710,
    asrMin: 880,
    maghribMin: 1018,
    ishaMin: 1099,
    wakeMin: 285,
    sleepMin: 1275,
    blocksJson: {
      overnightSleepMin: 450,
      needsNapWarning: false,
      blocks: [],
      prayerBuffers: [],
      settingsSignature,
    },
    isExcused: false,
    excuseReason: null,
    excusedAt: null,
    updatedAt: new Date('2026-11-29T03:00:00Z'),
  };

  const sessionRows = [
    {
      id: 's1',
      date: '2026-11-29',
      subjectId: null,
      blockCode: 'block_1' as const,
      startedAt: new Date('2026-11-29T04:00:00Z'),
      endedAt: new Date('2026-11-29T07:00:00Z'),
      source: 'stopwatch' as const,
      manualReason: null,
      notes: null,
      lastHeartbeatAt: new Date('2026-11-29T07:00:00Z'),
    },
    {
      id: 's2',
      date: '2026-11-29',
      subjectId: null,
      blockCode: 'block_3' as const,
      startedAt: new Date('2026-11-29T13:00:00Z'),
      endedAt: new Date('2026-11-29T14:30:00Z'),
      source: 'stopwatch' as const,
      manualReason: null,
      notes: null,
      lastHeartbeatAt: new Date('2026-11-29T14:30:00Z'),
    },
    {
      id: 's3',
      date: '2026-11-29',
      subjectId: null,
      blockCode: 'block_2' as const,
      startedAt: new Date('2026-11-29T10:30:00Z'),
      endedAt: new Date('2026-11-29T11:00:00Z'),
      source: 'manual' as const,
      manualReason: 'نسيت تشغيل العداد بعد الراحة',
      notes: null,
      lastHeartbeatAt: new Date('2026-11-29T11:00:00Z'),
    },
  ];

  const neglectRows = [
    {
      id: 'n1',
      date: '2026-11-29',
      blockCode: 'block_1' as const,
      detectedAt: new Date('2026-11-29T05:25:00Z'), // 07:25 Cairo
      minutesMissed: 15,
      reason: 'تجاهل متابعة 15 دقيقة',
      friendAlerted: true,
    },
  ];

  // Private worship/task rows that must NEVER leak into the friend report
  const privateHabitRows = [
    {
      id: 'h1',
      key: 'prayer_fajr',
      title: 'الفجر',
      category: 'prayer' as const,
      targetLabel: null,
      tracksCount: false,
      tracksMosque: true,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const privateHabitLogRows = [
    {
      id: 'hl1',
      date: '2026-11-29',
      habitId: 'h1',
      completed: true,
      countValue: 5,
      inMosque: true,
      completedAt: new Date('2026-11-29T03:15:00Z'),
    },
  ];
  const privateTopTaskRows = [
    {
      id: 'tt1',
      forDate: '2026-11-29',
      position: 1,
      title: 'حفظ ورد القرآن وسنة الفجر',
      completed: true,
    },
  ];
  const reportRows: Array<typeof dailyReports.$inferSelect> = [];

  const getTableRows = (table: unknown): unknown[] => {
    if (table === appSettings) return [settingsRow];
    if (table === prayerDays) return [prayerRow];
    if (table === studySessions) return sessionRows;
    if (table === neglectLogs) return neglectRows;
    if (table === dailyReports) return reportRows;
    if (table === habits) return privateHabitRows;
    if (table === habitLogs) return privateHabitLogRows;
    if (table === dailyTopTasks) return privateTopTaskRows;
    return [];
  };

  const makeSelect = (table: unknown) => {
    const chain = {
      from: (t: unknown) => makeSelect(t),
      where: () => chain,
      orderBy: () => chain,
      limit: (n: number) => Promise.resolve(getTableRows(table).slice(0, n)),
      then: (resolve: (val: unknown[]) => unknown) => Promise.resolve(getTableRows(table)).then(resolve),
    };
    return chain;
  };

  const db = {
    select: () => makeSelect(null),
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => Promise.resolve([]),
      }),
    }),
  } as unknown as Database;

  return { db, settingsRow, reportRows };
}

function createInMemoryReportDb() {
  const { db } = createInMemoryReportDbWithHandles();
  return { db };
}

describe('nightly friend report builder', () => {
  it('formats study XP, blocks, neglect logs, manual edits, and excludes all worship habits', () => {
    const text = buildNightlyReportText({
      dateKey: '2026-11-29',
      soloXpSeconds: 18000,
      targetMinutes: 360,
      wakeLabel: '04:45',
      sleepLabel: '21:15',
      isExcused: false,
      excuseReason: null,
      autoPausedAtReport: false,
      blockMinutes: { block_1: 180, block_2: 30, block_3: 90 },
      neglectLogs: [{ timeLabel: '07:25', blockCode: 'block_1', minutesMissed: 15, reason: 'تجاهل متابعة 15 دقيقة' }],
      manualAdjustments: [{ minutes: 20, reason: 'نسيت تشغيل العداد بعد الراحة' }],
    });
    expect(text).toContain('05:00');
    expect(text).toContain('06:00');
    expect(text).toContain('83%');
    expect(text).toContain('04:45');
    expect(text).toContain('21:15');
    expect(text).toContain('07:25');
    expect(text).toContain('نسيت تشغيل العداد بعد الراحة');
    expect(text).not.toMatch(/الفجر|الظهر|العصر|المغرب|العشاء|أذكار|قرآن|الوتر|قيام|المسجد|دعاء/);
  });

  it('renders zero neglect badge, excuse status with reason, and auto-pause notice when applicable', () => {
    const text = buildNightlyReportText({
      dateKey: '2026-11-29',
      soloXpSeconds: 5400,
      targetMinutes: 360,
      wakeLabel: '04:45',
      sleepLabel: '21:15',
      isExcused: true,
      excuseReason: 'حرارة وتعب شديد',
      autoPausedAtReport: true,
      blockMinutes: { block_1: 90, block_2: 0, block_3: 0 },
      neglectLogs: [],
      manualAdjustments: [],
    });

    expect(text).toContain('01:30');
    expect(text).toContain('يوم عذر');
    expect(text).toContain('حرارة وتعب شديد');
    expect(text).toContain('تم إيقاف العداد تلقائياً عند موعد التقرير الليلي');
    expect(text).toContain('✅ صفر حالات إهمال');
    expect(text).not.toMatch(/الفجر|الظهر|العصر|المغرب|العشاء|أذكار|قرآن|الوتر|قيام|المسجد|دعاء/);
  });

  it('assembles report data from database records while strictly excluding private habits and top tasks', async () => {
    const { db } = createInMemoryReportDb();
    const result = await assembleNightlyReportData('2026-11-29', {
      db,
      now: new Date('2026-11-29T19:00:00Z'),
    });

    expect(result.data.soloXpSeconds).toBe(18000);
    expect(result.data.blockMinutes).toEqual({ block_1: 180, block_2: 30, block_3: 90 });
    expect(result.data.manualAdjustments).toEqual([
      { minutes: 30, reason: 'نسيت تشغيل العداد بعد الراحة' },
    ]);
    expect(result.data.neglectLogs).toHaveLength(1);
    expect(result.data.neglectLogs[0]?.timeLabel).toBe('07:25');
    expect(result.text).toContain('05:00');
    expect(result.text).toContain('07:25');
    expect(result.text).not.toMatch(/الفجر|الظهر|العصر|المغرب|العشاء|أذكار|قرآن|الوتر|قيام|المسجد|دعاء/);
    expect(result.text).not.toContain('سنة الفجر');
  });

  it('returns 7-day weekly summary and preserves frozen payloadJson when daily report already exists', async () => {
    const { db, settingsRow, reportRows } = createInMemoryReportDbWithHandles();
    settingsRow.dailyXpTargetMin = 420; // changed later; locked report must keep original 360 target snapshot
    reportRows.push({
      id: 'rep-1',
      date: '2026-11-29',
      sentAt: new Date('2026-11-29T19:00:00Z'),
      telegramMessageId: 901,
      deliveryStatus: 'sent',
      deliveryAttempts: 1,
      lastDeliveryError: null,
      deliveredAt: new Date('2026-11-29T19:00:00Z'),
      lastDeliveryAttemptAt: new Date('2026-11-29T19:00:00Z'),
      payloadJson: {
        dateKey: '2026-11-29',
        soloXpSeconds: 18000,
        targetMinutes: 360,
        wakeLabel: '04:45',
        sleepLabel: '21:15',
        isExcused: false,
        excuseReason: null,
        autoPausedAtReport: true,
        blockMinutes: { block_1: 180, block_2: 30, block_3: 90 },
        neglectLogs: [{ timeLabel: '07:25', blockCode: 'block_1', minutesMissed: 15, reason: 'تجاهل متابعة 15 دقيقة' }],
        manualAdjustments: [{ minutes: 30, reason: 'نسيت تشغيل العداد بعد الراحة' }],
      },
    });

    const preview = await getNightlyReportPreview('2026-11-29', {
      db,
      now: new Date('2026-11-29T19:30:00Z'),
    });

    expect(preview.reportSent).toBe(true);
    expect(preview.isLocked).toBe(true);
    expect(preview.data.targetMinutes).toBe(360);
    expect(preview.data.autoPausedAtReport).toBe(true);
    expect(preview.percentage).toBe(83);
    expect(preview.weeklyDays).toHaveLength(7);
    expect(preview.previewText).toContain('06:00');
    expect(preview.previewText).not.toMatch(/الفجر|الظهر|العصر|المغرب|العشاء|أذكار|قرآن|الوتر|قيام|المسجد|دعاء/);
  });

  it('accounts for study sessions logged in Block 4 or Block 5 via extraMinutes without breaking Block 1-3 sums', async () => {
    const text = buildNightlyReportText({
      dateKey: '2026-11-29',
      soloXpSeconds: 18000, // 300 min total
      targetMinutes: 360,
      wakeLabel: '04:45',
      sleepLabel: '21:15',
      isExcused: false,
      excuseReason: null,
      autoPausedAtReport: false,
      blockMinutes: { block_1: 120, block_2: 30, block_3: 90 }, // 240 min
      extraMinutes: 60, // 60 min studied during Block 4/5
      neglectLogs: [],
      manualAdjustments: [],
    });

    expect(text).toContain('خارج البلوكات');
    expect(text).toContain('60 دقيقة');
    expect(text).not.toMatch(/الفجر|الظهر|العصر|المغرب|العشاء|أذكار|قرآن|الوتر|قيام|المسجد|دعاء/);
  });

  it('clamps before_sleep nightly report trigger minutes to [0, 1435]', () => {
    expect(resolveNightlyReportMinutes('before_sleep', '21:00', 1275)).toBe(1260);
    expect(resolveNightlyReportMinutes('before_sleep', '21:00', 1480)).toBe(1435);
    expect(resolveNightlyReportMinutes('before_sleep', '21:00', 10)).toBe(0);
    expect(resolveNightlyReportMinutes('fixed', 'invalid', 1500)).toBe(1435);
  });

  it('keeps pre-Fajr sessions on the logical day and caps past-day unclosed sessions at next Fajr, returning subjectBreakdown and newest-first archive', async () => {
    const { db, reportRows } = createInMemoryReportDbWithHandles();
    const subjectRows = [
      { id: 'sub-phy', key: null, name: 'فيزياء', color: '#3b82f6', sortOrder: 1, isArchived: false },
      { id: 'sub-eng', key: null, name: 'لغة إنجليزية', color: '#10b981', sortOrder: 2, isArchived: false },
    ];
    const tuesdaySessions = [
      {
        id: 't1',
        date: '2026-12-01',
        subjectId: 'sub-eng',
        blockCode: 'block_2' as const,
        startedAt: new Date('2026-12-01T12:00:00Z'), // 14:00 Cairo
        endedAt: new Date('2026-12-01T13:00:00Z'),   // 3600s
        source: 'stopwatch' as const,
        manualReason: null,
        notes: null,
        lastHeartbeatAt: new Date('2026-12-01T13:00:00Z'),
      },
      {
        id: 't2',
        date: '2026-12-01',
        subjectId: 'sub-phy',
        blockCode: 'block_5' as const,
        startedAt: new Date('2026-12-01T21:06:12Z'), // 23:06:12 Cairo
        endedAt: null,                               // STILL OPEN past midnight!
        source: 'stopwatch' as const,
        manualReason: null,
        notes: null,
        lastHeartbeatAt: new Date('2026-12-01T21:50:00Z'),
      },
    ];
    reportRows.push({
      id: 'rep-old',
      date: '2026-11-29',
      sentAt: new Date('2026-11-29T19:00:00Z'),
      telegramMessageId: 777,
      deliveryStatus: 'sent',
      deliveryAttempts: 1,
      lastDeliveryError: null,
      deliveredAt: new Date('2026-11-29T19:00:00Z'),
      lastDeliveryAttemptAt: new Date('2026-11-29T19:00:00Z'),
      payloadJson: {
        dateKey: '2026-11-29',
        soloXpSeconds: 18000,
        targetMinutes: 360,
        wakeLabel: '04:45',
        sleepLabel: '21:15',
        isExcused: false,
        excuseReason: null,
        autoPausedAtReport: false,
        blockMinutes: { block_1: 180, block_2: 30, block_3: 90 },
        neglectLogs: [],
        manualAdjustments: [],
      },
    });

    const originalSelect = db.select.bind(db);
    const customDb = {
      ...db,
      select: (...args: unknown[]) => {
        const baseChain = (originalSelect as (...a: unknown[]) => {
          from: (t: unknown) => unknown;
        })(...args);
        return {
          from: (table: unknown) => {
            if (table === subjects) {
              const sChain = {
                where: () => sChain,
                orderBy: () => sChain,
                limit: (n: number) => Promise.resolve(subjectRows.slice(0, n)),
                then: (res: (v: unknown[]) => unknown) => Promise.resolve(subjectRows).then(res),
              };
              return sChain;
            }
            if (table === studySessions) {
              const allSess = tuesdaySessions;
              const sessChain = {
                where: () => sessChain,
                orderBy: () => sessChain,
                limit: (n: number) => Promise.resolve(allSess.slice(0, n)),
                then: (res: (v: unknown[]) => unknown) => Promise.resolve(allSess).then(res),
              };
              return sessChain;
            }
            return baseChain.from(table);
          },
        };
      },
    } as unknown as Database;

    // 2026-12-02 02:30 Cairo (= 2026-12-02T00:30Z): still before Fajr (05:06 Cairo),
    // so the logical day is still 2026-12-01 and the open session counts up to `now`.
    const preFajrNow = new Date('2026-12-02T00:30:00Z');
    const preFajrPreview = await getNightlyReportPreview('2026-12-01', {
      db: customDb,
      now: preFajrNow,
    });

    const openUntilPreFajr = Math.floor(
      (preFajrNow.getTime() - new Date('2026-12-01T21:06:12Z').getTime()) / 1000
    );
    expect(preFajrPreview.data.soloXpSeconds).toBe(3600 + openUntilPreFajr);
    expect(preFajrPreview.isLocked).toBe(false);
    expect(preFajrPreview.reportSent).toBe(false);
    expect(preFajrPreview.subjectBreakdown).toEqual([
      expect.objectContaining({ name: 'فيزياء', seconds: openUntilPreFajr }),
      expect.objectContaining({ name: 'لغة إنجليزية', seconds: 3600 }),
    ]);

    // The archive's newest day is still 2026-12-01 before Fajr (2026-12-02 has not begun).
    const preFajrArchive = await getReportsArchive({ db: customDb, now: preFajrNow });
    expect(preFajrArchive.map((a) => a.dateKey)).toEqual(['2026-12-01', '2026-11-29']);

    // 2026-12-02 06:00 Cairo (= 2026-12-02T04:00Z): after Fajr (05:06 Cairo = 03:06Z).
    // The unclosed session is capped at the Fajr day end (not 23:59:59 Cairo).
    const afterFajrNow = new Date('2026-12-02T04:00:00Z');
    const fajrDayEnd = new Date('2026-12-02T03:06:00Z');
    const cappedSeconds = Math.floor(
      (fajrDayEnd.getTime() - new Date('2026-12-01T21:06:12Z').getTime()) / 1000
    );
    const tuesdayPreview = await getNightlyReportPreview('2026-12-01', {
      db: customDb,
      now: afterFajrNow,
    });

    expect(tuesdayPreview.data.soloXpSeconds).toBe(3600 + cappedSeconds);
    expect(tuesdayPreview.isLocked).toBe(true);
    expect(tuesdayPreview.reportSent).toBe(false);
    expect(tuesdayPreview.subjectBreakdown).toEqual([
      expect.objectContaining({ name: 'فيزياء', seconds: cappedSeconds }),
      expect.objectContaining({ name: 'لغة إنجليزية', seconds: 3600 }),
    ]);

    const archive = await getReportsArchive({ db: customDb, now: afterFajrNow });
    expect(archive.map((a) => a.dateKey)).toEqual(['2026-12-02', '2026-12-01', '2026-11-29']);
    const tuesdayArchive = archive.find((a) => a.dateKey === '2026-12-01');
    expect(tuesdayArchive?.soloXpSeconds).toBe(3600 + cappedSeconds);
    expect(tuesdayArchive?.sessionsCount).toBe(2);
    expect(tuesdayArchive?.reportSent).toBe(false);
    const nov29Archive = archive.find((a) => a.dateKey === '2026-11-29');
    expect(nov29Archive?.reportSent).toBe(true);
    expect(nov29Archive?.telegramDelivered).toBe(true);
  });
});
