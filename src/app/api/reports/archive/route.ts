import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { getReportsArchive } from '@/lib/report-builder';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const rawLimit = Number(searchParams.get('days') ?? '60');
  const limitDays = Number.isFinite(rawLimit) ? rawLimit : 60;

  try {
    const items = await getReportsArchive({ limitDays });
    return NextResponse.json({ items });
  } catch (error) {
    console.error('Failed to load reports archive:', error);
    return NextResponse.json({ error: 'Failed to load reports archive' }, { status: 500 });
  }
}
