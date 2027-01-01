import { describe, expect, it } from 'vitest';
import {
  computeDai,
  DEFAULT_DAI_CONFIG,
  deriveAchievementTier,
  settleDailyDebt,
  signPolicyPayload,
  verifyPolicySignature,
  type AchievementSourceBundle,
} from '@/lib/achievement';
import {
  findForbiddenMobileKey,
  validateAndNormalizeMobileOps,
} from '@/app/api/v1/mobile/events/route';

describe('DAI v1 scoring engine', () => {
  it('reproduces the plan §3.4 worked example (77 good day)', () => {
    const bundle: AchievementSourceBundle = {
      dateKey: '2027-01-01',
      prayersDone: 4,
      prayersTotal: 5,
      effectiveStudyMin: 300,
      nonPrayerHabits: [
        { weight: 1, done: true },
        { weight: 1, done: true },
        { weight: 1, done: true },
        { weight: 1, done: true },
        { weight: 1, done: false },
      ],
      topTasksDone: 2,
      topTasksTotal: 3,
      muhasabaStatus: 'minimal',
      hasDeviceTelemetry: true,
      distractingMin: 90,
      budgetMin: 60, // excess 30/60 => -0.25 => ratio 0.75
      tamperSignals: 0,
      shieldOfflineOverGrace: false,
      curfewViolated: false,
      runawaySessionCount: 0,
    };

    const result = computeDai(bundle, DEFAULT_DAI_CONFIG);
    expect(result.score).toBe(77);
    expect(result.tier).toBe('good');
    expect(result.passed).toBe(true);
  });

  it('excludes inactive optional categories and renormalizes weights', () => {
    const bundle: AchievementSourceBundle = {
      dateKey: '2027-01-01',
      prayersDone: 5,
      prayersTotal: 5,
      effectiveStudyMin: 360,
      nonPrayerHabits: [],
      topTasksDone: 0,
      topTasksTotal: 0,
      muhasabaStatus: 'evaluated',
      hasDeviceTelemetry: false,
      distractingMin: 0,
      budgetMin: 60,
      tamperSignals: 0,
      shieldOfflineOverGrace: false,
      curfewViolated: false,
      runawaySessionCount: 0,
    };

    const result = computeDai(bundle, DEFAULT_DAI_CONFIG);
    expect(result.activeWeightSum).toBe(65); // prayers(25) + study(30) + muhasaba(10)
    expect(result.score).toBe(100);
    expect(result.tier).toBe('excellent');
  });

  it('penalizes tamper, offline grace violation, and curfew without exceeding bounds', () => {
    const bundle: AchievementSourceBundle = {
      dateKey: '2027-01-01',
      prayersDone: 3,
      prayersTotal: 5,
      effectiveStudyMin: 90,
      nonPrayerHabits: [{ weight: 1, done: false }],
      topTasksDone: 0,
      topTasksTotal: 2,
      muhasabaStatus: 'none',
      hasDeviceTelemetry: true,
      distractingMin: 120,
      budgetMin: 60,
      tamperSignals: 2,
      shieldOfflineOverGrace: true,
      curfewViolated: true,
      runawaySessionCount: 1,
    };

    const result = computeDai(bundle, DEFAULT_DAI_CONFIG);
    expect(result.categories.discipline.ratio).toBe(0);
    expect(result.score).toBe(23);
    expect(result.tier).toBe('failing');
    expect(result.passed).toBe(false);
  });

  it('derives tier boundaries accurately', () => {
    expect(deriveAchievementTier(85)).toBe('excellent');
    expect(deriveAchievementTier(84)).toBe('good');
    expect(deriveAchievementTier(70)).toBe('good');
    expect(deriveAchievementTier(60)).toBe('pass');
    expect(deriveAchievementTier(59)).toBe('weak');
    expect(deriveAchievementTier(40)).toBe('weak');
    expect(deriveAchievementTier(39)).toBe('failing');
  });
});

