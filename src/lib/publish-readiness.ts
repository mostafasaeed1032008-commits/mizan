import { isIP } from 'node:net';
import { getVapidDiagnostics } from './push';

export const CANONICAL_SHARED_APP_URL =
  'https://mizan-accountability.vercel.app';

export class WebhookTargetValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'WebhookTargetValidationError';
  }
}

export interface PublishReadinessSnapshot {
  databaseConfigured: boolean;
  passcodeConfigured: boolean;
  authSecretConfigured: boolean;
  cronSecretConfigured: boolean;
  telegramBotConfigured: boolean;
  telegramWebhookSecretConfigured: boolean;
  vapidConfigured: boolean;
  vapidIssue: 'missing' | 'invalid' | 'mismatch' | null;
  sharedAppUrl: string;
  recommendedWebhookUrl: string;
  recommendedCronUrl: string;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower === '0.0.0.0'
  ) {
    return true;
  }

  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    const octets = lower.split('.').map((n) => Number(n));
    if (octets.length !== 4) return true;
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return true; // Reject raw IPv4 literals for Telegram webhook URLs
  }
  if (ipVersion === 6) {
    return true; // Reject raw IPv6 literals
  }
  return !lower.includes('.');
}

function normalizePublicHttpsOrigin(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLocalHostname(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveCanonicalSharedOrigin(): string {
  const configured = normalizePublicHttpsOrigin(process.env.APP_URL);
  if (!configured) {
    return CANONICAL_SHARED_APP_URL;
  }
  try {
    const parsed = new URL(configured);
    if (parsed.hostname.startsWith('ais-dev-') && parsed.hostname.endsWith('.run.app')) {
      parsed.hostname = `ais-pre-${parsed.hostname.slice('ais-dev-'.length)}`;
      return parsed.origin;
    }
    return configured;
  } catch {
    return CANONICAL_SHARED_APP_URL;
  }
}

/**
 * Returns non-secret server environment readiness booleans and recommended
 * deployment URLs so the UI never receives or exposes secret values.
 */
export function getPublishReadinessSnapshot(): PublishReadinessSnapshot {
  const vapid = getVapidDiagnostics();
  const sharedAppUrl = resolveCanonicalSharedOrigin();

  return {
    databaseConfigured: Boolean(process.env.DATABASE_URL?.trim()),
    passcodeConfigured: Boolean(
      process.env.APP_PASSCODE_HASH?.trim() || process.env.APP_PASSCODE?.trim()
    ),
    authSecretConfigured: Boolean(process.env.AUTH_SECRET?.trim()),
    cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    telegramBotConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    telegramWebhookSecretConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()),
    vapidConfigured: vapid.configured,
    vapidIssue: vapid.issue,
    sharedAppUrl,
    recommendedWebhookUrl: `${sharedAppUrl}/api/telegram/webhook`,
    recommendedCronUrl: `${sharedAppUrl}/api/cron/monitor`,
  };
}

/**
 * Resolves a strictly validated public HTTPS webhook URL pointing to
 * `/api/telegram/webhook` on either the permanent Shared App URL or active host.
 */
export function resolveAllowedWebhookTargetUrl(
  targetMode: 'shared' | 'current',
  headers: Headers
): string {
  if (targetMode === 'shared') {
    const origin = resolveCanonicalSharedOrigin();
    return `${origin}/api/telegram/webhook`;
  }

  const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = headers.get('host')?.split(',')[0]?.trim();
  const rawHost = forwardedHost || hostHeader || '';

  const candidateOrigin = normalizePublicHttpsOrigin(`https://${rawHost}`);
  if (!candidateOrigin) {
    throw new WebhookTargetValidationError(
      'الرابط الحالي محلي أو غير مشفر HTTPS؛ استخدم رابط النشر الثابت بدلاً منه لتسجيل Webhook تيليجرام.'
    );
  }
  return `${candidateOrigin}/api/telegram/webhook`;
}

/**
 * Enforces CSRF protection on cookie-authenticated state-changing requests by
 * verifying `Origin` matches the server host (or `X-Requested-With` custom header).
 */
export function verifySameOriginMutation(request: Request): boolean {
  const originHeader = request.headers.get('origin');
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = request.headers.get('host')?.split(',')[0]?.trim();
  const expectedHost = (forwardedHost || hostHeader || '').toLowerCase();

  if (originHeader && expectedHost) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      return originHost === expectedHost;
    } catch {
      return false;
    }
  }

  return request.headers.get('x-requested-with') === 'XMLHttpRequest';
}
