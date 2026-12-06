import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { authenticateSyncRequest } from '@/lib/supabase/sync';
import { parseSyncAck } from '@/lib/supabase/sync-contracts';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  const auth = await authenticateSyncRequest(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: noStore });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Sync is not configured.' }, { status: 503, headers: noStore });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400, headers: noStore });
  }

  const parsed = parseSyncAck(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  }

  const { data: device, error: deviceError } = await auth.client
    .from('devices')
    .select('id')
    .eq('id', parsed.value.deviceId)
    .eq('user_id', auth.userId)
    .is('revoked_at', null)
    .maybeSingle();

  if (deviceError) {
    return NextResponse.json({ error: 'Device lookup failed.' }, { status: 503, headers: noStore });
  }
  if (!device) {
    return NextResponse.json({ error: 'Device is not registered or has been revoked.' }, { status: 403, headers: noStore });
  }

  const { error } = await admin.from('sync_cursors').upsert({
    user_id: auth.userId,
    device_id: parsed.value.deviceId,
    last_server_seq: parsed.value.lastServerSeq,
    updated_at: new Date().toISOString(),
  });

  if (error) {
    return NextResponse.json({ error: 'Sync ack failed.' }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ ok: true, lastServerSeq: parsed.value.lastServerSeq }, { headers: noStore });
}
