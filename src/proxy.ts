import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth';
import { getSupabasePublicConfig, isMizanOwnerEmail, isSupabaseAuthEnabled } from '@/lib/supabase/config';

const PUBLIC_EXACT_PATHS = new Set([
  '/login',
  '/auth/callback',
  '/api/telegram/webhook',
  '/api/cron/monitor',
  '/api/cron/catchup',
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
  if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
    return true;
  }
  if (pathname.startsWith('/_next/') || pathname.startsWith('/icons/')) {
    return true;
  }
  return false;
}

export async function proxy(request: NextRequest) {
  // Supabase email links can land on any configured Site URL with a `code` or
  // `token_hash`. Route them to the callback that turns the link into a session.
  if (
    request.nextUrl.pathname !== '/auth/callback' &&
    (request.nextUrl.searchParams.has('code') || request.nextUrl.searchParams.has('token_hash'))
  ) {
    const callbackUrl = request.nextUrl.clone();
    callbackUrl.pathname = '/auth/callback';
    if (!callbackUrl.searchParams.has('next')) {
      callbackUrl.searchParams.set('next', '/');
    }
    return NextResponse.redirect(callbackUrl);
  }

  if (isPublicPath(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  return isSupabaseAuthEnabled()
    ? await proxyWithSupabaseAuth(request)
    : proxyWithLegacyAuth(request);
}

async function proxyWithSupabaseAuth(request: NextRequest) {
  const config = getSupabasePublicConfig();
  if (!config) {
    return unauthorizedResponse(request);
  }

  // Passcode sessions are an intentional fallback for staging and recovery.
  const legacySecret = process.env.AUTH_SECRET;
  const legacyToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (legacySecret && legacyToken && verifySessionToken(legacyToken, legacySecret)) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
        Object.entries(headers).forEach(([name, value]) => {
          response.headers.set(name, value);
        });
      },
    },
  });
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const isAuthenticated =
    !error &&
    typeof claims?.sub === 'string' &&
    typeof claims.email === 'string' &&
    isMizanOwnerEmail(claims.email);

  if (isAuthenticated) {
    return response;
  }

  return unauthorizedResponse(request);
}

function proxyWithLegacyAuth(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const secret = process.env.AUTH_SECRET;
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isAuthenticated = Boolean(token && secret && verifySessionToken(token, secret));

  if (isAuthenticated) {
    return NextResponse.next();
  }

  return unauthorizedResponse(request);
}

function unauthorizedResponse(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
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
