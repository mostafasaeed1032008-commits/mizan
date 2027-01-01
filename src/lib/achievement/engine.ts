import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  achievementAudit,
  achievementDaily,
  consequenceState,
  dailyMuhasabaReports,
  dailyTopTasks,
  disciplineDebtLedger,
  getDb,
  habitLogs,
  habits,
  mobileDailyTelemetry,
  mobileDevices,
  scoreConfig,
  shieldDailyTelemetry,
  shieldEvents,
  studySessions,
  type Database,
} from '@/db';
import { ensureConsequenceState } from '@/lib/muhasaba/consequences';
import { computeDai } from './compute-dai';
import { settleDailyDebt } from './debt';
import { mergeWithDefaultDaiConfig } from './default-config';
import type { AchievementSourceBundle, DaiConfig, DaiResult, DebtSettlementResult } from './types';

const PRAYER_HABIT_KEYS = new Set(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']);
const HIGH_WEIGHT_HABIT_CATEGORIES = new Set(['quran', 'adhkar', 'sleep', 'health', 'worship']);
const OFFLINE_GRACE_MS = 48 * 60 * 60_000;
const RUNAWAY_SESSION_MS = 180 * 60_000;

export async function loadScoreConfig(db: Database = getDb()): Promise<DaiConfig> {
  const rows = await db.select().from(scoreConfig).where(eq(scoreConfig.id, 1)).limit(1);
  return mergeWithDefaultDaiConfig(rows[0] ?? null);
}

export async function loadAchievementSourceBundle(
  dateKey: string,
  options: { db?: Database; now?: Date; curfewViolated?: boolean } = {},
): Promise<AchievementSourceBundle> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();

  const [
    allHabits,
    logsForDay,
    sessionsForDay,
    topTasksForDay,
    muhasabaRows,
    mobileTelRows,
    shieldTelRows,
    devicesRows,
    tamperEventRows,
  ] = await Promise.all([
    db.select().from(habits).where(eq(habits.isActive, true)),
    db.select().from(habitLogs).where(eq(habitLogs.date, dateKey)),
    db.select().from(studySessions).where(eq(studySessions.date, dateKey)),
    db.select().from(dailyTopTasks).where(eq(dailyTopTasks.forDate, dateKey)),
    db.select().from(dailyMuhasabaReports).where(eq(dailyMuhasabaReports.date, dateKey)).limit(1),
    db.select().from(mobileDailyTelemetry).where(eq(mobileDailyTelemetry.date, dateKey)),
    db.select().from(shieldDailyTelemetry).where(eq(shieldDailyTelemetry.date, dateKey)),
    db.select().from(mobileDevices),
    db
      .select()
      .from(shieldEvents)
      .where(and(eq(shieldEvents.eventType, 'tamper'))),
  ]);

  const completedByHabitId = new Map<string, boolean>();
  for (const log of logsForDay) {
    if (log.completed) completedByHabitId.set(log.habitId, true);
  }

  let prayersDone = 0;
  let prayersTotal = 0;
  const nonPrayerHabits: Array<{ weight: number; done: boolean }> = [];

  for (const habit of allHabits) {
    const done = completedByHabitId.get(habit.id) === true;
    const isPrayer = habit.category === 'prayer' || PRAYER_HABIT_KEYS.has(habit.key);
    if (isPrayer) {
      prayersTotal += 1;
      if (done) prayersDone += 1;
    } else {
      const weight = HIGH_WEIGHT_HABIT_CATEGORIES.has(habit.category) ? 1.5 : 1.0;
      nonPrayerHabits.push({ weight, done });
    }
  }
  if (prayersTotal === 0) prayersTotal = 5;

  let effectiveStudySec = 0;
  let runawaySessionCount = 0;
  for (const sess of sessionsForDay) {
    const startMs = new Date(sess.startedAt).getTime();
    const endMs = sess.endedAt ? new Date(sess.endedAt).getTime() : now.getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const durationMs = endMs - startMs;
    if (!sess.endedAt && durationMs > RUNAWAY_SESSION_MS) {
      runawaySessionCount += 1;
    }
    effectiveStudySec += Math.min(durationMs, RUNAWAY_SESSION_MS) / 1000;
  }

  const topTasksTotal = topTasksForDay.length;
  const topTasksDone = topTasksForDay.filter((t) => t.completed).length;

  const muhasaba = muhasabaRows[0];
  let muhasabaStatus: AchievementSourceBundle['muhasabaStatus'] = 'none';
  if (muhasaba) {
    if (muhasaba.status === 'evaluated') muhasabaStatus = 'evaluated';
    else if (muhasaba.status === 'minimal') muhasabaStatus = 'minimal';
    else if ((muhasaba.journalText ?? '').trim().length > 0) muhasabaStatus = 'draft';
  }

  let distractingMin = 0;
  let budgetMin = 60;
  let tamperSignals = 0;
  for (const row of mobileTelRows) {
    distractingMin += Math.max(0, row.distractingMin);
    budgetMin = Math.min(budgetMin, Math.max(10, row.budgetLimitMin || 60));
    tamperSignals += Math.max(0, row.tamperCount);
  }
  for (const row of shieldTelRows) {
    distractingMin += Math.max(0, row.distractionMin);
    tamperSignals += Math.max(0, row.tamperAttempts);
  }

  // Count tamper events recorded on this Cairo date (best-effort UTC date slice match on payload/occurredAt).
  const dayTamperEvents = tamperEventRows.filter((ev) => {
    const occ = new Date(ev.occurredAt).toISOString().slice(0, 10);
    return occ === dateKey;
  });
  tamperSignals = Math.max(tamperSignals, dayTamperEvents.length);

  const activeDevices = devicesRows.filter((d) => d.revokedAt === null);
  const shieldOfflineOverGrace = activeDevices.some((d) => {
    const ref = d.lastHeartbeatAt ?? d.lastSeenAt;
    if (!ref) return false;
    return now.getTime() - new Date(ref).getTime() > OFFLINE_GRACE_MS;
  });

  const hasDeviceTelemetry = mobileTelRows.length > 0 || shieldTelRows.length > 0;

  return {
    dateKey,
    prayersDone,
    prayersTotal,
    effectiveStudyMin: Math.round(effectiveStudySec / 60),
    nonPrayerHabits,
    topTasksDone,
    topTasksTotal,
    muhasabaStatus,
    hasDeviceTelemetry,
    distractingMin,
    budgetMin,
    tamperSignals,
    shieldOfflineOverGrace,
    curfewViolated: Boolean(options.curfewViolated),
    runawaySessionCount,
  };
}

