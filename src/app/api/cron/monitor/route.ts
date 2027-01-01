import { NextResponse } from 'next/server';
import {
  runProductionMonitorTick,
  verifyCronAuthorization,
} from '@/lib/monitoring-engine';

export const maxDuration = 60;

async function handleCronMonitor(request: Request) {
  const authorized = verifyCronAuthorization(
    request.headers.get('authorization'),
    process.env.CRON_SECRET
  );
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const outcome = await runProductionMonitorTick();
    return NextResponse.json({ ok: true, ...outcome });
  } catch (error) {
    console.error('Cron monitor tick failed:', error);
    return NextResponse.json({ error: 'Monitoring tick failed' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handleCronMonitor(request);
}

export async function POST(request: Request) {
  return handleCronMonitor(request);
}
