import { NextResponse } from 'next/server';
import { MobileAuthError, pairMobileDevice } from '@/lib/mobile-auth';

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  const rec = body as Record<string, unknown>;
  try {
    const platform = rec.platform === 'windows' ? 'windows' : 'android';
    const result = await pairMobileDevice({
      label: typeof rec.label === 'string' ? rec.label : '',
      platform,
      appVersion: typeof rec.appVersion === 'string' ? rec.appVersion : null,
      pairingCode: typeof rec.pairingCode === 'string' ? rec.pairingCode : null,
      passcode: typeof rec.passcode === 'string' ? rec.passcode : null,
    });

    // Never return any Telegram Bot Token to paired mobile/desktop devices.
    return NextResponse.json({
      ...result,
      serverNow: new Date().toISOString(),
    });
  } catch (err) {
    if (err instanceof MobileAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
