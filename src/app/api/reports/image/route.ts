import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  getNightlyReportPreview,
  ReportValidationError,
} from '@/lib/report-builder';
import { formatReportImageFilename } from '@/lib/report-image';
import { renderServerReportCardPng } from '@/lib/report-server-image';

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const dateParam = searchParams.get('date') ?? searchParams.get('dateKey') ?? undefined;
  const download = searchParams.get('download') === '1';

  try {
    const preview = await getNightlyReportPreview(dateParam);
    const pngBuffer = await renderServerReportCardPng(preview, preview.subjectBreakdown);
    const filename = formatReportImageFilename(preview.dateKey);

    return new NextResponse(new Uint8Array(pngBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
      },
    });
  } catch (error) {
    if (error instanceof ReportValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to render nightly report PNG:', error);
    return NextResponse.json({ error: 'Failed to render report image' }, { status: 500 });
  }
}
