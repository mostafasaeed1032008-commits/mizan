import { NextResponse } from 'next/server';
import {
  createProductionMonitoringDeps,
  handleTelegramUpdate,
  verifyTelegramSecret,
} from '@/lib/monitoring-engine';
import type { TelegramUpdate } from '@/lib/telegram';

export const maxDuration = 60;

export async function POST(request: Request) {
  const secretValid = verifyTelegramSecret(
    request.headers.get('x-telegram-bot-api-secret-token'),
    process.env.TELEGRAM_WEBHOOK_SECRET
  );
  if (!secretValid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  try {
    const deps = createProductionMonitoringDeps();
    await handleTelegramUpdate(body as TelegramUpdate, deps);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Telegram webhook processing failed:', error);
    return NextResponse.json({ error: 'Failed to process Telegram update' }, { status: 500 });
  }
}
