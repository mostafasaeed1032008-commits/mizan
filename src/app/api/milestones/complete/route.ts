import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  MilestonesValidationError,
  completeSolveMilestone,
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
    const result = await completeSolveMilestone({
      subjectId: parsed.subjectId as string | null | undefined,
      stage: parsed.stage,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof MilestonesValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to complete solve milestone:', error);
    return NextResponse.json({ error: 'تعذر تسجيل إنجاز المرحلة' }, { status: 500 });
  }
}
