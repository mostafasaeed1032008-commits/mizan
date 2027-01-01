import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { computeAndPersistDai, tierLabelArabic } from '@/lib/achievement';
import { resolveLogicalDay } from '@/lib/logical-day';
import { ensurePrayerDay } from '@/lib/prayer-day-service';

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try {
    const raw = await request.json();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      body = raw as Record<string, unknown>;
    }
  } catch {
    body = {};
  }

  try {
    const now = new Date();
    const rawDate = typeof body.date === 'string' ? body.date.trim() : '';
    const dateKey =
      rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : (await resolveLogicalDay(now, { ensurePrayerDayImpl: ensurePrayerDay })).key;
    const lockDay = body.lockDay === true;
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 120)
        : lockDay
          ? 'manual_lock'
          : 'manual_recompute';

    const result = await computeAndPersistDai(dateKey, {
      now,
      lockDay,
      actor: 'owner',
      reason,
    });

    return NextResponse.json({
      ok: true,
      dateKey,
      score: result.dai.score,
      tier: result.dai.tier,
      tierLabel: tierLabelArabic(result.dai.tier),
      passed: result.dai.passed,
      debt: result.debt,
      status: result.status,
      version: result.version,
      devices: result.deviceSummary,
    });
  } catch (err) {
    console.error('POST /api/achievement/recompute failed:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
