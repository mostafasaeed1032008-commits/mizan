import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  createBranch,
  MuhasabaConflictError,
  MuhasabaNotFoundError,
  MuhasabaValidationError,
  updateBranch,
} from '@/lib/muhasaba/engine';

function mapError(err: unknown) {
  if (err instanceof MuhasabaValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof MuhasabaNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  if (err instanceof MuhasabaConflictError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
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
    const branch = await createBranch({
      standardId: typeof rec.standardId === 'string' ? rec.standardId : '',
      title: typeof rec.title === 'string' ? rec.title : '',
      description: typeof rec.description === 'string' ? rec.description : undefined,
      sortOrder: typeof rec.sortOrder === 'number' ? rec.sortOrder : undefined,
    });
    return NextResponse.json({ branch }, { status: 201 });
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
    return NextResponse.json({ error: 'معرّف الفرع مطلوب.' }, { status: 400 });
  }

  // Strip `slug` so it stays immutable across renames.
  const patch: Parameters<typeof updateBranch>[1] = {};
  if (rec.title !== undefined) patch.title = typeof rec.title === 'string' ? rec.title : '';
  if (rec.description !== undefined) {
    patch.description = typeof rec.description === 'string' ? rec.description : '';
  }
  if (rec.sortOrder !== undefined && typeof rec.sortOrder === 'number') {
    patch.sortOrder = rec.sortOrder;
  }
  if (rec.isArchived !== undefined) patch.isArchived = Boolean(rec.isArchived);

  try {
    const branch = await updateBranch(id, patch);
    return NextResponse.json({ branch });
  } catch (err) {
    return mapError(err);
  }
}
