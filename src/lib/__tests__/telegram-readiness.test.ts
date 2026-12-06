import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_SHARED_APP_URL,
  WebhookTargetValidationError,
  getPublishReadinessSnapshot,
  resolveAllowedWebhookTargetUrl,
  verifySameOriginMutation,
} from '../publish-readiness';
import {
  MIZAN_TELEGRAM_COMMANDS,
  getTelegramWebhookInfo,
  setTelegramBotCommands,
  setTelegramWebhook,
} from '../telegram';

describe('publish readiness & Telegram webhook security helpers', () => {
  it('returns non-secret boolean readiness flags without exposing raw secret strings', () => {
    const prevDb = process.env.DATABASE_URL;
    const prevAuth = process.env.AUTH_SECRET;
    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevWebhook = process.env.TELEGRAM_WEBHOOK_SECRET;
    const prevCron = process.env.CRON_SECRET;
    const prevPass = process.env.APP_PASSCODE;
    const prevAppUrl = process.env.APP_URL;

    try {
      process.env.DATABASE_URL = 'postgresql://user:supersecret@db.example/mizan';
      process.env.AUTH_SECRET = 'super-secret-auth-key-32-chars-minimum';
      process.env.TELEGRAM_BOT_TOKEN = '123456:ABC-DEF-SECRET';
      process.env.TELEGRAM_WEBHOOK_SECRET = 'whsec-super-secret';
      process.env.CRON_SECRET = 'cron-super-secret';
      process.env.APP_PASSCODE = 'pin-1234';
      process.env.APP_URL = 'http://localhost:3000'; // must be rejected in favor of HTTPS canonical URL

      const snap = getPublishReadinessSnapshot();
      expect(snap.databaseConfigured).toBe(true);
      expect(snap.authSecretConfigured).toBe(true);
      expect(snap.passcodeConfigured).toBe(true);
      expect(snap.cronSecretConfigured).toBe(true);
      expect(snap.telegramBotConfigured).toBe(true);
      expect(snap.telegramWebhookSecretConfigured).toBe(true);
      expect(CANONICAL_SHARED_APP_URL).toBe('https://mizan-accountability.vercel.app');
      expect(snap.sharedAppUrl).toBe(CANONICAL_SHARED_APP_URL);
      expect(snap.recommendedWebhookUrl).toBe(`${CANONICAL_SHARED_APP_URL}/api/telegram/webhook`);
      expect(snap.recommendedCronUrl).toBe(`${CANONICAL_SHARED_APP_URL}/api/cron/monitor`);

      const serialized = JSON.stringify(snap);
      expect(serialized).not.toContain('supersecret');
      expect(serialized).not.toContain('ABC-DEF-SECRET');
      expect(serialized).not.toContain('whsec-super-secret');
      expect(serialized).not.toContain('cron-super-secret');
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevAuth === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevAuth;
      if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevToken;
      if (prevWebhook === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
      else process.env.TELEGRAM_WEBHOOK_SECRET = prevWebhook;
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
      if (prevPass === undefined) delete process.env.APP_PASSCODE;
      else process.env.APP_PASSCODE = prevPass;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  it('validates webhook target URLs strictly against public HTTPS origins and rejects localhost/private IPs', () => {
    const sharedUrl = resolveAllowedWebhookTargetUrl('shared', new Headers());
    expect(sharedUrl).toBe(`${CANONICAL_SHARED_APP_URL}/api/telegram/webhook`);

    const validForwarded = resolveAllowedWebhookTargetUrl(
      'current',
      new Headers({ 'x-forwarded-host': 'mizan-app.vercel.app' })
    );
    expect(validForwarded).toBe('https://mizan-app.vercel.app/api/telegram/webhook');

    for (const badHost of ['localhost:3000', '127.0.0.1:3000', '192.168.1.5', '10.0.0.2', '169.254.169.254']) {
      expect(() =>
        resolveAllowedWebhookTargetUrl('current', new Headers({ host: badHost }))
      ).toThrow(WebhookTargetValidationError);
    }
  });

  it('verifies same-origin protection on state-changing requests', () => {
    const matchingReq = new Request('https://mizan.run.app/api/telegram/register-webhook', {
      method: 'POST',
      headers: {
        host: 'mizan.run.app',
        origin: 'https://mizan.run.app',
      },
    });
    expect(verifySameOriginMutation(matchingReq)).toBe(true);

    const crossOriginReq = new Request('https://mizan.run.app/api/telegram/register-webhook', {
      method: 'POST',
      headers: {
        host: 'mizan.run.app',
        origin: 'https://evil.example',
      },
    });
    expect(verifySameOriginMutation(crossOriginReq)).toBe(false);

    const customHeaderReq = new Request('https://mizan.run.app/api/telegram/register-webhook', {
      method: 'POST',
      headers: {
        host: 'mizan.run.app',
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    expect(verifySameOriginMutation(customHeaderReq)).toBe(true);
  });

  it('registers webhook, bot commands, and fetches sanitized webhook info via Bot API', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url: String(url), body: parsedBody });
      if (String(url).endsWith('/getWebhookInfo')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              url: `${CANONICAL_SHARED_APP_URL}/api/telegram/webhook`,
              has_custom_certificate: false,
              pending_update_count: 2,
              last_error_message: '',
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const okHook = await setTelegramWebhook(
      `${CANONICAL_SHARED_APP_URL}/api/telegram/webhook`,
      'sec-tok-1',
      { token: 'bot-tok-1', fetchImpl: mockFetch }
    );
    expect(okHook).toBe(true);

    const okCmds = await setTelegramBotCommands({
      token: 'bot-tok-1',
      fetchImpl: mockFetch,
    });
    expect(okCmds).toBe(true);

    const info = await getTelegramWebhookInfo({
      token: 'bot-tok-1',
      fetchImpl: mockFetch,
    });
    expect(info).toEqual({
      ok: true,
      configured: true,
      urlHost: new URL(CANONICAL_SHARED_APP_URL).host,
      urlPath: '/api/telegram/webhook',
      hasCustomCertificate: false,
      pendingUpdateCount: 2,
      lastErrorMessage: null,
    });
    expect(calls[0]?.body.secret_token).toBe('sec-tok-1');
    expect(calls[1]?.body.commands).toEqual(MIZAN_TELEGRAM_COMMANDS);
  });
});
