import type { MuhasabaBranchState } from '@/lib/muhasaba/types';

export interface OrbitPosition {
  x: number;
  y: number;
}

/**
 * Computes evenly spaced radial coordinates around (cx, cy) starting at 12 o'clock.
 * Returns an empty array when count <= 0.
 */
export function computeBranchOrbitPositions(
  count: number,
  cx: number,
  cy: number,
  radius: number
): OrbitPosition[] {
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }
  const safeCount = Math.floor(count);
  const positions: OrbitPosition[] = [];
  for (let i = 0; i < safeCount; i++) {
    const angle = (2 * Math.PI * i) / safeCount - Math.PI / 2;
    positions.push({
      x: Math.round((cx + radius * Math.cos(angle)) * 100) / 100,
      y: Math.round((cy + radius * Math.sin(angle)) * 100) / 100,
    });
  }
  return positions;
}

/**
 * Formats the display badge for a branch circle.
 * Never renders '0' for unmentioned or not_applicable branches.
 */
export function formatBranchBadge(
  state: MuhasabaBranchState,
  score: number | null
): string {
  if (state !== 'scored') {
    return '—';
  }
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 1 || score > 10) {
    return '—';
  }
  return String(Math.round(score));
}

/**
 * Computes average of strictly scored (1..10) branches, returning null if none exist.
 */
export function formatStandardCenterScore(
  scores: ReadonlyArray<{ state: MuhasabaBranchState; score: number | null }>
): string {
  const valid = scores.filter(
    (s): s is { state: 'scored'; score: number } =>
      s.state === 'scored' &&
      typeof s.score === 'number' &&
      Number.isFinite(s.score) &&
      s.score >= 1 &&
      s.score <= 10
  );
  if (valid.length === 0) {
    return '—';
  }
  const sum = valid.reduce((acc, s) => acc + s.score, 0);
  return (Math.round((sum / valid.length) * 10) / 10).toFixed(1).replace(/\.0$/, '');
}
