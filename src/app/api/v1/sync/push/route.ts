import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { authenticateSyncRequest } from '@/lib/supabase/sync';
import { parseSyncPush } from '@/lib/supabase/sync-contracts';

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

  const parsed = parseSyncPush(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  }

  const deviceId = parsed.value.ops[0].deviceId;
  const { data: device, error: deviceError } = await auth.client
    .from('devices')
    .select('id')
    .eq('id', deviceId)
    .eq('user_id', auth.userId)
    .is('revoked_at', null)
    .maybeSingle();

  if (deviceError) {
    return NextResponse.json({ error: 'Device lookup failed.' }, { status: 503, headers: noStore });
  }
  if (!device) {
    return NextResponse.json({ error: 'Device is not registered or has been revoked.' }, { status: 403, headers: noStore });
  }

  const rows = parsed.value.ops.map((op) => ({
    user_id: auth.userId,
    entity: op.entity,
    entity_id: op.entityId,
    op_id: op.opId,
    op_type: op.opType,
    payload: op.payload,
    origin: op.origin,
    device_id: op.deviceId,
    revision: op.revision,
    client_updated_at: op.clientUpdatedAt,
    deleted_at: op.deletedAt,
  }));

  const { data, error } = await admin
    .from('sync_changes')
    .upsert(rows, { onConflict: 'user_id,op_id', ignoreDuplicates: true })
    .select('op_id');

  if (error) {
    return NextResponse.json({ error: 'Sync push failed.' }, { status: 503, headers: noStore });
  }

  const accepted = data?.length ?? 0;
  return NextResponse.json(
    { ok: true, accepted, duplicates: rows.length - accepted },
    { headers: noStore }
  );
}
