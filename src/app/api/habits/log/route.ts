import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleHabitsError, parseRequiredJsonObject } from '@/lib/habits-http';
import { toggleHabitLog } from '@/lib/habits-service';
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
    const result = await toggleHabitLog({
      dateKey: dateKey as string,
      habitId: parsed.habitId as string,
      completed: parsed.completed as boolean,
      countValue: parsed.countValue as number | null | undefined,
      inMosque: parsed.inMosque as boolean | undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleHabitsError(error, 'Failed to update habit log');
  }
}
