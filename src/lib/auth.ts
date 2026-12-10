import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { isMizanOwnerEmail, isSupabaseAuthEnabled, normalizeEmail } from './supabase/config';
import { createSupabaseServerClient } from './supabase/server';

export const SESSION_COOKIE_NAME = 'mizan_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface CookieStoreLike {
  get(name: string): { value: string } | undefined;
}

export interface MizanAuthenticatedUser {
  id: string;
  email: string;
}

export async function getSupabaseAuthenticatedUser(): Promise<MizanAuthenticatedUser | null> {
  if (!isSupabaseAuthEnabled()) {
    return null;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (
    error ||
    !claims ||
    typeof claims.sub !== 'string' ||
    typeof claims.email !== 'string' ||
    !isMizanOwnerEmail(claims.email)
  ) {
    return null;
  }

  return { id: claims.sub, email: normalizeEmail(claims.email) };
}

/** Hashes a passcode with a random 16-byte salt using Node scrypt. */
export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(passcode, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/** Verifies a passcode against a stored scrypt hash in constant time. */
export function verifyPasscode(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !/^[0-9a-f]{128}$/i.test(expectedHex)) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = scryptSync(passcode, salt, 64);
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/** Verifies a passcode against APP_PASSCODE_HASH (preferred) or APP_PASSCODE env fallback. */
export function verifyConfiguredPasscode(passcode: string): boolean {
  if (!passcode) {
    return false;
  }
  const storedHash = process.env.APP_PASSCODE_HASH;
  if (storedHash) {
    return verifyPasscode(passcode, storedHash);
  }
  const plainPasscode = process.env.APP_PASSCODE;
  if (plainPasscode) {
    const providedDigest = createHash('sha256').update(passcode).digest();
    const expectedDigest = createHash('sha256').update(plainPasscode).digest();
    return timingSafeEqual(providedDigest, expectedDigest);
  }
  return false;
}

/** Signs a session expiration timestamp (ms) using HMAC-SHA256. */
export function signSessionToken(expiresAtMs: number, secret: string): string {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) {
    throw new Error('expiresAtMs must be a positive finite number');
  }
  if (!secret) {
    throw new Error('AUTH_SECRET is required to sign session tokens');
  }
  const exp = String(Math.trunc(expiresAtMs));
  const sig = createHmac('sha256', secret).update(exp).digest('base64url');
  return `${exp}.${sig}`;
}

/** Verifies an HMAC-SHA256 session token and ensures it has not expired at nowMs. */
export function verifySessionToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): boolean {
  if (!token || !secret) {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [expStr, sig] = parts;
  if (!/^\d+$/.test(expStr) || !sig) {
    return false;
  }
  const expiresAtMs = Number(expStr);
  if (!Number.isSafeInteger(expiresAtMs) || nowMs >= expiresAtMs) {
    return false;
  }
  const expectedSig = createHmac('sha256', secret).update(expStr).digest();
  const providedSig = Buffer.from(sig, 'base64url');
  if (
    providedSig.length !== expectedSig.length ||
    providedSig.toString('base64url') !== sig
  ) {
    return false;
  }
  return timingSafeEqual(providedSig, expectedSig);
}

/** Returns true if the current request carries a valid signed session cookie. */
export async function isAuthenticatedRequest(
  cookieStore?: CookieStoreLike
): Promise<boolean> {
  // A signed passcode session stays valid even when email auth is enabled, so
  // local/staging can always recover if an email provider is misconfigured.
  const secret = process.env.AUTH_SECRET;
  if (secret) {
    const store = cookieStore ?? (await cookies());
    const token = store.get(SESSION_COOKIE_NAME)?.value;
    if (token && verifySessionToken(token, secret)) {
      return true;
    }
  }

  if (isSupabaseAuthEnabled()) {
    return (await getSupabaseAuthenticatedUser()) !== null;
  }

  return false;
}
