import { describe, expect, it, vi } from 'vitest';
import { parseAladhanTime, resolveDailyPrayerTimes } from '../prayer-times';

describe('prayer times resolver', () => {
  it('strips timezone suffixes like (EEST) and parses HH:MM (Review Focus #3)', () => {
    expect(parseAladhanTime('05:05 (EEST)')).toBe(305);
    expect(parseAladhanTime('04:12 (+03)')).toBe(252);
    expect(parseAladhanTime('18:19')).toBe(1099);
    expect(() => parseAladhanTime('25:00')).toThrow();
    expect(() => parseAladhanTime('invalid')).toThrow();
  });

  it('fetches Aladhan timings with DD-MM-YYYY date and applies global + per-prayer offsets', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        code: 200,
        status: 'OK',
        data: {
          timings: {
            Fajr: '05:05 (EET)',
            Sunrise: '06:32 (EET)',
            Dhuhr: '11:50 (EET)',
            Asr: '14:40 (EET)',
            Maghrib: '16:58 (EET)',
            Isha: '18:19 (EET)',
          },
        },
      }),
    }));

    const res = await resolveDailyPrayerTimes(
      '2026-11-29',
      {
        lat: 31.1839,
        lng: 30.5242,
        method: 5,
        globalOffsetMin: 2,
        offsets: { Fajr: -1, Sunrise: 0, Dhuhr: 1, Asr: 0, Maghrib: -2, Isha: 0 },
      },
      fetchMock as unknown as typeof fetch
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl] = fetchMock.mock.calls[0] as unknown as [string];
    expect(calledUrl).toContain('29-11-2026');
    expect(calledUrl).toContain('latitude=31.1839');
    expect(calledUrl).toContain('longitude=30.5242');
    expect(calledUrl).toContain('method=5');

    expect(res).toEqual({
      fajr: 306, // 305 + 2 - 1
      sunrise: 394, // 392 + 2
      dhuhr: 713, // 710 + 2 + 1
      asr: 882, // 880 + 2
      maghrib: 1018, // 1018 + 2 - 2
      isha: 1101, // 1099 + 2
    });
  });

  it('falls back to adhan Egyptian calculation when Aladhan fails', async () => {
    const failingFetch = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const res = await resolveDailyPrayerTimes(
      '2026-11-29',
      {
        lat: 31.1839,
        lng: 30.5242,
        method: 5,
        globalOffsetMin: 2,
        offsets: { Fajr: -1, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
      },
      failingFetch
    );

    expect(res.fajr).toBeGreaterThan(240);
    expect(res.sunrise).toBeGreaterThan(res.fajr);
    expect(res.dhuhr).toBeGreaterThan(res.sunrise);
    expect(res.asr).toBeGreaterThan(res.dhuhr);
    expect(res.maghrib).toBeGreaterThan(res.asr);
    expect(res.isha).toBeGreaterThan(res.maghrib);
  });

  it('falls back to adhan on non-OK HTTP response and handles summer DST Africa/Cairo minutes', async () => {
    const badResponseFetch = (async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    const summerRes = await resolveDailyPrayerTimes(
      '2026-07-01',
      {
        lat: 31.1839,
        lng: 30.5242,
        method: 5,
        globalOffsetMin: 0,
        offsets: { Fajr: 0, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
      },
      badResponseFetch
    );

    // El Mahmoudia summer DST (+03:00): Fajr ~04:05-04:20 (245-260), Dhuhr ~13:00 (780), Isha ~21:35-21:50 (1295-1310)
    expect(summerRes.fajr).toBeGreaterThanOrEqual(240);
    expect(summerRes.fajr).toBeLessThanOrEqual(265);
    expect(summerRes.dhuhr).toBeGreaterThanOrEqual(770);
    expect(summerRes.dhuhr).toBeLessThanOrEqual(795);
    expect(summerRes.isha).toBeGreaterThanOrEqual(1290);
    expect(summerRes.isha).toBeLessThanOrEqual(1315);
  });
});
