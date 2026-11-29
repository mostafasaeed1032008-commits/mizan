import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleStopwatchError } from '@/lib/stopwatch-http';
import { pauseStopwatch } from '@/lib/stopwatch-service';

export async function POST() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const snapshot = await pauseStopwatch();
    return NextResponse.json(snapshot);
  } catch (error) {
    return handleStopwatchError(error, 'Failed to pause stopwatch');
  }
}
