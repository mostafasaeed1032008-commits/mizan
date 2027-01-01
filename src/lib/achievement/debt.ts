import { deriveAchievementTier } from './compute-dai';
import type { DebtSettlementInput, DebtSettlementResult } from './types';

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Pure debt settlement & adaptive shield limit calculation per plan §4.1–§4.2.
 * Prevents downward death spirals via capped daily repayment and forgiveness on excellence.
 */
export function settleDailyDebt(input: DebtSettlementInput): DebtSettlementResult {
  const score = clamp(Math.round(input.score), 0, 100);
  const prevDebt = Math.max(0, Math.round(input.previousDebtMin));
  const cfg = input.config;
  const tier = deriveAchievementTier(score);

  const shortfallPts = Math.max(0, cfg.passThreshold - score);
  const debtAddedMin = Math.round(shortfallPts * cfg.debtPerPoint);

  let debtForgivenMin = 0;
  let debtRepaidMin = 0;
  let bonusCapAddedMin = 0;

  if (score >= 85) {
    debtForgivenMin = Math.round(prevDebt * 0.5);
    bonusCapAddedMin = cfg.bonusCapMin;
  } else if (score >= 70) {
    debtRepaidMin = Math.round(Math.min(prevDebt, cfg.maxDailyRepay) * 0.5);
    bonusCapAddedMin = Math.min(5, cfg.bonusCapMin);
  } else if (score >= cfg.passThreshold) {
    debtRepaidMin = Math.round(Math.min(prevDebt, cfg.maxDailyRepay) * 0.5);
  } else {
    debtRepaidMin = Math.min(prevDebt, cfg.maxDailyRepay);
  }

  const debtBalanceAfter = Math.max(0, prevDebt + debtAddedMin - debtRepaidMin - debtForgivenMin);
  const baseCap = Math.max(cfg.floorLeisureCapMin, cfg.baseLeisureCapMin);
  const nextLeisureCapMin =
    score >= 85
      ? Math.min(baseCap + cfg.bonusCapMin, baseCap + bonusCapAddedMin)
      : score >= 70
        ? clamp(baseCap - debtRepaidMin + bonusCapAddedMin, cfg.floorLeisureCapMin, baseCap + cfg.bonusCapMin)
        : clamp(baseCap - Math.min(debtBalanceAfter, cfg.maxDailyRepay), cfg.floorLeisureCapMin, baseCap);

  const nextDistractionBudgetMin =
    tier === 'failing' ? 30 : tier === 'weak' ? 45 : 60;
  const blocklistTier: 'standard' | 'strict' | 'hard' =
    tier === 'failing' ? 'hard' : tier === 'weak' ? 'strict' : 'standard';
  const curfewExtraOffsetMin =
    tier === 'failing' ? 60 : tier === 'weak' ? 30 : 0;

  return {
    tier,
    shortfallPts,
    debtAddedMin,
    debtRepaidMin,
    debtForgivenMin,
    bonusCapAddedMin,
    debtBalanceAfter,
    nextLeisureCapMin,
    nextDistractionBudgetMin,
    blocklistTier,
    curfewExtraOffsetMin,
  };
}
