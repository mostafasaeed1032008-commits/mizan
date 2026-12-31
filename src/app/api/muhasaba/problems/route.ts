import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import {
  createSubProblem,
  getResolvedSubProblemsCount,
  listSubProblems,
  MuhasabaNotFoundError,
  MuhasabaValidationError,
  updateSubProblem,
} from '@/lib/muhasaba/engine';
import type { MuhasabaProblemStatus } from '@/lib/muhasaba/types';

function mapError(err: unknown) {
  if (err instanceof MuhasabaValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof MuhasabaNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    const archivedParam = url.searchParams.get('archived');
    const archived =
      archivedParam === 'archived' || archivedParam === 'all' ? archivedParam : 'active';

    const [problems, resolvedCount] = await Promise.all([
      listSubProblems({ archived }),
      getResolvedSubProblemsCount(),
    ]);
    return NextResponse.json({ problems, resolvedCount });
  } catch (err) {
    return mapError(err);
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
    const rec = body as Record<string, unknown>;
    const openedDate =
      typeof rec.openedDate === 'string' && rec.openedDate.trim()
        ? rec.openedDate.trim()
        : (await resolveMuhasabaDateKey()).dateKey;

    const problem = await createSubProblem({
      title: typeof rec.title === 'string' ? rec.title : '',
      standardId: typeof rec.standardId === 'string' ? rec.standardId : null,
      status: typeof rec.status === 'string' ? (rec.status as MuhasabaProblemStatus) : undefined,
      progress: typeof rec.progress === 'number' ? rec.progress : undefined,
      openedDate,
      notes: typeof rec.notes === 'string' ? rec.notes : null,
    });
    return NextResponse.json({ problem }, { status: 201 });
  } catch (err) {
    return mapError(err);
  }
}

export async function PATCH(request: Request) {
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

  const rec = body as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  if (!id) {
    return NextResponse.json({ error: 'معرّف المشكلة مطلوب.' }, { status: 400 });
  }

  try {
    const todayDateKey = (await resolveMuhasabaDateKey()).dateKey;
    const patch: Parameters<typeof updateSubProblem>[1] = { todayDateKey };
    if (rec.title !== undefined) patch.title = typeof rec.title === 'string' ? rec.title : '';
    if (rec.standardId !== undefined) {
      patch.standardId = typeof rec.standardId === 'string' ? rec.standardId : null;
    }
    if (rec.status !== undefined) patch.status = rec.status as MuhasabaProblemStatus;
    if (rec.progress !== undefined) patch.progress = rec.progress as number;
    if (rec.resolvedDate !== undefined) {
      patch.resolvedDate = typeof rec.resolvedDate === 'string' ? rec.resolvedDate : null;
    }
    if (rec.isArchived !== undefined) patch.isArchived = Boolean(rec.isArchived);
    if (rec.notes !== undefined) {
      patch.notes = typeof rec.notes === 'string' ? rec.notes : null;
    }

    const problem = await updateSubProblem(id, patch);
    return NextResponse.json({ problem });
  } catch (err) {
    return mapError(err);
  }
}
