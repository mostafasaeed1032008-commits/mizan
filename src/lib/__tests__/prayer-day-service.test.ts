import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRAYER_OFFSETS, appSettings, prayerDays, type Database } from '@/db';
import { ensurePrayerDay } from '../prayer-day-service';

type PrayerDayRow = typeof prayerDays.$inferSelect;

function createInMemoryPrayerDayDb(initialRows: PrayerDayRow[] = []) {
  const rows = new Map(initialRows.map((r) => [r.date, r]));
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

  let lastTable: unknown = null;
  let lastWhereDate: string | null = null;

  const extractDateParam = (whereClause: unknown): string | null => {
    const visited = new Set<unknown>();
    const stack: unknown[] = [whereClause];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || typeof curr !== 'object' || visited.has(curr)) continue;
      visited.add(curr);
      if ('value' in curr && typeof curr.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(curr.value)) {
        return curr.value;
      }
      if ('queryChunks' in curr && Array.isArray(curr.queryChunks)) {
        stack.push(...curr.queryChunks);
      }
    }
    return null;
  };

  const fakeDb = {
    settingsRow,
    rows,
    select: () => ({
      from: (table: unknown) => {
        lastTable = table;
        return {
          where: (clause: unknown) => {
            lastWhereDate = extractDateParam(clause);
            return {
              limit: async () => {
                if (lastTable === appSettings) {
                  return [settingsRow];
                }
                if (lastTable === prayerDays && lastWhereDate) {
                  const found = rows.get(lastWhereDate);
                  return found ? [found] : [];
                }
                return [];
              },
            };
          },
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: unknown) => ({
        onConflictDoNothing: async () => {
          if (table === prayerDays && vals && typeof vals === 'object' && 'date' in vals) {
            const v = vals as PrayerDayRow;
            if (!rows.has(v.date)) {
              rows.set(v.date, {
                ...v,
                isExcused: v.isExcused ?? false,
                excuseReason: v.excuseReason ?? null,
                excusedAt: v.excusedAt ?? null,
              });
            }
          }
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Partial<PrayerDayRow>) => ({
        where: async (clause: unknown) => {
          const targetDate = extractDateParam(clause);
          if (table === prayerDays && targetDate) {
            const existing = rows.get(targetDate);
            if (existing) {
              rows.set(targetDate, { ...existing, ...patch });
            }
          }
        },
      }),
    }),
  };

  return fakeDb as unknown as Database & {
    settingsRow: typeof settingsRow;
    rows: Map<string, PrayerDayRow>;
  };
}

describe('ensurePrayerDay DB cache service', () => {
  it('computes and caches schedule in prayer_days and reuses cache on subsequent calls', async () => {
    const db = createInMemoryPrayerDayDb();
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          timings: {
            Fajr: '05:05 (EET)',
            Sunrise: '06:30',
            Dhuhr: '11:50',
            Asr: '14:40',
            Maghrib: '16:58',
            Isha: '18:19',
          },
        },
      }),
    })) as unknown as typeof fetch;

    const first = await ensurePrayerDay('2026-11-29', { db, fetchImpl: fetchSpy });
    expect(fetchSpy).toHaveBeenCalledTimes(2); // today + tomorrow Fajr
    expect(first.date).toBe('2026-11-29');
    expect(first.wakeMin).toBe(285);
    expect(first.sleepMin).toBe(1275);
    expect(first.isExcused).toBe(false);
    expect(first.excuseReason).toBeNull();
    expect(db.rows.has('2026-11-29')).toBe(true);

    const second = await ensurePrayerDay('2026-11-29', { db, fetchImpl: fetchSpy });
    expect(fetchSpy).toHaveBeenCalledTimes(2); // served from cache
    expect(second.blocks).toEqual(first.blocks);
  });

  it('invalidates stale blocks when settings change while preserving excuse state', async () => {
    const db = createInMemoryPrayerDayDb();
    const fetchSpy = vi.fn(async () => ({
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

    await ensurePrayerDay('2026-11-29', { db, fetchImpl: fetchSpy });
    const row = db.rows.get('2026-11-29')!;
    row.isExcused = true;
    row.excuseReason = 'ظرف عائلي';
    row.excusedAt = new Date('2026-11-29T08:00:00Z');

    // Update wakeOffsetMin setting
    db.settingsRow.wakeOffsetMin = 15;

    const refreshed = await ensurePrayerDay('2026-11-29', { db, fetchImpl: fetchSpy });
    expect(refreshed.wakeMin).toBe(290); // 305 - 15
    expect(refreshed.isExcused).toBe(true);
    expect(refreshed.excuseReason).toBe('ظرف عائلي');
    expect(refreshed.excusedAt).toBe('2026-11-29T08:00:00.000Z');
  });
});