export interface ComputeAndPersistDaiResult {
  dai: DaiResult;
  debt: DebtSettlementResult;
  config: DaiConfig;
  status: 'provisional' | 'locked';
  version: number;
  deviceSummary: {
    activeCount: number;
    androidCount: number;
    windowsCount: number;
    offlineCount: number;
    tamperedCount: number;
    totalBlocksToday: number;
    totalTamperToday: number;
  };
}

/**
 * Computes DAI v1 for `dateKey` and persists a snapshot in `achievement_daily`.
 * Debt balance on `consequence_state` is only mutated when `lockDay: true`
 * (idempotently once per locked day) so repeated GET/recompute calls never double-charge.
 */
export async function computeAndPersistDai(
  dateKey: string,
  options: {
    db?: Database;
    now?: Date;
    lockDay?: boolean;
    actor?: 'system' | 'owner' | 'friend';
    reason?: string;
    policyVersion?: string | null;
  } = {},
): Promise<ComputeAndPersistDaiResult> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const actor = options.actor ?? 'system';

  const [config, bundle, state, existingRows, devicesRows, shieldTelRows, mobileTelRows] =
    await Promise.all([
      loadScoreConfig(db),
      loadAchievementSourceBundle(dateKey, { db, now }),
      ensureConsequenceState(db),
      db.select().from(achievementDaily).where(eq(achievementDaily.date, dateKey)).limit(1),
      db.select().from(mobileDevices),
      db.select().from(shieldDailyTelemetry).where(eq(shieldDailyTelemetry.date, dateKey)),
      db.select().from(mobileDailyTelemetry).where(eq(mobileDailyTelemetry.date, dateKey)),
    ]);

  const existing = existingRows[0] ?? null;
  const dai = computeDai(bundle, config);
  const debt = settleDailyDebt({
    score: dai.score,
    previousDebtMin: state.debtBalanceMin ?? 0,
    config,
  });

  const alreadyLocked = existing?.status === 'locked';
  const willLock = Boolean(options.lockDay) && !alreadyLocked;
  const nextStatus: 'provisional' | 'locked' = alreadyLocked || willLock ? 'locked' : 'provisional';
  const nextVersion = existing ? existing.version + 1 : 1;

  const breakdownJson = {
    activeWeightSum: dai.activeWeightSum,
    passed: dai.passed,
    categories: dai.categories,
    nextDistractionBudgetMin: debt.nextDistractionBudgetMin,
    blocklistTier: debt.blocklistTier,
    curfewExtraOffsetMin: debt.curfewExtraOffsetMin,
    nextLeisureCapMin: debt.nextLeisureCapMin,
  };

  await db
    .insert(achievementDaily)
    .values({
      date: dateKey,
      score: dai.score,
      tier: dai.tier,
      breakdownJson,
      shortfallPts: debt.shortfallPts,
      debtAddedMin: willLock ? debt.debtAddedMin : 0,
      debtRepaidMin: willLock ? debt.debtRepaidMin : 0,
      debtForgivenMin: willLock ? debt.debtForgivenMin : 0,
      debtBalanceAfter: willLock ? debt.debtBalanceAfter : state.debtBalanceMin ?? 0,
      policyVersion: options.policyVersion ?? existing?.policyVersion ?? null,
      status: nextStatus,
      version: nextVersion,
      computedAt: now,
      lockedAt: willLock ? now : existing?.lockedAt ?? null,
    })
    .onConflictDoUpdate({
      target: achievementDaily.date,
      set: {
        score: dai.score,
        tier: dai.tier,
        breakdownJson,
        shortfallPts: debt.shortfallPts,
        debtAddedMin: willLock ? debt.debtAddedMin : existing?.debtAddedMin ?? 0,
        debtRepaidMin: willLock ? debt.debtRepaidMin : existing?.debtRepaidMin ?? 0,
        debtForgivenMin: willLock ? debt.debtForgivenMin : existing?.debtForgivenMin ?? 0,
        debtBalanceAfter: willLock ? debt.debtBalanceAfter : existing?.debtBalanceAfter ?? state.debtBalanceMin ?? 0,
        policyVersion: options.policyVersion ?? existing?.policyVersion ?? null,
        status: nextStatus,
        version: nextVersion,
        computedAt: now,
        lockedAt: willLock ? now : existing?.lockedAt ?? null,
      },
    });

  if (willLock) {
    const delta = debt.debtBalanceAfter - (state.debtBalanceMin ?? 0);
    await db
      .update(consequenceState)
      .set({
        debtBalanceMin: debt.debtBalanceAfter,
        updatedAt: now,
      })
      .where(eq(consequenceState.id, 1));

    if (delta !== 0) {
      await db.insert(disciplineDebtLedger).values({
        date: dateKey,
        deltaMin: delta,
        reason: `daily_settlement:score=${dai.score}:added=${debt.debtAddedMin}:repaid=${debt.debtRepaidMin}:forgiven=${debt.debtForgivenMin}`,
        balanceAfter: debt.debtBalanceAfter,
        createdAt: now,
      });
    }
  }

  await db.insert(achievementAudit).values({
    date: dateKey,
    kind: willLock ? 'lock' : 'recompute',
    reason: options.reason ?? (willLock ? 'daily_lock' : 'on_demand_recompute'),
    payloadJson: {
      score: dai.score,
      tier: dai.tier,
      version: nextVersion,
      previousScore: existing?.score ?? null,
      locked: willLock,
    },
    actor,
    createdAt: now,
  });

  const activeDevices = devicesRows.filter((d) => d.revokedAt === null);
  const offlineCount = activeDevices.filter((d) => {
    const ref = d.lastHeartbeatAt ?? d.lastSeenAt;
    return !ref || now.getTime() - new Date(ref).getTime() > OFFLINE_GRACE_MS;
  }).length;
  const tamperedCount = activeDevices.filter((d) => d.protectionStatus === 'tampered').length;

  const totalBlocksToday = shieldTelRows.reduce(
    (acc, row) => acc + Math.max(0, row.keywordBlocks) + Math.max(0, row.mediaBlocks),
    0,
  );
  const totalTamperToday =
    shieldTelRows.reduce((acc, row) => acc + Math.max(0, row.tamperAttempts), 0) +
    mobileTelRows.reduce((acc, row) => acc + Math.max(0, row.tamperCount), 0);

  return {
    dai,
    debt,
    config,
    status: nextStatus,
    version: nextVersion,
    deviceSummary: {
      activeCount: activeDevices.length,
      androidCount: activeDevices.filter((d) => d.platform === 'android').length,
      windowsCount: activeDevices.filter((d) => d.platform === 'windows').length,
      offlineCount,
      tamperedCount,
      totalBlocksToday,
      totalTamperToday,
    },
  };
}

