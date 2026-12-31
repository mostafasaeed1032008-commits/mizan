import {
  CORE_PILLAR_STANDARD_SLUGS,
  MIN_DAY_CAP_PER_WEEK_DEFAULT,
  type DayEvaluationSummary,
  type MuhasabaBranchState,
} from './types';

const CORE_PILLAR_SET = new Set<string>(CORE_PILLAR_STANDARD_SLUGS);

function isValidScoredEntry(entry: {
  state: MuhasabaBranchState;
  score: number | null;
}): entry is { state: 'scored'; score: number } {
  return (
    entry.state === 'scored' &&
    typeof entry.score === 'number' &&
    Number.isFinite(entry.score) &&
    entry.score >= 1 &&
    entry.score <= 10
  );
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Averages ONLY `state === 'scored'` rows with finite scores in `1..10`.
 * Strictly excludes `unmentioned` and `not_applicable`; returns `null` (never `0`)
 * when there are no scored branches.
 */
export function computeStandardAverage(
  scores: ReadonlyArray<{ state: MuhasabaBranchState; score: number | null }>,
): number | null {
  let sum = 0;
  let count = 0;
  for (const row of scores) {
    if (!isValidScoredEntry(row)) continue;
    sum += row.score;
    count += 1;
  }
  if (count === 0) return null;
  return roundToOneDecimal(sum / count);
}

/**
 * Computes day evaluation summary and the flexible core-pillar gate:
 * at least 1 `scored` branch in `worship`, `study`, OR `self_control`.
 * Never caps paper study by `stopwatch = 0`.
 */
export function computeDayEvaluationSummary(params: {
  branchScores: ReadonlyArray<{
    standardSlug: string;
    state: MuhasabaBranchState;
    score: number | null;
  }>;
  activeStandardsCount: number;
  passThresholdPct?: number;
  minStandardsCovered?: number;
}): DayEvaluationSummary {
  const passThresholdPct = params.passThresholdPct ?? 60;
  const minStandardsCovered = params.minStandardsCovered ?? 4;

  let sum = 0;
  let scoredBranchesCount = 0;
  const coveredStandards = new Set<string>();
  let passesCorePillarGate = false;

  for (const row of params.branchScores) {
    if (!isValidScoredEntry(row)) continue;
    sum += row.score;
    scoredBranchesCount += 1;
    coveredStandards.add(row.standardSlug);
    if (CORE_PILLAR_SET.has(row.standardSlug)) {
      passesCorePillarGate = true;
    }
  }

  if (scoredBranchesCount === 0) {
    return {
      avgScore: null,
      pct: null,
      scoredBranchesCount: 0,
      standardsCovered: 0,
      passesCorePillarGate: false,
      isPassing: false,
    };
  }

  const rawAvg = sum / scoredBranchesCount;
  const avgScore = roundToOneDecimal(rawAvg);
  const pct = roundToOneDecimal(avgScore * 10);
  const standardsCovered = coveredStandards.size;
  const requiredStandards = Math.max(
    1,
    Math.min(minStandardsCovered, Math.max(1, params.activeStandardsCount)),
  );

  const isPassing =
    passesCorePillarGate &&
    standardsCovered >= requiredStandards &&
    pct >= passThresholdPct;

  return {
    avgScore,
    pct,
    scoredBranchesCount,
    standardsCovered,
    passesCorePillarGate,
    isPassing,
  };
}

/**
 * Computes branch average and coverage percentage over `totalDays`.
 * `unmentioned` and `not_applicable` never dilute `avgScore`.
 */
export function computeBranchCoverageStats(
  rows: ReadonlyArray<{ state: MuhasabaBranchState; score: number | null }>,
  totalDays: number,
): { avgScore: number | null; scoredDays: number; totalDays: number; coveragePct: number } {
  const safeTotal = Math.max(0, Math.trunc(totalDays));
  const scoredRows = rows.filter(isValidScoredEntry);
  const scoredDays = scoredRows.length;
  const avgScore = computeStandardAverage(scoredRows);
  const coveragePct =
    safeTotal > 0 ? Math.min(100, Math.round((scoredDays / safeTotal) * 100)) : 0;

  return {
    avgScore,
    scoredDays,
    totalDays: safeTotal,
    coveragePct,
  };
}

/**
 * Returns `true` when adding another minimal check-in stays within the weekly cap
 * (default: `2` minimal days per week).
 */
export function isMinimalDayWithinWeeklyCap(
  usedMinimalDaysThisWeek: number,
  capPerWeek: number = MIN_DAY_CAP_PER_WEEK_DEFAULT,
): boolean {
  const safeUsed = Math.max(0, usedMinimalDaysThisWeek);
  const safeCap = Math.max(0, capPerWeek);
  return safeUsed < safeCap;
}
