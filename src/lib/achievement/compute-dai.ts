import type { AchievementTier } from '@/db/schema';
import { DEFAULT_DAI_CONFIG } from './default-config';
import type {
  AchievementSourceBundle,
  DaiCategoryBreakdown,
  DaiCategoryKey,
  DaiConfig,
  DaiResult,
} from './types';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function deriveAchievementTier(score: number): AchievementTier {
  const safe = Math.max(0, Math.min(100, Math.round(score)));
  if (safe >= 85) return 'excellent';
  if (safe >= 70) return 'good';
  if (safe >= 60) return 'pass';
  if (safe >= 40) return 'weak';
  return 'failing';
}

export function tierLabelArabic(tier: AchievementTier): string {
  switch (tier) {
    case 'excellent':
      return 'ممتاز';
    case 'good':
      return 'جيد';
    case 'pass':
      return 'ناجح بالحد';
    case 'weak':
      return 'مقصّر';
    case 'failing':
      return 'تعثّر';
  }
}

/**
 * Pure DAI v1 calculator (0..100 integer).
 * Mandatory categories (prayers, study) are always active; optional categories
 * with no data are excluded and weights are renormalized proportionally.
 */
export function computeDai(
  bundle: AchievementSourceBundle,
  config: DaiConfig = DEFAULT_DAI_CONFIG,
): DaiResult {
  const w = config.weights;

  const prayersTotal = Math.max(1, bundle.prayersTotal);
  const prayersRatio = clamp01(bundle.prayersDone / prayersTotal);

  const studyTarget = Math.max(1, config.studyTargetMin);
  const studyRatio = clamp01(bundle.effectiveStudyMin / studyTarget);

  const habitWeightSum = bundle.nonPrayerHabits.reduce((acc, h) => acc + Math.max(0, h.weight), 0);
  const habitsActive = habitWeightSum > 0;
  const habitsDoneWeight = habitsActive
    ? bundle.nonPrayerHabits.reduce((acc, h) => acc + (h.done ? Math.max(0, h.weight) : 0), 0)
    : 0;
  const habitsRatio = habitsActive ? clamp01(habitsDoneWeight / habitWeightSum) : 0;

  const tasksActive = bundle.topTasksTotal > 0;
  const tasksRatio = tasksActive ? clamp01(bundle.topTasksDone / bundle.topTasksTotal) : 0;

  const muhasabaRatio =
    bundle.muhasabaStatus === 'evaluated'
      ? 1.0
      : bundle.muhasabaStatus === 'minimal'
        ? 0.6
        : bundle.muhasabaStatus === 'draft'
          ? 0.3
          : 0;

  const disciplineActive =
    bundle.hasDeviceTelemetry ||
    bundle.tamperSignals > 0 ||
    bundle.shieldOfflineOverGrace ||
    bundle.curfewViolated ||
    bundle.runawaySessionCount > 0;

  let disciplineRatio = 1.0;
  let excessPenalty = 0;
  if (bundle.hasDeviceTelemetry && bundle.distractingMin > bundle.budgetMin) {
    const excessMin = bundle.distractingMin - bundle.budgetMin;
    const budgetBase = Math.max(1, bundle.budgetMin);
    excessPenalty = Math.min(0.5, (0.5 * excessMin) / budgetBase);
    disciplineRatio -= excessPenalty;
  }
  const tamperPenalty = Math.min(0.75, Math.max(0, bundle.tamperSignals) * 0.25);
  disciplineRatio -= tamperPenalty;
  if (bundle.shieldOfflineOverGrace) disciplineRatio -= 0.5;
  if (bundle.curfewViolated) disciplineRatio -= 0.25;
  if (bundle.runawaySessionCount > 0) disciplineRatio -= 0.1 * Math.min(3, bundle.runawaySessionCount);
  disciplineRatio = clamp01(disciplineRatio);

  const rawCategories: Array<{
    key: DaiCategoryKey;
    weight: number;
    active: boolean;
    ratio: number;
    detail: Record<string, number | string | boolean | null>;
  }> = [
    {
      key: 'prayers',
      weight: Math.max(0, w.prayers),
      active: true,
      ratio: prayersRatio,
      detail: { done: bundle.prayersDone, total: prayersTotal },
    },
    {
      key: 'study',
      weight: Math.max(0, w.study),
      active: true,
      ratio: studyRatio,
      detail: { minutes: Math.round(bundle.effectiveStudyMin), targetMin: studyTarget },
    },
    {
      key: 'habits',
      weight: Math.max(0, w.habits),
      active: habitsActive,
      ratio: habitsRatio,
      detail: { doneWeight: habitsDoneWeight, totalWeight: habitWeightSum },
    },
    {
      key: 'topTasks',
      weight: Math.max(0, w.topTasks),
      active: tasksActive,
      ratio: tasksRatio,
      detail: { done: bundle.topTasksDone, total: bundle.topTasksTotal },
    },
    {
      key: 'muhasaba',
      weight: Math.max(0, w.muhasaba),
      active: true,
      ratio: muhasabaRatio,
      detail: { status: bundle.muhasabaStatus },
    },
    {
      key: 'discipline',
      weight: Math.max(0, w.discipline),
      active: disciplineActive,
      ratio: disciplineRatio,
      detail: {
        hasTelemetry: bundle.hasDeviceTelemetry,
        distractingMin: Math.round(bundle.distractingMin),
        budgetMin: Math.round(bundle.budgetMin),
        excessPenalty: Number(excessPenalty.toFixed(3)),
        tamperSignals: bundle.tamperSignals,
        offlineOverGrace: bundle.shieldOfflineOverGrace,
        curfewViolated: bundle.curfewViolated,
        runawaySessions: bundle.runawaySessionCount,
      },
    },
  ];

  const activeWeightSum = rawCategories.reduce((acc, c) => acc + (c.active ? c.weight : 0), 0);
  const safeDenom = activeWeightSum > 0 ? activeWeightSum : 1;

  let total = 0;
  const categories = {} as Record<DaiCategoryKey, DaiCategoryBreakdown>;
  for (const c of rawCategories) {
    const weightedPoints = c.active ? (100 * c.weight * c.ratio) / safeDenom : 0;
    total += weightedPoints;
    categories[c.key] = {
      key: c.key,
      weight: c.weight,
      active: c.active,
      ratio: Number(c.ratio.toFixed(4)),
      weightedPoints: Number(weightedPoints.toFixed(2)),
      detail: c.detail,
    };
  }

  const score = Math.max(0, Math.min(100, Math.round(total)));
  const tier = deriveAchievementTier(score);

  return {
    dateKey: bundle.dateKey,
    score,
    tier,
    passed: score >= config.passThreshold,
    activeWeightSum,
    categories,
  };
}
