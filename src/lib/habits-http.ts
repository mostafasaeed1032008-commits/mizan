import { NextResponse } from 'next/server';
import {
  ExcuseLockedError,
  FutureActionLockedError,
  HabitsValidationError,
  NotFoundError,
} from './habits-service';

export { parseRequiredJsonObject } from './stopwatch-http';

/** Maps habits, Top 3 tasks, and excuse-day domain errors to HTTP responses. */
export function handleHabitsError(error: unknown, fallbackMessage: string): NextResponse {
  if (error instanceof HabitsValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof ExcuseLockedError || error instanceof FutureActionLockedError) {
    return NextResponse.json({ error: error.message }, { status: 403 });
  }
  if (error instanceof NotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  console.error(`${fallbackMessage}:`, error);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}
