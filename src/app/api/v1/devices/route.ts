import { NextResponse } from 'next/server';
import { authenticateSyncRequest, parseDeviceRegistration } from '@/lib/supabase/sync';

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

  const parsed = parseDeviceRegistration(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  }

  const { data: existing, error: lookupError } = await auth.client
    .from('devices')
    .select('id, revoked_at')
    .eq('id', parsed.value.deviceId)
    .maybeSingle();

  if (lookupError) {
    return NextResponse.json({ error: 'Device registration is unavailable.' }, { status: 503, headers: noStore });
  }
  if (existing) {
    if (existing.revoked_at) {
      return NextResponse.json({ error: 'This device has been revoked.' }, { status: 409, headers: noStore });
    }
    return NextResponse.json({ ok: true, alreadyRegistered: true }, { headers: noStore });
  }

  const { error } = await auth.client.from('devices').insert({
    id: parsed.value.deviceId,
    user_id: auth.userId,
    label: parsed.value.label,
    platform: parsed.value.platform,
  });
  if (error) {
    const status = error.code === '23505' ? 409 : 503;
    return NextResponse.json(
      { error: status === 409 ? 'Device ID is unavailable.' : 'Device registration is unavailable.' },
      { status, headers: noStore }
    );
  }

  return NextResponse.json({ ok: true, alreadyRegistered: false }, { status: 201, headers: noStore });
}
