import { addDaysToDateKey } from './time';
import type { ReportArchiveItem } from './ui-types';

export interface StreakSummary {
  currentStreak: number;
  bestStreak: number;
}

/**
 * Single source of truth for study streak across Mizan (Today, Agenda,
 * DayStrip/XpChip, and Achievements). Counts consecutive calendar days with
 * `soloXpSeconds > 0`, including `todayDateKey` live when `liveXpSeconds > 0`.
 */
export function computeStreakSummary(
  reportArchive: ReadonlyArray<ReportArchiveItem>,
  liveXpSeconds: number,
  todayDateKey: string
): StreakSummary {
  const studiedSet = new Set<string>();
  for (const day of reportArchive) {
    if (day.soloXpSeconds > 0) {
      studiedSet.add(day.dateKey);
    }
  }
  if (liveXpSeconds > 0 && todayDateKey) {
    studiedSet.add(todayDateKey);
  }

  const ordered = [...studiedSet].sort();
  let bestStreak = 0;
  let running = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    if (i > 0 && addDaysToDateKey(ordered[i - 1], 1) === ordered[i]) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > bestStreak) {
      bestStreak = running;
    }
  }

  let currentStreak = 0;
  if (todayDateKey) {
    let cursor = todayDateKey;
    if (!studiedSet.has(cursor)) {
      cursor = addDaysToDateKey(todayDateKey, -1);
    }
    while (studiedSet.has(cursor)) {
      currentStreak += 1;
      cursor = addDaysToDateKey(cursor, -1);
    }
  }

  return { currentStreak, bestStreak };
}
