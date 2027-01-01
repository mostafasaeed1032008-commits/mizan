import { NextResponse } from 'next/server';
import { getDb, mobileAppliedOps, mobileDailyTelemetry } from '@/db';
import { authenticateMobileDevice, touchMobileDevice } from '@/lib/mobile-auth';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import { recordUrgeEvent } from '@/lib/muhasaba/consequences';
import { buildMobilePolicyPayload } from '../policy/route';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const maxDuration = 60;

/** Strict privacy denylist per spec §5.5(و)(7): reject raw app/package/URL/free-text fields. */
const FORBIDDEN_KEYS = new Set([
  'packageName',
  'package_name',
  'selectedPackages',
  'selected_packages',
  'lastDomain',
  'last_domain',
  'url',
  'urls',
  'windowTitle',
  'window_title',
  'journalText',
  'journal_text',
  'note',
  'notes',
]);

const ALLOWED_OP_TYPES = new Set(['urge_event', 'curfew_ack', 'tamper_signal']);
const ALLOWED_URGE_KINDS = new Set(['rumination', 'telegram_search', 'browser_urge', 'other']);
const ALLOWED_URGE_OUTCOMES = new Set(['resisted', 'slipped']);
const ALLOWED_CATEGORY_KEYS = new Set(['social', 'video', 'browser', 'messaging', 'study', 'other']);

type UrgeKind = 'rumination' | 'telegram_search' | 'browser_urge' | 'other';
type UrgeOutcome = 'resisted' | 'slipped';

export type NormalizedMobileOp =
  | {
      opId: string;
      opType: 'urge_event';
      urge: {
        kind: UrgeKind;
        outcome: UrgeOutcome;
        triggerTag: string | null;
        minutesToRecover: number | null;
      };
    }
  | {
      opId: string;
      opType: 'curfew_ack' | 'tamper_signal';
    };

export type MobileOpsValidationResult =
  | { ok: true; ops: NormalizedMobileOp[] }
  | { ok: false; error: string };

/**
 * Validates and normalizes all ops before any database writes so an invalid
 * entry cannot leave partial side effects behind. Non-object entries are
 * skipped for backward compatibility; duplicate opIds are allowed and handled
 * during execution via the `mobile_applied_ops` conflict check.
 */
export function validateAndNormalizeMobileOps(rawOps: unknown): MobileOpsValidationResult {
  const ops = Array.isArray(rawOps) ? rawOps : [];
  const normalized: NormalizedMobileOp[] = [];

  for (const rawOp of ops) {
    if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) continue;
    const op = rawOp as Record<string, unknown>;
    const opId = typeof op.opId === 'string' ? op.opId.trim() : '';
    const opType = typeof op.opType === 'string' ? op.opType.trim() : '';
    if (!UUID_RE.test(opId) || !ALLOWED_OP_TYPES.has(opType)) {
      return { ok: false, error: 'Invalid mobile opId or opType.' };
    }

    if (opType === 'urge_event') {
      const payload = (
        op.payload && typeof op.payload === 'object' ? op.payload : {}
      ) as Record<string, unknown>;
      const kind = ALLOWED_URGE_KINDS.has(String(payload.kind))
        ? (String(payload.kind) as UrgeKind)
        : 'other';
      const outcome = ALLOWED_URGE_OUTCOMES.has(String(payload.outcome))
        ? (String(payload.outcome) as UrgeOutcome)
        : null;
      if (!outcome) {
        return { ok: false, error: 'Invalid urge_event outcome.' };
      }
      normalized.push({
        opId,
        opType,
        urge: {
          kind,
          outcome,
          triggerTag: typeof payload.triggerTag === 'string' ? payload.triggerTag : null,
          minutesToRecover:
            typeof payload.minutesToRecover === 'number' ? payload.minutesToRecover : null,
        },
      });
    } else {
      normalized.push({
        opId,
        opType: opType as 'curfew_ack' | 'tamper_signal',
      });
    }
  }

  return { ok: true, ops: normalized };
}

