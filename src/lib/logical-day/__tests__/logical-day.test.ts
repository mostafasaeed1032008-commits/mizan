import { describe, expect, it, vi } from 'vitest';
import { dailyReports, type Database } from '@/db';
import {
  deriveTomorrowFajrMin,
  getFajrDateKey,
  getLogicalDayEnd,
  getLogicalDayEndFromPrayerDay,
  getLogicalMinutes,
  resolveLogicalDay,
  resolveLogicalDayEndForDate,
  resolveLogicalDayState,
  type ResolveLogicalDayOptions,
  type ShiftedDayWindow,
} from '../index';
import { computeFiveBlocks } from '../../schedule';
import type { PrayerDayResult } from '../../prayer-day-service';

const PRAYERS = {
  fajr: 322, // 05:22 Cairo
  sunrise: 385,
  dhuhr: 715,
  asr: 890,
  maghrib: 990,
  isha: 1030,
};

function buildPrayerDay(date = '2026-12-10', fajr = PRAYERS.fajr): PrayerDayResult {
  const prayers = { ...PRAYERS, fajr };
  const schedule = computeFiveBlocks(prayers, 322, {
    wakeOffsetMin: 20,
    sleepTargetMin: 450,
  });
  return {
    date,
    prayers,
    ...schedule,
    isExcused: false,
    excuseReason: null,
    excusedAt: null,
  };
}

function makeShiftedWindows(): ShiftedDayWindow {
  return {
    dateKey: '2026-12-09',
    // 15:00 Cairo (+02:00 in December)
    startedAt: new Date('2026-12-09T13:00:00.000Z'),
    // Next-day Fajr 05:22 Cairo
    endsAt: new Date('2026-12-10T03:22:00.000Z'),
  };
}

function makeSettings(shifted: ShiftedDayWindow | null) {
  return {
    shiftedDayDate: shifted?.dateKey ?? null,
    shiftedDayStartedAt: shifted?.startedAt ?? null,
    shiftedDayEndsAt: shifted?.endsAt ?? null,
  } as unknown as NonNullable<ResolveLogicalDayOptions['prefetchedSettings']>;
}

function fakeDailyReportDb(hasReport: boolean): Database {
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: async () =>
            table === dailyReports && hasReport ? [{ id: 'report-1' }] : [],
        }),
      }),
    }),
  } as unknown as Database;
}

