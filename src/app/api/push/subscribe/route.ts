import { NextResponse } from 'next/server';
import { count } from 'drizzle-orm';
import { getDb, pushSubscriptions } from '@/db';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  PushValidationError,
  getVapidDiagnostics,
  removePushSubscription,
  savePushSubscription,
} from '@/lib/push';

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const vapid = getVapidDiagnostics();
    const db = getDb();
    const [row] = await db.select({ total: count() }).from(pushSubscriptions);
    return NextResponse.json({
      configured: vapid.configured,
      publicKey: vapid.publicKey,
      configurationIssue: vapid.issue,
      subscriptionCount: Number(row?.total ?? 0),
    });
  } catch (error) {
    console.error('Failed to read push subscription status:', error);
    return NextResponse.json({ error: 'Failed to load push status' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  try {
    const saved = await savePushSubscription(body);
    return NextResponse.json({ ok: true, ...saved }, { status: 201 });
  } catch (error) {
    if (error instanceof PushValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to save push subscription:', error);
    return NextResponse.json({ error: 'Failed to save push subscription' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  let endpoint = searchParams.get('endpoint') ?? '';

  if (!endpoint) {
    let rawText = '';
    try {
      rawText = await request.text();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    if (rawText.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
      }
      const candidate = (parsed as { endpoint?: unknown }).endpoint;
      if (typeof candidate === 'string') {
        endpoint = candidate;
      }
    }
  }

  try {
    const deleted = await removePushSubscription(endpoint);
    return NextResponse.json({ ok: true, deleted });
  } catch (error) {
    if (error instanceof PushValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to delete push subscription:', error);
    return NextResponse.json({ error: 'Failed to delete push subscription' }, { status: 500 });
  }
}
