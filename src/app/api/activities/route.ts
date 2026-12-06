import { NextResponse } from 'next/server';
import type { ActivityKind } from '@/db';
import {
  ActivityLockedError,
  ActivityValidationError,
  MealLimitError,
  getDailyActivitiesSnapshot,
  startDailyActivity,
  stopCurrentActivity,
} from '@/lib/activity-service';
import { isAuthenticatedRequest } from '@/lib/auth';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dateParam = new URL(request.url).searchParams.get('date') ?? undefined;

  try {
    const snapshot = await getDailyActivitiesSnapshot(dateParam);
    return NextResponse.json(snapshot);
  } catch (error) {
    if (error instanceof ActivityValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to load daily activities:', error);
    return NextResponse.json({ error: 'Failed to load activities' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;

  try {
    if (payload.action === 'stop') {
      const snapshot = await stopCurrentActivity();
      return NextResponse.json(snapshot);
    }

    const kind = payload.kind as ActivityKind;
    const title = typeof payload.title === 'string' ? payload.title : undefined;
    const note = typeof payload.note === 'string' ? payload.note : null;
    const durationMin =
      typeof payload.durationMin === 'number' && Number.isFinite(payload.durationMin)
        ? payload.durationMin
        : undefined;

    const snapshot = await startDailyActivity({
      kind,
      title,
      note,
      durationMin,
      source: 'web',
    });
    return NextResponse.json(snapshot, { status: 201 });
  } catch (error) {
    if (
      error instanceof ActivityValidationError ||
      error instanceof MealLimitError ||
      error instanceof ActivityLockedError
    ) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Failed to update daily activity:', error);
    return NextResponse.json({ error: 'Failed to update activity' }, { status: 500 });
  }
}
