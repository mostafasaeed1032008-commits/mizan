import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  signSessionToken,
  verifyConfiguredPasscode,
} from '@/lib/auth';
import { isSupabaseAuthEnabled } from '@/lib/supabase/config';

export async function POST(request: Request) {
  if (isSupabaseAuthEnabled()) {
    return NextResponse.json(
      { error: 'استخدم تسجيل الدخول برمز البريد الإلكتروني.' },
      { status: 410 }
    );
  }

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

  const secret = process.env.AUTH_SECRET;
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

  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return response;
}
