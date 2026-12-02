import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  MilestonesValidationError,
  startNewMilestoneRun,
} from '@/lib/milestones-service';
import { parseRequiredJsonObject } from '@/lib/stopwatch-http';

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseRequiredJsonObject(request);
  if (parsed instanceof NextResponse) {
    return parsed;
  }

  try {
    const state = await startNewMilestoneRun({
      subjectId: parsed.subjectId as string | null | undefined,
    });
    return NextResponse.json({ state });
  } catch (error) {
    if (error instanceof MilestonesValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to start new solve milestone round:', error);
    return NextResponse.json({ error: 'تعذر بدء جولة حل جديدة' }, { status: 500 });
  }
}
