import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PRAYER_OFFSETS,
  appSettings,
  dailyReports,
  dailyTopTasks,
  habitLogs,
  habits,
  monitoringState,
  prayerDays,
  subjects,
  type BlockCode,
  type Database,
} from '@/db';
import { PRESERVED_DUA_TEXT } from '@/db/seed';
import {
  ExcuseLockedError,
  FutureActionLockedError,
  HabitsValidationError,
  NotFoundError,
  createCustomHabit,
  getDailyHabitsAndTasks,
  normalizeQuranCount,
  normalizeTopThreeTitles,
  setDayExcuse,
  toggleHabitLog,
  toggleTopTask,
  upsertTopTasks,
  updateHabit,
  validateExcuseInput,
} from '../habits-service';

type HabitRow = typeof habits.$inferSelect;
type HabitLogRow = typeof habitLogs.$inferSelect;
type TopTaskRow = typeof dailyTopTasks.$inferSelect;
type PrayerDayRow = typeof prayerDays.$inferSelect;
type MonitoringRow = typeof monitoringState.$inferSelect;
type DailyReportRow = typeof dailyReports.$inferSelect;

function createInMemoryHabitsDb(seed?: {
  habitRows?: HabitRow[];
  habitLogRows?: HabitLogRow[];
  topTaskRows?: TopTaskRow[];
  prayerRows?: PrayerDayRow[];
  monitoringRows?: MonitoringRow[];
  reportRows?: DailyReportRow[];
  shiftedDay?: { dateKey: string; startedAt: Date; endsAt: Date } | null;
}) {
  const habitRows: HabitRow[] = (seed?.habitRows ?? []).map((h) => ({ ...h }));
  const habitLogRows: HabitLogRow[] = (seed?.habitLogRows ?? []).map((l) => ({ ...l }));
  const topTaskRows: TopTaskRow[] = (seed?.topTaskRows ?? []).map((t) => ({ ...t }));
  const prayerRows = new Map((seed?.prayerRows ?? []).map((p) => [p.date, { ...p }]));
  const monitoringRows = new Map((seed?.monitoringRows ?? []).map((m) => [m.date, { ...m }]));
  const reportRows = new Map((seed?.reportRows ?? []).map((r) => [r.date, { ...r }]));
  const subjectRows: Array<typeof subjects.$inferSelect> = [];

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
    userTelegramChatId: null,
    friendTelegramChatId: null,
    pairTokenUser: null,
    pairTokenFriend: null,
    shiftedDayDate: seed?.shiftedDay?.dateKey ?? null,
    shiftedDayStartedAt: seed?.shiftedDay?.startedAt ?? null,
    shiftedDayEndsAt: seed?.shiftedDay?.endsAt ?? null,
  };

  let idSeq = 1;
  const nextUuid = () => `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;

  const extractParams = (clause: unknown): Array<string | number> => {
    const out: Array<string | number> = [];
    const visited = new Set<unknown>();
    const stack: unknown[] = [clause];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || typeof curr !== 'object' || visited.has(curr)) continue;
      visited.add(curr);
      if ('value' in curr && (typeof curr.value === 'string' || typeof curr.value === 'number')) {
        out.push(curr.value);
      }
      if ('queryChunks' in curr && Array.isArray(curr.queryChunks)) {
        stack.push(...curr.queryChunks);
      }
    }
    return out;
  };

  const makeSelectChain = (table: unknown) => {
    let whereValues: Array<string | number> = [];

    const getRows = () => {
      const strValues = whereValues.filter((v): v is string => typeof v === 'string');
      if (table === appSettings) return [settingsRow];
      if (table === habits) {
        const uuid = strValues.find((v) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
        );
        if (uuid) {
          return habitRows.filter((h) => h.id === uuid);
        }
        return [...habitRows].sort((a, b) => a.sortOrder - b.sortOrder);
      }
      if (table === habitLogs) {
        const dateParam = strValues.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          return habitLogRows.filter((l) => l.date === dateParam);
        }
        return [...habitLogRows];
      }
      if (table === dailyTopTasks) {
        const uuid = strValues.find((v) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
        );
        if (uuid) {
          return topTaskRows.filter((t) => t.id === uuid);
        }
        const dates = strValues.filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        const filtered =
          dates.length > 0
            ? topTaskRows.filter((t) => dates.includes(t.forDate))
            : [...topTaskRows];
        return filtered.sort((a, b) => a.position - b.position);
      }
      if (table === prayerDays) {
        const dateParam = strValues.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          const found = prayerRows.get(dateParam);
          return found ? [found] : [];
        }
        return Array.from(prayerRows.values());
      }
      if (table === dailyReports) {
        const dateParam = strValues.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          const found = reportRows.get(dateParam);
          return found ? [found] : [];
        }
        return Array.from(reportRows.values());
      }
      if (table === monitoringState) {
        const dateParam = strValues.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          const found = monitoringRows.get(dateParam);
          return found ? [found] : [];
        }
        return Array.from(monitoringRows.values());
      }
      return [];
    };

    const resultPromise = Promise.resolve().then(() => getRows());
    const chain = {
      where: (clause: unknown) => {
        whereValues = extractParams(clause);
        return chain;
      },
      orderBy: () => chain,
      limit: async (n: number) => getRows().slice(0, n),
      then: resultPromise.then.bind(resultPromise),
    };
    return chain;
  };

  const fakeDb = {
    habitRows,
    habitLogRows,
    topTaskRows,
    prayerRows,
    monitoringRows,
    reportRows,
    select: () => ({
      from: (table: unknown) => makeSelectChain(table),
    }),
    insert: (table: unknown) => ({
      values: (vals: unknown) => {
        const items = Array.isArray(vals) ? vals : [vals];

        const executeInsert = () => {
          if (table === habits) {
            const inserted: HabitRow[] = [];
            for (const item of items) {
              const v = item as Omit<HabitRow, 'id'>;
              const row: HabitRow = {
                id: nextUuid(),
                key: v.key,
                title: v.title,
                category: v.category,
                targetLabel: v.targetLabel ?? null,
                tracksCount: v.tracksCount ?? false,
                tracksMosque: v.tracksMosque ?? false,
                isActive: v.isActive ?? true,
                sortOrder: v.sortOrder ?? 0,
              };
              habitRows.push(row);
              inserted.push(row);
            }
            return inserted;
          }
          return [];
        };

        const executeOnConflictDoNothing = () => {
          if (table === subjects) {
            for (const item of items) {
              const v = item as typeof subjects.$inferInsert;
              if (!subjectRows.some((s) => s.key === v.key)) {
                subjectRows.push({
                  id: nextUuid(),
                  key: v.key ?? null,
                  name: v.name,
                  color: v.color,
                  sortOrder: v.sortOrder ?? 0,
                  isArchived: v.isArchived ?? false,
                });
              }
            }
          }
          if (table === habits) {
            for (const item of items) {
              const v = item as Omit<HabitRow, 'id'>;
              if (!habitRows.some((h) => h.key === v.key)) {
                habitRows.push({
                  id: nextUuid(),
                  key: v.key,
                  title: v.title,
                  category: v.category,
                  targetLabel: v.targetLabel ?? null,
                  tracksCount: v.tracksCount ?? false,
                  tracksMosque: v.tracksMosque ?? false,
                  isActive: v.isActive ?? true,
                  sortOrder: v.sortOrder ?? 0,
                });
              }
            }
          }
          if (table === prayerDays) {
            for (const item of items) {
              const v = item as PrayerDayRow;
              if (!prayerRows.has(v.date)) {
                prayerRows.set(v.date, {
                  ...v,
                  isExcused: v.isExcused ?? false,
                  excuseReason: v.excuseReason ?? null,
                  excusedAt: v.excusedAt ?? null,
                });
              }
            }
          }
        };

        const executeOnConflictDoUpdate = (config: { set: Record<string, unknown> }) => {
          if (table === habitLogs) {
            const v = items[0] as Omit<HabitLogRow, 'id'>;
            const existingIdx = habitLogRows.findIndex(
              (l) => l.date === v.date && l.habitId === v.habitId
            );
            if (existingIdx >= 0) {
              habitLogRows[existingIdx] = {
                ...habitLogRows[existingIdx],
                ...config.set,
              } as HabitLogRow;
              return [habitLogRows[existingIdx]];
            }
            const created: HabitLogRow = {
              id: nextUuid(),
              date: v.date,
              habitId: v.habitId,
              completed: v.completed ?? false,
              countValue: v.countValue ?? 0,
              inMosque: v.inMosque ?? false,
              completedAt: v.completedAt ?? null,
            };
            habitLogRows.push(created);
            return [created];
          }
          if (table === dailyTopTasks) {
            const v = items[0] as Omit<TopTaskRow, 'id'>;
            const existingIdx = topTaskRows.findIndex(
              (t) => t.forDate === v.forDate && t.position === v.position
            );
            if (existingIdx >= 0) {
              topTaskRows[existingIdx] = {
                ...topTaskRows[existingIdx],
                ...config.set,
              } as TopTaskRow;
              return [topTaskRows[existingIdx]];
            }
            const created: TopTaskRow = {
              id: nextUuid(),
              forDate: v.forDate,
              position: v.position,
              title: v.title,
              completed: v.completed ?? false,
            };
            topTaskRows.push(created);
            return [created];
          }
          return [];
        };

        return {
          returning: async () => executeInsert(),
          onConflictDoNothing: async () => {
            executeOnConflictDoNothing();
          },
          onConflictDoUpdate: (config: { set: Record<string, unknown> }) => {
            const rows = executeOnConflictDoUpdate(config);
            const p = Promise.resolve(rows);
            return {
              returning: async () => rows,
              then: p.then.bind(p),
            };
          },
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: (clause: unknown) => {
          const params = extractParams(clause);
          const executeUpdate = () => {
            const strParams = params.filter((v): v is string => typeof v === 'string');
            if (table === habits) {
              const targetId = strParams[0];
              const idx = habitRows.findIndex((h) => h.id === targetId);
              if (idx === -1) return [];
              habitRows[idx] = { ...habitRows[idx], ...patch } as HabitRow;
              return [habitRows[idx]];
            }
            if (table === dailyTopTasks) {
              const targetId = strParams[0];
              const idx = topTaskRows.findIndex((t) => t.id === targetId);
              if (idx === -1) return [];
              topTaskRows[idx] = { ...topTaskRows[idx], ...patch } as TopTaskRow;
              return [topTaskRows[idx]];
            }
            if (table === prayerDays) {
              const dateParam = strParams.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
              if (!dateParam || !prayerRows.has(dateParam)) return [];
              const updated = { ...prayerRows.get(dateParam)!, ...patch } as PrayerDayRow;
              prayerRows.set(dateParam, updated);
              return [updated];
            }
            if (table === monitoringState) {
              const dateParam = strParams.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
              if (!dateParam || !monitoringRows.has(dateParam)) return [];
              const updated = { ...monitoringRows.get(dateParam)!, ...patch } as MonitoringRow;
              monitoringRows.set(dateParam, updated);
              return [updated];
            }
            return [];
          };
          const p = Promise.resolve().then(() => executeUpdate());
          return {
            returning: async () => executeUpdate(),
            then: p.then.bind(p),
          };
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: (clause: unknown) => {
        const params = extractParams(clause);
        const executeDelete = () => {
          if (table === dailyTopTasks) {
            const dateParam = params.find(
              (v): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
            );
            const minPos = params.find((v): v is number => typeof v === 'number');
            if (!dateParam || minPos === undefined) return [];
            const removed: TopTaskRow[] = [];
            for (let i = topTaskRows.length - 1; i >= 0; i--) {
              if (topTaskRows[i].forDate === dateParam && topTaskRows[i].position > minPos) {
                removed.push(...topTaskRows.splice(i, 1));
              }
            }
            return removed;
          }
          return [];
        };
        const p = Promise.resolve().then(() => executeDelete());
        return {
          returning: async () => executeDelete(),
          then: p.then.bind(p),
        };
      },
    }),
  };

  return fakeDb as unknown as Database & {
    habitRows: HabitRow[];
    habitLogRows: HabitLogRow[];
    topTaskRows: TopTaskRow[];
    prayerRows: Map<string, PrayerDayRow>;
    monitoringRows: Map<string, MonitoringRow>;
    reportRows: Map<string, DailyReportRow>;
  };
}

function makeAladhanFetchMock() {
  return vi.fn(async () => ({
    ok: true,
    json: async () => ({
      data: {
        timings: {
          Fajr: '05:05',
          Sunrise: '06:30',
          Dhuhr: '11:50',
          Asr: '14:40',
          Maghrib: '16:58',
          Isha: '18:19',
        },
      },
    }),
  })) as unknown as typeof fetch;
}

describe('habits, top 3 tasks, and excuse validation', () => {
  it('requires non-empty excuse reason when enabling excuse day', () => {
    expect(() => validateExcuseInput(true, '  ')).toThrow(/reason/i);
    expect(() => validateExcuseInput(true, undefined)).toThrow(HabitsValidationError);
    expect(validateExcuseInput(true, '  تعب شديد وحرارة  ')).toBe('تعب شديد وحرارة');
    expect(validateExcuseInput(false, '')).toBeNull();
  });

  it('normalizes Quran pages >= 0 and caps Top 3 tasks cleanly', () => {
    expect(normalizeQuranCount(-3, true)).toBe(1);
    expect(normalizeQuranCount(0, true)).toBe(1);
    expect(normalizeQuranCount(undefined, true)).toBe(1);
    expect(normalizeQuranCount(4, true)).toBe(4);
    expect(normalizeQuranCount(4, false)).toBe(0);
    expect(normalizeTopThreeTitles(['  أحياء ب2 ', '', 'كيمياء', 'فيزياء', 'إنجليزي'])).toEqual([
      'أحياء ب2',
      'كيمياء',
      'فيزياء',
    ]);
  });
});

describe('getDailyHabitsAndTasks, toggleHabitLog, and custom habits', () => {
  it('seeds defaults, merges habitLogs for dateKey, and separates today vs tomorrow Top 3 tasks', async () => {
    const db = createInMemoryHabitsDb({
      topTaskRows: [
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          forDate: '2026-11-29',
          position: 1,
          title: 'مراجعة كيمياء',
          completed: true,
        },
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
          forDate: '2026-11-30',
          position: 1,
          title: 'حل امتحان فيزياء',
          completed: false,
        },
      ],
    });

    const initial = await getDailyHabitsAndTasks('2026-11-29', { db });
    expect(initial.dateKey).toBe('2026-11-29');
    expect(initial.preservedDuaText).toBe(PRESERVED_DUA_TEXT);
    expect(initial.habits).toHaveLength(16);
    expect(initial.todayTasks.map((t) => t.title)).toEqual(['مراجعة كيمياء']);
    expect(initial.tomorrowTasks.map((t) => t.title)).toEqual(['حل امتحان فيزياء']);

    const quranHabit = initial.habits.find((h) => h.key === 'quran_daily')!;
    const fajrHabit = initial.habits.find((h) => h.key === 'prayer_fajr')!;

    // Upsert Quran habit log (normalize count >= 1 when completed, then update existing row)
    const firstQuran = await toggleHabitLog(
      { dateKey: '2026-11-29', habitId: quranHabit.id, completed: true, countValue: -2, inMosque: true },
      { db, now: new Date('2026-11-29T08:00:00Z') }
    );
    expect(firstQuran.completed).toBe(true);
    expect(firstQuran.countValue).toBe(1);
    expect(firstQuran.inMosque).toBe(false); // tracksMosque is false on quran_daily

    const updatedQuran = await toggleHabitLog(
      { dateKey: '2026-11-29', habitId: quranHabit.id, completed: true, countValue: 6 },
      { db, now: new Date('2026-11-29T09:00:00Z') }
    );
    expect(updatedQuran.countValue).toBe(6);
    expect(db.habitLogRows).toHaveLength(1);

    // Mosque checkbox applies to prayer habits even after nightly report exists
    db.reportRows.set('2026-11-29', {
      id: 'rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr',
      date: '2026-11-29',
      sentAt: new Date('2026-11-29T19:00:00Z'),
      payloadJson: {},
      telegramMessageId: 99,
      deliveryStatus: 'sent',
      deliveryAttempts: 1,
      lastDeliveryError: null,
      deliveredAt: new Date('2026-11-29T19:00:00Z'),
      lastDeliveryAttemptAt: new Date('2026-11-29T19:00:00Z'),
    });

    const fajrLogged = await toggleHabitLog(
      { dateKey: '2026-11-29', habitId: fajrHabit.id, completed: true, inMosque: true, countValue: 5 },
      { db, now: new Date('2026-11-29T20:00:00Z') }
    );
    expect(fajrLogged.completed).toBe(true);
    expect(fajrLogged.inMosque).toBe(true);
    expect(fajrLogged.countValue).toBe(0); // tracksCount is false on prayer_fajr

    // Throws NotFoundError for non-existent habit
    await expect(
      toggleHabitLog(
        {
          dateKey: '2026-11-29',
          habitId: '99999999-9999-4999-8999-999999999999',
          completed: true,
        },
        { db }
      )
    ).rejects.toThrow(NotFoundError);
  });

  it('creates custom habits and archives/updates them cleanly', async () => {
    const db = createInMemoryHabitsDb();
    const created = await createCustomHabit(
      { title: '  مراجعة الإنجليزية  ', targetLabel: ' 30 دقيقة ', tracksCount: false },
      { db }
    );
    expect(created.key.startsWith('custom_')).toBe(true);
    expect(created.category).toBe('custom');
    expect(created.title).toBe('مراجعة الإنجليزية');
    expect(created.targetLabel).toBe('30 دقيقة');
    expect(created.sortOrder).toBe(104);

    const archived = await updateHabit(created.id, { isActive: false, title: 'عادة مؤرشفة' }, { db });
    expect(archived.isActive).toBe(false);
    expect(archived.title).toBe('عادة مؤرشفة');

    const payload = await getDailyHabitsAndTasks('2026-11-29', { db });
    expect(payload.habits.some((h) => h.id === created.id)).toBe(false);
    expect(payload.allHabits.some((h) => h.id === created.id)).toBe(true);
  });
});

describe('upsertTopTasks and toggleTopTask', () => {
  it('upserts positions 1..3, trims & caps titles, deletes stale positions, and toggles completion', async () => {
    const db = createInMemoryHabitsDb();
    const first = await upsertTopTasks(
      '2026-11-30',
      ['  أحياء ب2 ', '', 'كيمياء', 'فيزياء', 'إنجليزي'],
      { db }
    );
    expect(first.map((t) => [t.position, t.title])).toEqual([
      [1, 'أحياء ب2'],
      [2, 'كيمياء'],
      [3, 'فيزياء'],
    ]);

    const toggled = await toggleTopTask(first[0].id, { completed: true }, { db });
    expect(toggled.completed).toBe(true);

    // Shrink list to 1 item -> deletes positions 2 and 3, preserves position 1
    const shrunk = await upsertTopTasks('2026-11-30', ['أحياء ب2 معدل'], { db });
    expect(shrunk).toHaveLength(1);
    expect(shrunk[0]).toMatchObject({ position: 1, title: 'أحياء ب2 معدل', completed: true });
  });
});

describe('setDayExcuse lock and monitoring state clearing', () => {
  it('enforces today-only & pre-report lock, ensures prayer_days, and clears pending monitoring alerts', async () => {
    const now = new Date('2026-11-29T10:00:00Z'); // 12:00 Cairo on 2026-11-29
    const db = createInMemoryHabitsDb({
      monitoringRows: [
        {
          date: '2026-11-29',
          pingSentAt: new Date('2026-11-29T09:50:00Z'),
          pingBlockCode: 'block_2' as BlockCode,
          pingTelegramMsgId: 777,
          awaitingExcuseReason: true,
          excusePromptSentAt: new Date('2026-11-29T09:55:00Z'),
          cooldownUntil: null,
          breakUntil: null,
          lastRunawayPingAt: null,
          awaitingMuhasabaJournal: false,
          muhasabaPromptSentAt: null,
          lastFriendDeliveryError: null,
          lastFriendDeliveryAt: null,
          friendConsentStatus: 'none',
        },
      ],
    });
    const fetchImpl = makeAladhanFetchMock();

    // Past day is locked
    await expect(
      setDayExcuse(
        { dateKey: '2026-11-28', isExcused: true, reason: 'مرض' },
        { db, fetchImpl, now }
      )
    ).rejects.toThrow(ExcuseLockedError);

    // Enabling excuse today succeeds, creates prayerDays, and clears monitoring ping state
    const enabled = await setDayExcuse(
      { dateKey: '2026-11-29', isExcused: true, reason: '  مرض مفاجئ  ' },
      { db, fetchImpl, now }
    );
    expect(enabled.isExcused).toBe(true);
    expect(enabled.excuseReason).toBe('مرض مفاجئ');
    expect(enabled.excusedAt).toBe(now.toISOString());

    const pRow = db.prayerRows.get('2026-11-29');
    expect(pRow?.isExcused).toBe(true);
    expect(pRow?.excuseReason).toBe('مرض مفاجئ');

    const mRow = db.monitoringRows.get('2026-11-29');
    expect(mRow?.pingSentAt).toBeNull();
    expect(mRow?.pingBlockCode).toBeNull();
    expect(mRow?.pingTelegramMsgId).toBeNull();
    expect(mRow?.awaitingExcuseReason).toBe(false);
    expect(mRow?.excusePromptSentAt).toBeNull();

    // Disabling excuse clears reason and excusedAt
    const disabled = await setDayExcuse(
      { dateKey: '2026-11-29', isExcused: false },
      { db, fetchImpl, now }
    );
    expect(disabled.isExcused).toBe(false);
    expect(disabled.excuseReason).toBeNull();
    expect(disabled.excusedAt).toBeNull();

    // Once daily report is sent, excuse toggle is locked (403)
    db.reportRows.set('2026-11-29', {
      id: 'rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr',
      date: '2026-11-29',
      sentAt: now,
      payloadJson: {},
      telegramMessageId: 42,
      deliveryStatus: 'sent',
      deliveryAttempts: 1,
      lastDeliveryError: null,
      deliveredAt: now,
      lastDeliveryAttemptAt: now,
    });
    await expect(
      setDayExcuse(
        { dateKey: '2026-11-29', isExcused: true, reason: 'سبب' },
        { db, fetchImpl, now }
      )
    ).rejects.toMatchObject({ name: 'ExcuseLockedError', reason: 'report_sent' });
  });

  it('allows setting an excuse after midnight inside an active shifted day (C-04)', async () => {
    const shiftedDay = {
      dateKey: '2026-12-31',
      // 22:00 Cairo on Dec 31 (+02:00)
      startedAt: new Date('2026-12-31T20:00:00Z'),
      // 05:20 Cairo on Jan 1 (+02:00)
      endsAt: new Date('2027-01-01T03:20:00Z'),
    };
    const db = createInMemoryHabitsDb({ shiftedDay });
    const afterMidnight = new Date('2026-12-31T23:30:00Z'); // 01:30 Cairo Jan 1

    const res = await setDayExcuse(
      { dateKey: '2026-12-31', isExcused: true, reason: 'سهر وتعب' },
      { db, fetchImpl: makeAladhanFetchMock(), now: afterMidnight }
    );
    expect(res.dateKey).toBe('2026-12-31');
    expect(res.isExcused).toBe(true);
    expect(res.excuseReason).toBe('سهر وتعب');
    expect(db.prayerRows.get('2026-12-31')?.isExcused).toBe(true);

    // A different day key in the same moment is rejected as not today (not as report-sent).
    await expect(
      setDayExcuse(
        { dateKey: '2027-01-01', isExcused: true, reason: 'سبب' },
        { db, fetchImpl: makeAladhanFetchMock(), now: afterMidnight }
      )
    ).rejects.toMatchObject({ name: 'ExcuseLockedError', reason: 'not_today' });
  });

  it('prevents marking future-date tasks/habits and pre-Adhan prayers while allowing today planning/unchecking', async () => {
    const db = createInMemoryHabitsDb({
      prayerRows: [
        {
          date: '2026-12-02',
          fajrMin: 306, // 05:06
          sunriseMin: 392,
          dhuhrMin: 707, // 11:47
          asrMin: 877, // 14:37
          maghribMin: 1015, // 16:55
          ishaMin: 1098, // 18:18
          wakeMin: 286,
          sleepMin: 1277,
          blocksJson: {
            overnightSleepMin: 450,
            needsNapWarning: false,
            blocks: [],
            prayerBuffers: [],
            settingsSignature: 'test',
          },
          isExcused: false,
          excuseReason: null,
          excusedAt: null,
          updatedAt: new Date('2026-12-02T03:00:00Z'),
        },
      ],
    });
    const morningNow = new Date('2026-12-02T08:00:00Z'); // 10:00 AM Cairo
    const seeded = await getDailyHabitsAndTasks('2026-12-02', { db, now: morningNow });
    const fajrHabit = seeded.habits.find((h) => h.key === 'prayer_fajr')!;
    const ishaHabit = seeded.habits.find((h) => h.key === 'prayer_isha')!;
    const quranHabit = seeded.habits.find((h) => h.key === 'quran_daily')!;

    // Tomorrow's planned Top 3 task can be created/edited for planning, NOT marked completed before tomorrow arrives
    const tomorrowTasks = await upsertTopTasks('2026-12-03', ['حل مسائل فيزياء'], {
      db,
      now: morningNow,
    });
    await expect(
      toggleTopTask(tomorrowTasks[0].id, { completed: true }, { db, now: morningNow })
    ).rejects.toThrow(FutureActionLockedError);
    // Title edits on tomorrow's plan are still allowed
    const renamed = await toggleTopTask(
      tomorrowTasks[0].id,
      { title: 'حل امتحان فيزياء' },
      { db, now: morningNow }
    );
    expect(renamed.title).toBe('حل امتحان فيزياء');

    // Today's task CAN be marked completed
    const todayTasks = await upsertTopTasks('2026-12-02', ['مراجعة كيمياء'], { db, now: morningNow });
    const doneToday = await toggleTopTask(todayTasks[0].id, { completed: true }, { db, now: morningNow });
    expect(doneToday.completed).toBe(true);

    // Future-date habits are blocked
    await expect(
      toggleHabitLog(
        { dateKey: '2026-12-03', habitId: quranHabit.id, completed: true, countValue: 2 },
        { db, now: morningNow }
      )
    ).rejects.toThrow(FutureActionLockedError);

    // At 10:00 AM Cairo, Isha (18:18) has NOT entered yet -> blocked; Fajr (05:06) HAS entered -> allowed
    await expect(
      toggleHabitLog(
        { dateKey: '2026-12-02', habitId: ishaHabit.id, completed: true },
        { db, now: morningNow }
      )
    ).rejects.toThrow(FutureActionLockedError);

    const fajrDone = await toggleHabitLog(
      { dateKey: '2026-12-02', habitId: fajrHabit.id, completed: true, inMosque: true },
      { db, now: morningNow }
    );
    expect(fajrDone.completed).toBe(true);
  });
});
