'use client';

import { useEffect, useState } from 'react';
import type { XpSummary } from '@/lib/xp-engine';

const RANK_ICONS: Array<[number, string]> = [[15, '👑'], [10, '🥇'], [6, '🔥'], [3, '🚀'], [1, '🌱']];

/** Read-only reward bar: XP is earned automatically, there is nothing to fill in. */
export function XpChip({
  refreshKey,
  streakDays,
}: {
  refreshKey: string;
  /** Unified study streak from `computeStreakSummary` so every view matches. */
  streakDays?: number;
}) {
  const [xp, setXp] = useState<XpSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Small delay so the award triggered by the last action is already saved.
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/xp', { cache: 'no-store' });
        if (res.ok && !cancelled) setXp((await res.json()) as XpSummary);
      } catch {
        // Offline: keep showing the last known level.
      }
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshKey]);

  if (!xp || !xp.levelTitle) return null;

  const icon = RANK_ICONS.find(([min]) => xp.level >= min)?.[1] ?? '🌱';
  const displayedStreak = typeof streakDays === 'number' ? streakDays : 0;

  return (
    <div
      data-testid="xp-chip"
      className="shrink-0 flex items-center gap-2 rounded-full border border-[var(--tone-emerald-border)] bg-[var(--tone-emerald-bg)] px-4 py-2 text-xs font-bold"
    >
      <span aria-hidden="true">{icon}</span>
      <span>
        مستوى {xp.level} · {xp.levelTitle}
      </span>
      <span
        role="progressbar"
        aria-label="التقدم للمستوى التالي"
        aria-valuemin={0}
        aria-valuemax={xp.nextLevelXp}
        aria-valuenow={xp.currentLevelXp}
        className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--score-track)]"
      >
        <span
          className="block h-full rounded-full bg-[var(--score-gift)]"
          style={{ width: `${Math.min(100, (xp.currentLevelXp / xp.nextLevelXp) * 100)}%` }}
        />
      </span>
      {xp.todayEarnedXp > 0 && <span dir="ltr">+{xp.todayEarnedXp} XP</span>}
      {displayedStreak > 0 && <span>🔥 {displayedStreak} يوم</span>}
    </div>
  );
}
