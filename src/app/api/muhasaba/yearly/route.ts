import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import { getMuhasabaYearlySummary } from '@/lib/muhasaba/yearly';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const url = new URL(request.url);
    const periodParam = url.searchParams.get('period')?.trim() || '';
    const { dateKey } = await resolveMuhasabaDateKey();
    const periodPrefix = /^\d{4}(?:-\d{2})?$/.test(periodParam) ? periodParam : dateKey.slice(0, 4);
    const summary = await getMuhasabaYearlySummary(periodPrefix);
    return NextResponse.json(summary);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
