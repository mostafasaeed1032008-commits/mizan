import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  getConfiguredAuthSecret,
  hashPasscode,
  isAuthenticatedRequest,
  signSessionToken,
  stripWrappingQuotes,
  verifyConfiguredPasscode,
  verifyPasscode,
  verifySessionToken,
} from '../auth';
import { proxy } from '../../proxy';
import { POST as loginPost } from '../../app/api/auth/login/route';
import { POST as logoutPost } from '../../app/api/auth/logout/route';
import { GET as sessionGet } from '../../app/api/auth/session/route';

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe('single-user passcode auth', () => {
  it('hashes and verifies passcodes with timing-safe comparison', () => {
    const hash = hashPasscode('2027-study');
    expect(verifyPasscode('2027-study', hash)).toBe(true);
    expect(verifyPasscode('wrong', hash)).toBe(false);
    expect(verifyPasscode('2027-study', 'malformed-hash')).toBe(false);
  });

  it('strips accidental wrapping quotes from pasted env secrets', () => {
    expect(stripWrappingQuotes(' "my-secret" ')).toBe('my-secret');
    expect(stripWrappingQuotes("'my-secret'")).toBe('my-secret');
    expect(stripWrappingQuotes('"mismatch\'')).toBe('"mismatch\'');
    expect(stripWrappingQuotes(undefined)).toBe('');

    process.env.AUTH_SECRET = '"quoted-auth-secret-32-chars-min"';
    process.env.APP_PASSCODE_HASH = `"${hashPasscode('Zxcv1234$')}"`;
    expect(getConfiguredAuthSecret()).toBe('quoted-auth-secret-32-chars-min');
    expect(verifyConfiguredPasscode('Zxcv1234$')).toBe(true);
  });

  it('signs and validates 30-day HMAC session tokens and rejects expired ones', () => {
    const secret = 'test-secret-32-chars-minimum-1234';
    const token = signSessionToken(2_000_000, secret);
    expect(verifySessionToken(token, secret, 1_500_000)).toBe(true);
    expect(verifySessionToken(token, secret, 2_000_000)).toBe(false);
    expect(verifySessionToken(token, secret, 2_500_000)).toBe(false);
    expect(verifySessionToken(token + 'x', secret, 1_500_000)).toBe(false);
    expect(verifySessionToken('bad.token.parts', secret, 1_500_000)).toBe(false);
  });

  it('verifies configured passcode from APP_PASSCODE_HASH or APP_PASSCODE fallback', () => {
    const hash = hashPasscode('secret-hash-pin');
    process.env.APP_PASSCODE_HASH = hash;
    process.env.APP_PASSCODE = 'fallback-pin';
    expect(verifyConfiguredPasscode('secret-hash-pin')).toBe(true);
    expect(verifyConfiguredPasscode('fallback-pin')).toBe(false);

    delete process.env.APP_PASSCODE_HASH;
    expect(verifyConfiguredPasscode('fallback-pin')).toBe(true);
    expect(verifyConfiguredPasscode('wrong-pin')).toBe(false);

    delete process.env.APP_PASSCODE;
    expect(verifyConfiguredPasscode('fallback-pin')).toBe(false);
  });

  it('checks request authentication against injected cookieStore and AUTH_SECRET', async () => {
    const secret = 'test-secret-32-chars-minimum-1234';
    process.env.AUTH_SECRET = secret;
    const validToken = signSessionToken(Date.now() + 60_000, secret);
    const expiredToken = signSessionToken(Date.now() - 1_000, secret);

    await expect(
      isAuthenticatedRequest({
        get: (name) =>
          name === SESSION_COOKIE_NAME ? { value: validToken } : undefined,
      })
    ).resolves.toBe(true);

    await expect(
      isAuthenticatedRequest({
        get: (name) =>
          name === SESSION_COOKIE_NAME ? { value: expiredToken } : undefined,
      })
    ).resolves.toBe(false);

    delete process.env.AUTH_SECRET;
    await expect(
      isAuthenticatedRequest({
        get: (name) =>
          name === SESSION_COOKIE_NAME ? { value: validToken } : undefined,
      })
    ).resolves.toBe(false);
  });
});

