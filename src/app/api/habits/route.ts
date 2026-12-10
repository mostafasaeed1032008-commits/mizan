import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleHabitsError } from '@/lib/habits-http';
import { getDailyHabitsAndTasks } from '@/lib/habits-service';
import { getEffectiveDateKey } from '@/lib/day-window';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dateKey =
    new URL(request.url).searchParams.get('date') ?? (await getEffectiveDateKey());

  try {
    const payload = await getDailyHabitsAndTasks(dateKey);
    return NextResponse.json(payload);
  } catch (error) {
    return handleHabitsError(error, 'Failed to load daily habits and tasks');
  }
}
