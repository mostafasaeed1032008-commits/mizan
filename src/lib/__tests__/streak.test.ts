import { describe, expect, it } from 'vitest';
import { computeStreakSummary } from '../streak';
import type { ReportArchiveItem } from '../ui-types';

function makeDay(dateKey: string, soloXpSeconds: number): ReportArchiveItem {
  return {
    dateKey,
    soloXpSeconds,
    targetMinutes: 360,
    percentage: soloXpSeconds > 0 ? 50 : 0,
    neglectCount: 0,
    isExcused: false,
    reportSent: true,
    telegramDelivered: false,
  } as ReportArchiveItem;
}

describe('computeStreakSummary (single source of truth)', () => {
  it('keeps yesterday-ending streak alive before studying today and extends it once live study starts', () => {
    const archive = [
      makeDay('2026-12-22', 3600),
      makeDay('2026-12-23', 5400),
      makeDay('2026-12-24', 1800),
    ];

    expect(computeStreakSummary(archive, 0, '2026-12-25')).toEqual({
      currentStreak: 3,
      bestStreak: 3,
    });
    expect(computeStreakSummary(archive, 600, '2026-12-25')).toEqual({
      currentStreak: 4,
      bestStreak: 4,
    });
  });

  it('resets current streak when a full day is missed while preserving bestStreak', () => {
    const archive = [
      makeDay('2026-12-10', 3600),
      makeDay('2026-12-11', 3600),
      makeDay('2026-12-12', 3600),
      makeDay('2026-12-13', 3600),
      makeDay('2026-12-14', 3600),
      makeDay('2026-12-24', 1200),
    ];

    expect(computeStreakSummary(archive, 0, '2026-12-25')).toEqual({
      currentStreak: 1,
      bestStreak: 5,
    });
  });
});
