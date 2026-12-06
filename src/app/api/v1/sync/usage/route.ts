import { NextResponse } from 'next/server';
import { authenticateSyncRequest, parseDailyUsageBatch } from '@/lib/supabase/sync';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  const auth = await authenticateSyncRequest(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: noStore });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400, headers: noStore });
  }

  const parsed = parseDailyUsageBatch(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  }

  const { data: device, error: deviceError } = await auth.client
    .from('devices')
    .select('id')
    .eq('id', parsed.value.deviceId)
    .is('revoked_at', null)
    .maybeSingle();

  if (deviceError) {
    return NextResponse.json({ error: 'Usage sync is unavailable.' }, { status: 503, headers: noStore });
  }
  if (!device) {
    return NextResponse.json({ error: 'Device is not registered or has been revoked.' }, { status: 403, headers: noStore });
  }

  const rows = parsed.value.events.map((event) => ({
    user_id: auth.userId,
    event_id: event.eventId,
    device_id: parsed.value.deviceId,
    local_date: event.localDate,
    timezone: event.timezone,
    category: event.category,
    minutes: event.minutes,
  }));
  const { data, error } = await auth.client
    .from('daily_usage_events')
    .upsert(rows, { onConflict: 'user_id,event_id', ignoreDuplicates: true })
    .select('event_id');

  if (error) {
    const status = error.code === '42501' ? 403 : error.code === '23505' ? 409 : 503;
    return NextResponse.json(
      {
        error:
          status === 403
            ? 'Usage sync is not allowed. Check the consent setting.'
            : status === 409
              ? 'A daily category summary already exists for this device and date.'
              : 'Usage sync is unavailable.',
      },
      { status, headers: noStore }
    );
  }

  const accepted = data?.length ?? 0;
  return NextResponse.json(
    { ok: true, accepted, duplicates: rows.length - accepted },
    { headers: noStore }
  );
}