export async function getRecentDaiStreak(
  threshold: number = 60,
  db: Database = getDb(),
): Promise<{ currentStreak: number; recentDays: Array<{ date: string; score: number; tier: string }> }> {
  const rows = await db
    .select({
      date: achievementDaily.date,
      score: achievementDaily.score,
      tier: achievementDaily.tier,
    })
    .from(achievementDaily)
    .orderBy(desc(achievementDaily.date))
    .limit(60);

  let currentStreak = 0;
  for (const row of rows) {
    if (row.score >= threshold) currentStreak += 1;
    else break;
  }

  return {
    currentStreak,
    recentDays: rows.slice(0, 14),
  };
}

export async function getOutdatedPolicyDevices(
  latestPolicyVersion: string,
  db: Database = getDb(),
): Promise<Array<{ id: string; label: string; platform: string; policyVersion: string | null }>> {
  const rows = await db
    .select({
      id: mobileDevices.id,
      label: mobileDevices.label,
      platform: mobileDevices.platform,
      policyVersion: mobileDevices.policyVersion,
      revokedAt: mobileDevices.revokedAt,
    })
    .from(mobileDevices)
    .where(inArray(mobileDevices.platform, ['android', 'windows']));

  return rows
    .filter((d) => d.revokedAt === null && d.policyVersion !== latestPolicyVersion)
    .map(({ id, label, platform, policyVersion }) => ({ id, label, platform, policyVersion }));
}
