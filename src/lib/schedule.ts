import type { BlockCode } from '@/db/schema';
import type { PrayerMinutes } from './prayer-times';

export type { BlockCode };

export interface DailyBlock {
  code: BlockCode;
  title: string;
  startMin: number;
  endMin: number;
  priority: 'critical' | 'normal' | 'high' | 'rest' | 'sleep';
  accountability: 'strict' | 'subblock_only' | 'none';
}

export interface ScheduleConfig {
  wakeOffsetMin: number;
  sleepTargetMin: number;
}

export interface PrayerBuffer {
  name: 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
  startMin: number;
  endMin: number;
}

export interface ScheduleResult {
  wakeMin: number;
  sleepMin: number;
  overnightSleepMin: number;
  needsNapWarning: boolean;
  blocks: DailyBlock[];
  prayerBuffers: PrayerBuffer[];
}

export interface Interval {
  startMin: number;
  endMin: number;
}

export interface StrictWindow {
  blockCode: BlockCode;
  startMin: number;
  endMin: number;
}

const PRAYER_BUFFER_DURATION_MIN = 15;

/**
 * Computes the dynamic prayer-anchored 5-Block schedule for a day, preserving
 * >= 60m protected Block 4 and post-Isha bedtime across winter and summer seasons.
 */
export function computeFiveBlocks(
  today: PrayerMinutes,
  tomorrowFajrMin: number,
  cfg: ScheduleConfig
): ScheduleResult {
  const wakeMin = today.fajr - cfg.wakeOffsetMin;
  const tomorrowWakeMin = 1440 + tomorrowFajrMin - cfg.wakeOffsetMin;
  const targetSleepMin = tomorrowWakeMin - cfg.sleepTargetMin;
  const actualSleepStart = Math.max(targetSleepMin, today.isha + 20);
  const overnightSleepMin = tomorrowWakeMin - actualSleepStart;
  const needsNapWarning = overnightSleepMin < cfg.sleepTargetMin;

  const block4End = actualSleepStart - 15;
  const rawBlock4Start = Math.min(
    Math.max(today.isha + 30, actualSleepStart - 165),
    block4End - 60
  );
  const safeBlock4Start = Math.max(today.asr, Math.min(block4End, rawBlock4Start));
  const block3End = Math.max(today.asr, safeBlock4Start - 5);
  const block4Start = Math.max(block3End, safeBlock4Start);

  const blocks: DailyBlock[] = [
    {
      code: 'block_1',
      title: 'الاستيقاظ والعبادة والمذاكرة العميقة',
      startMin: wakeMin,
      endMin: today.dhuhr - 15,
      priority: 'critical',
      accountability: 'strict',
    },
    {
      code: 'block_2',
      title: 'الظهر والغداء والقيلولة والمراجعة',
      startMin: today.dhuhr,
      endMin: today.asr - 15,
      priority: 'normal',
      accountability: 'subblock_only',
    },
    {
      code: 'block_3',
      title: 'العصر والمذاكرة والمساء',
      startMin: today.asr,
      endMin: block3End,
      priority: 'high',
      accountability: 'strict',
    },
    {
      code: 'block_4',
      title: 'الأسرة والترفيه والراحة',
      startMin: block4Start,
      endMin: block4End,
      priority: 'rest',
      accountability: 'none',
    },
    {
      code: 'block_5',
      title: 'النوم والاستشفاء',
      startMin: actualSleepStart,
      endMin: tomorrowWakeMin,
      priority: 'sleep',
      accountability: 'none',
    },
  ];

  const bufferAnchors: ReadonlyArray<{ name: PrayerBuffer['name']; startMin: number }> = [
    { name: 'fajr', startMin: today.fajr },
    { name: 'dhuhr', startMin: today.dhuhr },
    { name: 'asr', startMin: today.asr },
    { name: 'maghrib', startMin: today.maghrib },
    { name: 'isha', startMin: today.isha },
  ];

  const prayerBuffers: PrayerBuffer[] = bufferAnchors.map(({ name, startMin }) => ({
    name,
    startMin,
    endMin: startMin + PRAYER_BUFFER_DURATION_MIN,
  }));

  return {
    wakeMin,
    sleepMin: actualSleepStart,
    overnightSleepMin,
    needsNapWarning,
    blocks,
    prayerBuffers,
  };
}

/**
 * Builds the compact schedule for a day started manually via «ابدأ من الآن».
 * Wake = the moment the user pressed the button, sleep/end = the following Fajr,
 * so only the blocks that still fit before Fajr are produced. Prayer buffers are
 * limited to the prayers that fall inside the window.
 */