describe('discipline debt & adaptive policy limits', () => {
  it('adds debt and tightens limits when below 60%', () => {
    const settled = settleDailyDebt({
      score: 34,
      previousDebtMin: 0,
      config: DEFAULT_DAI_CONFIG,
    });
    expect(settled.shortfallPts).toBe(26);
    expect(settled.debtAddedMin).toBe(26);
    expect(settled.debtBalanceAfter).toBe(26);
    expect(settled.nextLeisureCapMin).toBe(34);
    expect(settled.nextDistractionBudgetMin).toBe(30);
    expect(settled.blocklistTier).toBe('hard');
    expect(settled.curfewExtraOffsetMin).toBe(60);
  });

  it('forgives 50% debt and grants bonus cap on excellent days (>=85)', () => {
    const settled = settleDailyDebt({
      score: 90,
      previousDebtMin: 40,
      config: DEFAULT_DAI_CONFIG,
    });
    expect(settled.debtForgivenMin).toBe(20);
    expect(settled.debtBalanceAfter).toBe(20);
    expect(settled.nextLeisureCapMin).toBe(75);
    expect(settled.blocklistTier).toBe('standard');
  });

  it('caps daily repayment and respects floor cap', () => {
    const settled = settleDailyDebt({
      score: 50,
      previousDebtMin: 120,
      config: DEFAULT_DAI_CONFIG,
    });
    expect(settled.debtRepaidMin).toBe(30);
    expect(settled.debtBalanceAfter).toBe(100);
    expect(settled.nextLeisureCapMin).toBe(30);
  });
});

describe('signed shield policy HMAC helpers', () => {
  it('produces deterministic signatures regardless of key insertion order', () => {
    const secret = 'unit-test-signing-secret-123456';
    const a = { dateKey: '2027-01-01', tier: 'pass', nested: { b: 2, a: 1 } };
    const b = { nested: { a: 1, b: 2 }, tier: 'pass', dateKey: '2027-01-01' };

    const sigA = signPolicyPayload(a, secret);
    const sigB = signPolicyPayload(b, secret);
    expect(sigA).toBeTruthy();
    expect(sigA).toBe(sigB);
    expect(verifyPolicySignature(b, sigA, secret)).toBe(true);
    expect(verifyPolicySignature({ ...b, tier: 'excellent' }, sigA, secret)).toBe(false);
  });
});

describe('extended mobile/shield event validation', () => {
  it('accepts shield_tamper, policy_ack, shield_heartbeat, and shield_false_positive', () => {
    const res = validateAndNormalizeMobileOps([
      {
        opId: '11111111-1111-4111-8111-111111111111',
        opType: 'shield_tamper',
        payload: { kind: 'hosts_removed', detailCode: 'HOSTS_EMPTY' },
      },
      {
        opId: '22222222-2222-4222-8222-222222222222',
        opType: 'policy_ack',
        payload: { policyVersion: 'v1', rulesVersion: 'r1', result: 'applied' },
      },
      {
        opId: '33333333-3333-4333-8333-333333333333',
        opType: 'shield_heartbeat',
        payload: { hostsActive: true, extensionActive: true, watchdogActive: false, policyEnforced: true },
      },
      {
        opId: '44444444-4444-4444-8444-444444444444',
        opType: 'shield_false_positive',
        payload: { domain: 'github.com', ruleCode: 'KW_MATCH' },
      },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.ops).toHaveLength(4);
    }
  });

  it('rejects forbidden privacy keys including processName and invalid domains', () => {
    expect(findForbiddenMobileKey({ nested: { processName: 'chrome.exe' } })).toBe('processName');
    const bad = validateAndNormalizeMobileOps([
      {
        opId: '55555555-5555-4555-8555-555555555555',
        opType: 'shield_false_positive',
        payload: { domain: 'https://github.com/secret/path' },
      },
    ]);
    expect(bad.ok).toBe(false);
  });
});
