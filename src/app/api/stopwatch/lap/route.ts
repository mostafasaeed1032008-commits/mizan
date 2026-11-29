import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleStopwatchError, parseOptionalJsonObject } from '@/lib/stopwatch-http';
import { lapStopwatch, type StopwatchSessionInput } from '@/lib/stopwatch-service';

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseOptionalJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  try {
    const snapshot = await lapStopwatch(parsed as StopwatchSessionInput);
    return NextResponse.json(snapshot);
  } catch (error) {
    return handleStopwatchError(error, 'Failed to lap stopwatch');
  }
}
