import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AchievementTier } from '@/db/schema';
import {
  DEFAULT_FOCUS_BLOCK_DOMAINS,
  DEFAULT_PRODUCTIVE_ALLOW_DOMAINS,
  DEFAULT_RULES_VERSION,
} from './default-config';
import type { SignedShieldPolicySection } from './types';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = canonicalize(entry);
      }
    }
    return out;
  }
  return value;
}

export function buildCanonicalPolicyJson(payload: Record<string, unknown>): string {
  const withoutSig: Record<string, unknown> = { ...payload };
  delete withoutSig.signature;
  return JSON.stringify(canonicalize(withoutSig));
}

function resolveSigningSecret(): string | null {
  const secret =
    process.env.SHIELD_POLICY_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    null;
  return secret && secret.length >= 16 ? secret : null;
}

/**
 * Signs a policy payload with HMAC-SHA256 (`hmac-sha256:<hex>`) using
 * `SHIELD_POLICY_SECRET` (or `AUTH_SECRET`). Returns `null` when no server
 * secret is configured (unit tests / unsigned local dev).
 */
export function signPolicyPayload(
  payload: Record<string, unknown>,
  secretOverride?: string,
): string | null {
  const secret = secretOverride ?? resolveSigningSecret();
  if (!secret) return null;
  const canonical = buildCanonicalPolicyJson(payload);
  const digest = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  return `hmac-sha256:${digest}`;
}

export function verifyPolicySignature(
  payload: Record<string, unknown>,
  signature: string | null | undefined,
  secret: string,
): boolean {
  if (!signature || !signature.startsWith('hmac-sha256:')) return false;
  const expected = signPolicyPayload(payload, secret);
  if (!expected) return false;
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildShieldPolicySection(params: {
  tier?: AchievementTier | null;
  distractionBudgetMin: number;
  allowDomains?: string[];
  focusBlockDomains?: string[];
  rulesVersion?: string;
}): SignedShieldPolicySection {
  const tier = params.tier ?? 'pass';
  const blocklistTier: 'standard' | 'strict' | 'hard' =
    tier === 'failing' ? 'hard' : tier === 'weak' ? 'strict' : 'standard';
  const youtubeMode: 'restricted' | 'shorts-block' | 'full-block' =
    tier === 'failing' ? 'full-block' : tier === 'weak' ? 'shorts-block' : 'restricted';

  return {
    rulesVersion: params.rulesVersion ?? DEFAULT_RULES_VERSION,
    blocklistTier,
    allowDomains: Array.from(
      new Set([
        ...DEFAULT_PRODUCTIVE_ALLOW_DOMAINS,
        ...(params.allowDomains ?? []),
      ]),
    ),
    focusBlockDomains:
      params.focusBlockDomains && params.focusBlockDomains.length > 0
        ? params.focusBlockDomains
        : [...DEFAULT_FOCUS_BLOCK_DOMAINS],
    youtubeMode,
    distractionBudgetMin: Math.max(10, Math.min(60, Math.round(params.distractionBudgetMin))),
  };
}
