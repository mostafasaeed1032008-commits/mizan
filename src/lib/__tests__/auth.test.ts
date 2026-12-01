import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  hashPasscode,
  isAuthenticatedRequest,
  signSessionToken,
  verifyConfiguredPasscode,
  verifyPasscode,
  verifySessionToken,
} from '../auth';
import { proxy } from '../../proxy';
import { POST as loginPost } from '../../app/api/auth/login/route';
import { POST as logoutPost } from '../../app/api/auth/logout/route';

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

describe('/api/auth/login and /api/auth/logout handlers', () => {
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

    const logoutRes = await logoutPost();
    expect(logoutRes.status).toBe(200);
    const clearCookie = logoutRes.headers.get('set-cookie') ?? '';
    expect(clearCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(clearCookie.toLowerCase()).toContain('max-age=0');
  });
});
