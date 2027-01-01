/**
 * Earn-before-use rule for consumer AI / distraction apps.
 *
 * The owner's deal with himself (synced from Mizan web to every device):
 * study first, then the AI tools unlock for the rest of the day — still
 * bounded by the daily distraction budget. The budget/limits stay
 * server-owned; devices only mirror this computation from synced values.
 */

export const DEFAULT_AI_UNLOCK_STUDY_MIN = 60;
/** Mirrors the achievement engine's per-session runaway cap. */
const RUNAWAY_SESSION_MS = 180 * 60_000;

export interface AiAccessInput {
  studiedMinToday: number;
  studyUnlockMin?: number;
  distractionMinToday?: number;
  distractionBudgetMin?: number;
}

export interface AiAccess {
  /** True when the study-first gate is satisfied. */
  aiUnlocked: boolean;
  aiLockedByStudy: boolean;
  overLimit: boolean;
  minutesToUnlock: number;
  studyUnlockMin: number;
}

export function resolveStudyUnlockMin(value: number | undefined | null): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : DEFAULT_AI_UNLOCK_STUDY_MIN;
}

export function computeAiAccess(input: AiAccessInput): AiAccess {
  const studyUnlockMin = resolveStudyUnlockMin(input.studyUnlockMin);
  const studied = Math.max(0, Math.floor(input.studiedMinToday || 0));
  const aiLockedByStudy = studied < studyUnlockMin;
  const budget = Math.max(0, Math.floor(input.distractionBudgetMin || 0));
  const distraction = Math.max(0, Math.floor(input.distractionMinToday || 0));
  const overLimit = budget > 0 && distraction >= budget;
  return {
    aiUnlocked: !aiLockedByStudy,
    aiLockedByStudy,
    overLimit,
    minutesToUnlock: Math.max(0, studyUnlockMin - studied),
    studyUnlockMin,
  };
}

/**
 * Sums today's study minutes the same way the DAI engine does: every
 * session (closed or still open) capped at the 180-minute runaway ceiling.
 */
export function sumStudyMinutesForPolicy(
  sessions: ReadonlyArray<{ startedAt: Date | string; endedAt: Date | string | null }>,
  now: Date
): number {
  let totalSec = 0;
  for (const sess of sessions) {
    const startMs = new Date(sess.startedAt).getTime();
    const endMs = sess.endedAt ? new Date(sess.endedAt).getTime() : now.getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    totalSec += Math.min(endMs - startMs, RUNAWAY_SESSION_MS) / 1000;
  }
  return Math.round(totalSec / 60);
}
