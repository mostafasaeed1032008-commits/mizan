import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import {
  importLocalMuhasabaData,
  MuhasabaNotFoundError,
  MuhasabaValidationError,
} from '@/lib/muhasaba/engine';
import type { LegacyImportPayload } from '@/lib/muhasaba/types';

function mapError(err: unknown) {
  if (err instanceof MuhasabaValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof MuhasabaNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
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
    const payload: LegacyImportPayload = {
      roadmapNodes: Array.isArray(rec.roadmapNodes) ? rec.roadmapNodes : undefined,
      journalDrafts:
        rec.journalDrafts &&
        typeof rec.journalDrafts === 'object' &&
        !Array.isArray(rec.journalDrafts)
          ? (rec.journalDrafts as Record<string, unknown>)
          : undefined,
      aiAnalyses: Array.isArray(rec.aiAnalyses) ? rec.aiAnalyses : undefined,
      journalEntries: Array.isArray(rec.journalEntries) ? rec.journalEntries : undefined,
    };

    const { dateKey } = await resolveMuhasabaDateKey();
    const result = await importLocalMuhasabaData(payload, dateKey);
    return NextResponse.json(result);
  } catch (err) {
    return mapError(err);
  }
}
