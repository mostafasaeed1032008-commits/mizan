import { describe, expect, it } from 'vitest';
import { toScoreSeconds } from '../counter';

describe('toScoreSeconds', () => {
  it.each([
    [0, 4],
    [1, 5],
    [10, 14],
    [11, 16],
    [12, 18],
    [10.5, 15],
  ])('%s real hours show as %s', (real, shown) => {
    expect(toScoreSeconds(real * 3600)).toBe(shown * 3600);
  });

  it('never goes below the 4 gifted hours', () => {
    expect(toScoreSeconds(-50)).toBe(4 * 3600);
  });
});
