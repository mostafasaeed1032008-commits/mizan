import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleHabitsError, parseRequiredJsonObject } from '@/lib/habits-http';
import { createCustomHabit, type CreateCustomHabitInput } from '@/lib/habits-service';

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseRequiredJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  try {
    const created = await createCustomHabit(parsed as unknown as CreateCustomHabitInput);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleHabitsError(error, 'Failed to create custom habit');
  }
}
