import { eq, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import {
  appSettings,
  getDb,
  mobileAppliedOps,
  mobileDailyTelemetry,
  mobileDevices,
  shieldDailyTelemetry,
  shieldEvents,
} from '@/db';
import { authenticateMobileDevice, touchMobileDevice } from '@/lib/mobile-auth';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import { recordUrgeEvent } from '@/lib/muhasaba/consequences';
import { sendTelegramMessage } from '@/lib/telegram';
import { addDaysToDateKey } from '@/lib/time';
import { buildMobilePolicyPayload } from '../policy/route';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_DOMAIN_RE = /^[a-z0-9.-]{3,120}$/i;
const SAFE_CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export const MAX_MOBILE_OPS_BATCH = 50;
const MAX_TRIGGER_TAG_LENGTH = 64;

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
  'processName',
  'process_name',
  'journalText',
  'journal_text',
  'note',
  'notes',
]);

const ALLOWED_OP_TYPES = new Set([
  'urge_event',
  'curfew_ack',
  'tamper_signal',
  'shield_tamper',
  'policy_ack',
  'shield_heartbeat',
  'shield_false_positive',
]);
const ALLOWED_TAMPER_KINDS = new Set([
  'hosts_changed',
  'hosts_removed',
  'policy_key_removed',
  'extension_disabled',
  'extension_removed',
  'agent_killed',
  'task_deleted',
  'clock_change',
  'firewall_changed',
  'other',
]);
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
      opType: 'shield_tamper';
      tamper: {
        kind: string;
        detailCode: string | null;
      };
    }
  | {
      opId: string;
      opType: 'policy_ack';
      ack: {
        policyVersion: string;
        rulesVersion: string | null;
        result: 'applied' | 'failed';
        code: string | null;
      };
    }
  | {
      opId: string;
      opType: 'shield_heartbeat';
      heartbeat: {
        hostsActive: boolean;
        extensionActive: boolean;
        watchdogActive: boolean;
        policyEnforced: boolean;
        agentVersion: string | null;
        rulesVersion: string | null;
        policyVersion: string | null;
      };
    }
  | {
      opId: string;
      opType: 'shield_false_positive';
      falsePositive: {
        domain: string;
        ruleCode: string | null;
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
  if (ops.length > MAX_MOBILE_OPS_BATCH) {
    return {
      ok: false,
      error: `Too many mobile ops in one batch (max ${MAX_MOBILE_OPS_BATCH}).`,
    };
  }
  const normalized: NormalizedMobileOp[] = [];

  for (const rawOp of ops) {
    if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) continue;
    const op = rawOp as Record<string, unknown>;
    const opId = typeof op.opId === 'string' ? op.opId.trim() : '';
    const opType = typeof op.opType === 'string' ? op.opType.trim() : '';
    if (!UUID_RE.test(opId) || !ALLOWED_OP_TYPES.has(opType)) {
      return { ok: false, error: 'Invalid mobile opId or opType.' };
    }

    const payload = (
      op.payload && typeof op.payload === 'object' ? op.payload : {}
    ) as Record<string, unknown>;

    if (opType === 'urge_event') {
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
          triggerTag:
            typeof payload.triggerTag === 'string'
              ? payload.triggerTag.trim().slice(0, MAX_TRIGGER_TAG_LENGTH) || null
              : null,
          minutesToRecover:
            typeof payload.minutesToRecover === 'number' ? payload.minutesToRecover : null,
        },
      });
    } else if (opType === 'shield_tamper') {
      const rawKind = typeof payload.kind === 'string' ? payload.kind.trim() : 'other';
      const kind = ALLOWED_TAMPER_KINDS.has(rawKind) ? rawKind : 'other';
      const rawCode = typeof payload.detailCode === 'string' ? payload.detailCode.trim() : '';
      normalized.push({
        opId,
        opType,
        tamper: {
          kind,
          detailCode: SAFE_CODE_RE.test(rawCode) ? rawCode : null,
        },
      });
    } else if (opType === 'policy_ack') {
      const policyVersion =
        typeof payload.policyVersion === 'string' ? payload.policyVersion.trim().slice(0, 180) : '';
      if (!policyVersion) {
        return { ok: false, error: 'policy_ack requires policyVersion.' };
      }
      const rawResult = payload.result === 'failed' ? 'failed' : 'applied';
      const rawRules =
        typeof payload.rulesVersion === 'string' ? payload.rulesVersion.trim().slice(0, 64) : '';
      const rawCode = typeof payload.code === 'string' ? payload.code.trim() : '';
      normalized.push({
        opId,
        opType,
        ack: {
          policyVersion,
          rulesVersion: rawRules || null,
          result: rawResult,
          code: SAFE_CODE_RE.test(rawCode) ? rawCode : null,
        },
      });
    } else if (opType === 'shield_heartbeat') {
      normalized.push({
        opId,
        opType,
        heartbeat: {
          hostsActive: Boolean(payload.hostsActive),
          extensionActive: Boolean(payload.extensionActive),
          watchdogActive: Boolean(payload.watchdogActive),
          policyEnforced: Boolean(payload.policyEnforced),
          agentVersion:
            typeof payload.agentVersion === 'string' ? payload.agentVersion.trim().slice(0, 32) || null : null,
          rulesVersion:
            typeof payload.rulesVersion === 'string' ? payload.rulesVersion.trim().slice(0, 64) || null : null,
          policyVersion:
            typeof payload.policyVersion === 'string' ? payload.policyVersion.trim().slice(0, 180) || null : null,
        },
      });
    } else if (opType === 'shield_false_positive') {
      const domain = typeof payload.domain === 'string' ? payload.domain.trim().toLowerCase() : '';
      if (!SAFE_DOMAIN_RE.test(domain) || domain.includes('..')) {
        return { ok: false, error: 'Invalid domain in shield_false_positive.' };
      }
      const rawCode = typeof payload.ruleCode === 'string' ? payload.ruleCode.trim() : '';
      normalized.push({
        opId,
        opType,
        falsePositive: {
          domain,
          ruleCode: SAFE_CODE_RE.test(rawCode) ? rawCode : null,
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

async function notifyTamperBestEffort(
  db: ReturnType<typeof getDb>,
  deviceId: string,
  kind: string,
  detailCode: string | null,
): Promise<void> {
  try {
    const settingsRows = await db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1);
    const settings = settingsRows[0];
    const targetChatId = settings?.userTelegramChatId || settings?.friendTelegramChatId;
    if (!targetChatId) return;
    const codePart = detailCode ? ` (${detailCode})` : '';
    const msg = `⚠️ تنبيه عبث بالدرع\nنوع الإشارة: ${kind}${codePart}\nمعرّف الجهاز: ${deviceId.slice(0, 8)}…`;
    await sendTelegramMessage(targetChatId, msg);
  } catch {
    // Best-effort alerting must never fail the event ingestion transaction.
  }
}

export async function POST(request: Request) {
  const auth = await authenticateMobileDevice(request, { skipTouch: true });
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
  const toInt = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;

  try {
    await touchMobileDevice(
      auth.deviceId,
      typeof rec.appVersion === 'string' ? rec.appVersion : null,
      { db, now },
    );

    const { dateKey } = await resolveMuhasabaDateKey(now);
    const minTelDate = addDaysToDateKey(dateKey, -7);
    const maxTelDate = addDaysToDateKey(dateKey, 7);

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
      const rawTelDate =
        typeof tel.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tel.date) ? tel.date : dateKey;
      if (rawTelDate < minTelDate || rawTelDate > maxTelDate) {
        return NextResponse.json(
          { error: 'Telemetry date is outside the allowed ±7 day window.' },
          { status: 400 },
        );
      }

      await db
        .insert(mobileDailyTelemetry)
        .values({
          date: rawTelDate,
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
          where: sql`${mobileDailyTelemetry.updatedAt} <= ${now.toISOString()}::timestamptz`,
        });
    }

    if (rec.shieldTelemetry && typeof rec.shieldTelemetry === 'object' && !Array.isArray(rec.shieldTelemetry)) {
      const st = rec.shieldTelemetry as Record<string, unknown>;
      const rawStDate =
        typeof st.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(st.date) ? st.date : dateKey;
      if (rawStDate < minTelDate || rawStDate > maxTelDate) {
        return NextResponse.json(
          { error: 'shieldTelemetry date is outside the allowed ±7 day window.' },
          { status: 400 },
        );
      }

      const hostsActive = typeof st.hostsActive === 'boolean' ? st.hostsActive : null;
      const extensionActive = typeof st.extensionActive === 'boolean' ? st.extensionActive : null;
      const agentVersion =
        typeof st.agentVersion === 'string' ? st.agentVersion.trim().slice(0, 32) || null : null;
      const rulesVersion =
        typeof st.rulesVersion === 'string' ? st.rulesVersion.trim().slice(0, 64) || null : null;
      const policyVersionAcked =
        typeof st.policyVersionAcked === 'string'
          ? st.policyVersionAcked.trim().slice(0, 180) || null
          : null;

      await db
        .insert(shieldDailyTelemetry)
        .values({
          date: rawStDate,
          deviceId: auth.deviceId,
          focusMin: toInt(st.focusMin),
          distractionMin: toInt(st.distractionMin),
          communicationMin: toInt(st.communicationMin),
          gamesMin: toInt(st.gamesMin),
          otherMin: toInt(st.otherMin),
          keywordBlocks: toInt(st.keywordBlocks),
          mediaBlocks: toInt(st.mediaBlocks),
          tabCloses: toInt(st.tabCloses),
          tamperAttempts: toInt(st.tamperAttempts),
          hostsActive,
          extensionActive,
          agentVersion,
          rulesVersion,
          policyVersionAcked,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [shieldDailyTelemetry.date, shieldDailyTelemetry.deviceId],
          set: {
            focusMin: toInt(st.focusMin),
            distractionMin: toInt(st.distractionMin),
            communicationMin: toInt(st.communicationMin),
            gamesMin: toInt(st.gamesMin),
            otherMin: toInt(st.otherMin),
            keywordBlocks: toInt(st.keywordBlocks),
            mediaBlocks: toInt(st.mediaBlocks),
            tabCloses: toInt(st.tabCloses),
            tamperAttempts: toInt(st.tamperAttempts),
            hostsActive,
            extensionActive,
            agentVersion,
            rulesVersion,
            policyVersionAcked,
            updatedAt: now,
          },
        });
    }

    const acceptedOpIds: string[] = [];
    const duplicateOpIds: string[] = [];
    const failedOps: Array<{ opId: string; error: string }> = [];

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
        try {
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
        } catch (opError) {
          // Release claim so device retries never drop the urge event (B-01/D2-15).
          if (typeof (db as { delete?: unknown }).delete === 'function') {
            await db
              .delete(mobileAppliedOps)
              .where(eq(mobileAppliedOps.opId, op.opId))
              .catch(() => {});
          }
          failedOps.push({
            opId: op.opId,
            error: opError instanceof Error ? opError.message : 'urge_event_failed',
          });
          continue;
        }
      } else if (op.opType === 'shield_tamper') {
        await db
          .insert(shieldEvents)
          .values({
            deviceId: auth.deviceId,
            opId: op.opId,
            eventType: 'tamper',
            occurredAt: now,
            payloadJson: op.tamper,
            createdAt: now,
          })
          .onConflictDoNothing({ target: shieldEvents.opId });
        await db
          .update(mobileDevices)
          .set({ protectionStatus: 'tampered', lastHeartbeatAt: now })
          .where(eq(mobileDevices.id, auth.deviceId));
        await notifyTamperBestEffort(db, auth.deviceId, op.tamper.kind, op.tamper.detailCode);
      } else if (op.opType === 'policy_ack') {
        await db
          .insert(shieldEvents)
          .values({
            deviceId: auth.deviceId,
            opId: op.opId,
            eventType: 'policy_ack',
            occurredAt: now,
            payloadJson: op.ack,
            createdAt: now,
          })
          .onConflictDoNothing({ target: shieldEvents.opId });
        if (op.ack.result === 'applied') {
          await db
            .update(mobileDevices)
            .set({ policyVersion: op.ack.policyVersion, lastHeartbeatAt: now })
            .where(eq(mobileDevices.id, auth.deviceId));
        }
      } else if (op.opType === 'shield_heartbeat') {
        const status =
          op.heartbeat.hostsActive && op.heartbeat.extensionActive ? 'ok' : 'degraded';
        await db
          .insert(shieldEvents)
          .values({
            deviceId: auth.deviceId,
            opId: op.opId,
            eventType: 'heartbeat',
            occurredAt: now,
            payloadJson: op.heartbeat,
            createdAt: now,
          })
          .onConflictDoNothing({ target: shieldEvents.opId });
        const patch: Partial<typeof mobileDevices.$inferInsert> = {
          lastHeartbeatAt: now,
          protectionStatus: status,
          metadataJson: {
            hostsActive: op.heartbeat.hostsActive,
            extensionActive: op.heartbeat.extensionActive,
            watchdogActive: op.heartbeat.watchdogActive,
            policyEnforced: op.heartbeat.policyEnforced,
            rulesVersion: op.heartbeat.rulesVersion,
          },
        };
        if (op.heartbeat.agentVersion) patch.appVersion = op.heartbeat.agentVersion;
        if (op.heartbeat.policyVersion) patch.policyVersion = op.heartbeat.policyVersion;
        await db.update(mobileDevices).set(patch).where(eq(mobileDevices.id, auth.deviceId));
      } else if (op.opType === 'shield_false_positive') {
        await db
          .insert(shieldEvents)
          .values({
            deviceId: auth.deviceId,
            opId: op.opId,
            eventType: 'false_positive',
            occurredAt: now,
            payloadJson: op.falsePositive,
            createdAt: now,
          })
          .onConflictDoNothing({ target: shieldEvents.opId });
      }

      acceptedOpIds.push(op.opId);
    }

    const policy = await buildMobilePolicyPayload(now);
    const hasFailures = failedOps.length > 0;
    const hasSuccess = acceptedOpIds.length > 0 || duplicateOpIds.length > 0;
    const status = hasFailures ? (hasSuccess ? 207 : 500) : 200;

    return NextResponse.json(
      {
        ok: !hasFailures,
        serverNow: now.toISOString(),
        acceptedOpIds,
        duplicateOpIds,
        failedOps,
        policy,
      },
      { status },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
