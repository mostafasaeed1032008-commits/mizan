import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleHabitsError, parseRequiredJsonObject } from '@/lib/habits-http';
import { setDayExcuse } from '@/lib/habits-service';
import { getEffectiveDateKey } from '@/lib/day-window';

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseRequiredJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  const dateKey =
    parsed.dateKey !== undefined
      ? parsed.dateKey
      : parsed.date !== undefined
        ? parsed.date
        : await getEffectiveDateKey();

  try {
    const result = await setDayExcuse({
      dateKey: dateKey as string,
      isExcused: parsed.isExcused as boolean,
      reason: parsed.reason as string | null | undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleHabitsError(error, 'Failed to update excuse day state');
  }
}
