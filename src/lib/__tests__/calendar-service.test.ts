import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PRAYER_OFFSETS,
  appSettings,
  calendarBlocks,
  prayerDays,
  studySessions,
  subjects,
  type Database,
} from '@/db';
import {
  CalendarValidationError,
  createCalendarBlock,
  deleteCalendarBlock,
  expandRecurringBlocksForDate,
  getCalendarRangePayload,
  updateCalendarBlock,
  type CalendarBlockRow,
} from '../calendar-service';

type PrayerDayRow = typeof prayerDays.$inferSelect;
type SubjectRow = typeof subjects.$inferSelect;
type StudySessionRow = typeof studySessions.$inferSelect;

function createInMemoryCalendarDb(seed?: {
  blocks?: CalendarBlockRow[];
  sessions?: StudySessionRow[];
  subjectRows?: SubjectRow[];
  prayerRows?: PrayerDayRow[];
}) {
  const blockRows: CalendarBlockRow[] = (seed?.blocks ?? []).map((b) => ({ ...b }));
  const sessionRows: StudySessionRow[] = (seed?.sessions ?? []).map((s) => ({ ...s }));
  const subjectRows: SubjectRow[] = (seed?.subjectRows ?? [
    {
      id: '11111111-1111-4111-8111-111111111111',
      key: 'physics',
      name: 'فيزياء',
      color: '#3b82f6',
      sortOrder: 2,
      isArchived: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      key: 'chemistry',
      name: 'كيمياء',
      color: '#10b981',
      sortOrder: 1,
      isArchived: false,
    },
  ]).map((s) => ({ ...s }));
  const prayerRows = new Map((seed?.prayerRows ?? []).map((p) => [p.date, p]));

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
  };

  let idSeq = 1;

  const extractStringParams = (clause: unknown): string[] => {
    const out: string[] = [];
    const visited = new Set<unknown>();
    const stack: unknown[] = [clause];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || typeof curr !== 'object' || visited.has(curr)) continue;
      visited.add(curr);
      if ('value' in curr && typeof curr.value === 'string') {
        out.push(curr.value);
      }
      if ('queryChunks' in curr && Array.isArray(curr.queryChunks)) {
        stack.push(...curr.queryChunks);
      }
    }
    return out;
  };

  const makeSelectChain = (table: unknown) => {
    let whereValues: string[] = [];
    const getRows = () => {
      if (table === appSettings) return [settingsRow];
      if (table === prayerDays) {
        const dateParam = whereValues.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          const found = prayerRows.get(dateParam);
          return found ? [found] : [];
        }
        return Array.from(prayerRows.values());
      }
      if (table === subjects) {
        return [...subjectRows].sort((a, b) => a.sortOrder - b.sortOrder);
      }
      if (table === calendarBlocks) {
        const active = blockRows.filter((b) => !b.deletedAt);
        if (whereValues.length === 1 && !/^\d{4}-\d{2}-\d{2}$/.test(whereValues[0])) {
          return active.filter((b) => b.id === whereValues[0]);
        }
        const dates = whereValues.filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)).sort();
        if (dates.length === 2) {
          const [start, end] = dates;
          return active.filter(
            (b) => b.date === null || (b.date >= start && b.date <= end)
          );
        }
        return [...active];
      }
      if (table === studySessions) {
        const dates = whereValues.filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)).sort();
        if (dates.length === 2) {
          const [start, end] = dates;
          return sessionRows.filter((s) => s.date >= start && s.date <= end);
        }
        return [...sessionRows];
      }
      return [];
    };

    const resultPromise = Promise.resolve().then(() => getRows());
    const chain = {
      where: (clause: unknown) => {
        whereValues = extractStringParams(clause);
        return chain;
      },
      orderBy: () => chain,
      limit: async (n: number) => getRows().slice(0, n),
      then: resultPromise.then.bind(resultPromise),
    };
    return chain;
  };

  const fakeDb = {
    blockRows,
    sessionRows,
    subjectRows,
    prayerRows,
    select: () => ({
      from: (table: unknown) => makeSelectChain(table),
    }),
    insert: (table: unknown) => ({
      values: (vals: unknown) => {
        const executeInsert = () => {
          if (table === calendarBlocks && vals && typeof vals === 'object') {
            const v = vals as Omit<CalendarBlockRow, 'id' | 'createdAt'>;
            const row: CalendarBlockRow = {
              ...v,
              id: `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
              createdAt: new Date('2026-11-29T10:00:00Z'),
            };
            blockRows.push(row);
            return [row];
          }
          return [];
        };

        return {
          returning: async () => executeInsert(),
          onConflictDoNothing: async () => {
            if (table === prayerDays && vals && typeof vals === 'object' && 'date' in vals) {
              const v = vals as PrayerDayRow;
              if (!prayerRows.has(v.date)) {
                prayerRows.set(v.date, {
                  ...v,
                  isExcused: v.isExcused ?? false,
                  excuseReason: v.excuseReason ?? null,
                  excusedAt: v.excusedAt ?? null,
                });
              }
            }
          },
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: (clause: unknown) => {
          const vals = extractStringParams(clause);
          const executeUpdate = () => {
            if (table === prayerDays) {
              const targetDate = vals.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
              if (targetDate && prayerRows.has(targetDate)) {
                const existing = prayerRows.get(targetDate)!;
                prayerRows.set(targetDate, { ...existing, ...patch } as PrayerDayRow);
              }
              return [];
            }
            if (table === calendarBlocks) {
              const targetId = vals[0];
              const idx = blockRows.findIndex((b) => b.id === targetId && !b.deletedAt);
              if (idx === -1) return [];
              blockRows[idx] = { ...blockRows[idx], ...patch } as CalendarBlockRow;
              return [blockRows[idx]];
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
        const vals = extractStringParams(clause);
        const executeDelete = () => {
          if (table === calendarBlocks) {
            const targetId = vals[0];
            const idx = blockRows.findIndex((b) => b.id === targetId);
            if (idx === -1) return [];
            const [removed] = blockRows.splice(idx, 1);
            return [removed];
          }
          return [];
        };
        return {
          returning: async () => executeDelete(),
        };
      },
    }),
  };

  return fakeDb as unknown as Database & {
    blockRows: CalendarBlockRow[];
    prayerRows: Map<string, PrayerDayRow>;
  };
}

describe('calendar recurring block expansion', () => {
  it('matches recurring weekly lessons by Cairo day-of-week and suppresses monitoring', () => {
    const recurringLesson = {
      id: '1',
      date: null,
      recurrenceDays: [0, 3], // Sun & Wed
      title: 'درس فيزياء',
      kind: 'lesson' as const,
      subjectId: 'phys',
      startMin: 900,
      endMin: 1020,
      suppressesMonitoring: true,
      notes: null,
    };
    expect(expandRecurringBlocksForDate([recurringLesson], '2026-11-29')).toHaveLength(1); // Sunday
    expect(expandRecurringBlocksForDate([recurringLesson], '2026-11-30')).toHaveLength(0); // Monday
    expect(expandRecurringBlocksForDate([recurringLesson], '2026-12-02')).toHaveLength(1); // Wednesday
  });

  it('includes matching one-off blocks and sorts expanded blocks by startMin', () => {
    const blocks: CalendarBlockRow[] = [
      {
        id: 'late',
        date: '2026-11-29',
        recurrenceDays: null,
        title: 'مراجعة مسائية',
        kind: 'study_plan',
        subjectId: null,
        startMin: 1100,
        endMin: 1180,
        suppressesMonitoring: false,
        notes: null,
      },
      {
        id: 'early',
        date: null,
        recurrenceDays: [0],
        title: 'درس صباحي',
        kind: 'lesson',
        subjectId: 'phys',
        startMin: 540,
        endMin: 660,
        suppressesMonitoring: true,
        notes: 'مهم',
      },
      {
        id: 'other-day',
        date: '2026-11-30',
        recurrenceDays: null,
        title: 'خطة الغد',
        kind: 'study_plan',
        subjectId: null,
        startMin: 400,
        endMin: 460,
        suppressesMonitoring: false,
        notes: null,
      },
    ];

    const result = expandRecurringBlocksForDate(blocks, '2026-11-29');
    expect(result.map((b) => b.id)).toEqual(['early', 'late']);
  });

  it('rejects invalid dateKey', () => {
    expect(() => expandRecurringBlocksForDate([], '2026-02-30')).toThrow();
  });
});

describe('calendar block CRUD & validation', () => {
  it('automatically sets suppressesMonitoring = true when kind is lesson', async () => {
    const db = createInMemoryCalendarDb();
    const created = await createCalendarBlock(
      {
        date: null,
        recurrenceDays: [0, 3],
        title: '  درس كيمياء  ',
        kind: 'lesson',
        subjectId: '22222222-2222-4222-8222-222222222222',
        startMin: 900,
        endMin: 1020,
        suppressesMonitoring: false,
        notes: null,
      },
      { db }
    );

    expect(created.title).toBe('درس كيمياء');
    expect(created.suppressesMonitoring).toBe(true);
    expect(created.recurrenceDays).toEqual([0, 3]);
    expect(created.date).toBeNull();
  });

  it('validates startMin < endMin in 0..1440, title, and date vs recurrenceDays', async () => {
    const db = createInMemoryCalendarDb();

    await expect(
      createCalendarBlock(
        { date: '2026-11-29', title: 'خطة', kind: 'study_plan', startMin: 600, endMin: 600 },
        { db }
      )
    ).rejects.toThrow(CalendarValidationError);

    await expect(
      createCalendarBlock(
        { date: '2026-11-29', title: 'خطة', kind: 'study_plan', startMin: -5, endMin: 60 },
        { db }
      )
    ).rejects.toThrow(CalendarValidationError);

    await expect(
      createCalendarBlock(
        { date: '2026-11-29', title: 'خطة', kind: 'study_plan', startMin: 1300, endMin: 1441 },
        { db }
      )
    ).rejects.toThrow(CalendarValidationError);

    await expect(
      createCalendarBlock(
        { date: '2026-11-29', title: '   ', kind: 'study_plan', startMin: 400, endMin: 500 },
        { db }
      )
    ).rejects.toThrow(CalendarValidationError);

    await expect(
      createCalendarBlock(
        { date: null, recurrenceDays: [], title: 'درس', kind: 'lesson', startMin: 400, endMin: 500 },
        { db }
      )
    ).rejects.toThrow(CalendarValidationError);

    await expect(
      createCalendarBlock(
        {
          date: '2026-11-29',
          recurrenceDays: [0],
          title: 'تعارض',
          kind: 'lesson',
          startMin: 400,
          endMin: 500,
        },
        { db }
      )
    ).rejects.toThrow(CalendarValidationError);
  });

  it('updates and deletes blocks cleanly', async () => {
    const db = createInMemoryCalendarDb();
    const created = await createCalendarBlock(
      {
        date: '2026-11-29',
        title: 'مذاكرة فيزياء',
        kind: 'study_plan',
        startMin: 500,
        endMin: 600,
        suppressesMonitoring: false,
      },
      { db }
    );

    const updated = await updateCalendarBlock(
      created.id,
      { kind: 'lesson', suppressesMonitoring: false, endMin: 620 },
      { db }
    );
    expect(updated).not.toBeNull();
    expect(updated!.kind).toBe('lesson');
    expect(updated!.suppressesMonitoring).toBe(true);
    expect(updated!.endMin).toBe(620);

    // Switch one-off block to recurring days and back to study_plan
    const switchedToRecurring = await updateCalendarBlock(
      created.id,
      { recurrenceDays: [3, 0, 3], kind: 'study_plan' },
      { db }
    );
    expect(switchedToRecurring).not.toBeNull();
    expect(switchedToRecurring!.date).toBeNull();
    expect(switchedToRecurring!.recurrenceDays).toEqual([0, 3]);
    expect(switchedToRecurring!.suppressesMonitoring).toBe(false);

    const deleted = await deleteCalendarBlock(created.id, { db });
    expect(deleted).toBe(true);
    expect(await deleteCalendarBlock(created.id, { db })).toBe(false);
  });
});

describe('getCalendarRangePayload day/week merging', () => {
  it('merges prayerDays, expanded calendarBlocks, Cairo-time studySessions, and ordered subjects', async () => {
    const db = createInMemoryCalendarDb({
      blocks: [
        {
          id: 'b1',
          date: null,
          recurrenceDays: [0], // Sunday 2026-11-29
          title: 'درس فيزياء',
          kind: 'lesson',
          subjectId: '11111111-1111-4111-8111-111111111111',
          startMin: 900,
          endMin: 1020,
          suppressesMonitoring: true,
          notes: null,
        },
        {
          id: 'b2',
          date: '2026-11-30',
          recurrenceDays: null,
          title: 'خطة كيمياء',
          kind: 'study_plan',
          subjectId: '22222222-2222-4222-8222-222222222222',
          startMin: 600,
          endMin: 700,
          suppressesMonitoring: false,
          notes: 'الباب الثاني',
        },
      ],
      sessions: [
        {
          id: 's1',
          date: '2026-11-29',
          subjectId: '11111111-1111-4111-8111-111111111111',
          calendarBlockId: null,
          blockCode: 'block_2',
          // 08:00 Cairo (+02:00) = 06:00Z -> 480 min; 09:30 Cairo = 07:30Z -> 570 min
          startedAt: new Date('2026-11-29T06:00:00Z'),
          endedAt: new Date('2026-11-29T07:30:00Z'),
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: new Date('2026-11-29T07:30:00Z'),
        },
      ],
    });

    const fetchMock = vi.fn(async () => ({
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

    const payload = await getCalendarRangePayload('2026-11-29', '2026-11-30', {
      db,
      fetchImpl: fetchMock,
    });

    expect(payload.subjects.map((s) => s.key)).toEqual(['chemistry', 'physics']);
    expect(payload.days).toHaveLength(2);

    const sunday = payload.days[0];
    expect(sunday.date).toBe('2026-11-29');
    expect(sunday.prayerDay.blocks).toHaveLength(5);
    expect(sunday.blocks.map((b) => b.id)).toEqual(['b1']);
    expect(sunday.sessions).toHaveLength(1);
    expect(sunday.sessions[0]).toMatchObject({
      id: 's1',
      startMin: 480,
      endMin: 570,
      durationMin: 90,
      isActive: false,
    });

    const monday = payload.days[1];
    expect(monday.date).toBe('2026-11-30');
    expect(monday.blocks.map((b) => b.id)).toEqual(['b2']);
    expect(monday.sessions).toHaveLength(0);
  });

  it('computes active session endMin from now in Cairo time and clamps past midnight', async () => {
    const db = createInMemoryCalendarDb({
      sessions: [
        {
          id: 's-open',
          date: '2026-11-29',
          subjectId: null,
          calendarBlockId: null,
          blockCode: 'block_5',
          // 22:30 Cairo (+02:00) = 20:30Z -> 1350 min
          startedAt: new Date('2026-11-29T20:30:00Z'),
          endedAt: null,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: new Date('2026-11-29T20:45:00Z'),
        },
      ],
    });

    const fetchMock = vi.fn(async () => ({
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

    // 23:15 Cairo on 2026-11-29 = 21:15Z -> 1395 min, 45 min duration
    const sameDay = await getCalendarRangePayload('2026-11-29', '2026-11-29', {
      db,
      fetchImpl: fetchMock,
      now: new Date('2026-11-29T21:15:00Z'),
    });
    expect(sameDay.days[0].sessions[0]).toMatchObject({
      id: 's-open',
      startMin: 1350,
      endMin: 1395,
      durationMin: 45,
      isActive: true,
    });

    // 00:10 Cairo on 2026-11-30 = 22:10Z on 2026-11-29 -> clamped to 1440 on 2026-11-29
    const pastMidnight = await getCalendarRangePayload('2026-11-29', '2026-11-29', {
      db,
      fetchImpl: fetchMock,
      now: new Date('2026-11-29T22:10:00Z'),
    });
    expect(pastMidnight.days[0].sessions[0]).toMatchObject({
      id: 's-open',
      startMin: 1350,
      endMin: 1440,
      durationMin: 100,
      isActive: true,
    });
  });

  it('rejects inverted or >42 day ranges', async () => {
    const db = createInMemoryCalendarDb();
    await expect(
      getCalendarRangePayload('2026-12-05', '2026-12-01', { db })
    ).rejects.toThrow(CalendarValidationError);

    await expect(
      getCalendarRangePayload('2026-01-01', '2026-02-15', { db })
    ).rejects.toThrow(CalendarValidationError);
  });

  it('supports workout/focus/sleep kinds, overnight endDayOffset=1, blockingMode, and soft-delete tombstones', async () => {
    const db = createInMemoryCalendarDb();
    const created = await createCalendarBlock(
      {
        date: '2026-12-06',
        title: 'نوم وتركيز ليلي',
        kind: 'focus',
        startMin: 23 * 60,
        endMin: 6 * 60,
        endDayOffset: 1,
        blockingMode: 'hard_block',
      },
      { db }
    );
    expect(created.endDayOffset).toBe(1);
    expect(created.blockingMode).toBe('hard_block');
    expect(created.deletedAt).toBeFalsy();

    // Soft-deleting sets deletedAt and hides block from expandRecurringBlocksForDate
    expect(await deleteCalendarBlock(created.id, { db })).toBe(true);
    expect(db.blockRows[0].deletedAt).toBeTruthy();
    expect(expandRecurringBlocksForDate(db.blockRows, '2026-12-06')).toHaveLength(0);
    expect(await deleteCalendarBlock(created.id, { db })).toBe(false);
  });
});
