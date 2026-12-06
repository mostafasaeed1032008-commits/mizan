import { NextResponse } from 'next/server';
import {
  authenticateSyncRequest,
  parseUsageConsentUpdate,
} from '@/lib/supabase/sync';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  const auth = await authenticateSyncRequest(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: noStore });
  }

  const { data, error } = await auth.client
    .from('profiles')
    .select('daily_usage_sync_enabled')
    .eq('id', auth.userId)
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: 'Consent status is unavailable.' }, { status: 503, headers: noStore });
  }

  return NextResponse.json({ enabled: data.daily_usage_sync_enabled }, { headers: noStore });
}

export async function PATCH(request: Request) {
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

  const parsed = parseUsageConsentUpdate(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  }

  const { data, error } = await auth.client
    .from('profiles')
    .update({ daily_usage_sync_enabled: parsed.value.enabled })
    .eq('id', auth.userId)
    .select('daily_usage_sync_enabled')
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: 'Consent setting could not be saved.' }, { status: 503, headers: noStore });
  }

  return NextResponse.json({ enabled: data.daily_usage_sync_enabled }, { headers: noStore });
}
