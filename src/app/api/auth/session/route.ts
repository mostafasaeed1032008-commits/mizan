import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  getConfiguredAuthSecret,
  isAuthenticatedRequest,
  stripWrappingQuotes,
  verifySessionToken,
} from '@/lib/auth';

function readCookieFromHeader(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const rawVal = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return undefined;
}

export async function GET(request?: Request) {
  const authSecret = getConfiguredAuthSecret();
  const hasPasscode = Boolean(
    stripWrappingQuotes(process.env.APP_PASSCODE_HASH) ||
      stripWrappingQuotes(process.env.APP_PASSCODE)
  );

  let authenticated = false;
  try {
    authenticated = await isAuthenticatedRequest();
  } catch {
    const token = readCookieFromHeader(
      request?.headers.get('cookie') ?? null,
      SESSION_COOKIE_NAME
    );
    authenticated = Boolean(
      token && authSecret && verifySessionToken(token, authSecret)
    );
  }

  return NextResponse.json(
    {
      authenticated,
      configured: Boolean(authSecret && hasPasscode),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
