import { describe, expect, it } from 'vitest';
import {
  CAIRO_TZ,
  addDaysToDateKey,
  cairoDateTimeToUtc,
  formatMinutesToHHMM,
  getCairoDateKey,
  getCairoMinutes,
  parseHHMM,
} from '../time';

describe('Africa/Cairo time helpers', () => {
  it('uses Africa/Cairo timezone constant', () => {
    expect(CAIRO_TZ).toBe('Africa/Cairo');
  });

  it('resolves Cairo date across midnight UTC boundary (Review Focus #1)', () => {
    const utc2230 = new Date('2026-11-29T22:30:00Z'); // 00:30 next day in Cairo (+02:00)
    expect(getCairoDateKey(utc2230)).toBe('2026-11-30');
    expect(getCairoMinutes(utc2230)).toBe(30);
  });

  it('resolves Cairo date across midnight UTC boundary during summer DST (+03:00)', () => {
    const utc2115 = new Date('2026-07-10T21:15:00Z'); // 00:15 next day in Cairo (+03:00)
    expect(getCairoDateKey(utc2115)).toBe('2026-07-11');
    expect(getCairoMinutes(utc2115)).toBe(15);
  });

  it('handles DST date (July +03:00) vs standard date (Nov +02:00) consistently', () => {
    const summerMorning = cairoDateTimeToUtc('2026-07-01', 3 * 60 + 8);
    expect(summerMorning.toISOString()).toBe('2026-07-01T00:08:00.000Z');
    expect(getCairoDateKey(summerMorning)).toBe('2026-07-01');
    expect(getCairoMinutes(summerMorning)).toBe(188);
    expect(addDaysToDateKey('2026-07-01', 1)).toBe('2026-07-02');

    const winterMorning = cairoDateTimeToUtc('2026-11-15', 5 * 60);
    expect(winterMorning.toISOString()).toBe('2026-11-15T03:00:00.000Z');
    expect(getCairoDateKey(winterMorning)).toBe('2026-11-15');
    expect(getCairoMinutes(winterMorning)).toBe(300);
  });

  it('handles DST spring-forward and fall-back transitions accurately', () => {
    // Egypt DST 2026: starts last Friday of April (2026-04-24 00:00 -> 01:00, +03:00)
    const afterSpring = cairoDateTimeToUtc('2026-04-24', 3 * 60);
    expect(getCairoDateKey(afterSpring)).toBe('2026-04-24');
    expect(getCairoMinutes(afterSpring)).toBe(180);

    // Egypt DST 2026: ends last Thursday of October at 24:00 (2026-10-30 00:00 -> +02:00)
    const afterFall = cairoDateTimeToUtc('2026-10-30', 2 * 60 + 30);
    expect(getCairoDateKey(afterFall)).toBe('2026-10-30');
    expect(getCairoMinutes(afterFall)).toBe(150);
  });

  it('adds and subtracts days across month and year boundaries', () => {
    expect(addDaysToDateKey('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToDateKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysToDateKey('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('parses and formats HH:MM strings reliably', () => {
    expect(parseHHMM('00:00')).toBe(0);
    expect(parseHHMM('03:08')).toBe(188);
    expect(parseHHMM('23:59')).toBe(1439);
    expect(() => parseHHMM('24:00')).toThrow();
    expect(() => parseHHMM('12:60')).toThrow();
    expect(() => parseHHMM('invalid')).toThrow();

    expect(formatMinutesToHHMM(0)).toBe('00:00');
    expect(formatMinutesToHHMM(188)).toBe('03:08');
    expect(formatMinutesToHHMM(1439)).toBe('23:59');
    expect(formatMinutesToHHMM(1440)).toBe('00:00');
    expect(formatMinutesToHHMM(-30)).toBe('23:30');
  });
});
