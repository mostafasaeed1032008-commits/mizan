import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { runProductionMonitorTick } from '@/lib/monitoring-engine';

export async function POST() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const outcome = await runProductionMonitorTick();
    return NextResponse.json({ ok: true, ...outcome });
  } catch (error) {
    console.error('Authenticated monitoring tick failed:', error);
    return NextResponse.json({ error: 'Monitoring tick failed' }, { status: 500 });
  }
}
