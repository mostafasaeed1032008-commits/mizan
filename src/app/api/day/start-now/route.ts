import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { ShiftedDayError, startShiftedDayNow } from '@/lib/day-window';

/**
 * Starts the logical day from the current moment until the next Fajr.
 * The report and lock happen at Fajr instead of the usual before-sleep time.
 */
export async function POST() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { window, alreadyActive } = await startShiftedDayNow();
    return NextResponse.json({
      ok: true,
      alreadyActive,
      dateKey: window.dateKey,
      startedAt: window.startedAt.toISOString(),
      endsAt: window.endsAt.toISOString(),
    });
  } catch (error) {
    if (error instanceof ShiftedDayError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Failed to start shifted day from now:', error);
    return NextResponse.json(
      { error: 'تعذر فتح اليوم من الآن. جرّب تاني بعد لحظات.' },
      { status: 500 }
    );
  }
}
