import { describe, expect, it, vi } from 'vitest';
import { getMuhasabaDateKey, resolveMuhasabaDateKey } from '../day-key';
import type { Database } from '@/db';

describe('muhasaba day-key (Fajr-to-Fajr Africa/Cairo)', () => {
  it('returns previous dateKey at 01:30 Cairo when fajrMin is 310 (05:10)', () => {
    // 2026-12-30 01:30 Cairo (+02:00) = 2026-12-29T23:30:00Z
    const now = new Date('2026-12-29T23:30:00.000Z');
    expect(getMuhasabaDateKey(now, 310)).toBe('2026-12-29');
  });

  it('returns previous dateKey 1 minute before Fajr (05:09 Cairo)', () => {
    // 2026-12-30 05:09 Cairo (+02:00) = 2026-12-30T03:09:00Z
    const now = new Date('2026-12-30T03:09:00.000Z');
    expect(getMuhasabaDateKey(now, 310)).toBe('2026-12-29');
  });

  it('flips to current dateKey at exact fajrMin (05:10 Cairo)', () => {
    // 2026-12-30 05:10 Cairo (+02:00) = 2026-12-30T03:10:00Z
    const now = new Date('2026-12-30T03:10:00.000Z');
    expect(getMuhasabaDateKey(now, 310)).toBe('2026-12-30');
  });

  it('handles Cairo DST summer offset (+03:00) consistently via getCairoMinutes', () => {
    // 2026-07-15 03:59 Cairo (+03:00) = 2026-07-15T00:59:00Z (fajrMin 240 = 04:00)
    const beforeSummerFajr = new Date('2026-07-15T00:59:00.000Z');
    expect(getMuhasabaDateKey(beforeSummerFajr, 240)).toBe('2026-07-14');

    // 2026-07-15 04:00 Cairo (+03:00) = 2026-07-15T01:00:00Z
    const atSummerFajr = new Date('2026-07-15T01:00:00.000Z');
    expect(getMuhasabaDateKey(atSummerFajr, 240)).toBe('2026-07-15');
  });

  it('rolls back across month boundary (2026-05-01 02:00 Cairo -> 2026-04-30)', () => {
    // Egypt DST is active on 2026-05-01 (+03:00) -> 02:00 Cairo = 2026-04-30T23:00:00Z
    const now = new Date('2026-04-30T23:00:00.000Z');
    expect(getMuhasabaDateKey(now, 270)).toBe('2026-04-30');
  });

  it('resolveMuhasabaDateKey uses fallbackCfg adhan computation when ensurePrayerDay throws', async () => {
    const mockDb = {} as Database;
    const fakeNow = new Date('2026-12-30T10:00:00.000Z'); // 12:00 Cairo
    const res = await resolveMuhasabaDateKey(fakeNow, {
      db: mockDb,
      ensurePrayerDayImpl: vi.fn().mockRejectedValue(new Error('db offline')),
      fallbackCfg: {
        lat: 31.1839,
        lng: 30.5242,
        method: 5,
        globalOffsetMin: 0,
      },
    });
    expect(res.dateKey).toBe('2026-12-30');
    expect(res.fajrMin).toBeGreaterThan(240);
    expect(res.fajrMin).toBeLessThan(420);
  });

  it('resolveMuhasabaDateKey delegates to ensurePrayerDayImpl when healthy', async () => {
    const ensureSpy = vi.fn().mockResolvedValue({
      prayers: { fajr: 315 },
    });
    // 2026-12-30 05:14 Cairo (+02:00) = 2026-12-30T03:14:00Z -> before fajr 315 (05:15)
    const now = new Date('2026-12-30T03:14:00.000Z');
    const res = await resolveMuhasabaDateKey(now, { ensurePrayerDayImpl: ensureSpy });
    expect(ensureSpy).toHaveBeenCalledWith('2026-12-30', expect.any(Object));
    expect(res).toEqual({ dateKey: '2026-12-29', fajrMin: 315 });
  });
});
