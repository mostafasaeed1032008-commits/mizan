import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  getConfiguredAuthSecret,
  signSessionToken,
  verifyConfiguredPasscode,
} from '@/lib/auth';

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const passcode =
    typeof body === 'object' && body !== null && 'passcode' in body
      ? (body as { passcode?: unknown }).passcode
      : undefined;

  if (typeof passcode !== 'string' || passcode.length === 0) {
    return NextResponse.json({ error: 'Passcode is required' }, { status: 400 });
  }

  const secret = getConfiguredAuthSecret();
  if (!secret) {
    return NextResponse.json(
      { error: 'Authentication is not configured' },
      { status: 500 }
    );
  }

  if (!verifyConfiguredPasscode(passcode)) {
    return NextResponse.json({ error: 'Invalid passcode' }, { status: 401 });
  }

  const expiresAtMs = Date.now() + SESSION_TTL_MS;
  const token = signSessionToken(expiresAtMs, secret);

  const isHttps =
    request.headers.get('x-forwarded-proto') === 'https' ||
    request.url.startsWith('https://') ||
    Boolean(request.headers.get('origin')?.startsWith('https://')) ||
    Boolean(request.headers.get('referer')?.startsWith('https://'));

  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: isHttps || process.env.NODE_ENV === 'production',
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return response;
}
