import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { getSolveMilestonesState } from '@/lib/milestones-service';

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const state = await getSolveMilestonesState();
    return NextResponse.json(state);
  } catch (error) {
    console.error('Failed to load milestones state:', error);
    return NextResponse.json({ error: 'تعذر تحميل مراحل الحل والستيكرز' }, { status: 500 });
  }
}
