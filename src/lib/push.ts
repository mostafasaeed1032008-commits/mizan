import { createECDH } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { sendNotification } from 'web-push';
import { getDb, pushSubscriptions, type Database } from '@/db';

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export interface VapidDiagnostics {
  configured: boolean;
  publicKey: string | null;
  issue: 'missing' | 'invalid' | 'mismatch' | null;
}

export interface WebPushClientLike {
  sendNotification: typeof sendNotification;
}

/** Error thrown when Web Push subscription payloads fail validation. */
export class PushValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'PushValidationError';
  }
}

function readVapidConfig(): VapidConfig | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    return null;
  }
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@example.com';
  return { subject, publicKey, privateKey };
}

function decodeVapidKey(value: string, expectedLength: number): Buffer {
  const normalized = value.replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]+$/.test(normalized)) {
    throw new Error('VAPID key contains invalid characters');
  }

  const decoded = Buffer.from(normalized, 'base64url');
  if (decoded.length !== expectedLength || decoded.toString('base64url') !== normalized) {
    throw new Error('VAPID key has an invalid length or encoding');
  }
  return decoded;
}

/** Validates the VAPID key pair without returning or logging the private key. */
export function getVapidDiagnostics(): VapidDiagnostics {
  const config = readVapidConfig();
  if (!config) {
    return { configured: false, publicKey: null, issue: 'missing' };
  }

  try {
    const publicKey = decodeVapidKey(config.publicKey, 65);
    if (publicKey[0] !== 4) {
      return { configured: false, publicKey: null, issue: 'invalid' };
    }

    const privateKey = decodeVapidKey(config.privateKey, 32);
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(privateKey);
    const derivedPublicKey = ecdh.getPublicKey(undefined, 'uncompressed');

    if (!derivedPublicKey.equals(publicKey)) {
      return { configured: false, publicKey: null, issue: 'mismatch' };
    }

    return { configured: true, publicKey: config.publicKey, issue: null };
  } catch {
    return { configured: false, publicKey: null, issue: 'invalid' };
  }
}

/** Returns a usable VAPID config only when its public/private keys form a valid pair. */
export function getVapidConfig(): VapidConfig | null {
  const config = readVapidConfig();
  return config && getVapidDiagnostics().configured ? config : null;
}

/** Validates a browser PushSubscription JSON payload and returns normalized fields. */
export function validatePushSubscriptionInput(raw: unknown): PushSubscriptionInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PushValidationError('Subscription payload must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.endpoint !== 'string' || obj.endpoint.trim().length === 0) {
    throw new PushValidationError('endpoint is required');
  }
  const endpoint = obj.endpoint.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    throw new PushValidationError('endpoint must be a valid URL');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new PushValidationError('endpoint must use http or https protocol');
  }

  const keys = obj.keys as Record<string, unknown> | undefined;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) {
    throw new PushValidationError('keys object with p256dh and auth is required');
  }
  if (typeof keys.p256dh !== 'string' || keys.p256dh.trim().length === 0) {
    throw new PushValidationError('keys.p256dh is required');
  }
  if (typeof keys.auth !== 'string' || keys.auth.trim().length === 0) {
    throw new PushValidationError('keys.auth is required');
  }

  return {
    endpoint,
    keys: {
      p256dh: keys.p256dh.trim(),
      auth: keys.auth.trim(),
    },
  };
}

/** Upserts a browser Web Push subscription keyed by endpoint. */
export async function savePushSubscription(
  rawInput: unknown,
  options: { db?: Database } = {}
): Promise<{ id: string; endpoint: string }> {
  const input = validatePushSubscriptionInput(rawInput);
  const db = options.db ?? getDb();

  const [saved] = await db
    .insert(pushSubscriptions)
    .values({
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
      },
    })
    .returning({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
    });

  if (!saved) {
    throw new Error('Failed to save push subscription');
  }

  return saved;
}

/** Removes a stored Web Push subscription by endpoint, returning true if deleted. */
export async function removePushSubscription(
  endpoint: string,
  options: { db?: Database } = {}
): Promise<boolean> {
  if (typeof endpoint !== 'string' || endpoint.trim().length === 0) {
    throw new PushValidationError('endpoint is required');
  }

  const db = options.db ?? getDb();
  const deleted = await db
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint.trim()))
    .returning({ id: pushSubscriptions.id });

  return deleted.length > 0;
}

/**
 * Broadcasts a Web Push payload to all subscribed browsers using VAPID credentials,
 * cleaning up expired (404/410) subscriptions automatically without throwing.
 */
export async function sendWebPushToAll(
  payload: PushPayload,
  options: {
    db?: Database;
    webPushClient?: WebPushClientLike;
    vapidConfig?: VapidConfig | null;
  } = {}
): Promise<{
  sent: number;
  failed: number;
  removedExpired: number;
  failureStatusCounts: Record<string, number>;
}> {
  const vapid = options.vapidConfig !== undefined ? options.vapidConfig : getVapidConfig();
  if (!vapid) {
    return { sent: 0, failed: 0, removedExpired: 0, failureStatusCounts: {} };
  }

  const db = options.db ?? getDb();
  const rows = await db.select().from(pushSubscriptions);
  if (rows.length === 0) {
    return { sent: 0, failed: 0, removedExpired: 0, failureStatusCounts: {} };
  }

  const client = options.webPushClient ?? { sendNotification };
  const serialized = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  let removedExpired = 0;
  const failureStatusCounts: Record<string, number> = {};

  await Promise.all(
    rows.map(async (sub) => {
      try {
        await client.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          serialized,
          { vapidDetails: vapid }
        );
        sent++;
      } catch (error) {
        failed++;
        const statusCode =
          error && typeof error === 'object' && 'statusCode' in error
            ? (error as { statusCode?: unknown }).statusCode
            : null;
        const statusKey =
          typeof statusCode === 'number' && Number.isInteger(statusCode)
            ? String(statusCode)
            : 'unknown';
        failureStatusCounts[statusKey] = (failureStatusCounts[statusKey] ?? 0) + 1;
        if (statusCode === 404 || statusCode === 410) {
          await db
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.endpoint, sub.endpoint));
          removedExpired++;
        } else {
          console.error('Web Push delivery failed:', {
            statusCode: statusKey,
            errorName: error instanceof Error ? error.name : 'UnknownError',
          });
        }
      }
    })
  );

  return { sent, failed, removedExpired, failureStatusCounts };
}
