import { asc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getDb, subjects } from '@/db';
import { ensureSeeded } from '@/db/seed';
import { isAuthenticatedRequest } from '@/lib/auth';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const db = getDb();
    await ensureSeeded(db);
    const rows = await db
      .select()
      .from(subjects)
      .orderBy(asc(subjects.sortOrder), asc(subjects.name));
    return NextResponse.json({ subjects: rows });
  } catch (error) {
    console.error('Failed to load subjects:', error);
    return NextResponse.json({ error: 'Failed to load subjects' }, { status: 500 });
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

  const raw = body as Record<string, unknown>;
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
    return NextResponse.json({ error: 'name must be a non-empty string' }, { status: 400 });
  }
  if (typeof raw.color !== 'string' || !HEX_COLOR_RE.test(raw.color.trim())) {
    return NextResponse.json({ error: 'color must be a valid hex color' }, { status: 400 });
  }
  if (
    raw.sortOrder !== undefined &&
    (!Number.isInteger(raw.sortOrder) || (raw.sortOrder as number) < 0)
  ) {
    return NextResponse.json({ error: 'sortOrder must be a non-negative integer' }, { status: 400 });
  }

  try {
    const db = getDb();
    await ensureSeeded(db);

    let sortOrder = raw.sortOrder as number | undefined;
    if (sortOrder === undefined) {
      const existing = await db.select({ sortOrder: subjects.sortOrder }).from(subjects);
      sortOrder = existing.reduce((max, row) => Math.max(max, row.sortOrder), 0) + 1;
    }

    const [created] = await db
      .insert(subjects)
      .values({
        key: null,
        name: raw.name.trim(),
        color: raw.color.trim(),
        sortOrder,
      })
      .returning();

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error('Failed to create subject:', error);
    return NextResponse.json({ error: 'Failed to create subject' }, { status: 500 });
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

  const raw = body as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !UUID_RE.test(raw.id)) {
    return NextResponse.json({ error: 'Valid subject id (UUID) is required' }, { status: 400 });
  }

  const patch: Partial<typeof subjects.$inferInsert> = {};

  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
      return NextResponse.json({ error: 'name must be a non-empty string' }, { status: 400 });
    }
    patch.name = raw.name.trim();
  }

  if (raw.color !== undefined) {
    if (typeof raw.color !== 'string' || !HEX_COLOR_RE.test(raw.color.trim())) {
      return NextResponse.json({ error: 'color must be a valid hex color' }, { status: 400 });
    }
    patch.color = raw.color.trim();
  }

  if (raw.isArchived !== undefined) {
    if (typeof raw.isArchived !== 'boolean') {
      return NextResponse.json({ error: 'isArchived must be a boolean' }, { status: 400 });
    }
    patch.isArchived = raw.isArchived;
  }

  if (raw.sortOrder !== undefined) {
    if (!Number.isInteger(raw.sortOrder) || (raw.sortOrder as number) < 0) {
      return NextResponse.json({ error: 'sortOrder must be a non-negative integer' }, { status: 400 });
    }
    patch.sortOrder = raw.sortOrder as number;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'No updatable fields provided' }, { status: 400 });
  }

  try {
    const db = getDb();
    await ensureSeeded(db);
    const [updated] = await db
      .update(subjects)
      .set(patch)
      .where(eq(subjects.id, raw.id))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: 'Subject not found' }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (error) {
    console.error('Failed to update subject:', raw.id, error);
    return NextResponse.json({ error: 'Failed to update subject' }, { status: 500 });
  }
}
