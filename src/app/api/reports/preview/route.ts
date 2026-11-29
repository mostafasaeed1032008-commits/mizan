import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  getNightlyReportPreview,
  ReportValidationError,
} from '@/lib/report-builder';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const dateParam = searchParams.get('date') ?? searchParams.get('dateKey') ?? undefined;

  try {
    const preview = await getNightlyReportPreview(dateParam);
    return NextResponse.json(preview);
  } catch (error) {
    if (error instanceof ReportValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to build nightly report preview:', error);
    return NextResponse.json({ error: 'Failed to load report preview' }, { status: 500 });
  }
}
