import type { DaiConfig } from './types';

export const DEFAULT_PRODUCTIVE_ALLOW_DOMAINS: readonly string[] = [
  'github.com',
  'githubusercontent.com',
  'githubassets.com',
  'gist.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'stackoverflow.com',
  'stackexchange.com',
  'askubuntu.com',
  'serverfault.com',
  'developer.mozilla.org',
  'mozilla.org',
  'learn.microsoft.com',
  'docs.github.com',
  'docs.python.org',
  'nodejs.org',
  'developer.android.com',
  'kotlinlang.org',
  'react.dev',
  'nextjs.org',
  'typescriptlang.org',
  'tailwindcss.com',
  'wikipedia.org',
  'wikimedia.org',
  'archive.org',
];

export const DEFAULT_FOCUS_BLOCK_DOMAINS: readonly string[] = [
  'youtube.com/shorts',
  'instagram.com',
  'tiktok.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  // Consumer AI-chat apps count against the same daily distraction budget;
  // devices block them once the budget is exhausted (shield overLimit).
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
  'gemini.google.com',
  'aistudio.google.com',
  'perplexity.ai',
  'deepseek.com',
  'copilot.microsoft.com',
  'character.ai',
  'poe.com',
  'grok.com',
  'x.ai',
];

export const DEFAULT_RULES_VERSION = 'rules-2027-01-01-v1';

export const DEFAULT_DAI_CONFIG: DaiConfig = {
  weights: {
    prayers: 25,
    study: 30,
    habits: 15,
    topTasks: 10,
    muhasaba: 10,
    discipline: 10,
  },
  studyTargetMin: 360,
  passThreshold: 60,
  debtPerPoint: 1,
  maxDailyRepay: 30,
  baseLeisureCapMin: 60,
  floorLeisureCapMin: 10,
  bonusCapMin: 15,
  curfewOffsets: {
    standard: 0,
    weak: 30,
    failing: 60,
  },
  blocklistTierRules: {
    allowDomains: [...DEFAULT_PRODUCTIVE_ALLOW_DOMAINS],
    focusBlockDomains: [...DEFAULT_FOCUS_BLOCK_DOMAINS],
  },
  version: 1,
};

export function mergeWithDefaultDaiConfig(row?: Partial<{
  weightsJson: DaiConfig['weights'] | null;
  studyTargetMin: number | null;
  passThreshold: number | null;
  debtPerPoint: number | null;
  maxDailyRepay: number | null;
  baseLeisureCapMin: number | null;
  floorLeisureCapMin: number | null;
  bonusCapMin: number | null;
  curfewOffsetsJson: DaiConfig['curfewOffsets'] | null;
  blocklistTierRulesJson: DaiConfig['blocklistTierRules'] | null;
  version: number | null;
}> | null): DaiConfig {
  if (!row) return { ...DEFAULT_DAI_CONFIG, weights: { ...DEFAULT_DAI_CONFIG.weights }, curfewOffsets: { ...DEFAULT_DAI_CONFIG.curfewOffsets }, blocklistTierRules: { allowDomains: [...DEFAULT_PRODUCTIVE_ALLOW_DOMAINS], focusBlockDomains: [...DEFAULT_FOCUS_BLOCK_DOMAINS] } };

  const customAllow = Array.isArray(row.blocklistTierRulesJson?.allowDomains)
    ? row.blocklistTierRulesJson.allowDomains.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
    : [];
  const allowMerged = Array.from(new Set([...DEFAULT_PRODUCTIVE_ALLOW_DOMAINS, ...customAllow]));
  const focusBlocks =
    Array.isArray(row.blocklistTierRulesJson?.focusBlockDomains) &&
    row.blocklistTierRulesJson.focusBlockDomains.length > 0
      ? row.blocklistTierRulesJson.focusBlockDomains.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
      : [...DEFAULT_FOCUS_BLOCK_DOMAINS];

  return {
    weights: {
      ...DEFAULT_DAI_CONFIG.weights,
      ...(row.weightsJson ?? {}),
    },
    studyTargetMin:
      typeof row.studyTargetMin === 'number' && row.studyTargetMin > 0
        ? Math.round(row.studyTargetMin)
        : DEFAULT_DAI_CONFIG.studyTargetMin,
    passThreshold:
      typeof row.passThreshold === 'number' && row.passThreshold >= 1 && row.passThreshold <= 100
        ? Math.round(row.passThreshold)
        : DEFAULT_DAI_CONFIG.passThreshold,
    debtPerPoint:
      typeof row.debtPerPoint === 'number' && row.debtPerPoint >= 0 && row.debtPerPoint <= 5
        ? row.debtPerPoint
        : DEFAULT_DAI_CONFIG.debtPerPoint,
    maxDailyRepay:
      typeof row.maxDailyRepay === 'number' && row.maxDailyRepay >= 0
        ? Math.round(row.maxDailyRepay)
        : DEFAULT_DAI_CONFIG.maxDailyRepay,
    baseLeisureCapMin:
      typeof row.baseLeisureCapMin === 'number' && row.baseLeisureCapMin >= 10
        ? Math.round(row.baseLeisureCapMin)
        : DEFAULT_DAI_CONFIG.baseLeisureCapMin,
    floorLeisureCapMin:
      typeof row.floorLeisureCapMin === 'number' && row.floorLeisureCapMin >= 0
        ? Math.round(row.floorLeisureCapMin)
        : DEFAULT_DAI_CONFIG.floorLeisureCapMin,
    bonusCapMin:
      typeof row.bonusCapMin === 'number' && row.bonusCapMin >= 0
        ? Math.round(row.bonusCapMin)
        : DEFAULT_DAI_CONFIG.bonusCapMin,
    curfewOffsets: {
      ...DEFAULT_DAI_CONFIG.curfewOffsets,
      ...(row.curfewOffsetsJson ?? {}),
    },
    blocklistTierRules: {
      allowDomains: allowMerged,
      focusBlockDomains: focusBlocks,
    },
    version: typeof row.version === 'number' && row.version >= 1 ? row.version : 1,
  };
}
