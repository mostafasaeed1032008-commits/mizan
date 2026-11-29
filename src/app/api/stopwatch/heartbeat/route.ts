import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleStopwatchError } from '@/lib/stopwatch-http';
import { heartbeatStopwatch } from '@/lib/stopwatch-service';

export async function POST() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const snapshot = await heartbeatStopwatch();
    return NextResponse.json(snapshot);
  } catch (error) {
    return handleStopwatchError(error, 'Failed to record stopwatch heartbeat');
  }
}
