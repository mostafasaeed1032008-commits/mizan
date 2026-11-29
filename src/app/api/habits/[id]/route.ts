import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleHabitsError, parseRequiredJsonObject } from '@/lib/habits-http';
import { updateHabit, type UpdateHabitInput } from '@/lib/habits-service';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;

  const parsed = await parseRequiredJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  try {
    const updated = await updateHabit(id, parsed as unknown as UpdateHabitInput);
    return NextResponse.json(updated);
  } catch (error) {
    return handleHabitsError(error, 'Failed to update habit');
  }
}
