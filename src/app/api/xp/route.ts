import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { getXpSummary } from '@/lib/xp-engine';

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await getXpSummary());
  } catch (error) {
    console.error('Failed to load XP summary', error);
    return NextResponse.json({ error: 'Failed to load XP summary' }, { status: 500 });
  }
}
