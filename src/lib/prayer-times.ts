import {
  CalculationMethod,
  type CalculationParameters,
  Coordinates,
  PrayerTimes,
} from 'adhan';
import type { PrayerName } from '@/db/schema';
import { getCairoMinutes, parseHHMM } from './time';

export interface PrayerMinutes {
  fajr: number;
  sunrise: number;
  dhuhr: number;
  asr: number;
  maghrib: number;
  isha: number;
}

export interface PrayerConfig {
  lat: number;
  lng: number;
  method: number;
  globalOffsetMin: number;
  offsets?: Partial<Record<PrayerName, number>>;
}

type PrayerKey = keyof PrayerMinutes;

const PRAYER_ENTRIES: ReadonlyArray<{ key: PrayerKey; name: PrayerName }> = [
  { key: 'fajr', name: 'Fajr' },
  { key: 'sunrise', name: 'Sunrise' },
  { key: 'dhuhr', name: 'Dhuhr' },
  { key: 'asr', name: 'Asr' },
  { key: 'maghrib', name: 'Maghrib' },
  { key: 'isha', name: 'Isha' },
];

const ADHAN_METHOD_FACTORIES: Record<number, () => CalculationParameters> = {
  1: CalculationMethod.Karachi,
  2: CalculationMethod.NorthAmerica,
  3: CalculationMethod.MuslimWorldLeague,
  4: CalculationMethod.UmmAlQura,
  5: CalculationMethod.Egyptian,
  7: CalculationMethod.Tehran,
  9: CalculationMethod.Kuwait,
  10: CalculationMethod.Qatar,
  11: CalculationMethod.Singapore,
  13: CalculationMethod.Turkey,
  15: CalculationMethod.MoonsightingCommittee,
  16: CalculationMethod.Dubai,
};

const ALADHAN_TIMEOUT_MS = 5000;

function parseDateParts(dateKey: string): { year: number; month: number; day: number } {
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

function clampDayMinutes(min: number): number {
  return Math.max(0, Math.min(1439, Math.round(min)));
}

function applyPrayerOffsets(base: PrayerMinutes, cfg: PrayerConfig): PrayerMinutes {
  const globalOffset = cfg.globalOffsetMin ?? 0;
  const result = {} as PrayerMinutes;
  for (const { key, name } of PRAYER_ENTRIES) {
    const perPrayerOffset = cfg.offsets?.[name] ?? 0;
    result[key] = clampDayMinutes(base[key] + globalOffset + perPrayerOffset);
  }
  return result;
}

/**
 * Parses an Aladhan timing string such as "05:05 (EEST)" or "18:19"
 * into minutes since midnight (0..1439).
 */
export function parseAladhanTime(raw: string): number {
  if (typeof raw !== 'string') {
    throw new Error('Prayer time must be a string');
  }
  const match = /^(\d{1,2}:\d{2})(?:\s*\([^)]*\))?$/.exec(raw.trim());
  if (!match) {
    throw new Error(`Invalid Aladhan prayer time "${raw}"`);
  }
  return parseHHMM(match[1]);
}

/**
 * Computes prayer times locally via `adhan` and converts UTC solar instants
 * to Africa/Cairo minutes since midnight, independent of host OS timezone.
 */
export function computeAdhanFallback(dateKey: string, cfg: PrayerConfig): PrayerMinutes {
  const { year, month, day } = parseDateParts(dateKey);
  // adhan reads local getFullYear/getMonth/getDate from the passed Date object
  const localCalendarDate = new Date(year, month - 1, day);
  const coordinates = new Coordinates(cfg.lat, cfg.lng);
  const paramsFactory = ADHAN_METHOD_FACTORIES[cfg.method] ?? CalculationMethod.Egyptian;
  const params = paramsFactory();
  const pt = new PrayerTimes(coordinates, localCalendarDate, params);

  const base = {} as PrayerMinutes;
  for (const { key } of PRAYER_ENTRIES) {
    const instant = pt[key];
    if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
      throw new Error(`adhan failed to compute "${key}" for ${dateKey}`);
    }
    base[key] = getCairoMinutes(instant);
  }

  return applyPrayerOffsets(base, cfg);
}

interface AladhanResponse {
  data?: {
    timings?: Partial<Record<PrayerName, unknown>>;
  };
}

/**
 * Resolves daily prayer times from Aladhan API for a Cairo dateKey (YYYY-MM-DD),
 * falling back to local `adhan` calculation on network/API/parse failure.
 */
export async function resolveDailyPrayerTimes(
  dateKey: string,
  cfg: PrayerConfig,
  fetchImpl: typeof fetch = fetch
): Promise<PrayerMinutes> {
  const { year, month, day } = parseDateParts(dateKey);
  const ddmmyyyy = `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`;
  const url =
    `https://api.aladhan.com/v1/timings/${ddmmyyyy}` +
    `?latitude=${encodeURIComponent(cfg.lat)}` +
    `&longitude=${encodeURIComponent(cfg.lng)}` +
    `&method=${encodeURIComponent(cfg.method)}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ALADHAN_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Aladhan HTTP ${response.status}`);
    }

    const payload = (await response.json()) as AladhanResponse;
    const timings = payload?.data?.timings;
    if (!timings || typeof timings !== 'object') {
      throw new Error('Aladhan response missing data.timings');
    }

    const base = {} as PrayerMinutes;
    for (const { key, name } of PRAYER_ENTRIES) {
      const rawValue = timings[name];
      if (typeof rawValue !== 'string') {
        throw new Error(`Aladhan response missing timing for ${name}`);
      }
      base[key] = parseAladhanTime(rawValue);
    }

    return applyPrayerOffsets(base, cfg);
  } catch {
    return computeAdhanFallback(dateKey, cfg);
  } finally {
    clearTimeout(timeoutId);
  }
}
