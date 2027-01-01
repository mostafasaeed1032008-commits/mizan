import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  computeAndPersistDai,
  getRecentDaiStreak,
  tierLabelArabic,
} from '@/lib/achievement';
import { resolveLogicalDay } from '@/lib/logical-day';
import { ensurePrayerDay } from '@/lib/prayer-day-service';

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const now = new Date();
    const url = new URL(request.url);
    const requestedDate = url.searchParams.get('date')?.trim();
    const dateKey =
      requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? requestedDate
        : (await resolveLogicalDay(now, { ensurePrayerDayImpl: ensurePrayerDay })).key;

    const [result, streak] = await Promise.all([
      computeAndPersistDai(dateKey, { now, actor: 'owner', reason: 'dashboard_read' }),
      getRecentDaiStreak(60),
    ]);

    return NextResponse.json({
      dateKey,
      score: result.dai.score,
      tier: result.dai.tier,
      tierLabel: tierLabelArabic(result.dai.tier),
      passed: result.dai.passed,
      passThreshold: result.config.passThreshold,
      categories: result.dai.categories,
      debt: result.debt,
      status: result.status,
      version: result.version,
      streak: streak.currentStreak,
      recentDays: streak.recentDays,
      devices: result.deviceSummary,
    });
  } catch (err) {
    console.error('GET /api/achievement failed:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
