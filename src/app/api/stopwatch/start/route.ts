import { NextResponse } from 'next/server';
import { isDatabaseConfigured } from '@/db';
import { stopCurrentActivity } from '@/lib/activity-service';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleStopwatchError, parseOptionalJsonObject } from '@/lib/stopwatch-http';
import { startStopwatch, type StopwatchSessionInput } from '@/lib/stopwatch-service';

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseOptionalJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  try {
    if (isDatabaseConfigured()) {
      await stopCurrentActivity();
    }
    const snapshot = await startStopwatch(parsed as StopwatchSessionInput);
    return NextResponse.json(snapshot);
  } catch (error) {
    return handleStopwatchError(error, 'Failed to start stopwatch');
  }
}
