import type {
  AchievementTier,
  BlocklistTierRules,
  CurfewTierOffsets,
  ScoreWeights,
} from '@/db/schema';

export type DaiCategoryKey = keyof ScoreWeights;

export interface DaiConfig {
  weights: ScoreWeights;
  studyTargetMin: number;
  passThreshold: number;
  debtPerPoint: number;
  maxDailyRepay: number;
  baseLeisureCapMin: number;
  floorLeisureCapMin: number;
  bonusCapMin: number;
  curfewOffsets: CurfewTierOffsets;
  blocklistTierRules: BlocklistTierRules;
  version: number;
}

export interface DaiCategoryBreakdown {
  key: DaiCategoryKey;
  weight: number;
  active: boolean;
  ratio: number; // 0..1
  weightedPoints: number;
  detail: Record<string, number | string | boolean | null>;
}

export interface AchievementSourceBundle {
  dateKey: string;
  prayersDone: number;
  prayersTotal: number; // usually 5
  effectiveStudyMin: number;
  nonPrayerHabits: Array<{ weight: number; done: boolean }>;
  topTasksDone: number;
  topTasksTotal: number;
  muhasabaStatus: 'evaluated' | 'minimal' | 'draft' | 'none';
  hasDeviceTelemetry: boolean;
  distractingMin: number;
  budgetMin: number;
  tamperSignals: number;
  shieldOfflineOverGrace: boolean;
  curfewViolated: boolean;
  runawaySessionCount: number;
}

export interface DaiResult {
  dateKey: string;
  score: number; // 0..100 integer
  tier: AchievementTier;
  passed: boolean;
  activeWeightSum: number;
  categories: Record<DaiCategoryKey, DaiCategoryBreakdown>;
}

export interface DebtSettlementInput {
  score: number;
  previousDebtMin: number;
  config: Pick<
    DaiConfig,
    'passThreshold' | 'debtPerPoint' | 'maxDailyRepay' | 'baseLeisureCapMin' | 'floorLeisureCapMin' | 'bonusCapMin'
  >;
}

export interface DebtSettlementResult {
  tier: AchievementTier;
  shortfallPts: number;
  debtAddedMin: number;
  debtRepaidMin: number;
  debtForgivenMin: number;
  bonusCapAddedMin: number;
  debtBalanceAfter: number;
  nextLeisureCapMin: number;
  nextDistractionBudgetMin: number;
  blocklistTier: 'standard' | 'strict' | 'hard';
  curfewExtraOffsetMin: number;
}

export interface SignedShieldPolicySection {
  rulesVersion: string;
  blocklistTier: 'standard' | 'strict' | 'hard';
  allowDomains: string[];
  focusBlockDomains: string[];
  youtubeMode: 'restricted' | 'shorts-block' | 'full-block';
  distractionBudgetMin: number;
}
