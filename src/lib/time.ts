export const CAIRO_TZ = 'Africa/Cairo';

const cairoFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAIRO_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface CairoParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  yearStr: string;
  monthStr: string;
  dayStr: string;
}

function getCairoParts(date: Date): CairoParts {
  const parts = cairoFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    yearStr: map.year,
    monthStr: map.month,
    dayStr: map.day,
  };
}

function parseDateKey(dateKey: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    throw new Error(`Invalid dateKey "${dateKey}": expected YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar dateKey "${dateKey}"`);
  }
  return { year, month, day };
}

/** Returns the YYYY-MM-DD calendar date key in Africa/Cairo. */
export function getCairoDateKey(date: Date = new Date()): string {
  const { yearStr, monthStr, dayStr } = getCairoParts(date);
  return `${yearStr}-${monthStr}-${dayStr}`;
}

/** Returns minutes elapsed since 00:00 in Africa/Cairo (0..1439). */
export function getCairoMinutes(date: Date = new Date()): number {
  const { hour, minute } = getCairoParts(date);
  return hour * 60 + minute;
}

/** Returns exact seconds elapsed since 00:00 in Africa/Cairo (0..86399). */
export function getCairoSecondsOfDay(date: Date = new Date()): number {
  const { hour, minute, second } = getCairoParts(date);
  return hour * 3600 + minute * 60 + second;
}

/** Adds deltaDays calendar days to a YYYY-MM-DD dateKey. */
export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  if (!Number.isInteger(deltaDays)) {
    throw new Error(`deltaDays must be an integer, got ${deltaDays}`);
  }
  const { year, month, day } = parseDateKey(dateKey);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Adds deltaMonths calendar months to a YYYY-MM-DD dateKey, clamping the day. */
export function addMonthsToDateKey(dateKey: string, deltaMonths: number): string {
  if (!Number.isInteger(deltaMonths)) {
    throw new Error(`deltaMonths must be an integer, got ${deltaMonths}`);
  }
  const { year, month, day } = parseDateKey(dateKey);
  const target = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  const y = target.getUTCFullYear();
  const m = target.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = Math.min(day, lastDay);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Parses an HH:MM string (00:00..23:59) into minutes since midnight. */
export function parseHHMM(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) {
    throw new Error(`Invalid HH:MM string "${hhmm}"`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Out-of-range HH:MM string "${hhmm}"`);
  }
  return hours * 60 + minutes;
}

/** Formats minutes since midnight as zero-padded HH:MM (wrapped modulo 1440). */
export function formatMinutesToHHMM(min: number): string {
  if (!Number.isFinite(min)) {
    throw new Error(`Minutes must be finite, got ${min}`);
  }
  const normalized = ((Math.trunc(min) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Converts an Africa/Cairo local dateKey and minutes since midnight to a UTC Date,
 * iterating offset adjustments to handle standard (+02:00) and DST (+03:00) transitions.
 */
export function cairoDateTimeToUtc(dateKey: string, minutes: number): Date {
  if (!Number.isFinite(minutes)) {
    throw new Error(`Minutes must be finite, got ${minutes}`);
  }
  const { year, month, day } = parseDateKey(dateKey);
  const targetWallMs = Date.UTC(year, month - 1, day, 0, Math.trunc(minutes), 0, 0);

  let guessMs = targetWallMs - 2 * 60 * 60 * 1000;
  for (let i = 0; i < 4; i++) {
    const actual = getCairoParts(new Date(guessMs));
    const actualWallMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    const diff = targetWallMs - actualWallMs;
    if (diff === 0) {
      break;
    }
    guessMs += diff;
  }

  return new Date(guessMs);
}

/**
 * Resolves the effective end timestamp of a study session. Unclosed sessions
 * from past logical days (`sessionDateKey < todayKey`) are capped at that day's
 * end (`dayEndAt`, i.e. next Fajr / shifted-day Fajr; falls back to 23:59:59 Cairo
 * when omitted) and at `reportSentAt` when earlier, so historical totals never
 * overflow into the next logical day.
 */
export function computeBoundedSessionEnd(
  sessionDateKey: string,
  startedAt: Date,
  endedAt: Date | null,
  now: Date,
  todayKey: string,
  reportSentAt?: Date | null,
  dayEndAt?: Date | null
): Date {
  if (endedAt) {
    return endedAt;
  }
  if (sessionDateKey >= todayKey) {
    return now;
  }

  const fallbackEndOfDayMs = cairoDateTimeToUtc(sessionDateKey, 1439).getTime() + 59_000;
  const logicalDayEndMs = dayEndAt ? dayEndAt.getTime() : fallbackEndOfDayMs;
  let maxCloseMs = Math.min(logicalDayEndMs, now.getTime());
  if (reportSentAt) {
    maxCloseMs = Math.min(maxCloseMs, reportSentAt.getTime());
  }
  return new Date(Math.max(startedAt.getTime(), maxCloseMs));
}

/** Computes bounded integer elapsed seconds for a study session against `todayKey`. */
export function computeBoundedSessionSeconds(
  sessionDateKey: string,
  startedAt: Date,
  endedAt: Date | null,
  now: Date,
  todayKey: string,
  reportSentAt?: Date | null,
  dayEndAt?: Date | null
): number {
  const effectiveEnd = computeBoundedSessionEnd(
    sessionDateKey,
    startedAt,
    endedAt,
    now,
    todayKey,
    reportSentAt,
    dayEndAt
  );
  return Math.max(0, Math.floor((effectiveEnd.getTime() - startedAt.getTime()) / 1000));
}
