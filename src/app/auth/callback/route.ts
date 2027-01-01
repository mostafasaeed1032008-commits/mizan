import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isMizanOwnerEmail, isSupabaseAuthEnabled } from '@/lib/supabase/config';

const EMAIL_OTP_TYPES = new Set(['email', 'magiclink', 'signup', 'invite', 'recovery', 'email_change']);

function resolveSafeNext(rawNext: string | null): string {
  if (
    !rawNext ||
    !rawNext.startsWith('/') ||
    rawNext.startsWith('//') ||
    rawNext.includes('\\') ||
    /[\r\n]/.test(rawNext)
  ) {
    return '/';
  }
  return rawNext;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const loginUrl = new URL('/login', url.origin);

  if (!isSupabaseAuthEnabled()) {
    loginUrl.searchParams.set('error', 'auth_disabled');
    return NextResponse.redirect(loginUrl);
  }

  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const rawType = url.searchParams.get('type') ?? 'email';
  const next = resolveSafeNext(url.searchParams.get('next'));

  if (!code && !tokenHash) {
    loginUrl.searchParams.set('error', 'link');
    return NextResponse.redirect(loginUrl);
  }

  const supabase = await createSupabaseServerClient();
  let failed = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    failed = Boolean(error);
  } else if (tokenHash) {
    const type = EMAIL_OTP_TYPES.has(rawType)
      ? (rawType as 'email' | 'magiclink' | 'signup' | 'invite' | 'recovery' | 'email_change')
      : 'email';
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    failed = Boolean(error);
  }

  if (failed) {
    loginUrl.searchParams.set('error', 'link');
    return NextResponse.redirect(loginUrl);
  }

  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (
    !claims ||
    typeof claims.email !== 'string' ||
    !isMizanOwnerEmail(claims.email)
  ) {
    await supabase.auth.signOut();
    loginUrl.searchParams.set('error', 'owner');
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.redirect(new URL(next, url.origin));
}
