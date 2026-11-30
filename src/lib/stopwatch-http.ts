import { NextResponse } from 'next/server';
import {
  ConflictError,
  DayLockedError,
  ValidationError,
  getPgErrorCode,
} from './stopwatch-service';

/** Parses a JSON request body that may be empty (defaults to `{}`), returning a 400 response on invalid input. */
export async function parseOptionalJsonObject(
  request: Request
): Promise<Record<string, unknown> | NextResponse> {
  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (rawText.trim().length === 0) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  return parsed as Record<string, unknown>;
}

/** Parses a required JSON object request body, returning a 400 response on invalid input. */
export async function parseRequiredJsonObject(
  request: Request
): Promise<Record<string, unknown> | NextResponse> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  return parsed as Record<string, unknown>;
}

/** Maps stopwatch service domain and Postgres constraint errors to HTTP responses. */
export function handleStopwatchError(error: unknown, fallbackMessage: string): NextResponse {
  if (error instanceof DayLockedError) {
    return NextResponse.json({ error: error.message }, { status: 403 });
  }
  if (error instanceof ConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof ValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (getPgErrorCode(error) === '23503') {
    return NextResponse.json(
      { error: 'Referenced subjectId or calendarBlockId does not exist' },
      { status: 400 }
    );
  }
  console.error(`${fallbackMessage}:`, error);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}
