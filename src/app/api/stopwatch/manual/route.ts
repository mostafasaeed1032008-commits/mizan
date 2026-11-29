import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleStopwatchError, parseRequiredJsonObject } from '@/lib/stopwatch-http';
import { addManualAdjustment, type ManualAdjustmentInput } from '@/lib/stopwatch-service';

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseRequiredJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  try {
    const snapshot = await addManualAdjustment(parsed as unknown as ManualAdjustmentInput);
    return NextResponse.json(snapshot, { status: 201 });
  } catch (error) {
    return handleStopwatchError(error, 'Failed to add manual study adjustment');
  }
}
