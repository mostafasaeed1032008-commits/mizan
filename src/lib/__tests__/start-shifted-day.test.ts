import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appSettings, dailyReports, type Database } from '@/db';

const mockEnsurePrayerDay = vi.fn();

vi.mock('@/db/seed', () => ({
  ensureSeeded: vi.fn(async () => {}),
}));

vi.mock('../prayer-day-service', () => ({
  ensurePrayerDay: (...args: unknown[]) => mockEnsurePrayerDay(...args),
}));

import {
  ShiftedDayError,
  ShiftedDayLockedError,
  ShiftedDayPendingError,
  startShiftedDayNow,
} from '../day-window';

interface FakeSettings {
  shiftedDayDate: string | null;
  shiftedDayStartedAt: Date | null;
  shiftedDayEndsAt: Date | null;
}

function extractStrings(clause: unknown): string[] {
  const out: string[] = [];
  const visited = new Set<unknown>();
  const stack: unknown[] = [clause];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (!curr || typeof curr !== 'object' || visited.has(curr)) continue;
    visited.add(curr);
    if ('value' in curr) {
      const value = (curr as { value?: unknown }).value;
      if (typeof value === 'string') out.push(value);
      if (Array.isArray(value)) {
        for (const item of value) if (typeof item === 'string') out.push(item);
      }
    }
    if ('queryChunks' in curr && Array.isArray((curr as { queryChunks?: unknown }).queryChunks)) {
      stack.push(...((curr as { queryChunks: unknown[] }).queryChunks));
    }
  }
  return out;
}

function createFakeDb(initialShifted: FakeSettings, reportDates: string[] = []) {
  const reports = new Set(reportDates);
  let settings: FakeSettings = { ...initialShifted };
  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: (clause: unknown) => ({
          limit: async (n: number) => {
            if (table === appSettings) return [{ id: 1, ...settings }].slice(0, n);
            if (table === dailyReports) {
              const date = extractStrings(clause).find((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
              return date && reports.has(date) ? [{ id: 'report-1', date }] : [];
            }
            return [];
          },
        }),
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Partial<FakeSettings>) => ({
        where: async () => {
          if (table === appSettings) {
            settings = { ...settings, ...patch };
          }
          return [];
        },
      }),
    }),
  };
  return {
    db: db as unknown as Database,
    getSettings: () => settings,
    addReport: (date: string) => reports.add(date),
  };
}

const WINDOW = {
  dateKey: '2026-12-31',
  // 22:00 Cairo Dec 31 (+02:00)
  startedAt: new Date('2026-12-31T20:00:00Z'),
  // 05:20 Cairo Jan 1 (+02:00)
  endsAt: new Date('2027-01-01T03:20:00Z'),
};

function fakeSettingsFromWindow(): FakeSettings {
  return {
    shiftedDayDate: WINDOW.dateKey,
    shiftedDayStartedAt: WINDOW.startedAt,
    shiftedDayEndsAt: WINDOW.endsAt,
  };
}

describe('startShiftedDayNow (after-midnight & orphan states)', () => {
  beforeEach(() => {
    mockEnsurePrayerDay.mockReset();
    mockEnsurePrayerDay.mockImplementation(async (dateKey: string) => ({
      date: dateKey,
      prayers: { fajr: dateKey === '2027-01-02' ? 321 : 320 },
      blocks: [],
      prayerBuffers: [],
      wakeMin: 300,
      sleepMin: 1300,
    }));
  });

  it('keeps an active shifted window across midnight without starting a new day', async () => {
    const fake = createFakeDb(fakeSettingsFromWindow());
    const afterMidnight = new Date('2026-12-31T23:30:00Z'); // 01:30 Cairo Jan 1

    const result = await startShiftedDayNow(afterMidnight, { db: fake.db });

    expect(result.alreadyActive).toBe(true);
    expect(result.window.dateKey).toBe('2026-12-31');
    expect(result.window.endsAt).toEqual(WINDOW.endsAt);
    expect(fake.getSettings().shiftedDayDate).toBe('2026-12-31');
  });

  it('rejects with 409 while the ended window is still pending on its following Cairo day', async () => {
    const fake = createFakeDb(fakeSettingsFromWindow());
    const afterFajr = new Date('2027-01-01T04:00:00Z'); // 06:00 Cairo Jan 1

    await expect(startShiftedDayNow(afterFajr, { db: fake.db })).rejects.toBeInstanceOf(
      ShiftedDayPendingError
    );
  });

  it('settles an already-reported shifted day and starts the next shift after Fajr', async () => {
    const fake = createFakeDb(fakeSettingsFromWindow(), ['2026-12-31']);
    const afterFajr = new Date('2027-01-01T04:00:00Z'); // 06:00 Cairo Jan 1

    const result = await startShiftedDayNow(afterFajr, { db: fake.db });

    expect(result.alreadyActive).toBe(false);
    expect(result.window.dateKey).toBe('2027-01-01');
    // Next day Fajr mock 05:21 Cairo = 03:21Z
    expect(result.window.endsAt.toISOString()).toBe('2027-01-02T03:21:00.000Z');
    expect(fake.getSettings().shiftedDayDate).toBe('2027-01-01');
  });

  it('does not trap «ابدأ من الآن» with 409 for a stale orphan shifted window (C-08)', async () => {
    const fake = createFakeDb(fakeSettingsFromWindow());
    // Two days later: no report for 2026-12-31 and the pending day has passed.
    const staleMoment = new Date('2027-01-02T08:00:00Z'); // 10:00 Cairo Jan 2

    const result = await startShiftedDayNow(staleMoment, { db: fake.db });

    expect(result.alreadyActive).toBe(false);
    expect(result.window.dateKey).toBe('2027-01-02');
    // Next day (2027-01-03) Fajr 05:20 Cairo = 03:20Z (mock returns 320)
    expect(result.window.endsAt.toISOString()).toBe('2027-01-03T03:20:00.000Z');
    expect(fake.getSettings().shiftedDayDate).toBe('2027-01-02');
  });

  it('refuses to start before Fajr and when today is already locked by its report', async () => {
    const noShift: FakeSettings = {
      shiftedDayDate: null,
      shiftedDayStartedAt: null,
      shiftedDayEndsAt: null,
    };
    const preFajrDb = createFakeDb(noShift);
    // 04:00 Cairo Jan 1, Fajr 05:20
    await expect(
      startShiftedDayNow(new Date('2027-01-01T02:00:00Z'), { db: preFajrDb.db })
    ).rejects.toMatchObject({ name: 'ShiftedDayError' });
    await expect(
      startShiftedDayNow(new Date('2027-01-01T02:00:00Z'), { db: preFajrDb.db })
    ).rejects.toThrow(ShiftedDayError);

    const reportedDb = createFakeDb(noShift, ['2026-12-31']);
    // 08:00 Cairo Dec 31
    await expect(
      startShiftedDayNow(new Date('2026-12-31T06:00:00Z'), { db: reportedDb.db })
    ).rejects.toThrow(ShiftedDayLockedError);
  });
});
