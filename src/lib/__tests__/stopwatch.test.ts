import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PRAYER_OFFSETS,
  appSettings,
  calendarBlocks,
  dailyReports,
  prayerDays,
  studySessions,
  subjects,
  type BlockCode,
  type Database,
} from '@/db';
import {
  ConflictError,
  DayLockedError,
  ValidationError,
  addManualAdjustment,
  assertDayMutable,
  computeTodayXpSeconds,
  getStopwatchSnapshot,
  heartbeatStopwatch,
  lapStopwatch,
  lockAndCloseAtReportTime,
  pauseStopwatch,
  startStopwatch,
  validateManualAdjustment,
} from '../stopwatch-service';
import { getSelectableStopwatchSubjects } from '../ui-types';

type PrayerDayRow = typeof prayerDays.$inferSelect;
type SubjectRow = typeof subjects.$inferSelect;
type CalendarBlockDbRow = typeof calendarBlocks.$inferSelect;
type StudySessionRow = typeof studySessions.$inferSelect;
type DailyReportRow = typeof dailyReports.$inferSelect;

const SUBJECT_CHEM_ID = '22222222-2222-4222-8222-222222222222';
const SUBJECT_PHYS_ID = '11111111-1111-4111-8111-111111111111';

function createAladhanFetchMock(): typeof fetch {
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

function createInMemoryStopwatchDb(seed?: {
  sessions?: StudySessionRow[];
  reports?: DailyReportRow[];
  subjectRows?: SubjectRow[];
  prayerRows?: PrayerDayRow[];
  calendarBlockRows?: CalendarBlockDbRow[];
  dailyXpTargetMin?: number;
  simulateUniqueOpenViolationOnInsert?: boolean;
  failOnExecuteError?: unknown;
  beforeLapExecute?: (ctx: { sessionRows: StudySessionRow[] }) => Promise<void> | void;
}) {
  const pgDialect = new PgDialect();
  let sessionRows: StudySessionRow[] = (seed?.sessions ?? []).map((s) => ({ ...s }));
  const reportRows: DailyReportRow[] = (seed?.reports ?? []).map((r) => ({ ...r }));
  const blockRows: CalendarBlockDbRow[] = (seed?.calendarBlockRows ?? []).map((b) => ({ ...b }));
  const subjectRows: SubjectRow[] = (
    seed?.subjectRows ?? [
      {
        id: SUBJECT_CHEM_ID,
        key: 'chemistry',
        name: 'كيمياء',
        color: '#10b981',
        sortOrder: 1,
        isArchived: false,
      },
      {
        id: SUBJECT_PHYS_ID,
        key: 'physics',
        name: 'فيزياء',
        color: '#3b82f6',
        sortOrder: 2,
        isArchived: false,
      },
    ]
  ).map((s) => ({ ...s }));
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
    dailyXpTargetMin: seed?.dailyXpTargetMin ?? 360,
    reportMode: 'before_sleep' as const,
    reportFixedTime: '21:00',
    theme: 'dark' as const,
    userTelegramChatId: null,
    friendTelegramChatId: null,
    pairTokenUser: null,
    pairTokenFriend: null,
  };

  let idSeq = 1;
  let forceUniqueViolationOnce = Boolean(seed?.simulateUniqueOpenViolationOnInsert);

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

  const hasIsNullCheck = (clause: unknown): boolean => {
    const visited = new Set<unknown>();
    const stack: unknown[] = [clause];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || typeof curr !== 'object' || visited.has(curr)) continue;
      visited.add(curr);
      if ('value' in curr && Array.isArray(curr.value)) {
        if (curr.value.some((s) => typeof s === 'string' && s.toLowerCase().includes('is null'))) {
          return true;
        }
      }
      if ('queryChunks' in curr && Array.isArray(curr.queryChunks)) {
        stack.push(...curr.queryChunks);
      }
    }
    return false;
  };

  const filterStudySessions = (clause: unknown): StudySessionRow[] => {
    const vals = extractStringParams(clause);
    const isNull = hasIsNullCheck(clause);
    let rows = [...sessionRows];
    if (isNull) {
      rows = rows.filter((r) => r.endedAt === null);
    }
    const dateVal = vals.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
    if (dateVal) {
      rows = rows.filter((r) => r.date === dateVal);
    }
    const uuidVal = vals.find((v) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
    );
    if (uuidVal) {
      rows = rows.filter((r) => r.id === uuidVal);
    }
    return rows.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  };

  const makeSelectChain = (table: unknown) => {
    let clause: unknown = null;
    const getRows = () => {
      if (table === appSettings) return [settingsRow];
      if (table === subjects) {
        return [...subjectRows].sort((a, b) => a.sortOrder - b.sortOrder);
      }
      if (table === prayerDays) {
        const vals = extractStringParams(clause);
        const dateParam = vals.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          const found = prayerRows.get(dateParam);
          return found ? [found] : [];
        }
        return Array.from(prayerRows.values());
      }
      if (table === dailyReports) {
        const vals = extractStringParams(clause);
        const dateParam = vals.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
        if (dateParam) {
          return reportRows.filter((r) => r.date === dateParam);
        }
        return [...reportRows];
      }
      if (table === studySessions) {
        return clause ? filterStudySessions(clause) : [...sessionRows];
      }
      if (table === calendarBlocks) {
        const vals = extractStringParams(clause);
        const uuidVal = vals.find((v) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
        );
        if (uuidVal) {
          return blockRows.filter((b) => b.id === uuidVal);
        }
        return [...blockRows];
      }
      return [];
    };

    const resultPromise = Promise.resolve().then(() => getRows());
    const chain = {
      where: (nextClause: unknown) => {
        clause = nextClause;
        return chain;
      },
      orderBy: () => chain,
      limit: async (n: number) => getRows().slice(0, n),
      then: resultPromise.then.bind(resultPromise),
    };
    return chain;
  };

  const fakeDb = {
    sessionRows: () => sessionRows,
    reportRows,
    subjectRows,
    select: () => ({
      from: (table: unknown) => makeSelectChain(table),
    }),
    insert: (table: unknown) => ({
      values: (vals: unknown) => {
        const executeInsert = () => {
          if (table === studySessions && vals && typeof vals === 'object') {
            const v = vals as Partial<StudySessionRow> & {
              date: string;
              blockCode: BlockCode;
              startedAt: Date;
            };
            const endedAt = v.endedAt ?? null;
            if (endedAt === null) {
              if (forceUniqueViolationOnce) {
                forceUniqueViolationOnce = false;
                // Simulate concurrent winner having inserted an open session right before us
                sessionRows.push({
                  id: `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
                  date: v.date,
                  subjectId: v.subjectId ?? null,
                  calendarBlockId: v.calendarBlockId ?? null,
                  blockCode: v.blockCode,
                  startedAt: v.startedAt,
                  endedAt: null,
                  source: v.source ?? 'stopwatch',
                  manualReason: v.manualReason ?? null,
                  notes: v.notes ?? null,
                  lastHeartbeatAt: v.lastHeartbeatAt ?? v.startedAt,
                });
                const pgErr = Object.assign(
                  new Error('duplicate key value violates unique constraint "study_sessions_single_open_idx"'),
                  { code: '23505', constraint: 'study_sessions_single_open_idx' }
                );
                throw pgErr;
              }
              if (sessionRows.some((s) => s.endedAt === null)) {
                const pgErr = Object.assign(
                  new Error('duplicate key value violates unique constraint "study_sessions_single_open_idx"'),
                  { code: '23505', constraint: 'study_sessions_single_open_idx' }
                );
                throw pgErr;
              }
            }
            const row: StudySessionRow = {
              id: `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
              date: v.date,
              subjectId: v.subjectId ?? null,
              calendarBlockId: v.calendarBlockId ?? null,
              blockCode: v.blockCode,
              startedAt: v.startedAt,
              endedAt,
              source: v.source ?? 'stopwatch',
              manualReason: v.manualReason ?? null,
              notes: v.notes ?? null,
              lastHeartbeatAt: v.lastHeartbeatAt ?? v.startedAt,
            };
            sessionRows.push(row);
            return [row];
          }
          return [];
        };

        const obj = {
          _exec: executeInsert,
          then: <TResult1 = unknown, TResult2 = never>(
            onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
          ) => Promise.resolve().then(() => executeInsert()).then(onfulfilled, onrejected),
          returning: () => ({
            _exec: executeInsert,
            then: <TResult1 = unknown, TResult2 = never>(
              onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
            ) => Promise.resolve().then(() => executeInsert()).then(onfulfilled, onrejected),
          }),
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
        return obj;
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: (clause: unknown) => {
          const executeUpdate = () => {
            if (table === prayerDays) {
              const vals = extractStringParams(clause);
              const targetDate = vals.find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
              if (targetDate && prayerRows.has(targetDate)) {
                prayerRows.set(targetDate, {
                  ...prayerRows.get(targetDate)!,
                  ...patch,
                } as PrayerDayRow);
              }
              return [];
            }
            if (table === studySessions) {
              const matched = filterStudySessions(clause);
              const updatedRows: StudySessionRow[] = [];
              for (const m of matched) {
                const idx = sessionRows.findIndex((s) => s.id === m.id);
                if (idx !== -1) {
                  sessionRows[idx] = { ...sessionRows[idx], ...patch } as StudySessionRow;
                  updatedRows.push(sessionRows[idx]);
                }
              }
              return updatedRows;
            }
            return [];
          };
          return {
            _exec: executeUpdate,
            then: <TResult1 = unknown, TResult2 = never>(
              onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
            ) => Promise.resolve().then(() => executeUpdate()).then(onfulfilled, onrejected),
            returning: () => ({
              _exec: executeUpdate,
              then: <TResult1 = unknown, TResult2 = never>(
                onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
                onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
              ) => Promise.resolve().then(() => executeUpdate()).then(onfulfilled, onrejected),
            }),
          };
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: (clause: unknown) => {
        const executeDelete = () => {
          if (table === studySessions) {
            const matched = filterStudySessions(clause);
            const ids = new Set(matched.map((m) => m.id));
            const removed = sessionRows.filter((s) => ids.has(s.id));
            sessionRows = sessionRows.filter((s) => !ids.has(s.id));
            return removed;
          }
          return [];
        };
        return {
          returning: async () => executeDelete(),
        };
      },
    }),
    execute: async (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
      if (seed?.beforeLapExecute) {
        await seed.beforeLapExecute({ sessionRows });
      }
      if (seed?.failOnExecuteError) {
        throw seed.failOnExecuteError;
      }
      const { sql: compiledSql, params } = pgDialect.sqlToQuery(query);
      if (
        !compiledSql.includes('WITH closed AS') ||
        !compiledSql.includes('UPDATE study_sessions') ||
        !compiledSql.includes('ended_at IS NULL') ||
        !compiledSql.includes('INSERT INTO study_sessions') ||
        !compiledSql.includes('FROM closed')
      ) {
        throw new Error(`Unexpected raw SQL query in test mock: ${compiledSql}`);
      }

      const [
        endedAtIso,
        heartbeatIso,
        targetId,
        dateKey,
        subjectId,
        calendarBlockId,
        blockCode,
        startedAtIso,
        notes,
        newHeartbeatIso,
      ] = params as [
        string,
        string,
        string,
        string,
        string | null,
        string | null,
        BlockCode,
        string,
        string | null,
        string,
      ];

      const idx = sessionRows.findIndex((s) => s.id === targetId && s.endedAt === null);
      if (idx === -1) {
        // Atomic CTE invariant: 0 rows updated in `closed` => 0 rows inserted
        return { rows: [] };
      }

      const snapshot = sessionRows.map((s) => ({ ...s }));
      try {
        sessionRows[idx] = {
          ...sessionRows[idx],
          endedAt: new Date(endedAtIso),
          lastHeartbeatAt: new Date(heartbeatIso),
        };

        if (sessionRows.some((s) => s.endedAt === null)) {
          throw Object.assign(
            new Error('duplicate key value violates unique constraint "study_sessions_single_open_idx"'),
            { code: '23505', constraint: 'study_sessions_single_open_idx' }
          );
        }

        const newRow: StudySessionRow = {
          id: `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
          date: dateKey,
          subjectId,
          calendarBlockId: calendarBlockId ?? null,
          blockCode,
          startedAt: new Date(startedAtIso),
          endedAt: null,
          source: 'stopwatch',
          manualReason: null,
          notes,
          lastHeartbeatAt: new Date(newHeartbeatIso),
        };
        sessionRows.push(newRow);
        return { rows: [{ id: newRow.id }] };
      } catch (err) {
        sessionRows = snapshot;
        throw err;
      }
    },
  };

  return fakeDb as unknown as Database & {
    sessionRows: () => StudySessionRow[];
    reportRows: DailyReportRow[];
  };
}

describe('stopwatch integrity & post-report lock', () => {
  it('sums closed sessions plus live open elapsed seconds excluding lessons', () => {
    const now = new Date('2026-11-29T10:00:00Z');
    const total = computeTodayXpSeconds(
      [
        { startedAt: new Date('2026-11-29T06:00:00Z'), endedAt: new Date('2026-11-29T08:00:00Z') },
        { startedAt: new Date('2026-11-29T09:30:00Z'), endedAt: null },
      ],
      now
    );
    expect(total).toBe(2 * 3600 + 1800);
  });

  it('rejects edits after Nightly Report sent or on past dates (Review Focus #4)', () => {
    expect(() => assertDayMutable('2026-11-28', '2026-11-29', false)).toThrow(/locked/i);
    expect(() => assertDayMutable('2026-11-29', '2026-11-29', true)).toThrow(/locked/i);
    expect(() => assertDayMutable('2026-11-29', '2026-11-29', false)).not.toThrow();
  });

  it('requires non-empty manual reason and valid start/end bounds', () => {
    expect(() => validateManualAdjustment({ startMin: 300, endMin: 360, reason: '   ' })).toThrow();
    expect(() =>
      validateManualAdjustment({ startMin: 360, endMin: 300, reason: 'نسيت التشغيل' })
    ).toThrow();
    expect(() =>
      validateManualAdjustment({ startMin: -1, endMin: 60, reason: 'سبب' })
    ).toThrow(ValidationError);
    expect(() =>
      validateManualAdjustment({ startMin: 1400, endMin: 1441, reason: 'سبب' })
    ).toThrow(ValidationError);
    expect(
      validateManualAdjustment({ startMin: 300, endMin: 360, reason: '  نسيت تشغيل المؤقت  ' })
    ).toEqual({
      startMin: 300,
      endMin: 360,
      reason: 'نسيت تشغيل المؤقت',
    });
  });
});

describe('stopwatch cloud session lifecycle', () => {
  it('starts a session with computed blockCode, resolves subject metadata, and is idempotent on repeat start', async () => {
    const db = createInMemoryStopwatchDb();
    const fetchImpl = createAladhanFetchMock();
    // 08:30 Cairo (+02:00) = 06:30Z -> inside block_1 (wake 04:45 .. dhuhr-15 11:35)
    const startAt = new Date('2026-11-29T06:30:00Z');

    const first = await startStopwatch(
      { subjectId: SUBJECT_CHEM_ID, notes: '  عضوية  ' },
      startAt,
      { db, fetchImpl }
    );

    expect(first.dateKey).toBe('2026-11-29');
    expect(first.isLocked).toBe(false);
    expect(first.currentBlockCode).toBe('block_1');
    expect(first.isBlock4Protected).toBe(false);
    expect(first.activeSession).not.toBeNull();
    expect(first.activeSession!.blockCode).toBe('block_1');
    expect(first.activeSession!.subjectName).toBe('كيمياء');
    expect(first.activeSession!.subjectColor).toBe('#10b981');
    expect(first.activeSession!.notes).toBe('عضوية');
    expect(db.sessionRows()).toHaveLength(1);

    // Repeat start 10 minutes later is idempotent and does not open a second row
    const repeatAt = new Date('2026-11-29T06:40:00Z');
    const second = await startStopwatch(
      { subjectId: SUBJECT_PHYS_ID, notes: 'should not replace' },
      repeatAt,
      { db, fetchImpl }
    );

    expect(db.sessionRows()).toHaveLength(1);
    expect(second.activeSession!.id).toBe(first.activeSession!.id);
    expect(second.activeSession!.subjectId).toBe(SUBJECT_CHEM_ID);
    expect(second.todayXpSeconds).toBe(600);
  });

  it('handles Postgres 23505 unique open violation idempotently on concurrent start', async () => {
    const db = createInMemoryStopwatchDb({
      simulateUniqueOpenViolationOnInsert: true,
    });
    const fetchImpl = createAladhanFetchMock();
    const now = new Date('2026-11-29T10:00:00Z'); // 12:00 Cairo -> block_2

    const snap = await startStopwatch({ subjectId: SUBJECT_PHYS_ID }, now, { db, fetchImpl });

    expect(snap.activeSession).not.toBeNull();
    expect(snap.activeSession!.subjectId).toBe(SUBJECT_PHYS_ID);
    expect(snap.activeSession!.blockCode).toBe('block_2');
    expect(db.sessionRows()).toHaveLength(1);
  });

  it('closes an orphaned open session from an earlier logical day at next Fajr before starting today', async () => {
    const db = createInMemoryStopwatchDb({
      sessions: [
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          date: '2026-11-28',
          subjectId: SUBJECT_CHEM_ID,
          calendarBlockId: null,
          blockCode: 'block_3',
          // 20:00 Cairo (+02:00) on 2026-11-28 = 18:00Z
          startedAt: new Date('2026-11-28T18:00:00Z'),
          endedAt: null,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: new Date('2026-11-28T18:30:00Z'),
        },
      ],
    });
    const fetchImpl = createAladhanFetchMock();
    // 07:00 Cairo on 2026-11-29 = 05:00Z
    const now = new Date('2026-11-29T05:00:00Z');

    const snap = await startStopwatch({ subjectId: SUBJECT_PHYS_ID }, now, { db, fetchImpl });

    const rows = db.sessionRows();
    expect(rows).toHaveLength(2);
    const orphan = rows.find((r) => r.date === '2026-11-28')!;
    // Next Fajr 05:05 Cairo on 2026-11-29 (+02:00) = 2026-11-29T03:05:00Z
    expect(orphan.endedAt?.toISOString()).toBe('2026-11-29T03:05:00.000Z');
    expect(snap.activeSession?.date).toBe('2026-11-29');
    expect(snap.todayXpSeconds).toBe(0);
  });

  it('caps orphaned open session at daily_reports.sentAt when orphan date was already reported', async () => {
    const reportSentAt = new Date('2026-11-28T19:00:00Z'); // 21:00 Cairo on 2026-11-28
    const db = createInMemoryStopwatchDb({
      sessions: [
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          date: '2026-11-28',
          subjectId: SUBJECT_CHEM_ID,
          calendarBlockId: null,
          blockCode: 'block_3',
          startedAt: new Date('2026-11-28T15:00:00Z'), // 17:00 Cairo
          endedAt: null,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: new Date('2026-11-28T18:45:00Z'),
        },
      ],
      reports: [
        {
          id: 'rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr',
          date: '2026-11-28',
          sentAt: reportSentAt,
          payloadJson: {},
          telegramMessageId: 55,
          deliveryStatus: 'sent',
          deliveryAttempts: 1,
          lastDeliveryError: null,
          deliveredAt: reportSentAt,
          lastDeliveryAttemptAt: reportSentAt,
        },
      ],
    });
    const fetchImpl = createAladhanFetchMock();
    const now = new Date('2026-11-29T05:00:00Z'); // 07:00 Cairo on 2026-11-29

    const snap = await startStopwatch({ subjectId: SUBJECT_PHYS_ID }, now, { db, fetchImpl });

    const rows = db.sessionRows();
    expect(rows).toHaveLength(2);
    const orphan = rows.find((r) => r.date === '2026-11-28')!;
    expect(orphan.endedAt?.toISOString()).toBe(reportSentAt.toISOString());
    expect(snap.activeSession?.date).toBe('2026-11-29');
  });

  it('pauses active session, updates heartbeat, and detects Block 4 protection', async () => {
    const db = createInMemoryStopwatchDb();
    const fetchImpl = createAladhanFetchMock();
    // 19:00 Cairo (+02:00) = 17:00Z -> Block 4 (Isha 18:19 + 30 = 18:49 .. 21:00)
    const t0 = new Date('2026-11-29T17:00:00Z');
    const started = await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, t0, { db, fetchImpl });
    expect(started.currentBlockCode).toBe('block_4');
    expect(started.isBlock4Protected).toBe(true);

    const tHb = new Date('2026-11-29T17:10:00Z');
    const hbSnap = await heartbeatStopwatch(tHb, { db, fetchImpl });
    expect(hbSnap.activeSession!.lastHeartbeatAt).toBe(tHb.toISOString());

    const tPause = new Date('2026-11-29T17:25:00Z');
    const paused = await pauseStopwatch(tPause, { db, fetchImpl });
    expect(paused.activeSession).toBeNull();
    expect(paused.todayXpSeconds).toBe(25 * 60);
    expect(paused.sessions[0].endedAt).toBe(tPause.toISOString());

    // Heartbeat when paused is a safe no-op
    const hbAfterPause = await heartbeatStopwatch(new Date('2026-11-29T17:30:00Z'), {
      db,
      fetchImpl,
    });
    expect(hbAfterPause.activeSession).toBeNull();
    expect(hbAfterPause.todayXpSeconds).toBe(25 * 60);
  });

  it('laps atomically, switches subject/notes, and rejects lap when no session is running', async () => {
    const db = createInMemoryStopwatchDb();
    const fetchImpl = createAladhanFetchMock();

    await expect(
      lapStopwatch({ subjectId: SUBJECT_PHYS_ID }, new Date('2026-11-29T07:00:00Z'), {
        db,
        fetchImpl,
      })
    ).rejects.toThrow(ValidationError);

    const t0 = new Date('2026-11-29T06:00:00Z'); // 08:00 Cairo -> block_1
    await startStopwatch({ subjectId: SUBJECT_CHEM_ID, notes: 'باب 1' }, t0, { db, fetchImpl });

    const tLap = new Date('2026-11-29T07:30:00Z'); // 09:30 Cairo -> block_1
    const lapped = await lapStopwatch(
      { subjectId: SUBJECT_PHYS_ID, notes: 'ميكانيكا' },
      tLap,
      { db, fetchImpl }
    );

    expect(lapped.sessions).toHaveLength(2);
    expect(lapped.sessions[0].endedAt).toBe(tLap.toISOString());
    expect(lapped.sessions[0].subjectId).toBe(SUBJECT_CHEM_ID);
    expect(lapped.activeSession).not.toBeNull();
    expect(lapped.activeSession!.startedAt).toBe(tLap.toISOString());
    expect(lapped.activeSession!.subjectId).toBe(SUBJECT_PHYS_ID);
    expect(lapped.activeSession!.subjectName).toBe('فيزياء');
    expect(lapped.activeSession!.notes).toBe('ميكانيكا');
    expect(lapped.todayXpSeconds).toBe(90 * 60);
  });

  it('rolls back lap atomically if opening the new session fails', async () => {
    const db = createInMemoryStopwatchDb({
      failOnExecuteError: Object.assign(new Error('FK violation'), { code: '23503' }),
    });
    const fetchImpl = createAladhanFetchMock();

    const t0 = new Date('2026-11-29T06:00:00Z');
    await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, t0, { db, fetchImpl });

    await expect(
      lapStopwatch({ subjectId: SUBJECT_PHYS_ID }, new Date('2026-11-29T06:30:00Z'), {
        db,
        fetchImpl,
      })
    ).rejects.toThrow('FK violation');

    // Original open session remains untouched because atomic CTE rolled back
    const rows = db.sessionRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].endedAt).toBeNull();
  });

  it('does not insert a new session when concurrent pause closes the row before lap CTE runs', async () => {
    const tPause = new Date('2026-11-29T06:20:00Z');
    const db = createInMemoryStopwatchDb({
      beforeLapExecute: ({ sessionRows }) => {
        // Simulate concurrent pauseStopwatch closing the open session before lap CTE executes
        for (const row of sessionRows) {
          if (row.endedAt === null) {
            row.endedAt = tPause;
            row.lastHeartbeatAt = tPause;
          }
        }
      },
    });
    const fetchImpl = createAladhanFetchMock();

    await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, new Date('2026-11-29T06:00:00Z'), {
      db,
      fetchImpl,
    });

    await expect(
      lapStopwatch({ subjectId: SUBJECT_PHYS_ID }, new Date('2026-11-29T06:30:00Z'), {
        db,
        fetchImpl,
      })
    ).rejects.toThrow(ConflictError);

    // 0 rows closed => 0 rows inserted invariant: still only the 1 paused row
    const rows = db.sessionRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].endedAt?.toISOString()).toBe(tPause.toISOString());
  });

  it('maps Postgres 23505 on lap CTE to ConflictError cleanly', async () => {
    const db = createInMemoryStopwatchDb({
      failOnExecuteError: Object.assign(
        new Error('duplicate key value violates unique constraint "study_sessions_single_open_idx"'),
        { code: '23505', constraint: 'study_sessions_single_open_idx' }
      ),
    });
    const fetchImpl = createAladhanFetchMock();

    await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, new Date('2026-11-29T06:00:00Z'), {
      db,
      fetchImpl,
    });

    await expect(
      lapStopwatch({ subjectId: SUBJECT_PHYS_ID }, new Date('2026-11-29T06:30:00Z'), {
        db,
        fetchImpl,
      })
    ).rejects.toThrow(ConflictError);

    const rows = db.sessionRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].endedAt).toBeNull();
  });

  it('records manual adjustment in Cairo time and blocks edits once report is sent', async () => {
    const db = createInMemoryStopwatchDb();
    const fetchImpl = createAladhanFetchMock();
    const now = new Date('2026-11-29T18:00:00Z'); // 20:00 Cairo on 2026-11-29

    const snap = await addManualAdjustment(
      {
        dateKey: '2026-11-29',
        subjectId: SUBJECT_PHYS_ID,
        // 08:00..09:30 Cairo (480..570) -> block_1, 90 minutes = 5400s
        startMin: 480,
        endMin: 570,
        reason: '  نسيت تشغيل المؤقت صباحًا  ',
      },
      { db, fetchImpl, now }
    );

    expect(snap.sessions).toHaveLength(1);
    expect(snap.sessions[0].source).toBe('manual');
    expect(snap.sessions[0].manualReason).toBe('نسيت تشغيل المؤقت صباحًا');
    expect(snap.sessions[0].blockCode).toBe('block_1');
    expect(snap.sessions[0].startedAt).toBe('2026-11-29T06:00:00.000Z');
    expect(snap.sessions[0].endedAt).toBe('2026-11-29T07:30:00.000Z');
    expect(snap.todayXpSeconds).toBe(5400);

    // Past date is locked
    await expect(
      addManualAdjustment(
        {
          dateKey: '2026-11-28',
          startMin: 480,
          endMin: 540,
          reason: 'متأخر',
        },
        { db, fetchImpl, now }
      )
    ).rejects.toThrow(DayLockedError);

    // Nightly report locks today
    db.reportRows.push({
      id: 'rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrrr',
      date: '2026-11-29',
      sentAt: now,
      payloadJson: {},
      telegramMessageId: 101,
      deliveryStatus: 'sent',
      deliveryAttempts: 1,
      lastDeliveryError: null,
      deliveredAt: now,
      lastDeliveryAttemptAt: now,
    });

    const lockedSnap = await getStopwatchSnapshot('2026-11-29', { db, fetchImpl, now });
    expect(lockedSnap.isLocked).toBe(true);

    await expect(startStopwatch({}, now, { db, fetchImpl })).rejects.toThrow(DayLockedError);
    await expect(
      addManualAdjustment(
        { dateKey: '2026-11-29', startMin: 600, endMin: 630, reason: 'بعد التقرير' },
        { db, fetchImpl, now }
      )
    ).rejects.toThrow(DayLockedError);
  });

  it('auto-pauses running session cleanly in lockAndCloseAtReportTime', async () => {
    const db = createInMemoryStopwatchDb();
    const fetchImpl = createAladhanFetchMock();

    const tStart = new Date('2026-11-29T15:00:00Z'); // 17:00 Cairo -> block_3
    await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, tStart, { db, fetchImpl });

    const tReport = new Date('2026-11-29T19:00:00Z'); // 21:00 Cairo (4 hours later)
    const firstClose = await lockAndCloseAtReportTime('2026-11-29', tReport, { db, fetchImpl });
    expect(firstClose.autoPaused).toBe(true);
    expect(firstClose.snapshot.activeSession).toBeNull();
    expect(firstClose.snapshot.todayXpSeconds).toBe(4 * 3600);
    expect(firstClose.snapshot.sessions[0].endedAt).toBe(tReport.toISOString());

    // Subsequent call sees no active session
    const secondClose = await lockAndCloseAtReportTime('2026-11-29', tReport, { db, fetchImpl });
    expect(secondClose.autoPaused).toBe(false);
    expect(secondClose.snapshot.todayXpSeconds).toBe(4 * 3600);
  });

  it('rejects future-hour manual adjustments on today with ValidationError while allowing adjustments up to now', async () => {
    const db = createInMemoryStopwatchDb();
    const fetchImpl = createAladhanFetchMock();
    // 08:30 Cairo on 2026-11-29 (Cairo is UTC+2 -> 06:30Z)
    const now = new Date('2026-11-29T06:30:00Z');

    // Future window later today (20:00..21:00 Cairo = 1200..1260) must be rejected
    await expect(
      addManualAdjustment(
        {
          dateKey: '2026-11-29',
          subjectId: SUBJECT_CHEM_ID,
          startMin: 1200,
          endMin: 1260,
          reason: 'جلسة مستقبلية غير مسموحة',
        },
        { db, fetchImpl, now }
      )
    ).rejects.toThrow(ValidationError);

    // Even ending 1 minute after `now` (08:00..08:31 Cairo = 480..511) must be rejected
    await expect(
      addManualAdjustment(
        {
          dateKey: '2026-11-29',
          startMin: 480,
          endMin: 511,
          reason: 'دقيقة في المستقبل',
        },
        { db, fetchImpl, now }
      )
    ).rejects.toThrow('Cannot log manual study time in the future');

    expect(db.sessionRows()).toHaveLength(0);

    // Window ending exactly at `now` (07:30..08:30 Cairo = 450..510) succeeds
    const validSnap = await addManualAdjustment(
      {
        dateKey: '2026-11-29',
        subjectId: SUBJECT_CHEM_ID,
        startMin: 450,
        endMin: 510,
        reason: 'مذاكرة صباحية سابقة',
      },
      { db, fetchImpl, now }
    );
    expect(validSnap.todayXpSeconds).toBe(3600);
    expect(db.sessionRows()).toHaveLength(1);
  });

  it('retains archived subject in selectable stopwatch subjects while its session is active', () => {
    const allSubjects = [
      { id: SUBJECT_CHEM_ID, key: 'chemistry', name: 'كيمياء', color: '#10b981', sortOrder: 1, isArchived: false },
      { id: SUBJECT_PHYS_ID, key: 'physics', name: 'فيزياء', color: '#3b82f6', sortOrder: 2, isArchived: true },
    ];

    expect(getSelectableStopwatchSubjects(allSubjects, null).map((s) => s.id)).toEqual([
      SUBJECT_CHEM_ID,
    ]);

    const retained = getSelectableStopwatchSubjects(allSubjects, {
      id: 'sess-active',
      date: '2026-11-29',
      subjectId: SUBJECT_PHYS_ID,
      subjectName: 'فيزياء',
      subjectColor: '#3b82f6',
      blockCode: 'block_1',
      startedAt: '2026-11-29T06:00:00.000Z',
      endedAt: null,
      durationSeconds: 120,
      source: 'stopwatch',
      manualReason: null,
      notes: null,
      lastHeartbeatAt: '2026-11-29T06:00:00.000Z',
      isActive: true,
    });
    expect(retained.map((s) => s.id)).toEqual([SUBJECT_CHEM_ID, SUBJECT_PHYS_ID]);
    expect(retained.find((s) => s.id === SUBJECT_PHYS_ID)?.isArchived).toBe(true);
  });

  it('links sessions to explicit or matching study_plan blocks, rejects bad calendarBlockId, and preserves/switches on lap', async () => {
    const chemBlockId = '33333333-3333-4333-8333-333333333333';
    const lessonBlockId = '44444444-4444-4444-8444-444444444444';
    const physBlockId = '55555555-5555-4555-8555-555555555555';

    const db = createInMemoryStopwatchDb({
      calendarBlockRows: [
        {
          id: chemBlockId,
          date: '2026-11-29',
          recurrenceDays: null,
          title: 'كيمياء صباحاً',
          kind: 'study_plan',
          subjectId: SUBJECT_CHEM_ID,
          startMin: 540, // 09:00
          endMin: 660,   // 11:00
          endDayOffset: 0,
          blockingMode: 'auto',
          suppressesMonitoring: false,
          notes: null,
          createdAt: new Date('2026-11-29T00:00:00Z'),
          updatedAt: new Date('2026-11-29T00:00:00Z'),
          deletedAt: null,
        },
        {
          id: physBlockId,
          date: '2026-11-29',
          recurrenceDays: null,
          title: 'فيزياء مسائية',
          kind: 'study_plan',
          subjectId: SUBJECT_PHYS_ID,
          startMin: 600, // 10:00
          endMin: 720,   // 12:00
          endDayOffset: 0,
          blockingMode: 'auto',
          suppressesMonitoring: false,
          notes: null,
          createdAt: new Date('2026-11-29T00:00:00Z'),
          updatedAt: new Date('2026-11-29T00:00:00Z'),
          deletedAt: null,
        },
        {
          id: lessonBlockId,
          date: '2026-11-29',
          recurrenceDays: null,
          title: 'درس خاص',
          kind: 'lesson',
          subjectId: SUBJECT_PHYS_ID,
          startMin: 540,
          endMin: 600,
          endDayOffset: 0,
          blockingMode: 'auto',
          suppressesMonitoring: true,
          notes: null,
          createdAt: new Date('2026-11-29T00:00:00Z'),
          updatedAt: new Date('2026-11-29T00:00:00Z'),
          deletedAt: null,
        },
      ],
    });
    const fetchImpl = createAladhanFetchMock();
    const t0 = new Date('2026-11-29T07:30:00Z'); // 09:30 Cairo (570 min)

    // Invalid UUID or nonexistent ID or lesson block rejected cleanly with ValidationError (400)
    await expect(
      startStopwatch({ calendarBlockId: 'not-a-uuid' }, t0, { db, fetchImpl })
    ).rejects.toThrow(ValidationError);

    await expect(
      startStopwatch(
        { calendarBlockId: '99999999-9999-4999-8999-999999999999' },
        t0,
        { db, fetchImpl }
      )
    ).rejects.toThrow('Referenced calendarBlockId does not exist');

    await expect(
      startStopwatch({ calendarBlockId: lessonBlockId }, t0, { db, fetchImpl })
    ).rejects.toThrow(ValidationError);

    // Auto-match enclosing chemBlockId at 09:30 Cairo when subject matches Chemistry
    const started = await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, t0, { db, fetchImpl });
    expect(started.activeSession?.calendarBlockId).toBe(chemBlockId);

    // Lap without switching subject keeps chemBlockId
    const tLap1 = new Date('2026-11-29T08:15:00Z'); // 10:15 Cairo (615 min)
    const lapSame = await lapStopwatch({ notes: 'استكمال' }, tLap1, { db, fetchImpl });
    expect(lapSame.activeSession?.calendarBlockId).toBe(chemBlockId);

    // Lap switching subject to Physics re-resolves to physBlockId automatically!
    const tLap2 = new Date('2026-11-29T08:30:00Z'); // 10:30 Cairo (630 min)
    const lapSwitch = await lapStopwatch({ subjectId: SUBJECT_PHYS_ID }, tLap2, { db, fetchImpl });
    expect(lapSwitch.activeSession?.calendarBlockId).toBe(physBlockId);
  });

  it('rejects explicit calendarBlockId that belongs to a different date or inactive recurrence weekday', async () => {
    const yesterdayBlockId = '66666666-6666-4666-8666-666666666666';
    const mondayOnlyBlockId = '77777777-7777-4777-8777-777777777777';

    const db = createInMemoryStopwatchDb({
      calendarBlockRows: [
        {
          id: yesterdayBlockId,
          date: '2026-11-28', // Saturday, not Sunday 2026-11-29
          recurrenceDays: null,
          title: 'بلوك الأمس',
          kind: 'study_plan',
          subjectId: SUBJECT_CHEM_ID,
          startMin: 540,
          endMin: 600,
          endDayOffset: 0,
          blockingMode: 'auto',
          suppressesMonitoring: false,
          notes: null,
          createdAt: new Date('2026-11-28T00:00:00Z'),
          updatedAt: new Date('2026-11-28T00:00:00Z'),
          deletedAt: null,
        },
        {
          id: mondayOnlyBlockId,
          date: null,
          recurrenceDays: [1], // Monday only; 2026-11-29 is Sunday (0)
          title: 'مذاكرة الاثنين فقط',
          kind: 'study_plan',
          subjectId: SUBJECT_CHEM_ID,
          startMin: 540,
          endMin: 600,
          endDayOffset: 0,
          blockingMode: 'auto',
          suppressesMonitoring: false,
          notes: null,
          createdAt: new Date('2026-11-28T00:00:00Z'),
          updatedAt: new Date('2026-11-28T00:00:00Z'),
          deletedAt: null,
        },
      ],
    });
    const fetchImpl = createAladhanFetchMock();
    const sundayMorning = new Date('2026-11-29T07:30:00Z');

    await expect(
      startStopwatch({ calendarBlockId: yesterdayBlockId }, sundayMorning, { db, fetchImpl })
    ).rejects.toThrow(ValidationError);

    await expect(
      startStopwatch({ calendarBlockId: mondayOnlyBlockId }, sundayMorning, { db, fetchImpl })
    ).rejects.toThrow(ValidationError);

    // Even when already running on Sunday, passing yesterday's blockId is rejected rather than silently accepted
    await startStopwatch({ subjectId: SUBJECT_CHEM_ID }, sundayMorning, { db, fetchImpl });
    await expect(
      startStopwatch({ calendarBlockId: yesterdayBlockId }, new Date('2026-11-29T07:35:00Z'), {
        db,
        fetchImpl,
      })
    ).rejects.toThrow(ValidationError);
  });
});
