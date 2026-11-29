import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  CalendarValidationError,
  deleteCalendarBlock,
  updateCalendarBlock,
  type CalendarBlockPatchInput,
} from '@/lib/calendar-service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isForeignKeyViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23503'
  );
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid calendar block id' }, { status: 400 });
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
    const updated = await updateCalendarBlock(id, body as CalendarBlockPatchInput);
    if (!updated) {
      return NextResponse.json({ error: 'Calendar block not found' }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof CalendarValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (isForeignKeyViolation(error)) {
      return NextResponse.json({ error: 'Referenced subjectId does not exist' }, { status: 400 });
    }
    console.error('Failed to update calendar block:', id, error);
    return NextResponse.json({ error: 'Failed to update calendar block' }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid calendar block id' }, { status: 400 });
  }

  try {
    const deleted = await deleteCalendarBlock(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Calendar block not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    if (error instanceof CalendarValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to delete calendar block:', id, error);
    return NextResponse.json({ error: 'Failed to delete calendar block' }, { status: 500 });
  }
}
