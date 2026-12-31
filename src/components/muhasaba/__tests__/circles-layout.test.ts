import { describe, expect, it } from 'vitest';
import {
  computeBranchOrbitPositions,
  formatBranchBadge,
  formatStandardCenterScore,
} from '../circle-geometry';

describe('circle-geometry', () => {
  it('computes 5 finite evenly spaced orbit positions at radius 78 around (110, 110)', () => {
    const pts = computeBranchOrbitPositions(5, 110, 110, 78);
    expect(pts).toHaveLength(5);

    for (const pt of pts) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
      const dist = Math.hypot(pt.x - 110, pt.y - 110);
      expect(dist).toBeCloseTo(78, 1);
    }

    // First node sits at 12 o'clock (cx, cy - radius)
    expect(pts[0].x).toBeCloseTo(110, 1);
    expect(pts[0].y).toBeCloseTo(32, 1);

    // Adjacent chord lengths are equal
    const d01 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const d12 = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
    expect(d01).toBeCloseTo(d12, 1);
  });

  it('returns empty array when count is zero or negative', () => {
    expect(computeBranchOrbitPositions(0, 110, 110, 78)).toEqual([]);
    expect(computeBranchOrbitPositions(-3, 110, 110, 78)).toEqual([]);
  });

  it('never leaks 0 for unmentioned/not_applicable and formats valid scored values', () => {
    expect(formatBranchBadge('unmentioned', null)).toBe('—');
    expect(formatBranchBadge('not_applicable', null)).toBe('—');
    expect(formatBranchBadge('unmentioned', 0)).toBe('—');
    expect(formatBranchBadge('not_applicable', 9)).toBe('—');
    expect(formatBranchBadge('scored', 0)).toBe('—');
    expect(formatBranchBadge('scored', 11)).toBe('—');
    expect(formatBranchBadge('scored', null)).toBe('—');
    expect(formatBranchBadge('scored', 8)).toBe('8');
  });

  it('formats standard center average while ignoring unmentioned and not_applicable', () => {
    expect(
      formatStandardCenterScore([
        { state: 'unmentioned', score: null },
        { state: 'not_applicable', score: 0 },
      ])
    ).toBe('—');

    expect(
      formatStandardCenterScore([
        { state: 'scored', score: 8 },
        { state: 'scored', score: 6 },
        { state: 'unmentioned', score: null },
        { state: 'not_applicable', score: null },
      ])
    ).toBe('7');

    expect(
      formatStandardCenterScore([
        { state: 'scored', score: 8 },
        { state: 'scored', score: 7 },
      ])
    ).toBe('7.5');
  });
});
