import { describe, expect, it } from 'vitest';
import {
  computeAiAccess,
  DEFAULT_AI_UNLOCK_STUDY_MIN,
  resolveStudyUnlockMin,
  sumStudyMinutesForPolicy,
} from '../ai-unlock';

describe('computeAiAccess (earn-before-use)', () => {
  it('locks AI before the study threshold and unlocks exactly at it', () => {
    const before = computeAiAccess({ studiedMinToday: DEFAULT_AI_UNLOCK_STUDY_MIN - 1 });
    expect(before.aiLockedByStudy).toBe(true);
    expect(before.aiUnlocked).toBe(false);
    expect(before.minutesToUnlock).toBe(1);

    const at = computeAiAccess({ studiedMinToday: DEFAULT_AI_UNLOCK_STUDY_MIN });
    expect(at.aiLockedByStudy).toBe(false);
    expect(at.aiUnlocked).toBe(true);
    expect(at.minutesToUnlock).toBe(0);
  });

  it('flags overLimit only when a positive budget is exhausted', () => {
    expect(
      computeAiAccess({ studiedMinToday: 120, distractionMinToday: 29, distractionBudgetMin: 30 })
        .overLimit
    ).toBe(false);
    expect(
      computeAiAccess({ studiedMinToday: 120, distractionMinToday: 30, distractionBudgetMin: 30 })
        .overLimit
    ).toBe(true);
    expect(
      computeAiAccess({ studiedMinToday: 120, distractionMinToday: 999, distractionBudgetMin: 0 })
        .overLimit
    ).toBe(false);
  });

  it('falls back to the default unlock threshold for invalid config values', () => {
    expect(resolveStudyUnlockMin(undefined)).toBe(DEFAULT_AI_UNLOCK_STUDY_MIN);
    expect(resolveStudyUnlockMin(0)).toBe(DEFAULT_AI_UNLOCK_STUDY_MIN);
    expect(resolveStudyUnlockMin(45)).toBe(45);
  });
});

describe('sumStudyMinutesForPolicy', () => {
  it('sums closed sessions and caps open/runaway sessions at 180 minutes like the DAI engine', () => {
    const now = new Date('2027-01-02T10:00:00.000Z');
    const total = sumStudyMinutesForPolicy(
      [
        { startedAt: new Date('2027-01-02T06:00:00.000Z'), endedAt: new Date('2027-01-02T07:30:00.000Z') }, // 90m
        { startedAt: new Date('2027-01-02T08:00:00.000Z'), endedAt: null }, // open 120m
        { startedAt: new Date('2027-01-02T00:00:00.000Z'), endedAt: new Date('2027-01-02T09:00:00.000Z') }, // 540m -> capped 180m
      ],
      now
    );
    expect(total).toBe(90 + 120 + 180);
  });

  it('ignores inverted or invalid sessions', () => {
    const now = new Date('2027-01-02T10:00:00.000Z');
    expect(
      sumStudyMinutesForPolicy(
        [{ startedAt: new Date('2027-01-02T09:00:00.000Z'), endedAt: new Date('2027-01-02T08:00:00.000Z') }],
        now
      )
    ).toBe(0);
  });
});
