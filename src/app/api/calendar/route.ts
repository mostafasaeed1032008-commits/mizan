import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  CalendarValidationError,
  createCalendarBlock,
  getCalendarRangePayload,
  type CalendarBlockInput,
} from '@/lib/calendar-service';
import { getEffectiveDateKey } from '@/lib/day-window';

function isForeignKeyViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23503'
  );
}

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const startParam = searchParams.get('start') ?? searchParams.get('startDate');
  const endParam = searchParams.get('end') ?? searchParams.get('endDate');
  const dateParam = searchParams.get('date');

  let startDate: string;
  let endDate: string;
  if (startParam && endParam) {
    startDate = startParam;
    endDate = endParam;
  } else if (startParam) {
    startDate = startParam;
    endDate = startParam;
  } else if (endParam) {
    startDate = endParam;
    endDate = endParam;
  } else if (dateParam) {
    startDate = dateParam;
    endDate = dateParam;
  } else {
    const today = await getEffectiveDateKey();
    startDate = today;
    endDate = today;
  }

  try {
    const payload = await getCalendarRangePayload(startDate, endDate);
    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof CalendarValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to load calendar range:', startDate, endDate, error);
    return NextResponse.json({ error: 'Failed to load calendar' }, { status: 500 });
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

  try {
    const created = await createCalendarBlock(body as CalendarBlockInput);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof CalendarValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (isForeignKeyViolation(error)) {
      return NextResponse.json({ error: 'Referenced subjectId does not exist' }, { status: 400 });
    }
    console.error('Failed to create calendar block:', error);
    return NextResponse.json({ error: 'Failed to create calendar block' }, { status: 500 });
  }
}
