import { asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import {
  appSettings,
  consequenceState,
  dailyMuhasabaReports,
  getDb,
  muhasabaBranches,
  muhasabaBranchScores,
  muhasabaStandards,
  prayerDays,
  urgeEvents,
  type Database,
  type PendingKaffara,
  type PendingRuleChange,
  type UrgeEventKind,
  type UrgeEventOutcome,
} from '@/db';
import { addDaysToDateKey } from '@/lib/time';
import { computeDayEvaluationSummary, isMinimalDayWithinWeeklyCap } from './scoring';
import { MuhasabaValidationError } from './engine';

export const ANTI_DISARM_COOLING_MS = 72 * 60 * 60 * 1000;
export const STRICT_LOCK_DURATION_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_RESIST_REWARD_MIN = 15;
export const DEFAULT_RESIST_COOLDOWN_MS = 60 * 60 * 1000;

export interface ConsequenceRulePatch {
  passThresholdPct?: number;
  minStandardsCovered?: number;
  deadManEnabled?: boolean;
  deadManThresholdDays?: number;
  minDayCapPerWeek?: number;
  excuseDeadManMonthlyCap?: number;
  nightCurfewOffsetMin?: number;
  futureSelfPledge?: string;
  friendTelegramChatId?: string | null;
}

export interface RuleChangeEvaluation {
  immediateChanges: ConsequenceRulePatch;
  looseningChanges: ConsequenceRulePatch;
  requiresCoolingOff: boolean;
  touchesFriendLink: boolean;
}

export interface DeadManDayVerdict {
  dateKey: string;
  safe: boolean;
  reason:
    | 'excused_within_cap'
    | 'evaluated_pass'
    | 'minimal_within_cap'
    | 'excused_over_cap'
    | 'minimal_over_cap'
    | 'evaluated_fail'
    | 'missing';
}

export interface DeadManEvaluationResult {
  triggered: boolean;
  shouldSendLevel1: boolean;
  shouldSendLevel2: boolean;
  consecutiveMissedDays: number;
  verdicts: DeadManDayVerdict[];
  dateRangeKey: string;
}

export function buildDefaultKaffara(now: Date = new Date()): PendingKaffara {
  return {
    id: `kf_${now.getTime().toString(36)}`,
    createdAt: now.toISOString(),
    tasks: [
      { id: 'wudu', label: 'وضوء كامل وصلاة ركعتين توبة', done: false },
      { id: 'move', label: 'حركة جسدية 10 دقائق بعيدًا عن الشاشة', done: false },
      { id: 'reset', label: 'ترك الموبايل خارج الغرفة قبل النوم الليلة', done: false },
    ],
  };
}

export async function ensureConsequenceState(
  db: Database = getDb(),
): Promise<typeof consequenceState.$inferSelect> {
  await db
    .insert(consequenceState)
    .values({ id: 1 })
    .onConflictDoNothing({ target: consequenceState.id });

  const [row] = await db
    .select()
    .from(consequenceState)
    .where(eq(consequenceState.id, 1))
    .limit(1);

  if (!row) {
    throw new Error('Failed to initialize consequence_state singleton row');
  }
  return row;
}

/**
 * Classifies rule edits into immediate tightening vs 72h cooling-off loosening
 * per Anti-Disarm spec §5.5(هـ).
 */
export function classifyRuleChanges(
  current: Pick<
    typeof consequenceState.$inferSelect,
    | 'passThresholdPct'
    | 'minStandardsCovered'
    | 'deadManEnabled'
    | 'deadManThresholdDays'
    | 'minDayCapPerWeek'
    | 'excuseDeadManMonthlyCap'
  >,
  patch: ConsequenceRulePatch,
  currentFriendChatId?: string | null,
): RuleChangeEvaluation {
  const immediateChanges: ConsequenceRulePatch = {};
  const looseningChanges: ConsequenceRulePatch = {};
  let touchesFriendLink = false;

  if (patch.passThresholdPct !== undefined) {
    if (typeof patch.passThresholdPct !== 'number' || !Number.isFinite(patch.passThresholdPct)) {
      throw new MuhasabaValidationError('نسبة النجاح يجب أن تكون رقمًا صالحًا بين 1 و 100.');
    }
    const val = Math.round(patch.passThresholdPct);
    if (!Number.isFinite(val) || val < 1 || val > 100) {
      throw new MuhasabaValidationError('نسبة النجاح يجب أن تكون بين 1 و 100.');
    }
    if (val < current.passThresholdPct) looseningChanges.passThresholdPct = val;
    else if (val > current.passThresholdPct) immediateChanges.passThresholdPct = val;
  }

  if (patch.minStandardsCovered !== undefined) {
    if (typeof patch.minStandardsCovered !== 'number' || !Number.isFinite(patch.minStandardsCovered)) {
      throw new MuhasabaValidationError('عدد المعايير المطلوبة يجب أن يكون رقمًا صالحًا بين 1 و 7.');
    }
    const val = Math.round(patch.minStandardsCovered);
    if (!Number.isFinite(val) || val < 1 || val > 7) {
      throw new MuhasabaValidationError('عدد المعايير المطلوبة يجب أن يكون بين 1 و 7.');
    }
    if (val < current.minStandardsCovered) looseningChanges.minStandardsCovered = val;
    else if (val > current.minStandardsCovered) immediateChanges.minStandardsCovered = val;
  }

  if (patch.deadManThresholdDays !== undefined) {
    if (typeof patch.deadManThresholdDays !== 'number' || !Number.isFinite(patch.deadManThresholdDays)) {
      throw new MuhasabaValidationError('أيام مفتاح الغياب يجب أن تكون رقمًا صالحًا بين 1 و 7.');
    }
    const val = Math.round(patch.deadManThresholdDays);
    if (!Number.isFinite(val) || val < 1 || val > 7) {
      throw new MuhasabaValidationError('أيام مفتاح الغياب يجب أن تكون بين 1 و 7.');
    }
    if (val > current.deadManThresholdDays) looseningChanges.deadManThresholdDays = val;
    else if (val < current.deadManThresholdDays) immediateChanges.deadManThresholdDays = val;
  }

  if (patch.minDayCapPerWeek !== undefined) {
    if (typeof patch.minDayCapPerWeek !== 'number' || !Number.isFinite(patch.minDayCapPerWeek)) {
      throw new MuhasabaValidationError('حد أيام الحد الأدنى الأسبوعي يجب أن يكون رقمًا صالحًا بين 0 و 7.');
    }
    const val = Math.round(patch.minDayCapPerWeek);
    if (!Number.isFinite(val) || val < 0 || val > 7) {
      throw new MuhasabaValidationError('حد أيام الحد الأدنى الأسبوعي يجب أن يكون بين 0 و 7.');
    }
    if (val > current.minDayCapPerWeek) looseningChanges.minDayCapPerWeek = val;
    else if (val < current.minDayCapPerWeek) immediateChanges.minDayCapPerWeek = val;
  }

  if (patch.excuseDeadManMonthlyCap !== undefined) {
    if (typeof patch.excuseDeadManMonthlyCap !== 'number' || !Number.isFinite(patch.excuseDeadManMonthlyCap)) {
      throw new MuhasabaValidationError('حد الأعذار الشهري يجب أن يكون رقمًا صالحًا بين 0 و 15.');
    }
    const val = Math.round(patch.excuseDeadManMonthlyCap);
    if (!Number.isFinite(val) || val < 0 || val > 15) {
      throw new MuhasabaValidationError('حد الأعذار الشهري يجب أن يكون بين 0 و 15.');
    }
    if (val > current.excuseDeadManMonthlyCap) looseningChanges.excuseDeadManMonthlyCap = val;
    else if (val < current.excuseDeadManMonthlyCap) immediateChanges.excuseDeadManMonthlyCap = val;
  }

  if (patch.deadManEnabled !== undefined) {
    if (typeof patch.deadManEnabled !== 'boolean') {
      throw new MuhasabaValidationError('تفعيل مفتاح الغياب يجب أن يكون قيمة منطقية (true أو false).');
    }
    if (patch.deadManEnabled === false && current.deadManEnabled === true) {
      looseningChanges.deadManEnabled = false;
    } else if (patch.deadManEnabled === true && current.deadManEnabled === false) {
      immediateChanges.deadManEnabled = true;
    }
  }

  if (patch.friendTelegramChatId !== undefined) {
    if (patch.friendTelegramChatId !== null && typeof patch.friendTelegramChatId !== 'string') {
      throw new MuhasabaValidationError('معرّف محادثة الصديق يجب أن يكون نصًا أو فارغًا.');
    }
    const nextFriend = patch.friendTelegramChatId?.trim() || null;
    const prevFriend = currentFriendChatId?.trim() || null;
    if (prevFriend && nextFriend !== prevFriend) {
      looseningChanges.friendTelegramChatId = nextFriend;
      touchesFriendLink = true;
    } else if (!prevFriend && nextFriend) {
      immediateChanges.friendTelegramChatId = nextFriend;
      touchesFriendLink = true;
    }
  }

  if (patch.nightCurfewOffsetMin !== undefined) {
    if (typeof patch.nightCurfewOffsetMin !== 'number' || !Number.isFinite(patch.nightCurfewOffsetMin)) {
      throw new MuhasabaValidationError('إزاحة تذكير النوم يجب أن تكون رقمًا صالحًا بين 0 و 180 دقيقة.');
    }
    const val = Math.round(patch.nightCurfewOffsetMin);
    if (!Number.isFinite(val) || val < 0 || val > 180) {
      throw new MuhasabaValidationError('إزاحة تذكير النوم يجب أن تكون بين 0 و 180 دقيقة.');
    }
    immediateChanges.nightCurfewOffsetMin = val;
  }

  if (patch.futureSelfPledge !== undefined) {
    if (typeof patch.futureSelfPledge !== 'string') {
      throw new MuhasabaValidationError('رسالة التذكير الذاتي يجب أن تكون نصًا.');
    }
    const text = patch.futureSelfPledge.trim();
    if (!text) {
      throw new MuhasabaValidationError('رسالة التذكير الذاتي لا يمكن أن تكون فارغة.');
    }
    immediateChanges.futureSelfPledge = text.slice(0, 280);
  }

  return {
    immediateChanges,
    looseningChanges,
    requiresCoolingOff: Object.keys(looseningChanges).length > 0,
    touchesFriendLink,
  };
}

/**
 * Applies immediate tightening immediately and schedules any loosening change
 * behind a 72h cooling-off period (`pendingRuleChangesJson`).
 */
export async function requestRuleChange(
  patch: ConsequenceRulePatch,
  options: {
    db?: Database;
    now?: Date;
    currentFriendChatId?: string | null;
    onDisarmNotice?: (message: string) => Promise<void>;
  } = {},
): Promise<{
  state: typeof consequenceState.$inferSelect;
  appliedImmediately: ConsequenceRulePatch;
  pendingChange: PendingRuleChange | null;
}> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const current = await ensureConsequenceState(db);

  const classified = classifyRuleChanges(current, patch, options.currentFriendChatId);
  const nextDbSet: Partial<typeof consequenceState.$inferInsert> = {
    updatedAt: now,
  };

  if (classified.immediateChanges.passThresholdPct !== undefined) {
    nextDbSet.passThresholdPct = classified.immediateChanges.passThresholdPct;
  }
  if (classified.immediateChanges.minStandardsCovered !== undefined) {
    nextDbSet.minStandardsCovered = classified.immediateChanges.minStandardsCovered;
  }
  if (classified.immediateChanges.deadManEnabled !== undefined) {
    nextDbSet.deadManEnabled = classified.immediateChanges.deadManEnabled;
  }
  if (classified.immediateChanges.deadManThresholdDays !== undefined) {
    nextDbSet.deadManThresholdDays = classified.immediateChanges.deadManThresholdDays;
  }
  if (classified.immediateChanges.minDayCapPerWeek !== undefined) {
    nextDbSet.minDayCapPerWeek = classified.immediateChanges.minDayCapPerWeek;
  }
  if (classified.immediateChanges.excuseDeadManMonthlyCap !== undefined) {
    nextDbSet.excuseDeadManMonthlyCap = classified.immediateChanges.excuseDeadManMonthlyCap;
  }
  if (classified.immediateChanges.nightCurfewOffsetMin !== undefined) {
    nextDbSet.nightCurfewOffsetMin = classified.immediateChanges.nightCurfewOffsetMin;
  }
  if (classified.immediateChanges.futureSelfPledge !== undefined) {
    nextDbSet.futureSelfPledge = classified.immediateChanges.futureSelfPledge;
  }

  let pendingChange: PendingRuleChange | null = null;
  if (classified.requiresCoolingOff) {
    pendingChange = {
      id: `rc_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      changes: classified.looseningChanges as Record<string, unknown>,
      requestedAt: now.toISOString(),
      effectiveAt: new Date(now.getTime() + ANTI_DISARM_COOLING_MS).toISOString(),
      notifiedFriend: false,
    };

    if (options.onDisarmNotice) {
      await options.onDisarmNotice(
        'ℹ️ إشعار محايد من ميزان: مصطفى طلب تعديل أو إيقاف إعدادات المتابعة (سيسري الطلب بعد 72 ساعة). لا توجد تفاصيل خاصة.',
      );
      pendingChange.notifiedFriend = true;
    }

    const existingPending = Array.isArray(current.pendingRuleChangesJson)
      ? current.pendingRuleChangesJson
      : [];
    nextDbSet.pendingRuleChangesJson = [...existingPending, pendingChange];
  }

  const [updated] = await db
    .update(consequenceState)
    .set(nextDbSet)
    .where(eq(consequenceState.id, 1))
    .returning();

  const immediateFriendChatId = classified.immediateChanges.friendTelegramChatId;
  if (typeof immediateFriendChatId === 'string' && immediateFriendChatId.trim()) {
    await db
      .update(appSettings)
      .set({ friendTelegramChatId: immediateFriendChatId.trim() })
      .where(eq(appSettings.id, 1));
  }

  return {
    state: updated ?? current,
    appliedImmediately: classified.immediateChanges,
    pendingChange,
  };
}

/** Cancels a pending 72h cooling-off loosening request before it takes effect. */
export async function cancelPendingRuleChange(
  changeId: string,
  db: Database = getDb(),
): Promise<typeof consequenceState.$inferSelect> {
  const current = await ensureConsequenceState(db);
  const existing = Array.isArray(current.pendingRuleChangesJson)
    ? current.pendingRuleChangesJson
    : [];
  const next = existing.filter((c) => c.id !== changeId);

  const [updated] = await db
    .update(consequenceState)
    .set({ pendingRuleChangesJson: next, updatedAt: new Date() })
    .where(eq(consequenceState.id, 1))
    .returning();
  return updated ?? current;
}

/** Applies any matured (`effectiveAt <= now`) pending rule changes. */
export async function applyMaturedRuleChanges(
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<typeof consequenceState.$inferSelect> {
  const current = await ensureConsequenceState(db);
  const existing = Array.isArray(current.pendingRuleChangesJson)
    ? current.pendingRuleChangesJson
    : [];
  if (existing.length === 0) return current;

  const due: PendingRuleChange[] = [];
  const remaining: PendingRuleChange[] = [];
  for (const item of existing) {
    if (new Date(item.effectiveAt).getTime() <= now.getTime()) due.push(item);
    else remaining.push(item);
  }
  if (due.length === 0) return current;

  const patch: Partial<typeof consequenceState.$inferInsert> = {
    pendingRuleChangesJson: remaining,
    updatedAt: now,
  };
  let hasFriendChatIdUpdate = false;
  let nextFriendChatId: string | null = null;
  for (const item of due) {
    const c = item.changes;
    if (typeof c.passThresholdPct === 'number') patch.passThresholdPct = c.passThresholdPct;
    if (typeof c.minStandardsCovered === 'number') patch.minStandardsCovered = c.minStandardsCovered;
    if (typeof c.deadManEnabled === 'boolean') patch.deadManEnabled = c.deadManEnabled;
    if (typeof c.deadManThresholdDays === 'number') patch.deadManThresholdDays = c.deadManThresholdDays;
    if (typeof c.minDayCapPerWeek === 'number') patch.minDayCapPerWeek = c.minDayCapPerWeek;
    if (typeof c.excuseDeadManMonthlyCap === 'number') {
      patch.excuseDeadManMonthlyCap = c.excuseDeadManMonthlyCap;
    }
    if (Object.prototype.hasOwnProperty.call(c, 'friendTelegramChatId')) {
      hasFriendChatIdUpdate = true;
      nextFriendChatId =
        typeof c.friendTelegramChatId === 'string' && c.friendTelegramChatId.trim()
          ? c.friendTelegramChatId.trim()
          : null;
    }
  }

  const [updated] = await db
    .update(consequenceState)
    .set(patch)
    .where(eq(consequenceState.id, 1))
    .returning();

  if (hasFriendChatIdUpdate) {
    const settingsPatch: Partial<typeof appSettings.$inferInsert> = {
      friendTelegramChatId: nextFriendChatId,
    };
    if (nextFriendChatId === null) {
      settingsPatch.pairTokenFriend = null;
    }
    await db
      .update(appSettings)
      .set(settingsPatch)
      .where(eq(appSettings.id, 1));
  }
  return updated ?? current;
}

export type UrgeRewardStatus = 'rewarded' | 'cooldown' | 'daily_cap' | 'locked' | 'slipped';

export interface TodayUrgeStats {
  resistsToday: number;
  rewardedToday: number;
  slipsToday: number;
  maxRewardedPerDay: number;
  cooldownRemainingMin: number;
}

export async function getTodayUrgeStats(
  dateKey: string,
  options: { db?: Database; now?: Date; maxRewardedPerDay?: number } = {},
): Promise<TodayUrgeStats> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const maxRewarded = options.maxRewardedPerDay ?? 2;
  const rows = await db
    .select()
    .from(urgeEvents)
    .where(eq(urgeEvents.date, dateKey))
    .orderBy(desc(urgeEvents.occurredAt));

  const resistsToday = rows.filter((e) => e.outcome === 'resisted').length;
  const rewardedToday = rows.filter((e) => e.outcome === 'resisted' && e.rewarded).length;
  const slipsToday = rows.filter((e) => e.outcome === 'slipped').length;
  const lastRewarded = rows.find((e) => e.outcome === 'resisted' && e.rewarded);
  const cooldownRemainingMin = lastRewarded
    ? Math.max(
        0,
        Math.ceil(
          (DEFAULT_RESIST_COOLDOWN_MS - (now.getTime() - new Date(lastRewarded.occurredAt).getTime())) /
            60000,
        ),
      )
    : 0;

  return {
    resistsToday,
    rewardedToday,
    slipsToday,
    maxRewardedPerDay: maxRewarded,
    cooldownRemainingMin,
  };
}

/**
 * Records a 100% owner-private urge event:
 * - `resisted`: logs all occurrences; caps *rewarded* leisure payouts at `maxRewardedResistsPerDay` (default `2/day`) with 60m cooldown.
 * - `slipped`: zeroes `leisureBalanceMin`, sets FIXED 24h `strictLockUntil`, opens practical Kaffara (does NOT unlock early).
 */
export async function recordUrgeEvent(
  input: {
    dateKey: string;
    kind: UrgeEventKind;
    outcome: UrgeEventOutcome;
    triggerTag?: string | null;
    minutesToRecover?: number | null;
    rewardMinutes?: number;
  },
  options: { db?: Database; now?: Date } = {},
): Promise<{
  event: typeof urgeEvents.$inferSelect;
  state: typeof consequenceState.$inferSelect;
  rewardStatus: UrgeRewardStatus;
  cooldownRemainingMin: number;
  resistsToday: number;
  rewardedToday: number;
}> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const state = await ensureConsequenceState(db);

  const todayEvents = await db
    .select()
    .from(urgeEvents)
    .where(eq(urgeEvents.date, input.dateKey))
    .orderBy(desc(urgeEvents.occurredAt));

  let rewarded = false;
  let rewardedMinutes = 0;
  let rewardStatus: UrgeRewardStatus = input.outcome === 'slipped' ? 'slipped' : 'rewarded';
  let cooldownRemainingMin = 0;

  const priorResists = todayEvents.filter((e) => e.outcome === 'resisted').length;
  const rewardedCount = todayEvents.filter((e) => e.outcome === 'resisted' && e.rewarded).length;

  if (input.outcome === 'resisted') {
    const lastRewarded = todayEvents.find((e) => e.outcome === 'resisted' && e.rewarded);
    const lockActive =
      state.strictLockUntil !== null && new Date(state.strictLockUntil).getTime() > now.getTime();
    const elapsedSinceReward = lastRewarded
      ? now.getTime() - new Date(lastRewarded.occurredAt).getTime()
      : Infinity;
    const cooldownOk = elapsedSinceReward >= DEFAULT_RESIST_COOLDOWN_MS;
    cooldownRemainingMin = cooldownOk
      ? 0
      : Math.max(1, Math.ceil((DEFAULT_RESIST_COOLDOWN_MS - elapsedSinceReward) / 60000));

    if (lockActive) {
      rewardStatus = 'locked';
    } else if (rewardedCount >= state.maxRewardedResistsPerDay) {
      rewardStatus = 'daily_cap';
    } else if (!cooldownOk) {
      rewardStatus = 'cooldown';
    } else {
      rewarded = true;
      rewardedMinutes = Math.max(0, Math.min(30, input.rewardMinutes ?? DEFAULT_RESIST_REWARD_MIN));
      rewardStatus = 'rewarded';
    }
  }

  const [event] = await db
    .insert(urgeEvents)
    .values({
      date: input.dateKey,
      occurredAt: now,
      kind: input.kind,
      outcome: input.outcome,
      rewarded,
      rewardedMinutes,
      triggerTag: input.triggerTag?.trim().slice(0, 64) || null,
      minutesToRecover:
        typeof input.minutesToRecover === 'number' && Number.isFinite(input.minutesToRecover)
          ? Math.max(0, Math.min(240, Math.round(input.minutesToRecover)))
          : null,
      note: null,
    })
    .returning();

  let updatedState = state;
  if (input.outcome === 'slipped') {
    const lockUntil = new Date(now.getTime() + STRICT_LOCK_DURATION_MS);
    const [next] = await db
      .update(consequenceState)
      .set({
        leisureBalanceMin: 0,
        strictLockUntil: lockUntil,
        pendingKaffaraJson: buildDefaultKaffara(now),
        updatedAt: now,
      })
      .where(eq(consequenceState.id, 1))
      .returning();
    if (next) updatedState = next;
  } else if (rewarded && rewardedMinutes > 0) {
    // Atomic relative credit avoids lost updates under concurrent resisted urges (T2.6/B-07).
    const [next] = await db
      .update(consequenceState)
      .set({
        leisureBalanceMin: sql`LEAST(180, ${consequenceState.leisureBalanceMin} + ${rewardedMinutes})`,
        updatedAt: now,
      })
      .where(eq(consequenceState.id, 1))
      .returning();
    if (next) updatedState = next;
  }

  return {
    event,
    state: updatedState,
    rewardStatus,
    cooldownRemainingMin,
    resistsToday: input.outcome === 'resisted' ? priorResists + 1 : priorResists,
    rewardedToday: rewarded ? rewardedCount + 1 : rewardedCount,
  };
}

/**
 * Marks Kaffara tasks done. NEVER unlocks `strictLockUntil` early!
 */
export async function completeKaffaraTask(
  taskId: string,
  options: { db?: Database; now?: Date } = {},
): Promise<typeof consequenceState.$inferSelect> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const state = await ensureConsequenceState(db);
  const kaffara = state.pendingKaffaraJson;
  if (!kaffara) return state;

  const updatedTasks = kaffara.tasks.map((t) =>
    t.id === taskId ? { ...t, done: true } : t,
  );
  const allDone = updatedTasks.every((t) => t.done);

  // STRICT INVARIANT: never alter `strictLockUntil` when completing Kaffara!
  const [updated] = await db
    .update(consequenceState)
    .set({
      pendingKaffaraJson: allDone ? null : { ...kaffara, tasks: updatedTasks },
      updatedAt: now,
    })
    .where(eq(consequenceState.id, 1))
    .returning();
  return updated ?? state;
}

export function countPriorMinimalDaysInWeek(
  minimalDates: Iterable<string>,
  targetDateKey: string,
): number {
  const windowStart = addDaysToDateKey(targetDateKey, -6);
  let count = 0;
  for (const dk of minimalDates) {
    if (dk >= windowStart && dk < targetDateKey) {
      count += 1;
    }
  }
  return count;
}

/**
 * Evaluates Dead-Man's Switch strictly over CLOSED Fajr-to-Fajr days (`dateKey < currentDateKey`).
 * Honors:
 * - monthly excuse cap (`3/mo` default)
 * - weekly minimal-day cap (`2/wk` default)
 * - flexible core-pillar gate (`worship | study | self_control`)
 * - Level 2 capped at 1 follow-up message per missed streak.
 */
export async function evaluateDeadManSwitch(
  currentDateKey: string,
  options: { db?: Database; level1AlreadySentForStreak?: boolean; level2AlreadySentForStreak?: boolean } = {},
): Promise<DeadManEvaluationResult> {
  const db = options.db ?? getDb();
  const state = await ensureConsequenceState(db);
  if (!state.deadManEnabled) {
    return {
      triggered: false,
      shouldSendLevel1: false,
      shouldSendLevel2: false,
      consecutiveMissedDays: 0,
      verdicts: [],
      dateRangeKey: '',
    };
  }

  // Only inspect CLOSED logical days strictly before `currentDateKey`.
  const lookbackDays = Math.max(state.deadManThresholdDays + 1, 7);
  const closedDates: string[] = [];
  for (let i = 1; i <= lookbackDays; i += 1) {
    closedDates.push(addDaysToDateKey(currentDateKey, -i));
  }
  const monthPrefix = closedDates[0].slice(0, 7);
  const minimalWindowFloor = addDaysToDateKey(closedDates[closedDates.length - 1], -6);
  const monthFloor = `${monthPrefix}-01`;
  const windowStart = minimalWindowFloor < monthFloor ? minimalWindowFloor : monthFloor;

  const [reports, pDays, standards, branches] = await Promise.all([
    db
      .select()
      .from(dailyMuhasabaReports)
      .where(gte(dailyMuhasabaReports.date, windowStart))
      .orderBy(desc(dailyMuhasabaReports.date)),
    db
      .select()
      .from(prayerDays)
      .where(gte(prayerDays.date, windowStart)),
    db.select().from(muhasabaStandards).orderBy(asc(muhasabaStandards.sortOrder)),
    db.select().from(muhasabaBranches),
  ]);

  const reportIds = reports.map((r) => r.id);
  const scores =
    reportIds.length > 0
      ? await db
          .select()
          .from(muhasabaBranchScores)
          .where(inArray(muhasabaBranchScores.reportId, reportIds))
      : [];

  const activeStandardsCount = Math.max(1, standards.filter((s) => !s.isArchived).length);
  const stdSlugById = new Map(standards.map((s) => [s.id, s.slug]));
  const branchStdSlugById = new Map(
    branches.map((b) => [b.id, stdSlugById.get(b.standardId) ?? '']),
  );
  const reportByDate = new Map(reports.map((r) => [r.date, r]));
  const prayerDayByDate = new Map(pDays.map((p) => [p.date, p]));
  const scoresByReport = new Map<
    string,
    Array<{ standardSlug: string; state: 'scored' | 'unmentioned' | 'not_applicable'; score: number | null }>
  >();
  for (const sc of scores) {
    const list = scoresByReport.get(sc.reportId) ?? [];
    list.push({
      standardSlug:
        (sc as unknown as { standardSlug?: string }).standardSlug ??
        branchStdSlugById.get(sc.branchId) ??
        '',
      state: sc.state,
      score: sc.score,
    });
    scoresByReport.set(sc.reportId, list);
  }

  const usedExcusedThisMonth = pDays.filter(
    (p) => p.isExcused && p.date.startsWith(monthPrefix) && p.date < currentDateKey,
  ).length;
  const minimalDates = new Set(
    reports.filter((r) => r.status === 'minimal' && r.date < currentDateKey).map((r) => r.date),
  );

  const verdicts: DeadManDayVerdict[] = [];
  let consecutiveMissedDays = 0;

  for (const dk of closedDates) {
    const pd = prayerDayByDate.get(dk);
    const rep = reportByDate.get(dk);

    let verdict: DeadManDayVerdict;
    if (pd?.isExcused) {
      verdict =
        usedExcusedThisMonth <= state.excuseDeadManMonthlyCap
          ? { dateKey: dk, safe: true, reason: 'excused_within_cap' }
          : { dateKey: dk, safe: false, reason: 'excused_over_cap' };
    } else if (rep?.status === 'evaluated') {
      const summary = computeDayEvaluationSummary({
        branchScores: scoresByReport.get(rep.id) ?? [],
        activeStandardsCount,
        passThresholdPct: state.passThresholdPct,
        minStandardsCovered: state.minStandardsCovered,
      });
      verdict = summary.isPassing
        ? { dateKey: dk, safe: true, reason: 'evaluated_pass' }
        : { dateKey: dk, safe: false, reason: 'evaluated_fail' };
    } else if (rep?.status === 'minimal') {
      // Count strictly earlier minimal days within the rolling 7-day window ending on `dk`,
      // so the 1st and 2nd minimal days pass when cap=2 and only the 3rd+ fails.
      const earlierMinimals = countPriorMinimalDaysInWeek(minimalDates, dk);
      verdict = isMinimalDayWithinWeeklyCap(earlierMinimals, state.minDayCapPerWeek)
        ? { dateKey: dk, safe: true, reason: 'minimal_within_cap' }
        : { dateKey: dk, safe: false, reason: 'minimal_over_cap' };
    } else {
      verdict = { dateKey: dk, safe: false, reason: 'missing' };
    }

    verdicts.push(verdict);
    if (!verdict.safe && consecutiveMissedDays === verdicts.length - 1) {
      consecutiveMissedDays += 1;
    }
  }

  const triggered = consecutiveMissedDays >= state.deadManThresholdDays;
  const dateRangeKey = triggered
    ? `${closedDates[consecutiveMissedDays - 1]}..${closedDates[0]}`
    : '';
  const alreadyAlerted = state.deadManLastAlertDate === closedDates[0];

  const shouldSendLevel1 =
    triggered && !alreadyAlerted && !options.level1AlreadySentForStreak;
  const shouldSendLevel2 =
    consecutiveMissedDays >= state.deadManThresholdDays + 1 &&
    !options.level2AlreadySentForStreak;

  return {
    triggered,
    shouldSendLevel1,
    shouldSendLevel2,
    consecutiveMissedDays,
    verdicts,
    dateRangeKey,
  };
}
