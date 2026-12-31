export interface SleepRhythmInput {
  /** Today's Fajr time in Africa/Cairo minutes (0..1439). */
  fajrMin: number;
  /** Minutes before Fajr to wake up (0..180). */
  wakeOffsetMin: number;
  /** Target sleep duration in minutes (180..720). */
  sleepTargetMin: number;
  /** Current Africa/Cairo minutes of day (0..1439). */
  nowMin: number;
  /** Minutes before bedtime for the "phone out of room" reminder (default 30). */
  curfewOffsetMin?: number;
}

export interface SleepRhythmResult {
  wakeMin: number;
  bedtimeMin: number;
  curfewMin: number;
  sleepTargetMin: number;
  awakeTargetMin: number;
  sleepHours: number;
  awakeHours: number;
  /** Remaining minutes until next wake time if going to sleep right now (only shown when <= 10h away or after bedtime). */
  remainingSleepIfNowMin: number;
  isPastBedtime: boolean;
  isShortSleepIfNow: boolean;
}

export function wrapDayMinutes(min: number): number {
  return ((Math.round(min) % 1440) + 1440) % 1440;
}

export function formatClockHHMM(min: number): string {
  const m = wrapDayMinutes(min);
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function parseClockHHMM(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function clampSleepTargetMin(value: number): number {
  if (!Number.isFinite(value)) return 450;
  return Math.max(180, Math.min(720, Math.round(value)));
}

/** Given desired wake time & bedtime HH:MM, computes target sleep duration in minutes (180..720). */
export function bedtimeToSleepTargetMin(wakeMin: number, bedtimeHHMM: string): number | null {
  const parsed = parseClockHHMM(bedtimeHHMM);
  if (parsed === null) return null;
  const delta = wrapDayMinutes(wakeMin - parsed);
  // Treat 0 (exact same minute) or unrealistic spans outside 3h..12h by clamping cleanly.
  if (delta < 180 || delta > 720) {
    return clampSleepTargetMin(delta === 0 ? 480 : delta);
  }
  return delta;
}

/**
 * Pure 24-hour (1440 min) sleep-rhythm calculation:
 * `sleepTargetMin + awakeTargetMin === 1440` always.
 */
export function computeSleepRhythm(input: SleepRhythmInput): SleepRhythmResult {
  const curfewOffsetMin = Math.max(0, Math.min(180, Math.round(input.curfewOffsetMin ?? 30)));
  const sleepTargetMin = clampSleepTargetMin(input.sleepTargetMin);
  const awakeTargetMin = 1440 - sleepTargetMin;

  const wakeMin = wrapDayMinutes(input.fajrMin - input.wakeOffsetMin);
  const bedtimeMin = wrapDayMinutes(wakeMin - sleepTargetMin);
  const curfewMin = wrapDayMinutes(bedtimeMin - curfewOffsetMin);

  const nowMin = wrapDayMinutes(input.nowMin);
  const remainingSleepIfNowMin = wrapDayMinutes(wakeMin - nowMin);
  // Past bedtime means now is strictly between bedtime and wake time on the 24h ring.
  const isPastBedtime = remainingSleepIfNowMin > 0 && remainingSleepIfNowMin < sleepTargetMin;
  const isShortSleepIfNow = isPastBedtime && remainingSleepIfNowMin < sleepTargetMin - 15;

  return {
    wakeMin,
    bedtimeMin,
    curfewMin,
    sleepTargetMin,
    awakeTargetMin,
    sleepHours: Math.round((sleepTargetMin / 60) * 10) / 10,
    awakeHours: Math.round((awakeTargetMin / 60) * 10) / 10,
    remainingSleepIfNowMin,
    isPastBedtime,
    isShortSleepIfNow,
  };
}
