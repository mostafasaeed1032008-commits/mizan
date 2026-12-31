import { describe, expect, it } from 'vitest';
import {
  bedtimeToSleepTargetMin,
  computeSleepRhythm,
  formatClockHHMM,
} from '../sleep-rhythm';

describe('sleep-rhythm 24h equation', () => {
  it('keeps sleep + awake strictly equal to 24 hours (1440 min)', () => {
    const r = computeSleepRhythm({
      fajrMin: 320, // 05:20
      wakeOffsetMin: 20, // wake 05:00
      sleepTargetMin: 450, // 7.5h
      nowMin: 14 * 60, // 14:00
    });
    expect(r.wakeMin).toBe(300);
    expect(formatClockHHMM(r.wakeMin)).toBe('05:00');
    expect(formatClockHHMM(r.bedtimeMin)).toBe('21:30');
    expect(formatClockHHMM(r.curfewMin)).toBe('21:00');
    expect(r.sleepTargetMin + r.awakeTargetMin).toBe(1440);
    expect(r.isPastBedtime).toBe(false);
    expect(r.isShortSleepIfNow).toBe(false);
  });

  it('handles post-midnight bedtime and computes short sleep warning accurately', () => {
    const targetFromClock = bedtimeToSleepTargetMin(360, '00:30'); // wake 06:00, sleep 00:30 -> 5.5h (330m)
    expect(targetFromClock).toBe(330);

    const late = computeSleepRhythm({
      fajrMin: 360,
      wakeOffsetMin: 0,
      sleepTargetMin: 450, // target bedtime 22:30
      nowMin: 60, // 01:00 AM -> only 5h left!
    });
    expect(late.isPastBedtime).toBe(true);
    expect(late.isShortSleepIfNow).toBe(true);
    expect(late.remainingSleepIfNowMin).toBe(300);
  });
});
