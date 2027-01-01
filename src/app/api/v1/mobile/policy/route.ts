import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { achievementDaily, getDb, mobileDevices, studySessions } from '@/db';
import {
  buildShieldPolicySection,
  computeAiAccess,
  loadScoreConfig,
  mergeWithDefaultDaiConfig,
  settleDailyDebt,
  signPolicyPayload,
  sumStudyMinutesForPolicy,
} from '@/lib/achievement';
import { authenticateMobileDevice } from '@/lib/mobile-auth';
import { ensureConsequenceState } from '@/lib/muhasaba/consequences';
import { resolveLogicalDay } from '@/lib/logical-day';
import { ensurePrayerDay } from '@/lib/prayer-day-service';
import { addDaysToDateKey, cairoDateTimeToUtc } from '@/lib/time';

export const OFFLINE_DOZE_GRACE_HOURS = 48;

export async function buildMobilePolicyPayload(now: Date = new Date()) {
  const [logicalDay, state] = await Promise.all([
    resolveLogicalDay(now, { ensurePrayerDayImpl: ensurePrayerDay }),
    ensureConsequenceState(),
  ]);
  const dateKey = logicalDay.key;

  let daiToday: number | null = null;
  let tier: 'excellent' | 'good' | 'pass' | 'weak' | 'failing' = 'pass';
  let daiConfig = mergeWithDefaultDaiConfig(null);
  let studiedMinToday = 0;
  try {
    const db = getDb();
    const [cfg, achRows, sessionRows] = await Promise.all([
      loadScoreConfig(db).catch(() => mergeWithDefaultDaiConfig(null)),
      db.select().from(achievementDaily).where(eq(achievementDaily.date, dateKey)).limit(1),
      db
        .select({ startedAt: studySessions.startedAt, endedAt: studySessions.endedAt })
        .from(studySessions)
        .where(eq(studySessions.date, dateKey)),
    ]);
    daiConfig = cfg;
    studiedMinToday = sumStudyMinutesForPolicy(sessionRows, now);
    if (achRows[0]) {
      daiToday = achRows[0].score;
      tier = achRows[0].tier;
    }
  } catch {
    // Gracefully fall back when DB tables are absent in isolated unit tests.
  }

  const debtBalanceMin = Math.max(0, state.debtBalanceMin ?? 0);
  const settled = settleDailyDebt({
    score: daiToday ?? daiConfig.passThreshold,
    previousDebtMin: debtBalanceMin,
    config: daiConfig,
  });

  const effectiveCurfewOffsetMin = state.nightCurfewOffsetMin + settled.curfewExtraOffsetMin;
  let nightCurfewAt: string | null = null;
  let curfewActive = false;
  try {
    const day =
      logicalDay.todayPrayerDay && logicalDay.todayPrayerDay.date === dateKey
        ? logicalDay.todayPrayerDay
        : await ensurePrayerDay(dateKey);
    const rawCurfewMin = day.sleepMin - effectiveCurfewOffsetMin;
    const dayShift = Math.floor(rawCurfewMin / 1440);
    const normalizedMin = ((rawCurfewMin % 1440) + 1440) % 1440;
    const curfewDateKey = dayShift !== 0 ? addDaysToDateKey(day.date, dayShift) : day.date;
    const curfewDate = cairoDateTimeToUtc(curfewDateKey, normalizedMin);
    nightCurfewAt = curfewDate.toISOString();
    // Curfew stays active from its start until the logical day ends at Fajr,
    // even across Cairo midnight (pre-Fajr still belongs to the previous day).
    curfewActive =
      now.getTime() >= curfewDate.getTime() &&
      (!logicalDay.dayEndsAt || now.getTime() < logicalDay.dayEndsAt.getTime());
  } catch {
    nightCurfewAt = null;
  }

  const strictLockUntil = state.strictLockUntil
    ? new Date(state.strictLockUntil).toISOString()
    : null;
  const effectiveDailyCap = Math.min(60, Math.max(0, state.leisureBalanceMin));
  const leisureCapMin = settled.nextLeisureCapMin;
  const distractionBudgetMin = settled.nextDistractionBudgetMin;
  const shieldPolicy = buildShieldPolicySection({
    tier,
    distractionBudgetMin,
    allowDomains: daiConfig.blocklistTierRules.allowDomains,
    focusBlockDomains: daiConfig.blocklistTierRules.focusBlockDomains,
  });

  // Earn-before-use gate: AI/distraction apps stay locked until the owner
  // has studied enough today (synced smoothly: version buckets every 15
  // studied minutes so clients refetch as progress accrues, not per minute).
  const aiAccess = computeAiAccess({ studiedMinToday });

  const policyVersion = [
    strictLockUntil ?? 'none',
    state.leisureBalanceMin,
    state.nightCurfewOffsetMin,
    debtBalanceMin,
    tier,
    shieldPolicy.rulesVersion,
    `studied15:${Math.floor(studiedMinToday / 15)}`,
    dateKey,
  ].join('|');

  const unsignedPayload: Record<string, unknown> = {
    serverNow: now.toISOString(),
    dateKey,
    policyVersion,
    strictLockUntil,
    leisureBalanceMin: state.leisureBalanceMin,
    effectiveDailyCap,
    daiToday,
    tier,
    studiedMinToday,
    studyTargetMin: daiConfig.studyTargetMin,
    studyUnlockMin: aiAccess.studyUnlockMin,
    aiLockedByStudy: aiAccess.aiLockedByStudy,
    aiUnlocked: aiAccess.aiUnlocked,
    minutesToUnlock: aiAccess.minutesToUnlock,
    debtBalanceMin,
    leisureCapMin,
    distractionBudgetMin,
    blocklistTier: shieldPolicy.blocklistTier,
    shieldPolicy,
    nightCurfewAt,
    curfewActive,
    maxOfflineGraceHours: OFFLINE_DOZE_GRACE_HOURS,
    syncIntervalMin: 60,
  };

  const signature = signPolicyPayload(unsignedPayload);
  return {
    ...unsignedPayload,
    policyVersion,
    signature,
  };
}

export async function GET(request: Request) {
  const auth = await authenticateMobileDevice(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const agentVersion = request.headers.get('x-agent-version')?.trim().slice(0, 32) || null;
  const shieldVersion = request.headers.get('x-shield-version')?.trim().slice(0, 32) || null;
  if (agentVersion || shieldVersion) {
    try {
      const db = getDb();
      const patch: Partial<typeof mobileDevices.$inferInsert> = {
        lastHeartbeatAt: new Date(),
      };
      if (agentVersion) patch.appVersion = agentVersion;
      if (shieldVersion) patch.shieldVersion = shieldVersion;
      await db.update(mobileDevices).set(patch).where(eq(mobileDevices.id, auth.deviceId));
    } catch {
      // Metadata update is best-effort and must not fail policy delivery.
    }
  }

  try {
    const policy = await buildMobilePolicyPayload(new Date());
    const url = new URL(request.url);
    const clientVersion = url.searchParams.get('version');
    if (clientVersion && clientVersion === policy.policyVersion) {
      return new NextResponse(null, { status: 304 });
    }
    return NextResponse.json(policy);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