export function findForbiddenMobileKey(value: unknown, depth: number = 0): string | null {
  if (depth > 6 || !value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenMobileKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return key;
    const hit = findForbiddenMobileKey(nested, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export async function POST(request: Request) {
  const auth = await authenticateMobileDevice(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  const forbidden = findForbiddenMobileKey(body);
  if (forbidden) {
    return NextResponse.json(
      { error: `Forbidden privacy field rejected: ${forbidden}` },
      { status: 400 },
    );
  }

  const rec = body as Record<string, unknown>;
  const opsValidation = validateAndNormalizeMobileOps(rec.ops);
  if (!opsValidation.ok) {
    return NextResponse.json({ error: opsValidation.error }, { status: 400 });
  }
  const validatedOps = opsValidation.ops;

  const now = new Date();
  const db = getDb();

  try {
    await touchMobileDevice(
      auth.deviceId,
      typeof rec.appVersion === 'string' ? rec.appVersion : null,
      { db, now },
    );

    const { dateKey } = await resolveMuhasabaDateKey(now);

    if (rec.dailyTelemetry && typeof rec.dailyTelemetry === 'object' && !Array.isArray(rec.dailyTelemetry)) {
      const tel = rec.dailyTelemetry as Record<string, unknown>;
      const rawTotals =
        tel.categoryTotals && typeof tel.categoryTotals === 'object' && !Array.isArray(tel.categoryTotals)
          ? (tel.categoryTotals as Record<string, unknown>)
          : {};
      const safeTotals: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawTotals)) {
        if (ALLOWED_CATEGORY_KEYS.has(k) && typeof v === 'number' && Number.isFinite(v)) {
          safeTotals[k] = Math.max(0, Math.round(v));
        }
      }
      const telDate =
        typeof tel.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tel.date) ? tel.date : dateKey;
      const toInt = (v: unknown) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;

      await db
        .insert(mobileDailyTelemetry)
        .values({
          date: telDate,
          deviceId: auth.deviceId,
          totalScreenMin: toInt(tel.totalScreenMin),
          distractingMin: toInt(tel.distractingMin),
          usefulMin: toInt(tel.usefulMin),
          budgetLimitMin: Math.min(60, toInt(tel.budgetLimitMin) || 60),
          pickupsCount: toInt(tel.pickupsCount),
          selfControlSavesCount: toInt(tel.selfControlSavesCount),
          tamperCount: toInt(tel.tamperCount),
          armed: Boolean(tel.armed),
          protectionOk: Boolean(tel.protectionOk),
          categoryTotalsJson: safeTotals,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [mobileDailyTelemetry.date, mobileDailyTelemetry.deviceId],
          set: {
            totalScreenMin: toInt(tel.totalScreenMin),
            distractingMin: toInt(tel.distractingMin),
            usefulMin: toInt(tel.usefulMin),
            budgetLimitMin: Math.min(60, toInt(tel.budgetLimitMin) || 60),
            pickupsCount: toInt(tel.pickupsCount),
            selfControlSavesCount: toInt(tel.selfControlSavesCount),
            tamperCount: toInt(tel.tamperCount),
            armed: Boolean(tel.armed),
            protectionOk: Boolean(tel.protectionOk),
            categoryTotalsJson: safeTotals,
            updatedAt: now,
          },
        });
    }

    const acceptedOpIds: string[] = [];
    const duplicateOpIds: string[] = [];

    for (const op of validatedOps) {
      const inserted = await db
        .insert(mobileAppliedOps)
        .values({ opId: op.opId, deviceId: auth.deviceId, opType: op.opType, appliedAt: now })
        .onConflictDoNothing({ target: mobileAppliedOps.opId })
        .returning({ opId: mobileAppliedOps.opId });

      if (inserted.length === 0) {
        duplicateOpIds.push(op.opId);
        continue;
      }

      if (op.opType === 'urge_event') {
        await recordUrgeEvent(
          {
            dateKey,
            kind: op.urge.kind,
            outcome: op.urge.outcome,
            triggerTag: op.urge.triggerTag,
            minutesToRecover: op.urge.minutesToRecover,
          },
          { db, now },
        );
      }

      acceptedOpIds.push(op.opId);
    }

    const policy = await buildMobilePolicyPayload(now);
    return NextResponse.json({
      ok: true,
      serverNow: now.toISOString(),
      acceptedOpIds,
      duplicateOpIds,
      policy,
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
