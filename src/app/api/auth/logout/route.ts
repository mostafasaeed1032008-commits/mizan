import { NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME } from '@/lib/auth';

export async function POST(request?: Request) {
  const isHttps = Boolean(
    request &&
      (request.headers.get('x-forwarded-proto') === 'https' ||
        request.url.startsWith('https://') ||
        Boolean(request.headers.get('origin')?.startsWith('https://')) ||
        Boolean(request.headers.get('referer')?.startsWith('https://')))
  );

  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: isHttps || process.env.NODE_ENV === 'production',
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/',
    maxAge: 0,
  });

  return response;
}
