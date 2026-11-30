import { describe, expect, it } from 'vitest';
import { computeActiveStrictWindows, computeFiveBlocks } from '../schedule';

describe('5-block dynamic schedule engine', () => {
  it('matches winter baseline (~4:45 wake, ~9:15 sleep, 2h+ Block 4 keeping Isha+review in Block 3)', () => {
    const res = computeFiveBlocks(
      { fajr: 305, sunrise: 390, dhuhr: 710, asr: 880, maghrib: 1018, isha: 1099 },
      305,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    expect(res.wakeMin).toBe(285); // 4:45
    expect(res.sleepMin).toBe(1275); // 21:15
    expect(res.overnightSleepMin).toBe(450);
    expect(res.needsNapWarning).toBe(false);

    const b1 = res.blocks.find((b) => b.code === 'block_1')!;
    const b2 = res.blocks.find((b) => b.code === 'block_2')!;
    const b3 = res.blocks.find((b) => b.code === 'block_3')!;
    const b4 = res.blocks.find((b) => b.code === 'block_4')!;
    const b5 = res.blocks.find((b) => b.code === 'block_5')!;

    expect(b1).toMatchObject({ startMin: 285, endMin: 695, priority: 'critical', accountability: 'strict' });
    expect(b2).toMatchObject({ startMin: 710, endMin: 865, priority: 'normal', accountability: 'subblock_only' });
    expect(b3).toMatchObject({ startMin: 880, endMin: 1124, priority: 'high', accountability: 'strict' });
    expect(b4).toMatchObject({ startMin: 1129, endMin: 1260, priority: 'rest', accountability: 'none' });
    expect(b5).toMatchObject({ startMin: 1275, endMin: 1725, priority: 'sleep', accountability: 'none' });
    expect(b4.endMin - b4.startMin).toBeGreaterThanOrEqual(130); // exact 131m

    expect(res.prayerBuffers).toEqual([
      { name: 'fajr', startMin: 305, endMin: 320 },
      { name: 'dhuhr', startMin: 710, endMin: 725 },
      { name: 'asr', startMin: 880, endMin: 895 },
      { name: 'maghrib', startMin: 1018, endMin: 1033 },
      { name: 'isha', startMin: 1099, endMin: 1114 },
    ]);
  });

  it('gives ~2.5h (>= 140m) Block 4 in deep winter', () => {
    const res = computeFiveBlocks(
      { fajr: 325, sunrise: 408, dhuhr: 715, asr: 875, maghrib: 1005, isha: 1085 },
      325,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    expect(res.wakeMin).toBe(305); // 5:05
    expect(res.sleepMin).toBe(1295); // 21:35
    expect(res.needsNapWarning).toBe(false);
    const b4 = res.blocks.find((b) => b.code === 'block_4')!;
    expect(b4.endMin - b4.startMin).toBeGreaterThanOrEqual(140); // 1280 - 1130 = 150m
  });

  it('protects Block 4 >= 60m and sleeps after Isha + 20m in Egyptian summer (Review Focus #2)', () => {
    const res = computeFiveBlocks(
      { fajr: 188, sunrise: 295, dhuhr: 720, asr: 935, maghrib: 1140, isha: 1232 },
      188,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    expect(res.sleepMin).toBe(1252); // max(target, Isha+20) = 20:52
    expect(res.overnightSleepMin).toBe(356);
    expect(res.needsNapWarning).toBe(true);
    const b3 = res.blocks.find((b) => b.code === 'block_3')!;
    const b4 = res.blocks.find((b) => b.code === 'block_4')!;
    expect(b3.endMin).toBeGreaterThan(b3.startMin);
    expect(b4.endMin - b4.startMin).toBeGreaterThanOrEqual(60);
    expect(b4.startMin).toBeGreaterThan(b3.endMin);
    // Isha falls cleanly inside Block 4 on summer nights
    expect(b4.startMin).toBeLessThanOrEqual(1232);
    expect(b4.endMin).toBeGreaterThanOrEqual(1232);
  });

  it('excludes morning grace, prayer buffers, and lessons from strict windows', () => {
    const sched = computeFiveBlocks(
      { fajr: 305, sunrise: 390, dhuhr: 710, asr: 880, maghrib: 1018, isha: 1099 },
      305,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    const windows = computeActiveStrictWindows(
      sched,
      [
        { startMin: 780, endMin: 810 }, // Block 2 review sub-block
        { startMin: 705, endMin: 730 }, // overlaps Dhuhr buffer [710..725] and pre-Dhuhr gap
      ],
      [{ startMin: 900, endMin: 960 }], // 15:00-16:00 lesson
      { morningGraceMin: 50 }
    );

    expect(windows[0]).toEqual({ blockCode: 'block_1', startMin: 335, endMin: 695 });
    expect(windows.some((w) => w.startMin <= 930 && w.endMin >= 930)).toBe(false); // lesson excluded
    expect(windows.some((w) => w.blockCode === 'block_2' && w.startMin === 780 && w.endMin === 810)).toBe(true);
    // Overlapping Block 2 sub-block trimmed to post-Dhuhr buffer [725..730]
    expect(windows.some((w) => w.blockCode === 'block_2' && w.startMin === 725 && w.endMin === 730)).toBe(true);
    // Block 3 excludes Asr buffer [880..895], lesson [900..960], Maghrib [1018..1033], Isha [1099..1114]
    expect(windows.filter((w) => w.blockCode === 'block_3')).toEqual([
      { blockCode: 'block_3', startMin: 895, endMin: 900 },
      { blockCode: 'block_3', startMin: 960, endMin: 1018 },
      { blockCode: 'block_3', startMin: 1033, endMin: 1099 },
      { blockCode: 'block_3', startMin: 1114, endMin: 1124 },
    ]);
  });

  it('subtracts Fajr prayer buffer from Block 1 when morningGraceMin is small', () => {
    const sched = computeFiveBlocks(
      { fajr: 305, sunrise: 390, dhuhr: 710, asr: 880, maghrib: 1018, isha: 1099 },
      305,
      { wakeOffsetMin: 20, sleepTargetMin: 450 }
    );
    const windows = computeActiveStrictWindows(sched, [], [], { morningGraceMin: 10 });
    expect(windows.filter((w) => w.blockCode === 'block_1')).toEqual([
      { blockCode: 'block_1', startMin: 295, endMin: 305 },
      { blockCode: 'block_1', startMin: 320, endMin: 695 },
    ]);
  });

  it('maintains valid non-inverted Block 3 and Block 4 bounds even under extreme sleep targets and late Isha', () => {
    const extreme = computeFiveBlocks(
      { fajr: 185, sunrise: 295, dhuhr: 720, asr: 950, maghrib: 1150, isha: 1245 },
      185,
      { wakeOffsetMin: 30, sleepTargetMin: 720 } // 12h target sleep!
    );
    const b3 = extreme.blocks.find((b) => b.code === 'block_3')!;
    const b4 = extreme.blocks.find((b) => b.code === 'block_4')!;
    const b5 = extreme.blocks.find((b) => b.code === 'block_5')!;
    expect(b3.endMin).toBeGreaterThanOrEqual(b3.startMin);
    expect(b4.startMin).toBeGreaterThanOrEqual(b3.endMin);
    expect(b4.endMin).toBeGreaterThanOrEqual(b4.startMin);
    expect(b5.startMin).toBeGreaterThanOrEqual(b4.endMin);
  });
});
