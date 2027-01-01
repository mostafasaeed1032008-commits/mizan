import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { getDb, mobileDevices, mobilePairingCodes, type Database } from '@/db';
import { verifyConfiguredPasscode } from './auth';

const PAIRING_TTL_MS = 10 * 60_000;
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Error thrown during mobile device pairing or Bearer authentication. */
export class MobileAuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number = 400) {
    super(message);
    this.name = 'MobileAuthError';
    this.status = status;
  }
}

export interface MobileAuthOptions {
  db?: Database;
  now?: Date;
}

export type MobileDeviceAuthResult =
  | { ok: true; deviceId: string }
  | { ok: false; status: 401 | 403; error: string };

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function generatePairingCode(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return out;
}

/**
 * Generates an ephemeral 8-character pairing code valid for 10 minutes,
 * persisting only its SHA-256 hash in `mobile_pairing_codes`.
 */
export async function createPairingCode(
  options: MobileAuthOptions = {}
): Promise<{ code: string; expiresAt: string }> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS);
  const code = generatePairingCode();

  await db.insert(mobilePairingCodes).values({
    codeHash: sha256Hex(code),
    expiresAt,
    consumedAt: null,
    createdAt: now,
  });

  return { code, expiresAt: expiresAt.toISOString() };
}

/**
 * Pairs an Android companion device via either a one-time pairing code or the
 * owner passcode, returning a newly minted Device Bearer Token (stored hashed at rest).
 */
export async function pairMobileDevice(
  input: {
    label: string;
    platform?: 'android' | 'windows';
    appVersion?: string | null;
    pairingCode?: string | null;
    passcode?: string | null;
  },
  options: MobileAuthOptions = {}
): Promise<{ deviceId: string; deviceToken: string; ownerTimezone: 'Africa/Cairo' }> {
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (label.length < 1 || label.length > 80) {
    throw new MobileAuthError('Device label must be between 1 and 80 characters.', 400);
  }

  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const pairingCode = typeof input.pairingCode === 'string' ? input.pairingCode.trim().toUpperCase() : '';
  const passcode = typeof input.passcode === 'string' ? input.passcode : '';

  if (pairingCode.length > 0) {
    const codeHash = sha256Hex(pairingCode);
    const consumedRows = await db
      .update(mobilePairingCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(mobilePairingCodes.codeHash, codeHash),
          isNull(mobilePairingCodes.consumedAt),
          gt(mobilePairingCodes.expiresAt, now)
        )
      )
      .returning();

    if (consumedRows.length === 0) {
      throw new MobileAuthError('Invalid or expired pairing code.', 401);
    }
  } else if (passcode.length > 0) {
    if (!verifyConfiguredPasscode(passcode)) {
      throw new MobileAuthError('Invalid passcode.', 401);
    }
  } else {
    throw new MobileAuthError('Provide either pairingCode or passcode.', 400);
  }

  const deviceToken = randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(deviceToken);
  const appVersion =
    typeof input.appVersion === 'string' && input.appVersion.trim().length > 0
      ? input.appVersion.trim().slice(0, 32)
      : null;

  const platform = input.platform === 'windows' ? 'windows' : 'android';
  const inserted = await db
    .insert(mobileDevices)
    .values({
      label,
      platform,
      tokenHash,
      appVersion,
      lastSeenAt: now,
    })
    .returning();

  const row = inserted[0];
  if (!row) {
    throw new MobileAuthError('Failed to register mobile device.', 500);
  }

  return {
    deviceId: row.id,
    deviceToken,
    ownerTimezone: 'Africa/Cairo',
  };
}

/** Authenticates an incoming `/api/v1/mobile/*` request using `Authorization: Bearer <token>`. */
export async function authenticateMobileDevice(
  request: Request,
  options: MobileAuthOptions & { skipTouch?: boolean } = {}
): Promise<MobileDeviceAuthResult> {
  const header = request.headers.get('authorization');
  const match = header?.match(/^Bearer\s+([^\s]+)$/i);
  if (!match || match[1].length < 16 || match[1].length > 256) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  const presentedHash = sha256Hex(match[1]);
  const db = options.db ?? getDb();
  const rows = await db
    .select()
    .from(mobileDevices)
    .where(eq(mobileDevices.tokenHash, presentedHash))
    .limit(1);

  const device = rows[0];
  if (!device) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  const storedBuf = Buffer.from(device.tokenHash, 'hex');
  const presentedBuf = Buffer.from(presentedHash, 'hex');
  if (
    storedBuf.length !== presentedBuf.length ||
    !timingSafeEqual(storedBuf, presentedBuf)
  ) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  if (device.revokedAt !== null) {
    return { ok: false, status: 403, error: 'Device has been revoked.' };
  }

  if (!options.skipTouch) {
    const now = options.now ?? new Date();
    await db
      .update(mobileDevices)
      .set({ lastSeenAt: now })
      .where(eq(mobileDevices.id, device.id));
  }

  return { ok: true, deviceId: device.id };
}

/** Explicitly updates `lastSeenAt` (and optionally `appVersion`) for an authenticated device. */
export async function touchMobileDevice(
  deviceId: string,
  appVersion?: string | null,
  options: MobileAuthOptions = {}
): Promise<void> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const patch: Partial<typeof mobileDevices.$inferInsert> = { lastSeenAt: now };
  if (typeof appVersion === 'string' && appVersion.trim()) {
    patch.appVersion = appVersion.trim().slice(0, 32);
  }
  await db.update(mobileDevices).set(patch).where(eq(mobileDevices.id, deviceId));
}

/** Revokes a paired Android device so its Bearer token is immediately rejected. */
export async function revokeMobileDevice(
  deviceId: string,
  options: MobileAuthOptions = {}
): Promise<boolean> {
  if (typeof deviceId !== 'string' || !UUID_RE.test(deviceId)) {
    throw new MobileAuthError('Valid deviceId is required.', 400);
  }

  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const updated = await db
    .update(mobileDevices)
    .set({ revokedAt: now })
    .where(eq(mobileDevices.id, deviceId))
    .returning();

  return updated.length > 0;
}
