import { NextResponse } from 'next/server';
import { authenticateSyncRequest } from '@/lib/supabase/sync';
import { parsePullQuery } from '@/lib/supabase/sync-contracts';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  const auth = await authenticateSyncRequest(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: noStore });
  }

  const parsed = parsePullQuery(new URL(request.url));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  }

  const { data, error } = await auth.client
    .from('sync_changes')
    .select('server_seq, op_id, entity, entity_id, op_type, payload, origin, device_id, revision')
    .eq('user_id', auth.userId)
    .gt('server_seq', parsed.value.cursor)
    .order('server_seq', { ascending: true })
    .limit(parsed.value.limit);

  if (error) {
    return NextResponse.json({ error: 'Sync pull failed.' }, { status: 503, headers: noStore });
  }

  const changes = (data ?? []).map((row) => ({
    serverSeq: row.server_seq,
    opId: row.op_id,
    entity: row.entity,
    entityId: row.entity_id,
    opType: row.op_type,
    payload: row.payload,
    origin: row.origin,
    deviceId: row.device_id,
    revision: row.revision,
  }));

  const nextCursor = changes.length > 0 ? changes[changes.length - 1].serverSeq : parsed.value.cursor;
  return NextResponse.json({ changes, nextCursor }, { headers: noStore });
}
