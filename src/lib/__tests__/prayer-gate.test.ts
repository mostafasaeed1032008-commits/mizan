import { describe, expect, it } from 'vitest';
import { findPendingPrayer } from '../prayer-gate';

const prayers = { fajr: 300, dhuhr: 700, asr: 880, maghrib: 1020, isha: 1110 };
const habit = (key: string, completed = false) => ({ key, completed });

describe('findPendingPrayer', () => {
  it('is quiet before fajr', () => {
    expect(findPendingPrayer(prayers, [habit('prayer_fajr')], 299)).toBeNull();
  });
  it('locks on the latest adhan only', () => {
    const habits = [habit('prayer_fajr'), habit('prayer_dhuhr')];
    expect(findPendingPrayer(prayers, habits, 700)?.habit.key).toBe('prayer_dhuhr');
  });
  it('unlocks once ticked', () => {
    expect(findPendingPrayer(prayers, [habit('prayer_dhuhr', true)], 800)).toBeNull();
  });
});
