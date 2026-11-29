import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { handleStopwatchError } from '@/lib/stopwatch-http';
import { getStopwatchSnapshot } from '@/lib/stopwatch-service';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dateParam = new URL(request.url).searchParams.get('date') ?? undefined;

  try {
    const snapshot = await getStopwatchSnapshot(dateParam);
    return NextResponse.json(snapshot);
  } catch (error) {
    return handleStopwatchError(error, 'Failed to load stopwatch state');
  }
}
