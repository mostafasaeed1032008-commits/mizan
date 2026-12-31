import { describe, expect, it } from 'vitest';
import {
  computeBranchCoverageStats,
  computeDayEvaluationSummary,
  computeStandardAverage,
  isMinimalDayWithinWeeklyCap,
} from '../scoring';

describe('muhasaba scoring engine', () => {
  it('excludes unmentioned and not_applicable from standard averages (never counts as 0)', () => {
    const avg = computeStandardAverage([
      { state: 'scored', score: 8 },
      { state: 'unmentioned', score: null },
      { state: 'not_applicable', score: null },
      { state: 'unmentioned', score: 0 }, // defensive: ignore non-scored even if polluted
      { state: 'scored', score: 6 },
      { state: 'scored', score: 7 },
      { state: 'scored', score: 7 },
    ]);
    expect(avg).toBe(7);
  });

  it('returns null (never 0) when a standard has zero scored branches', () => {
    expect(
      computeStandardAverage([
        { state: 'unmentioned', score: null },
        { state: 'not_applicable', score: null },
      ]),
    ).toBeNull();
    expect(computeStandardAverage([])).toBeNull();
  });

  it('ignores out-of-range or non-finite scores defensively', () => {
    expect(
      computeStandardAverage([
        { state: 'scored', score: 0 },
        { state: 'scored', score: 11 },
        { state: 'scored', score: Number.NaN },
        { state: 'scored', score: 9 },
      ]),
    ).toBe(9);
  });

  it('computes day pct = avg(scored) * 10 and passes core-pillar gate for worship, study, OR self_control', () => {
    for (const pillar of ['worship', 'study', 'self_control'] as const) {
      const summary = computeDayEvaluationSummary({
        branchScores: [
          { standardSlug: pillar, state: 'scored', score: 7 },
          { standardSlug: 'character', state: 'scored', score: 8 },
          { standardSlug: 'social', state: 'scored', score: 6 },
          { standardSlug: 'health', state: 'scored', score: 7 },
          { standardSlug: 'income', state: 'unmentioned', score: null },
        ],
        activeStandardsCount: 7,
      });
      expect(summary).toEqual({
        avgScore: 7,
        pct: 70,
        scoredBranchesCount: 4,
        standardsCovered: 4,
        passesCorePillarGate: true,
        isPassing: true,
      });
    }
  });

  it('fails core-pillar gate when 4 non-core standards are scored 10/10 but worship/study/self_control are unmentioned', () => {
    const summary = computeDayEvaluationSummary({
      branchScores: [
        { standardSlug: 'character', state: 'scored', score: 10 },
        { standardSlug: 'social', state: 'scored', score: 10 },
        { standardSlug: 'income', state: 'scored', score: 10 },
        { standardSlug: 'health', state: 'scored', score: 10 },
        { standardSlug: 'worship', state: 'unmentioned', score: null },
        { standardSlug: 'study', state: 'unmentioned', score: null },
        { standardSlug: 'self_control', state: 'not_applicable', score: null },
      ],
      activeStandardsCount: 7,
    });
    expect(summary.avgScore).toBe(10);
    expect(summary.pct).toBe(100);
    expect(summary.standardsCovered).toBe(4);
    expect(summary.passesCorePillarGate).toBe(false);
    expect(summary.isPassing).toBe(false);
  });

  it('caps minStandardsCovered to activeStandardsCount when fewer than 4 active standards exist', () => {
    const summary = computeDayEvaluationSummary({
      branchScores: [{ standardSlug: 'worship', state: 'scored', score: 8 }],
      activeStandardsCount: 1,
    });
    expect(summary.isPassing).toBe(true);
  });

  it('returns null avgScore/pct and isPassing=false when nothing is scored', () => {
    const summary = computeDayEvaluationSummary({
      branchScores: [{ standardSlug: 'worship', state: 'unmentioned', score: null }],
      activeStandardsCount: 7,
    });
    expect(summary).toEqual({
      avgScore: null,
      pct: null,
      scoredBranchesCount: 0,
      standardsCovered: 0,
      passesCorePillarGate: false,
      isPassing: false,
    });
  });

  it('computes branch coverage stats accurately without diluting avgScore', () => {
    const rows = [
      ...Array.from({ length: 18 }, () => ({ state: 'scored' as const, score: 8 })),
      ...Array.from({ length: 12 }, () => ({ state: 'unmentioned' as const, score: null })),
    ];
    expect(computeBranchCoverageStats(rows, 30)).toEqual({
      avgScore: 8,
      scoredDays: 18,
      totalDays: 30,
      coveragePct: 60,
    });
  });

  it('minimal-day cap allows exactly 2/week by default and blocks the 3rd', () => {
    expect(isMinimalDayWithinWeeklyCap(0)).toBe(true);
    expect(isMinimalDayWithinWeeklyCap(1)).toBe(true);
    expect(isMinimalDayWithinWeeklyCap(2)).toBe(false);
    expect(isMinimalDayWithinWeeklyCap(3)).toBe(false);
    expect(isMinimalDayWithinWeeklyCap(2, 3)).toBe(true);
  });
});