export function computeShiftedBlocks(
  today: PrayerMinutes,
  windowStartMin: number,
  windowEndMin: number
): { blocks: DailyBlock[]; prayerBuffers: PrayerBuffer[] } {
  const startMin = Math.max(0, Math.trunc(windowStartMin));
  const endMin = Math.max(startMin, Math.trunc(windowEndMin));

  const candidates: DailyBlock[] = [
    {
      code: 'block_1',
      title: 'بداية اليوم من الآن — مذاكرة عميقة',
      startMin,
      endMin: Math.min(today.dhuhr - 15, endMin),
      priority: 'critical',
      accountability: 'strict',
    },
    {
      code: 'block_2',
      title: 'الظهر والغداء والمراجعة',
      startMin: Math.max(startMin, today.dhuhr),
      endMin: Math.min(today.asr - 15, endMin),
      priority: 'normal',
      accountability: 'subblock_only',
    },
    {
      code: 'block_3',
      title: 'المذاكرة والمراجعة حتى الفجر',
      startMin: Math.max(startMin, today.asr),
      endMin,
      priority: 'high',
      accountability: 'strict',
    },
  ];

  const blocks = candidates.filter((block) => block.endMin > block.startMin);

  const bufferAnchors: ReadonlyArray<{ name: PrayerBuffer['name']; startMin: number }> = [
    { name: 'fajr', startMin: today.fajr },
    { name: 'dhuhr', startMin: today.dhuhr },
    { name: 'asr', startMin: today.asr },
    { name: 'maghrib', startMin: today.maghrib },
    { name: 'isha', startMin: today.isha },
  ];

  const prayerBuffers = bufferAnchors
    .filter((buffer) => buffer.startMin >= startMin && buffer.startMin < endMin)
    .map((buffer) => ({
      name: buffer.name,
      startMin: buffer.startMin,
      endMin: buffer.startMin + PRAYER_BUFFER_DURATION_MIN,
    }));

  return { blocks, prayerBuffers };
}

function intersectInterval(a: Interval, b: Interval): Interval | null {
  const startMin = Math.max(a.startMin, b.startMin);
  const endMin = Math.min(a.endMin, b.endMin);
  return endMin > startMin ? { startMin, endMin } : null;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  const valid = intervals
    .filter((i) => i.endMin > i.startMin)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  if (valid.length === 0) return [];

  const merged: Interval[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr.startMin <= prev.endMin) {
      prev.endMin = Math.max(prev.endMin, curr.endMin);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function subtractOneInterval(base: Interval, cut: Interval): Interval[] {
  if (cut.endMin <= base.startMin || cut.startMin >= base.endMin) {
    return [base];
  }
  const out: Interval[] = [];
  if (cut.startMin > base.startMin) {
    out.push({ startMin: base.startMin, endMin: cut.startMin });
  }
  if (cut.endMin < base.endMin) {
    out.push({ startMin: cut.endMin, endMin: base.endMin });
  }
  return out;
}

function subtractIntervals(bases: Interval[], cuts: Interval[]): Interval[] {
  let current = bases.filter((b) => b.endMin > b.startMin);
  for (const cut of cuts) {
    if (cut.endMin <= cut.startMin) continue;
    current = current.flatMap((interval) => subtractOneInterval(interval, cut));
  }
  return current;
}

/**
 * Computes active strict study monitoring windows for a day by applying
 * Block 1 morning grace, explicit Block 2 study sub-blocks, prayer buffers,
 * and lesson suppressions.
 */
export function computeActiveStrictWindows(
  schedule: ScheduleResult,
  studySubBlocks: Interval[],
  lessons: Interval[],
  cfg: { morningGraceMin: number }
): StrictWindow[] {
  const blockByCode = new Map(schedule.blocks.map((b) => [b.code, b]));
  const bufferByName = new Map(
    schedule.prayerBuffers.map((b) => [b.name.toLowerCase(), b])
  );

  const windows: StrictWindow[] = [];

  const appendFiltered = (
    blockCode: BlockCode,
    baseIntervals: Interval[],
    extraExclusions: Interval[]
  ) => {
    const filtered = subtractIntervals(baseIntervals, [...extraExclusions, ...lessons]);
    for (const interval of filtered) {
      windows.push({ blockCode, startMin: interval.startMin, endMin: interval.endMin });
    }
  };

  const block1 = blockByCode.get('block_1');
  if (block1) {
    const b1Start = block1.startMin + cfg.morningGraceMin;
    const fajrBuffer = bufferByName.get('fajr');
    appendFiltered(
      'block_1',
      [{ startMin: b1Start, endMin: block1.endMin }],
      fajrBuffer ? [fajrBuffer] : []
    );
  }

  const block2 = blockByCode.get('block_2');
  if (block2 && studySubBlocks.length > 0) {
    const overlapping = studySubBlocks
      .map((sub) => intersectInterval(sub, block2))
      .filter((item): item is Interval => item !== null);
    const dhuhrBuffer = bufferByName.get('dhuhr');
    appendFiltered(
      'block_2',
      mergeIntervals(overlapping),
      dhuhrBuffer ? [dhuhrBuffer] : []
    );
  }

  const block3 = blockByCode.get('block_3');
  if (block3) {
    const b3Exclusions = ['maghrib', 'isha']
      .map((name) => bufferByName.get(name))
      .filter((b): b is PrayerBuffer => Boolean(b));
    appendFiltered(
      'block_3',
      [{ startMin: block3.startMin + PRAYER_BUFFER_DURATION_MIN, endMin: block3.endMin }],
      b3Exclusions
    );
  }

  return windows.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}
