import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  getConfiguredAuthSecret,
  verifySessionToken,
} from '@/lib/auth';

const PUBLIC_EXACT_PATHS = new Set([
  '/login',
  '/api/telegram/webhook',
  '/api/cron/monitor',
  '/api/cron/catchup',
  '/api/push/public-key',
  '/sw.js',
  '/favicon.ico',
  '/logo.png',
  '/icon.png',
  '/apple-icon.png',
  '/manifest.webmanifest',
]);

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) {
    return true;
  }
  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) {
    return true;
  }
  if (pathname.startsWith('/_next/') || pathname.startsWith('/icons/')) {
    return true;
  }
  return false;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const secret = getConfiguredAuthSecret();
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isAuthenticated = Boolean(token && secret && verifySessionToken(token, secret));

  if (isAuthenticated) {
    return NextResponse.next();
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const loginUrl = new URL('/login', request.url);
  if (pathname !== '/') {
    loginUrl.searchParams.set('next', `${pathname}${search}`);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|sw.js|logo.png|icon.png|apple-icon.png|manifest.webmanifest|icons/).*)',
  ],
};
