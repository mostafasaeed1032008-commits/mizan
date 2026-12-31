import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { MuhasabaNotFoundError, MuhasabaValidationError } from '@/lib/muhasaba/engine';
import {
  createStrategyNote,
  listStrategiesWithNotes,
  updateStrategy,
  updateStrategyNote,
} from '@/lib/muhasaba/strategies';

function mapErr(err: unknown) {
  if (err instanceof MuhasabaValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof MuhasabaNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await listStrategiesWithNotes());
  } catch (err) {
    return mapErr(err);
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
  const rec = body as Record<string, unknown>;
  try {
    const note = await createStrategyNote({
      title: typeof rec.title === 'string' ? rec.title : '',
      bodyMd: typeof rec.bodyMd === 'string' ? rec.bodyMd : '',
      strategyId: typeof rec.strategyId === 'string' ? rec.strategyId : null,
      standardId: typeof rec.standardId === 'string' ? rec.standardId : null,
      sourceLabel: typeof rec.sourceLabel === 'string' ? rec.sourceLabel : null,
      tags: Array.isArray(rec.tags) ? rec.tags.filter((x): x is string => typeof x === 'string') : [],
    });
    return NextResponse.json({ note }, { status: 201 });
  } catch (err) {
    return mapErr(err);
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
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  try {
    if (rec.kind === 'note') {
      const note = await updateStrategyNote(id, rec as Parameters<typeof updateStrategyNote>[1]);
      return NextResponse.json({ note });
    }
    const strategy = await updateStrategy(id, rec as Parameters<typeof updateStrategy>[1]);
    return NextResponse.json({ strategy });
  } catch (err) {
    return mapErr(err);
  }
}