describe('logical-day (Fajr-to-Fajr Africa/Cairo)', () => {
  const fajrMin = 310; // 05:10 Cairo
  const leapYearSettings = makeSettings(null);

  it('keeps 00:30 and 04:51 Cairo on the previous logical day', () => {
    // 2026-12-30 00:30 Cairo (+02:00) = 2026-12-29T22:30Z
    expect(getFajrDateKey(new Date('2026-12-29T22:30:00.000Z'), fajrMin)).toBe('2026-12-29');
    // 2026-12-30 04:51 Cairo = 2026-12-30T02:51Z
    expect(getFajrDateKey(new Date('2026-12-30T02:51:00.000Z'), fajrMin)).toBe('2026-12-29');
  });

  it('flips to the current day exactly at Fajr and stays through 23:50', () => {
    // 2026-12-30 05:10 Cairo = 2026-12-30T03:10Z
    expect(getFajrDateKey(new Date('2026-12-30T03:10:00.000Z'), fajrMin)).toBe('2026-12-30');
    // 2026-12-30 23:50 Cairo = 2026-12-30T21:50Z
    expect(getFajrDateKey(new Date('2026-12-30T21:50:00.000Z'), fajrMin)).toBe('2026-12-30');
  });

  it('handles summer DST (+03:00) and rolls back across month/year/leap boundaries', () => {
    // 2026-07-15 03:59 Cairo (+03:00) = 2026-07-15T00:59Z, Fajr 04:00 (240)
    expect(getFajrDateKey(new Date('2026-07-15T00:59:00.000Z'), 240)).toBe('2026-07-14');
    expect(getFajrDateKey(new Date('2026-07-15T01:00:00.000Z'), 240)).toBe('2026-07-15');

    // 2026-05-01 02:00 Cairo (+03:00) = 2026-04-30T23:00Z
    expect(getFajrDateKey(new Date('2026-04-30T23:00:00.000Z'), 270)).toBe('2026-04-30');

    // 2027-01-01 01:00 Cairo (+02:00) = 2026-12-31T23:00Z, Fajr 05:20 (320)
    expect(getFajrDateKey(new Date('2026-12-31T23:00:00.000Z'), 320)).toBe('2026-12-31');

    // 2024-03-01 01:00 Cairo (+02:00) = 2024-02-29T23:00Z, Fajr 05:00 (300)
    expect(getFajrDateKey(new Date('2024-02-29T23:00:00.000Z'), 300)).toBe('2024-02-29');
  });

  it('prefers an active shifted window across midnight, then a pending one until reported', () => {
    const window = makeShiftedWindows();
    // 02:30 Cairo Dec 10 while window active
    const afterMidnight = new Date('2026-12-10T00:30:00.000Z');
    const active = resolveLogicalDayState({
      now: afterMidnight,
      todayFajrMin: 322,
      storedShifted: window,
    });
    expect(active.key).toBe('2026-12-09');
    expect(active.source).toBe('shift');
    expect(active.dayEndsAt).toEqual(window.endsAt);
    expect(getLogicalMinutes(afterMidnight, active.key)).toBe(1440 + 150);

    // 05:30 Cairo Dec 10: window ended at Fajr, report not reserved yet
    const afterFajr = new Date('2026-12-10T03:30:00.000Z');
    const pending = resolveLogicalDayState({
      now: afterFajr,
      todayFajrMin: 322,
      storedShifted: window,
      pendingReportExists: false,
    });
    expect(pending.key).toBe('2026-12-09');
    expect(pending.source).toBe('shift');

    // Once the report is reserved, the day rolls to the normal Fajr day.
    const settled = resolveLogicalDayState({
      now: afterFajr,
      todayFajrMin: 322,
      storedShifted: window,
      pendingReportExists: true,
    });
    expect(settled.key).toBe('2026-12-10');
    expect(settled.source).toBe('fajr');

    // A stale window from two days ago never traps the app.
    const stale = resolveLogicalDayState({
      now: new Date('2026-12-11T10:00:00.000Z'),
      todayFajrMin: 322,
      storedShifted: window,
      pendingReportExists: false,
    });
    expect(stale.key).toBe('2026-12-11');
    expect(stale.source).toBe('fajr');
  });

  it('counts logical minutes past 1440 after midnight', () => {
    expect(getLogicalMinutes(new Date('2026-12-10T00:30:00.000Z'), '2026-12-09')).toBe(
      1440 + 150
    );
    expect(getLogicalMinutes(new Date('2026-12-09T16:00:00.000Z'), '2026-12-09')).toBe(1080);
  });

  it('derives tomorrow Fajr from the standard five-block schedule', () => {
    const prayerDay = buildPrayerDay('2026-12-10', 322);
    expect(deriveTomorrowFajrMin(prayerDay)).toBe(322);
  });

  it('resolves async logical day with shift, pending report check, and day boundary', async () => {
    const window = makeShiftedWindows();
    const ensureFn = vi.fn(async (dateKey: string) => buildPrayerDay(dateKey, 322));

    const active = await resolveLogicalDay(new Date('2026-12-10T00:30:00.000Z'), {
      prefetchedSettings: makeSettings(window),
      ensurePrayerDayImpl: ensureFn,
    });
    expect(active.key).toBe('2026-12-09');
    expect(active.source).toBe('shift');
    expect(active.dayEndsAt).toEqual(window.endsAt);

    const pendingNoReport = await resolveLogicalDay(new Date('2026-12-10T03:30:00.000Z'), {
      db: fakeDailyReportDb(false),
      prefetchedSettings: makeSettings(window),
      ensurePrayerDayImpl: ensureFn,
    });
    expect(pendingNoReport.key).toBe('2026-12-09');

    const pendingWithReport = await resolveLogicalDay(new Date('2026-12-10T03:30:00.000Z'), {
      db: fakeDailyReportDb(true),
      prefetchedSettings: makeSettings(window),
      ensurePrayerDayImpl: ensureFn,
    });
    expect(pendingWithReport.key).toBe('2026-12-10');
    expect(pendingWithReport.source).toBe('fajr');
    expect(pendingWithReport.dayEndsAt?.toISOString()).toBe('2026-12-11T03:22:00.000Z');

    // Pre-Fajr logical day ends at today's Fajr (not midnight).
    const preFajr = await resolveLogicalDay(new Date('2026-12-31T02:00:00.000Z'), {
      prefetchedSettings: makeSettings(null),
      ensurePrayerDayImpl: ensureFn,
    });
    expect(preFajr.key).toBe('2026-12-30');
    expect(preFajr.dayEndsAt?.toISOString()).toBe('2026-12-31T03:22:00.000Z');
  });

  it('uses the prayer-day result for the Cairo day and exposes it when full', async () => {
    const prayerDay = buildPrayerDay('2026-12-31', 322);
    const resolved = await resolveLogicalDay(new Date('2026-12-31T10:00:00.000Z'), {
      prefetchedSettings: leapYearSettings,
      ensurePrayerDayImpl: vi.fn(async () => prayerDay),
    });
    expect(resolved.key).toBe('2026-12-31');
    expect(resolved.todayPrayerDay).toBe(prayerDay);
    expect(resolved.dayEndsAt?.toISOString()).toBe('2027-01-01T03:22:00.000Z');
  });

  it('falls back to local adhan Fajr when prayer data fails', async () => {
    const resolved = await resolveLogicalDay(new Date('2026-12-30T10:00:00.000Z'), {
      prefetchedSettings: makeSettings(null),
      ensurePrayerDayImpl: vi.fn().mockRejectedValue(new Error('offline')),
    });
    expect(resolved.key).toBe('2026-12-30');
    expect(resolved.fajrMin).toBeGreaterThan(240);
    expect(resolved.fajrMin).toBeLessThan(420);
  });

  it('resolves logical-day end timestamps from shift windows, cached schedules, and next-day Fajr', async () => {
    const window = makeShiftedWindows();

    // A shifted date ends at its stored Fajr window (never at midnight).
    expect(getLogicalDayEnd('2026-12-09', makeSettings(window))).toEqual(window.endsAt);

    // Canonical date derives the next day's Fajr from the cached 5-block schedule.
    const prayerDay = buildPrayerDay('2026-12-10', 322);
    expect(
      getLogicalDayEndFromPrayerDay('2026-12-10', prayerDay, null).toISOString()
    ).toBe('2026-12-11T03:22:00.000Z');

    // Without cached schedule, falls back to local adhan for the following Fajr.
    const end = getLogicalDayEnd('2026-12-10', null);
    expect(end.getTime()).toBeGreaterThan(new Date('2026-12-11T02:00:00.000Z').getTime());
    expect(end.getTime()).toBeLessThan(new Date('2026-12-11T04:00:00.000Z').getTime());

    // Async resolver prefers persisted schedule and keeps shifted windows exact.
    const ensured = await resolveLogicalDayEndForDate('2026-12-10', {
      ensurePrayerDayImpl: vi.fn(async () => prayerDay),
    });
    expect(ensured.toISOString()).toBe('2026-12-11T03:22:00.000Z');

    const shiftedEnd = await resolveLogicalDayEndForDate('2026-12-09', {
      prefetchedSettings: makeSettings(window),
      ensurePrayerDayImpl: vi.fn(async () => buildPrayerDay('2026-12-09', 322)),
    });
    expect(shiftedEnd).toEqual(window.endsAt);
  });
});
