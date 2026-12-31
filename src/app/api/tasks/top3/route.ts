import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleHabitsError, parseRequiredJsonObject } from '@/lib/habits-http';
import { getEffectiveDateKey } from '@/lib/day-window';
import { upsertTopTasks } from '@/lib/habits-service';
import { addDaysToDateKey } from '@/lib/time';

async function handleUpsert(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseRequiredJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  const forDate =
    parsed.forDate !== undefined
      ? parsed.forDate
      : parsed.date !== undefined
        ? parsed.date
        : addDaysToDateKey(await getEffectiveDateKey(), 1);

  try {
    const tasks = await upsertTopTasks(forDate as string, parsed.titles as string[]);
    return NextResponse.json({ forDate, tasks });
  } catch (error) {
    return handleHabitsError(error, 'Failed to save Top 3 tasks');
  }
}

export async function PUT(request: Request) {
  return handleUpsert(request);
}

export async function POST(request: Request) {
  return handleUpsert(request);
}
