import { NextResponse } from 'next/server';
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

  let nightCurfewAt: string | null = null;
  let curfewActive = false;
  try {
    const day =
      logicalDay.todayPrayerDay && logicalDay.todayPrayerDay.date === dateKey
        ? logicalDay.todayPrayerDay
        : await ensurePrayerDay(dateKey);
    const rawCurfewMin = day.sleepMin - state.nightCurfewOffsetMin;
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
  const policyVersion = [
    strictLockUntil ?? 'none',
    state.leisureBalanceMin,
    state.nightCurfewOffsetMin,
    dateKey,
  ].join('|');

  return {
    serverNow: now.toISOString(),
    dateKey,
    policyVersion,
    strictLockUntil,
    leisureBalanceMin: state.leisureBalanceMin,
    effectiveDailyCap,
    nightCurfewAt,
    curfewActive,
    maxOfflineGraceHours: OFFLINE_DOZE_GRACE_HOURS,
    syncIntervalMin: 60,
  };
}

export async function GET(request: Request) {
  const auth = await authenticateMobileDevice(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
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
