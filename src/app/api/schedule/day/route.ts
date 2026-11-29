import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { ensurePrayerDay } from '@/lib/prayer-day-service';
import { addDaysToDateKey, getCairoDateKey } from '@/lib/time';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const rawDate = searchParams.get('date');
  const dateKey = rawDate ?? getCairoDateKey();

  try {
    addDaysToDateKey(dateKey, 0);
  } catch {
    return NextResponse.json(
      { error: 'Invalid date parameter, expected YYYY-MM-DD' },
      { status: 400 }
    );
  }

  try {
    const daySchedule = await ensurePrayerDay(dateKey);
    return NextResponse.json(daySchedule);
  } catch (error) {
    console.error('Failed to resolve schedule for day:', dateKey, error);
    return NextResponse.json(
      { error: 'Failed to load daily schedule' },
      { status: 500 }
    );
  }
}