describe('proxy route protection and exemptions', () => {
  it('exempts public routes, webhooks, cron, and static assets from auth redirect', () => {
    process.env.AUTH_SECRET = 'test-secret-32-chars-minimum-1234';
    const publicPaths = [
      '/login',
      '/api/auth/login',
      '/api/auth/logout',
      '/api/auth/session',
      '/api/telegram/webhook',
      '/api/cron/monitor',
      '/api/cron/catchup',
      '/sw.js',
      '/_next/static/chunks/main.js',
      '/favicon.ico',
    ];

    for (const path of publicPaths) {
      const req = new NextRequest(`http://localhost:3000${path}`);
      const res = proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
    }
  });

  it('redirects unauthenticated page requests to /login and returns 401 JSON for private /api routes', async () => {
    process.env.AUTH_SECRET = 'test-secret-32-chars-minimum-1234';

    const pageRes = proxy(new NextRequest('http://localhost:3000/dashboard'));
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get('location')).toBe(
      'http://localhost:3000/login?next=%2Fdashboard'
    );

    const apiRes = proxy(new NextRequest('http://localhost:3000/api/today'));
    expect(apiRes.status).toBe(401);
    const apiBody = await apiRes.json();
    expect(apiBody).toEqual({ error: 'Unauthorized' });
  });

  it('allows authenticated requests through proxy', () => {
    const secret = 'test-secret-32-chars-minimum-1234';
    process.env.AUTH_SECRET = secret;
    const token = signSessionToken(Date.now() + 60_000, secret);

    const req = new NextRequest('http://localhost:3000/api/today', {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
    });
    const res = proxy(req);
    expect(res.status).toBe(200);
  });
});

describe('/api/auth/login, /api/auth/logout, and /api/auth/session handlers', () => {
  it('sets HttpOnly session cookie on valid passcode and clears it on logout', async () => {
    process.env.AUTH_SECRET = 'test-secret-32-chars-minimum-1234';
    process.env.APP_PASSCODE_HASH = hashPasscode('2027-study');

    const badRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode: 'wrong' }),
      })
    );
    expect(badRes.status).toBe(401);

    const okRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode: '2027-study' }),
      })
    );
    expect(okRes.status).toBe(200);
    const setCookie = okRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).not.toContain('partitioned');

    const logoutRes = await logoutPost();
    expect(logoutRes.status).toBe(200);
    const clearCookie = logoutRes.headers.get('set-cookie') ?? '';
    expect(clearCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(clearCookie.toLowerCase()).toContain('max-age=0');
  });

  it('sets Partitioned SameSite=None Secure cookies on HTTPS iframe requests', async () => {
    process.env.AUTH_SECRET = '"quoted-auth-secret-32-chars-min"';
    process.env.APP_PASSCODE_HASH = `"${hashPasscode('Zxcv1234$')}"`;

    const httpsLoginRes = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ passcode: 'Zxcv1234$' }),
      })
    );
    expect(httpsLoginRes.status).toBe(200);
    const loginCookie = (httpsLoginRes.headers.get('set-cookie') ?? '').toLowerCase();
    expect(loginCookie).toContain('httponly');
    expect(loginCookie).toContain('secure');
    expect(loginCookie).toContain('samesite=none');
    expect(loginCookie).toContain('partitioned');

    const httpsLogoutRes = await logoutPost(
      new Request('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: {
          'x-forwarded-proto': 'https',
        },
      })
    );
    expect(httpsLogoutRes.status).toBe(200);
    const logoutCookie = (httpsLogoutRes.headers.get('set-cookie') ?? '').toLowerCase();
    expect(logoutCookie).toContain('partitioned');
    expect(logoutCookie).toContain('samesite=none');
    expect(logoutCookie).toContain('max-age=0');
  });

  it('reports configured and authenticated status via GET /api/auth/session', async () => {
    delete process.env.AUTH_SECRET;
    delete process.env.APP_PASSCODE_HASH;
    delete process.env.APP_PASSCODE;

    const unconfiguredRes = await sessionGet(
      new Request('http://localhost:3000/api/auth/session')
    );
    expect(unconfiguredRes.status).toBe(200);
    expect(await unconfiguredRes.json()).toEqual({
      authenticated: false,
      configured: false,
    });

    const secret = 'test-secret-32-chars-minimum-1234';
    process.env.AUTH_SECRET = secret;
    process.env.APP_PASSCODE_HASH = hashPasscode('Zxcv1234$');

    const unauthRes = await sessionGet(
      new Request('http://localhost:3000/api/auth/session')
    );
    expect(await unauthRes.json()).toEqual({
      authenticated: false,
      configured: true,
    });

    const token = signSessionToken(Date.now() + 60_000, secret);
    const authRes = await sessionGet(
      new Request('http://localhost:3000/api/auth/session', {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
      })
    );
    expect(await authRes.json()).toEqual({
      authenticated: true,
      configured: true,
    });
  });
});
