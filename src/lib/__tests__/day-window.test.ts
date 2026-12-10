import { describe, expect, it } from 'vitest';
import {
  applyShiftedDayToPrayerDay,
  getActiveShiftedDay,
  getLogicalMinutes,
  getPendingShiftedDay,
  resolveEffectiveDateKey,
  type ShiftedDayWindow,
} from '../day-window';
import { computeFiveBlocks, computeShiftedBlocks } from '../schedule';
import type { PrayerDayResult } from '../ui-types';

const PRAYERS = {
  fajr: 322,
  sunrise: 385,
  dhuhr: 715,
  asr: 890,
  maghrib: 990,
  isha: 1030,
};

function buildBasePrayerDay(date = '2026-12-09'): PrayerDayResult {
  const schedule = computeFiveBlocks(PRAYERS, 322, {
    wakeOffsetMin: 20,
    sleepTargetMin: 450,
  });
  return {
    date,
    prayers: PRAYERS,
    ...schedule,
    isExcused: false,
    excuseReason: null,
    excusedAt: null,
  };
}

describe('day-window shifted days', () => {
  const window: ShiftedDayWindow = {
    dateKey: '2026-12-09',
    // 15:00 Cairo (+02:00 in December)
    startedAt: new Date('2026-12-09T13:00:00.000Z'),
    // Next-day Fajr 05:22 Cairo
    endsAt: new Date('2026-12-10T03:22:00.000Z'),
  };

  it('treats the window as active only between its start and Fajr', () => {
    expect(getActiveShiftedDay(window, new Date('2026-12-09T12:59:00.000Z'))).toBeNull();
    expect(getActiveShiftedDay(window, new Date('2026-12-09T20:00:00.000Z'))).toBe(window);
    expect(getActiveShiftedDay(window, new Date('2026-12-10T03:22:00.000Z'))).toBeNull();
  });

  it('keeps the logical date after midnight and counts minutes past 1440', () => {
    const afterMidnight = new Date('2026-12-10T00:30:00.000Z'); // 02:30 Cairo
    expect(resolveEffectiveDateKey(afterMidnight, window)).toBe('2026-12-09');
    expect(getLogicalMinutes(afterMidnight, '2026-12-09')).toBe(1440 + 150);
    expect(getLogicalMinutes(new Date('2026-12-09T16:00:00.000Z'), '2026-12-09')).toBe(1080);
  });

  it('reports a pending window only on the following Cairo day after Fajr', () => {
    expect(getPendingShiftedDay(window, new Date('2026-12-10T03:30:00.000Z'))).toBe(window);
    expect(getPendingShiftedDay(window, new Date('2026-12-10T02:00:00.000Z'))).toBeNull();
    expect(getPendingShiftedDay(window, new Date('2026-12-11T08:00:00.000Z'))).toBeNull();
  });

  it('replaces the 5-block schedule with a start-now window ending at Fajr', () => {
    const shifted = applyShiftedDayToPrayerDay(buildBasePrayerDay(), window);
    expect(shifted.isShiftedDay).toBe(true);
    expect(shifted.wakeMin).toBe(900);
    expect(shifted.sleepMin).toBe(1440 + 322);
    expect(shifted.blocks.map((b) => b.code)).toEqual(['block_3']);
    expect(shifted.blocks[0].startMin).toBe(900);
    expect(shifted.blocks.at(-1)?.endMin).toBe(1440 + 322);
    expect(shifted.prayerBuffers.map((b) => b.name)).not.toContain('fajr');
    expect(shifted.prayerBuffers.map((b) => b.name)).toContain('isha');
  });

  it('keeps the blocks that still fit when the day starts earlier', () => {
    const { blocks } = computeShiftedBlocks(PRAYERS, 600, 1440 + 322);
    expect(blocks.map((b) => b.code)).toEqual(['block_1', 'block_2', 'block_3']);
    expect(blocks[0]).toMatchObject({ startMin: 600, endMin: 700 });
    expect(blocks[1]).toMatchObject({ startMin: 715, endMin: 875 });
    expect(blocks[2].endMin).toBe(1440 + 322);
  });

  it('does not touch a prayer day belonging to another date', () => {
    const otherDay = buildBasePrayerDay('2026-12-08');
    expect(applyShiftedDayToPrayerDay(otherDay, window)).toBe(otherDay);
  });

  it('drops blocks that do not fit before Fajr', () => {
    const late = computeShiftedBlocks(PRAYERS, 1000, 1440 + 322);
    expect(late.blocks.map((b) => b.code)).toEqual(['block_3']);
    expect(late.blocks[0].startMin).toBe(1000);
  });
});
