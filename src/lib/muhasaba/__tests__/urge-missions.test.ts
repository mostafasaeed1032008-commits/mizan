import { describe, expect, it } from 'vitest';
import { pickUrgeMission } from '../urge-missions';

describe('pickUrgeMission', () => {
  it('picks night-friendly missions between 22:00 and 05:00 Cairo', () => {
    const m = pickUrgeMission({ triggerTag: 'boredom', cairoHour: 1 });
    expect(m.nightFriendly).toBe(true);
    expect(m.steps.length).toBeGreaterThanOrEqual(2);
  });

  it('rotates away from excluded mission IDs cleanly', () => {
    const first = pickUrgeMission({ triggerTag: 'bedtime', cairoHour: 23 });
    const second = pickUrgeMission({
      triggerTag: 'bedtime',
      cairoHour: 23,
      excludeIds: [first.id],
    });
    expect(second.id).not.toBe(first.id);
  });

  it('targets study_escape with study unblocking mission', () => {
    const m = pickUrgeMission({ triggerTag: 'study_escape', cairoHour: 15 });
    expect(m.triggers).toContain('study_escape');
  });
});
