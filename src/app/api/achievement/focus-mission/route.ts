import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { authenticateMobileDevice } from '@/lib/mobile-auth';
import { pickUrgeMission, type UrgeTriggerKey } from '@/lib/muhasaba/urge-missions';

const ALLOWED_TRIGGERS = new Set<UrgeTriggerKey>([
  'bedtime',
  'boredom',
  'study_escape',
  'stress',
  'screen_habit',
  'other',
]);

function getCairoHour(now: Date): number {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    hour12: false,
  }).format(now);
  const parsed = Number.parseInt(hourStr, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 12;
}

export async function GET(request: Request) {
  const webAuthed = await isAuthenticatedRequest();
  if (!webAuthed) {
    const devAuthed = await authenticateMobileDevice(request, { skipTouch: true });
    if (!devAuthed.ok) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const url = new URL(request.url);
  const rawTrigger = (url.searchParams.get('trigger') ?? '').trim() as UrgeTriggerKey;
  const triggerTag = ALLOWED_TRIGGERS.has(rawTrigger) ? rawTrigger : null;
  // `?exclude=id1,id2` lets the simple view rotate to a fresh mission on demand.
  const excludeIds = (url.searchParams.get('exclude') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => /^[A-Za-z0-9_-]{1,48}$/.test(value))
    .slice(0, 12);
  const mission = pickUrgeMission({
    triggerTag,
    cairoHour: getCairoHour(new Date()),
    excludeIds,
  });

  return NextResponse.json({ mission });
}
