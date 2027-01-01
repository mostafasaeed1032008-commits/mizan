import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRAYER_OFFSETS,
  appSettings,
  sleepLogs,
  workoutSessions,
  xpLedger,
  xpState,
  type Database,
} from '@/db';
import {
  HealthValidationError,
  createWorkoutSession,
  deleteWorkoutSession,
  getSleepAndWorkoutsForRange,
  upsertSleepLog,
} from '../health-service';

function createFakeHealthDb() {
  const sleepRows = new Map<string, typeof sleepLogs.$inferSelect>();
  const workoutRows: Array<typeof workoutSessions.$inferSelect> = [];
  const ledger: Array<typeof xpLedger.$inferSelect> = [];
  let stateRow: typeof xpState.$inferSelect = {
    id: 1,
    totalXp: 0,
    level: 1,
    currentLevelXp: 0,
    nextLevelXp: 100,
    currentStreakDays: 0,
    bestStreakDays: 0,
    lastActiveDate: null,
    updatedAt: new Date(),
  };
  const settingsRow = {
    id: 1,
    cityName: 'المحمودية',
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
    whatsappFriendsJson: [],
  };
  let seq = 0;

  const extractStrings = (clause: unknown): string[] => {
    const out: string[] = [];
    const stack: unknown[] = [clause];
    const seen = new Set<unknown>();
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || typeof curr !== 'object' || seen.has(curr)) continue;
      seen.add(curr);
      if ('value' in curr && typeof curr.value === 'string') out.push(curr.value);
      if ('queryChunks' in curr && Array.isArray(curr.queryChunks)) stack.push(...curr.queryChunks);
    }
    return out;
  };

  const makeSelect = (table: unknown) => {
    let params: string[] = [];
    const getRows = () => {
      if (table === appSettings) return [settingsRow];
      if (table === xpState) return [stateRow];
      if (table === xpLedger) return [...ledger];
      if (table === sleepLogs) {
        const dates = params.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)).sort();
        if (dates.length === 2) {
          return [...sleepRows.values()].filter((r) => r.date >= dates[0] && r.date <= dates[1]);
        }
        return [...sleepRows.values()];
      }
      if (table === workoutSessions) {
        const dates = params.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)).sort();
        if (dates.length === 2) {
          return workoutRows.filter((r) => r.date >= dates[0] && r.date <= dates[1]);
        }
        return [...workoutRows];
      }
      return [];
    };
    const chain = {
      where: (c: unknown) => {
        params = extractStrings(c);
        return chain;
      },
      orderBy: () => chain,
      limit: async (n: number) => getRows().slice(0, n),
      then: (res: (v: unknown[]) => unknown) => Promise.resolve(getRows()).then(res),
    };
    return chain;
  };

  const db = {
    select: () => ({ from: (t: unknown) => makeSelect(t) }),
    insert: (table: unknown) => ({
      values: (val: Record<string, unknown>) => {
        if (table === sleepLogs) {
          const row = {
            id: `11111111-1111-4111-8111-${String(++seq).padStart(12, '0')}`,
            date: String(val.date),
            bedtimeAt: val.bedtimeAt as Date,
            wakeAt: val.wakeAt as Date,
            durationMin: Number(val.durationMin),
            qualityRating: Number(val.qualityRating),
            notes: (val.notes as string | null) ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          return {
            onConflictDoUpdate: ({ set }: { set: Record<string, unknown> }) => {
              const existing = sleepRows.get(row.date);
              const next = existing ? { ...existing, ...set } : row;
              sleepRows.set(row.date, next as typeof row);
              return { returning: async () => [next] };
            },
          };
        }
        if (table === workoutSessions) {
          const row = {
            id: `22222222-2222-4222-8222-${String(++seq).padStart(12, '0')}`,
            date: String(val.date),
            workoutType: val.workoutType as typeof workoutSessions.$inferSelect.workoutType,
            title: String(val.title),
            durationMin: Number(val.durationMin),
            intensity: val.intensity as typeof workoutSessions.$inferSelect.intensity,
            calendarBlockId: (val.calendarBlockId as string | null) ?? null,
            notes: (val.notes as string | null) ?? null,
            createdAt: new Date(),
          };
          workoutRows.push(row);
          return { returning: async () => [row] };
        }
        if (table === xpState) {
          return {
            onConflictDoNothing: async () => [],
          };
        }
        if (table === xpLedger) {
          return {
            onConflictDoNothing: () => {
              const exists = ledger.some((r) => r.idempotencyKey === val.idempotencyKey);
              if (exists) return { returning: async () => [] };
              const row = {
                id: `33333333-3333-4333-8333-${String(++seq).padStart(12, '0')}`,
                idempotencyKey: String(val.idempotencyKey),
                date: String(val.date),
                sourceType: val.sourceType as typeof xpLedger.$inferSelect.sourceType,
                sourceId: (val.sourceId as string | null) ?? null,
                deltaXp: Number(val.deltaXp),
                reasonAr: String(val.reasonAr),
                createdAt: new Date(),
              };
              ledger.push(row);
              return { returning: async () => [row] };
            },
          };
        }
        return {
          onConflictDoNothing: async () => [],
          returning: async () => [],
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          if (table === xpState) {
            const nextPatch = { ...patch };
            const totalExpr = patch.totalXp as { queryChunks?: unknown[] } | number | undefined;
            if (totalExpr && typeof totalExpr === 'object' && Array.isArray(totalExpr.queryChunks)) {
              const numericChunk = totalExpr.queryChunks.find((c) => typeof c === 'number');
              const delta = typeof numericChunk === 'number' ? numericChunk : 0;
              nextPatch.totalXp = Math.max(0, stateRow.totalXp + delta);
            }
            stateRow = { ...stateRow, ...nextPatch } as typeof xpState.$inferSelect;
          }
          return { returning: async () => [stateRow] };
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: (clause: unknown) => {
        const ids = extractStrings(clause);
        return {
          returning: async () => {
            if (table !== workoutSessions) return [];
            const idx = workoutRows.findIndex((r) => r.id === ids[0]);
            if (idx === -1) return [];
            return workoutRows.splice(idx, 1);
          },
        };
      },
    }),
    _getXpTotal: () => stateRow.totalXp,
  } as unknown as Database & { _getXpTotal: () => number };

  return db;
}

describe('health-service (sleep & workouts)', () => {
  it('validates sleep logs, computes duration, and awards +20 XP once on hitting target', async () => {
    const db = createFakeHealthDb();

    await expect(
      upsertSleepLog(
        {
          dateKey: '2026-12-06',
          bedtimeIso: '2026-12-06T06:00:00.000Z',
          wakeIso: '2026-12-06T05:00:00.000Z',
          qualityRating: 4,
        },
        db
      )
    ).rejects.toBeInstanceOf(HealthValidationError);

    // 7h 30m = 450 min -> meets sleepTargetMin (450)
    const saved = await upsertSleepLog(
      {
        dateKey: '2026-12-06',
        bedtimeIso: '2026-12-05T21:30:00.000Z',
        wakeIso: '2026-12-06T05:00:00.000Z',
        qualityRating: 5,
        notes: 'نوم عميق',
      },
      db
    );
    expect(saved.durationMin).toBe(450);
    expect(saved.qualityRating).toBe(5);
    expect(db._getXpTotal()).toBe(20);

    // Updating sleep log on same day does not double-award sleep XP
    await upsertSleepLog(
      {
        dateKey: '2026-12-06',
        bedtimeIso: '2026-12-05T21:15:00.000Z',
        wakeIso: '2026-12-06T05:00:00.000Z',
        qualityRating: 4,
      },
      db
    );
    expect(db._getXpTotal()).toBe(20);
  });

  it('creates/deletes workout sessions and awards tiered XP (+20 / +35 / +50)', async () => {
    const db = createFakeHealthDb();

    await expect(
      createWorkoutSession(
        { dateKey: '2026-12-06', workoutType: 'boxing', title: '', durationMin: 30, intensity: 'high' },
        db
      )
    ).rejects.toBeInstanceOf(HealthValidationError);

    const boxing = await createWorkoutSession(
      {
        dateKey: '2026-12-06',
        workoutType: 'boxing',
        title: 'تدريب ملاكمة ولياقة',
        durationMin: 45,
        intensity: 'high',
      },
      db
    );
    expect(boxing.durationMin).toBe(45);
    expect(db._getXpTotal()).toBe(35);

    const range = await getSleepAndWorkoutsForRange('2026-12-06', '2026-12-06', db);
    expect(range.workouts).toHaveLength(1);

    expect(await deleteWorkoutSession(boxing.id, db)).toBe(true);
    expect(await deleteWorkoutSession(boxing.id, db)).toBe(false);
  });
});
