import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  consequenceState,
  dailyReports,
  friendAlertEvents,
  getDb,
  monitoringState,
  monitorTickLock,
  neglectLogs,
  prayerDays,
  studySessions,
  telegramProcessedUpdates,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  applyMaturedRuleChanges,
  ensureConsequenceState,
  evaluateDeadManSwitch,
  recordUrgeEvent,
  requestRuleChange,
} from './muhasaba/consequences';
import { resolveMuhasabaDateKey } from './muhasaba/day-key';
import { saveMinimalCheckin, upsertMuhasabaDraft } from './muhasaba/engine';
import { createCalendarBlock, expandRecurringBlocksForDate } from './calendar-service';
import {
  applyShiftedDayToPrayerDay,
  getLogicalMinutes,
  parseStoredShiftedDay,
} from './day-window';
import { assembleUnifiedReportBundle } from './unified-report-service';
import { getLogicalDayEnd, resolveLogicalDay } from './logical-day';
import { ExcuseLockedError, setDayExcuse } from './habits-service';
import { ensurePrayerDay } from './prayer-day-service';
import { sendWebPushToAll, type PushPayload } from './push';
import {
  assembleNightlyReportData,
  formatBlockCodeLabel,
  formatSecondsToHHMM,
  getNightlyReportPreview,
  resolveNightlyReportMinutes,
} from './report-builder';
import { computeStudyCompletionPercent } from './report-format';
import { formatReportImageFilename } from './report-image';
import { renderServerReportCardPng } from './report-server-image';
import { computeActiveStrictWindows, type StrictWindow } from './schedule';
import {
  DayLockedError,
  getStopwatchSnapshot,
  heartbeatStopwatch,
  lockAndCloseAtReportTime,
  pauseStopwatch,
  startStopwatch,
} from './stopwatch-service';
import {
  answerTelegramCallbackQuery,
  buildCompanionMenuKeyboard,
  buildFriendAlertKeyboard,
  buildFriendConsentKeyboard,
  buildMinimalCheckinKeyboard,
  parseMinimalCheckinCallback,
  buildRunawayPingKeyboard,
  buildStrictPingKeyboard,
  editMessageReplyMarkup,
  pickMotivationMessage,
  sendTelegramMessage,
  sendTelegramPhoto,
  type TelegramInlineKeyboardMarkup,
  type TelegramUpdate,
} from './telegram';
import { runXpHookBestEffort, syncStudyDayXp } from './xp-engine';

function resolveTelegramWebAppUrl(): string | null {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.trim()}` : '');
  if (!raw || !raw.startsWith('https://')) return null;
  return raw.replace(/\/+$/, '');
}
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  formatMinutesToHHMM,
  getCairoDateKey,
  getCairoMinutes,
} from './time';
import type { NightlyReportPreviewPayload } from './ui-types';

const IDLE_PING_THRESHOLD_MS = 10 * 60_000;
const ESCALATION_THRESHOLD_MS = 15 * 60_000;
const EXCUSE_PROMPT_TIMEOUT_MS = 10 * 60_000;
const ESCALATION_COOLDOWN_MS = 30 * 60_000;
const BREAK_DURATION_MS = 15 * 60_000;
const RUNAWAY_THRESHOLD_MS = 180 * 60_000;
const RUNAWAY_COOLDOWN_MS = 60 * 60_000;
export const TICK_LOCK_LEASE_MS = 4 * 60_000;
export const MAX_REPORT_DELIVERY_ATTEMPTS = 5;

/** Exponential backoff for retrying undelivered nightly reports (5m..60m). */
export function computeReportRetryBackoffMs(attempts: number): number {
  const step = Math.max(0, attempts - 1);
  return Math.min(60, 5 * Math.pow(2, step)) * 60_000;
}

/** Deterministic 15-minute bucket key for idempotent `neglect_logs` inserts. */
export function buildNeglectDedupKey(
  dateKey: string,
  blockCode: BlockCode,
  detectedAt: Date
): string {
  const bucket15m = Math.floor(detectedAt.getTime() / (15 * 60_000));
  return `${dateKey}:${blockCode}:${bucket15m}`;
}

/** Acquires the single-row DB lease atomically; returns false if another worker holds it. */
export async function acquireMonitorTickLock(
  db: Database,
  owner: string,
  now: Date = new Date(),
  leaseMs: number = TICK_LOCK_LEASE_MS
): Promise<boolean> {
  const expiresAt = new Date(now.getTime() + leaseMs);
  const rows = await db
    .insert(monitorTickLock)
    .values({
      id: 1,
      lockedAt: now,
      lockedBy: owner,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: monitorTickLock.id,
      set: {
        lockedAt: now,
        lockedBy: owner,
        expiresAt,
      },
      where: lte(monitorTickLock.expiresAt, now),
    })
    .returning({ id: monitorTickLock.id });

  return rows.length > 0;
}

/** Releases the DB lease only if still owned by `owner`. */
export async function releaseMonitorTickLock(db: Database, owner: string): Promise<void> {
  try {
    await db
      .delete(monitorTickLock)
      .where(and(eq(monitorTickLock.id, 1), eq(monitorTickLock.lockedBy, owner)));
  } catch (error) {
    console.error('Failed to release monitor_tick_lock:', error);
  }
}

/** Records a Telegram webhook `update_id` atomically; returns false if already processed. */
export async function claimTelegramUpdateId(
  db: Database,
  updateId: number,
  now: Date = new Date()
): Promise<boolean> {
  const rows = await db
    .insert(telegramProcessedUpdates)
    .values({
      updateId,
      processedAt: now,
    })
    .onConflictDoNothing({ target: telegramProcessedUpdates.updateId })
    .returning({ updateId: telegramProcessedUpdates.updateId });

  return rows.length > 0;
}

export interface MonitoringContext {
  dateKey: string;
  nowMinutes: number;
  reportAlreadySent: boolean;
  resolvedReportMin: number;
  /** When set, the logical day ends at this exact timestamp (shifted «ابدأ من الآن» day). */
  dayEndsAt: Date | null;
  isExcused: boolean;
  isStopwatchRunning: boolean;
  /** Session start timestamp used to measure total session age for runaway detection. */
  activeSessionStartedAt?: Date | null;
  activeSessionLastActivityAt: Date | null;
  strictWindow: StrictWindow | null;
  lastActivityAt: Date | null;
  pingSentAt: Date | null;
  pingBlockCode: BlockCode | null;
  awaitingExcuseReason: boolean;
  excusePromptSentAt: Date | null;
  awaitingMuhasabaJournal?: boolean;
  muhasabaPromptSentAt?: Date | null;
  legacyFriendAlertsEnabled?: boolean;
  cooldownUntil: Date | null;
  breakUntil: Date | null;
  lastRunawayPingAt: Date | null;
  userTelegramChatId: string | null;
  friendTelegramChatId: string | null;
  ownerTelegramUserId?: string | null;
  friendTelegramUserId?: string | null;
  friendConsentStatus?: 'none' | 'pending_consent' | 'consented' | 'stopped';
  pairTokenUser: string | null;
  pairTokenFriend: string | null;
}

export interface InsertNeglectInput {
  dateKey: string;
  blockCode: BlockCode;
  detectedAt: Date;
  minutesMissed: number;
  reason: string;
  friendAlerted: boolean;
  dedupKey?: string;
}

export interface BindTelegramChatResult {
  status: 'bound' | 'cooling_off' | 'rejected';
  message?: string;
  consentAlertId?: string;
}

export interface MonitoringDeps {
  getContext(now: Date): Promise<MonitoringContext>;
  claimUpdateId?(updateId: number, now: Date): Promise<boolean>;
  sendUser(text: string, keyboard?: TelegramInlineKeyboardMarkup): Promise<number | null>;
  sendDirectMessage(
    chatId: string,
    text: string,
    keyboard?: TelegramInlineKeyboardMarkup
  ): Promise<number | null>;
  sendPush(payload: PushPayload): Promise<void>;
  sendFriend(text: string): Promise<number | null>;
  clearPendingPing(): Promise<void>;
  clearExpiredExcusePrompt(): Promise<void>;
  claimIdlePing?(input: {
    pingSentAt: Date;
    blockCode: BlockCode;
    cooldownCutoff: Date;
  }): Promise<boolean>;
  savePingTelegramMsgId?(messageId: number): Promise<void>;
  claimEscalation?(input: { pingSentAt: Date; cooldownUntil: Date }): Promise<boolean>;
  claimRunawayPing?(input: { at: Date; cooldownCutoff: Date }): Promise<boolean>;
  markPingSent(input: {
    pingSentAt: Date;
    blockCode: BlockCode;
    telegramMsgId: number | null;
  }): Promise<void>;
  markRunawayPingSent(at: Date): Promise<void>;
  insertNeglect(input: InsertNeglectInput): Promise<void>;
  setCooldownUntil(until: Date): Promise<void>;
  closeOpenStopwatchAtReport(
    now: Date,
    dayEndsAt?: Date | null
  ): Promise<{ autoPaused: boolean }>;
  buildAndFormatNightlyReport(input: {
    dateKey: string;
    now: Date;
    autoPausedAtReport: boolean;
  }): Promise<{ payloadJson: Record<string, unknown>; text: string }>;
  reserveDailyReport(input: {
    dateKey: string;
    now: Date;
    payloadJson: Record<string, unknown>;
  }): Promise<boolean>;
  saveReportTelegramMessageId(input: { dateKey: string; messageId: number }): Promise<void>;
  recordDailyReportDeliveryResult?(input: {
    dateKey: string;
    sent: boolean;
    messageId: number | null;
    error: string | null;
    now: Date;
  }): Promise<void>;
  answerCallback(callbackQueryId: string, text?: string): Promise<void>;
  /** Optional inline-keyboard editor; production wires the Telegram API. */
  editMessageReplyMarkup?: typeof editMessageReplyMarkup;
  startStopwatchFromBot(now: Date): Promise<void>;
  pauseStopwatchFromBot(now: Date): Promise<void>;
  heartbeatStopwatchFromBot(now: Date): Promise<void>;
  setBreakUntil(until: Date): Promise<void>;
  createQuickLessonBlock(input: {
    dateKey: string;
    startMin: number;
    endMin: number;
  }): Promise<void>;
  startExcusePrompt(now: Date, dateKey?: string): Promise<boolean | void>;
  confirmExcuseFromBot(input: {
    dateKey: string;
    reason: string;
    now: Date;
  }): Promise<void>;
  bindTelegramChat(input: {
    role: 'user' | 'friend';
    chatId: string;
    userId?: string | null;
    now?: Date;
  }): Promise<BindTelegramChatResult | void>;
  backfillTelegramUserId?(input: { role: 'user' | 'friend'; userId: string }): Promise<void>;
  sendNightlyReportMedia?: (input: {
    dateKey: string;
    text: string;
    now: Date;
    autoPausedAtReport: boolean;
  }) => Promise<{
    primaryMessageId: number | null;
    sentToUser: boolean;
    sentToFriend: boolean;
    error?: string | null;
  }>;
  replyWithReportPhoto?: (input: { chatId: string; dateKey: string }) => Promise<void>;
  replyWithStatusSummary?: (input: { chatId: string; now: Date }) => Promise<void>;
  /** Phase 2 unified bot hooks (optional for backward compatibility with legacy unit tests). */
  handleFriendAlertAction?: (input: {
    action: 'fr_ok' | 'fr_nr' | 'fr_sc' | 'fr_ac';
    alertId: string;
    chatId: string;
    messageId?: number;
    now: Date;
  }) => Promise<{ replyText: string; callbackText: string; clearKeyboard?: boolean }>;
  disconnectFriendPartner?: (input: { chatId: string; now: Date }) => Promise<void>;
  recordTelegramUrgeInterrupt?: (input: { now: Date }) => Promise<void>;
  startMuhasabaJournalPrompt?: (now: Date) => Promise<void>;
  clearMuhasabaJournalPrompt?: () => Promise<void>;
  appendMuhasabaJournalFromBot?: (input: { text: string; now: Date }) => Promise<void>;
  saveMinimalCheckinFromBot?: (input: {
    prayers: 'done' | 'partial' | 'missed';
    workOrStudy: 'done' | 'little' | 'no';
    now: Date;
  }) => Promise<void>;
  persistFriendDeliveryError?: (input: {
    dateKey: string;
    error: string;
    httpStatus?: number | null;
    now: Date;
  }) => Promise<void>;
  checkDeadManSwitch?: (now: Date) => Promise<void>;
}

export type MonitorTickAction =
  | 'day_already_reported'
  | 'nightly_report_sent'
  | 'excused_day'
  | 'stopwatch_running'
  | 'runaway_ping_sent'
  | 'ping_cancelled_boundary'
  | 'outside_strict_window'
  | 'awaiting_excuse'
  | 'escalated'
  | 'ping_waiting'
  | 'cooldown'
  | 'ping_sent'
  | 'idle_below_threshold'
  | 'tick_skipped_locked';

export interface MonitorTickOutcome {
  action: MonitorTickAction;
  dateKey: string;
  blockCode?: BlockCode;
  friendAlerted?: boolean;
  autoPaused?: boolean;
  idleMinutes?: number;
}

export interface ProductionMonitoringOptions {
  db?: Database;
  fetchImpl?: typeof fetch;
  now?: Date;
  botToken?: string;
  skipLock?: boolean;
}

export interface TestMonitoringOverrides {
  dateKey?: string;
  reportAlreadySent?: boolean;
  resolvedReportMin?: number;
  dayEndsAt?: Date | null;
  isExcused?: boolean;
  isStopwatchRunning?: boolean;
  activeSessionStartedAt?: Date | null;
  activeSessionLastActivityAt?: Date | null;
  strictWindow?: StrictWindow | null;
  lastActivityAt?: Date | null;
  pingSentAt?: Date | null;
  pingBlockCode?: BlockCode | null;
  awaitingExcuseReason?: boolean;
  excusePromptSentAt?: Date | null;
  awaitingMuhasabaJournal?: boolean;
  muhasabaPromptSentAt?: Date | null;
  legacyFriendAlertsEnabled?: boolean;
  cooldownUntil?: Date | null;
  breakUntil?: Date | null;
  lastRunawayPingAt?: Date | null;
  autoPausedAtReport?: boolean;
  reportText?: string;
  userChatId?: string | null;
  friendChatId?: string | null;
  ownerTelegramUserId?: string | null;
  friendTelegramUserId?: string | null;
  friendConsentStatus?: 'none' | 'pending_consent' | 'consented' | 'stopped';
  pairTokenUser?: string | null;
  pairTokenFriend?: string | null;
}

function constantTimeCompare(a: string, b: string): boolean {
  const aDigest = createHash('sha256').update(a).digest();
  const bDigest = createHash('sha256').update(b).digest();
  return timingSafeEqual(aDigest, bDigest);
}

/** Verifies an incoming `Authorization: Bearer <secret>` cron header in constant time (fail-closed). */
export function verifyCronAuthorization(
  header: string | null,
  secret: string | undefined
): boolean {
  if (!secret || !header || !header.startsWith('Bearer ')) {
    return false;
  }
  const provided = header.slice('Bearer '.length);
  if (!provided) {
    return false;
  }
  return constantTimeCompare(provided, secret);
}

/** Verifies Telegram's `X-Telegram-Bot-Api-Secret-Token` header in constant time (fail-closed). */
export function verifyTelegramSecret(
  header: string | null,
  secret: string | undefined
): boolean {
  if (!secret || !header) {
    return false;
  }
  return constantTimeCompare(header, secret);
}

function buildFriendNeglectAlertText(params: {
  timeLabel: string;
  blockCode: BlockCode;
  minutesMissed: number;
}): string {
  return [
    '🚨 تنبيه فوري من الميزان (البلوك 1 - حرج)',
    `الوقت: ${params.timeLabel}`,
    `النطاق: ${formatBlockCodeLabel(params.blockCode)}`,
    `تم تجاهل متابعة المذاكرة لمدة ${params.minutesMissed} دقيقة بدون تشغيل العداد أو تسجيل عذر.`,
  ].join('\n');
}

/**
 * Evaluates a single monitoring cron tick against the strict state machine:
 * nightly report -> expired excuse cleanup -> excuse day -> stopwatch/runaway ->
 * strict window boundary -> escalation / cooldown / 10m ping.
 */
export async function evaluateMonitoringTick(
  now: Date,
  deps: MonitoringDeps
): Promise<MonitorTickOutcome> {
  const ctx = await deps.getContext(now);
  const { dateKey, nowMinutes } = ctx;

  // 1. Nightly report already sent locks monitoring & prevents duplicates
  if (ctx.reportAlreadySent) {
    return { action: 'day_already_reported', dateKey };
  }

  // 1b. Nightly report trigger due (shifted days wait for their exact Fajr timestamp)
  const reportDue = ctx.dayEndsAt
    ? now.getTime() >= ctx.dayEndsAt.getTime()
    : nowMinutes >= ctx.resolvedReportMin;
  if (reportDue) {
    const { autoPaused } = await deps.closeOpenStopwatchAtReport(now, ctx.dayEndsAt);
    const { payloadJson, text } = await deps.buildAndFormatNightlyReport({
      dateKey,
      now,
      autoPausedAtReport: autoPaused,
    });

    const reserved = await deps.reserveDailyReport({ dateKey, now, payloadJson });
    if (!reserved) {
      return { action: 'day_already_reported', dateKey };
    }

    let messageId: number | null = null;
    let delivered = false;
    let deliveryError: string | null = null;
    if (deps.sendNightlyReportMedia) {
      const delivery = await deps.sendNightlyReportMedia({
        dateKey,
        text,
        now,
        autoPausedAtReport: autoPaused,
      });
      messageId = delivery.primaryMessageId;
      delivered = delivery.sentToUser || delivery.sentToFriend;
      deliveryError = delivered
        ? null
        : delivery.error ?? 'telegram_delivery_failed';
    } else if (ctx.legacyFriendAlertsEnabled !== false) {
      messageId = await deps.sendFriend(text);
      delivered = messageId !== null;
      deliveryError = delivered ? null : 'telegram_send_failed';
    } else {
      // Phase 2 default: nightly study report stays private to owner (no auto-send to friend).
      messageId = await deps.sendUser(text);
      delivered = messageId !== null;
      deliveryError = delivered ? null : 'telegram_send_failed';
    }
    if (deps.recordDailyReportDeliveryResult) {
      await deps.recordDailyReportDeliveryResult({
        dateKey,
        sent: delivered,
        messageId,
        error: deliveryError,
        now,
      });
    } else if (messageId !== null) {
      await deps.saveReportTelegramMessageId({ dateKey, messageId });
    }
    if (deps.recordDailyReportDeliveryResult && messageId !== null) {
      await deps.saveReportTelegramMessageId({ dateKey, messageId });
    }

    if (autoPaused) {
      await deps.sendUser(
        '⏸ تم إيقاف العداد تلقائياً عند موعد التقرير الليلي وحفظه في أرشيفك.'
      );
    }

    return { action: 'nightly_report_sent', dateKey, autoPaused };
  }

  // 2. Expire unanswered excuse prompt after 10m (or if prompt timestamp is missing) and continue evaluating
  if (
    ctx.awaitingExcuseReason &&
    (!ctx.excusePromptSentAt ||
      now.getTime() - ctx.excusePromptSentAt.getTime() >= EXCUSE_PROMPT_TIMEOUT_MS)
  ) {
    await deps.clearExpiredExcusePrompt();
    ctx.awaitingExcuseReason = false;
    ctx.excusePromptSentAt = null;
  }

  // 3. Excused day skips study alerts (nightly report above still fires)
  if (ctx.isExcused) {
    return { action: 'excused_day', dateKey };
  }

  // 4. Stopwatch running: clear pending idle ping + excuse prompt and guard against 180m runaway sessions
  if (ctx.isStopwatchRunning) {
    if (ctx.pingSentAt !== null) {
      await deps.clearPendingPing();
    }
    if (ctx.awaitingExcuseReason) {
      await deps.clearExpiredExcusePrompt();
    }

    const runawayOrigin = ctx.activeSessionStartedAt ?? ctx.activeSessionLastActivityAt;
    if (runawayOrigin) {
      const runawayElapsedMs = now.getTime() - runawayOrigin.getTime();
      const runawayCooldownOk =
        !ctx.lastRunawayPingAt ||
        now.getTime() - ctx.lastRunawayPingAt.getTime() >= RUNAWAY_COOLDOWN_MS;

      if (runawayElapsedMs >= RUNAWAY_THRESHOLD_MS && runawayCooldownOk) {
        if (deps.claimRunawayPing) {
          const claimed = await deps.claimRunawayPing({
            at: now,
            cooldownCutoff: new Date(now.getTime() - RUNAWAY_COOLDOWN_MS),
          });
          if (!claimed) {
            return { action: 'stopwatch_running', dateKey };
          }
        }
        const runawayText =
          '⏱️ الستوبوتش شغال بقاله 3 ساعات متواصلة — لسه بتذاكر ولا نسيته مفتوح؟';
        await deps.sendUser(runawayText, buildRunawayPingKeyboard());
        await deps.sendPush({
          title: 'تنبيه الميزان',
          body: runawayText,
          tag: 'mizan-runaway',
          url: '/',
        });
        if (!deps.claimRunawayPing) {
          await deps.markRunawayPingSent(now);
        }
        return { action: 'runaway_ping_sent', dateKey };
      }
    }

    return { action: 'stopwatch_running', dateKey };
  }

  // 5. Outside strict window (or active break): silently cancel any pending ping
  const isBreakActive = Boolean(ctx.breakUntil && now.getTime() < ctx.breakUntil.getTime());
  const effectiveWindow = isBreakActive ? null : ctx.strictWindow;

  if (!effectiveWindow) {
    if (ctx.pingSentAt !== null) {
      await deps.clearPendingPing();
      return { action: 'ping_cancelled_boundary', dateKey };
    }
    return { action: 'outside_strict_window', dateKey };
  }

  // 6. Inside active strict window
  const windowStartUtc = cairoDateTimeToUtc(dateKey, effectiveWindow.startMin);

  if (ctx.pingSentAt !== null) {
    const pingFromDifferentBlock = Boolean(
      ctx.pingBlockCode && ctx.pingBlockCode !== effectiveWindow.blockCode
    );
    const pingFromPriorWindow = ctx.pingSentAt.getTime() < windowStartUtc.getTime();
    const activityAfterPing = Boolean(
      ctx.lastActivityAt && ctx.lastActivityAt.getTime() > ctx.pingSentAt.getTime()
    );

    if (pingFromDifferentBlock || pingFromPriorWindow || activityAfterPing) {
      await deps.clearPendingPing();
      ctx.pingSentAt = null;
      ctx.pingBlockCode = null;
      if (activityAfterPing && ctx.awaitingExcuseReason) {
        await deps.clearExpiredExcusePrompt();
        ctx.awaitingExcuseReason = false;
        ctx.excusePromptSentAt = null;
      }
    }
  }

  if (ctx.pingSentAt !== null) {
    if (ctx.awaitingExcuseReason) {
      return { action: 'awaiting_excuse', dateKey };
    }

    const elapsedPingMs = now.getTime() - ctx.pingSentAt.getTime();
    if (elapsedPingMs >= ESCALATION_THRESHOLD_MS) {
      const cooldownUntil = new Date(now.getTime() + ESCALATION_COOLDOWN_MS);
      if (deps.claimEscalation) {
        const claimed = await deps.claimEscalation({
          pingSentAt: ctx.pingSentAt,
          cooldownUntil,
        });
        if (!claimed) {
          return { action: 'cooldown', dateKey };
        }
      }

      const escalatedBlockCode = ctx.pingBlockCode ?? effectiveWindow.blockCode;
      // Phase 2: legacy block_1 friend alerts are disabled by default (Dead-Man replaces them).
      const friendAlerted =
        Boolean(ctx.legacyFriendAlertsEnabled) && escalatedBlockCode === 'block_1';
      const minutesMissed = Math.max(15, Math.floor(elapsedPingMs / 60_000));

      await deps.insertNeglect({
        dateKey,
        blockCode: escalatedBlockCode,
        detectedAt: now,
        minutesMissed,
        reason: 'تجاهل متابعة 15 دقيقة',
        friendAlerted,
        dedupKey: buildNeglectDedupKey(dateKey, escalatedBlockCode, now),
      });

      if (friendAlerted) {
        await deps.sendFriend(
          buildFriendNeglectAlertText({
            timeLabel: formatMinutesToHHMM(nowMinutes),
            blockCode: escalatedBlockCode,
            minutesMissed,
          })
        );
      }

      if (!deps.claimEscalation) {
        await deps.setCooldownUntil(cooldownUntil);
        await deps.clearPendingPing();
      }

      return {
        action: 'escalated',
        dateKey,
        blockCode: escalatedBlockCode,
        friendAlerted,
      };
    }

    return { action: 'ping_waiting', dateKey };
  }

  if (ctx.awaitingExcuseReason) {
    return { action: 'awaiting_excuse', dateKey };
  }

  if (ctx.cooldownUntil && now.getTime() < ctx.cooldownUntil.getTime()) {
    return { action: 'cooldown', dateKey };
  }

  const idleCandidates = [windowStartUtc.getTime()];
  if (ctx.lastActivityAt) {
    idleCandidates.push(ctx.lastActivityAt.getTime());
  }
  if (ctx.breakUntil) {
    idleCandidates.push(ctx.breakUntil.getTime());
  }
  const idleSinceMs = Math.max(...idleCandidates);
  const elapsedIdleMs = Math.max(0, now.getTime() - idleSinceMs);
  const idleMinutes = Math.floor(elapsedIdleMs / 60_000);

  if (elapsedIdleMs >= IDLE_PING_THRESHOLD_MS) {
    if (deps.claimIdlePing) {
      const claimed = await deps.claimIdlePing({
        pingSentAt: now,
        blockCode: effectiveWindow.blockCode,
        cooldownCutoff: now,
      });
      if (!claimed) {
        return { action: 'ping_waiting', dateKey };
      }
    }

    const pingText = [
      `⏰ متابعة الميزان (${formatBlockCodeLabel(effectiveWindow.blockCode)})`,
      `مرّ ${idleMinutes} دقيقة بدون تشغيل عداد المذاكرة داخل وقت الالتزام.`,
      'اختر حالتك الآن:',
    ].join('\n');

    const telegramMsgId = await deps.sendUser(pingText, buildStrictPingKeyboard());
    await deps.sendPush({
      title: 'تنبيه الميزان',
      body: `مرّ ${idleMinutes} دقيقة بدون تشغيل عداد المذاكرة (${formatBlockCodeLabel(effectiveWindow.blockCode)})`,
      tag: 'mizan-strict-ping',
      url: '/',
    });
    if (deps.claimIdlePing) {
      if (telegramMsgId !== null && deps.savePingTelegramMsgId) {
        await deps.savePingTelegramMsgId(telegramMsgId);
      }
    } else {
      await deps.markPingSent({
        pingSentAt: now,
        blockCode: effectiveWindow.blockCode,
        telegramMsgId,
      });
    }

    return {
      action: 'ping_sent',
      dateKey,
      blockCode: effectiveWindow.blockCode,
      idleMinutes,
    };
  }

  return { action: 'idle_below_threshold', dateKey, idleMinutes };
}

/**
 * Processes an incoming Telegram webhook update: `/start <token>` pairing,
 * inline keyboard callbacks, and written excuse-reason replies.
 * Unrecognized chat IDs are ignored fail-closed.
 */
export async function handleTelegramUpdate(
  update: TelegramUpdate,
  deps: MonitoringDeps,
  now: Date = new Date()
): Promise<void> {
  if (deps.claimUpdateId && Number.isSafeInteger(update.update_id)) {
    const claimed = await deps.claimUpdateId(update.update_id, now);
    if (!claimed) {
      return;
    }
  }

  const ctx = await deps.getContext(now);

  if (update.callback_query) {
    const query = update.callback_query;
    const fromId = String(query.from.id);
    const chatId = query.message ? String(query.message.chat.id) : fromId;
    const isPrivateChat = query.message?.chat.type === 'private';
    const action = query.data ?? '';

    // 1. Route friend callbacks BEFORE owner check and ABOVE reportAlreadySent.
    // Anti-spoofing: require query.from.id AND message.chat.id === friendTelegramChatId
    // AND match stored friendTelegramUserId when present.
    const friendCallbackMatch = /^(fr_ok|fr_nr|fr_sc|fr_ac):([A-Za-z0-9_-]{1,36})$/.exec(action);
    if (friendCallbackMatch) {
      if (
        !ctx.friendTelegramChatId ||
        chatId !== ctx.friendTelegramChatId ||
        fromId !== ctx.friendTelegramChatId ||
        (ctx.friendTelegramUserId && fromId !== ctx.friendTelegramUserId)
      ) {
        return;
      }
      if (!ctx.friendTelegramUserId && isPrivateChat && fromId === chatId && deps.backfillTelegramUserId) {
        await deps.backfillTelegramUserId({ role: 'friend', userId: fromId });
      }
      const frAction = friendCallbackMatch[1] as 'fr_ok' | 'fr_nr' | 'fr_sc' | 'fr_ac';
      const alertId = friendCallbackMatch[2];
      if (deps.handleFriendAlertAction) {
        const res = await deps.handleFriendAlertAction({
          action: frAction,
          alertId,
          chatId,
          messageId: query.message?.message_id,
          now,
        });
        await deps.answerCallback(query.id, res.callbackText);
        if (res.clearKeyboard && query.message?.message_id) {
          await editMessageReplyMarkup(chatId, query.message.message_id, null).catch(() => {});
        }
        if (res.replyText) {
          await deps.sendDirectMessage(chatId, res.replyText);
        }
      } else if (frAction === 'fr_sc') {
        await deps.answerCallback(query.id, 'اسكريبت المكالمة');
        await deps.sendDirectMessage(
          chatId,
          [
            '📞 اسكريبت 3 دقايق (صفر وعظ، صفر تحقيق):',
            '1) «النظام بعتلي إن بقالك يومين منشغل عن متابعتك. إيه أكتر حاجة شاغلاك اليومين دول؟»',
            '2) «من غير تفاصيل — إيه خطوة صغيرة واحدة هتعملها خلال 24 ساعة عشان ترجع؟»',
          ].join('\n')
        );
      } else {
        await deps.answerCallback(query.id, 'تم التسجيل ✓');
      }
      return;
    }

    if (
      !ctx.userTelegramChatId ||
      chatId !== ctx.userTelegramChatId ||
      (ctx.ownerTelegramUserId && fromId !== ctx.ownerTelegramUserId)
    ) {
      return;
    }
    if (!ctx.ownerTelegramUserId && isPrivateChat && fromId === chatId && deps.backfillTelegramUserId) {
      await deps.backfillTelegramUserId({ role: 'user', userId: fromId });
    }

    // Companion + late-night Muhasaba/urge buttons stay usable even AFTER reportAlreadySent.
    if (action === 'menu_status') {
      await deps.answerCallback(query.id, '📊 جاري عرض حالة اليوم...');
      if (deps.replyWithStatusSummary) {
        await deps.replyWithStatusSummary({ chatId, now });
      }
      return;
    }
    if (action === 'menu_report') {
      await deps.answerCallback(query.id, '🖼 جاري تجهيز اسكرين التقرير...');
      if (deps.replyWithReportPhoto) {
        await deps.replyWithReportPhoto({ chatId, dateKey: ctx.dateKey });
      }
      return;
    }
    if (action === 'menu_motivate') {
      await deps.answerCallback(query.id, '💪 يلا بينا!');
      await deps.sendUser(
        pickMotivationMessage(now.getTime()),
        buildCompanionMenuKeyboard(resolveTelegramWebAppUrl())
      );
      return;
    }
    if (action === 'mu_urge') {
      // 1-tap physical interrupt ONLY — no 3-min server timer, no forced return to screen.
      if (deps.recordTelegramUrgeInterrupt) {
        await deps.recordTelegramUrgeInterrupt({ now });
      }
      await deps.answerCallback(query.id, 'قوم حالًا — سيب الموبايل!');
      await deps.sendUser(
        [
          '⚡ اقطع اللحظة دلوقتي — متجادلش الفكرة جوه دماغك:',
          '1) قوم اقف فورًا.',
          '2) اخرج بره الأوضة واغسل وشك بمية ساقعة أو اتوضّى.',
          '3) سيب الموبايل 5 دقايق كاملة — مش محتاج ترجع تبص للشاشة.',
        ].join('\n')
      );
      return;
    }
    if (action === 'mu_journal') {
      // Mutually exclusive with awaitingExcuseReason.
      if (deps.startMuhasabaJournalPrompt) {
        await deps.startMuhasabaJournalPrompt(now);
      }
      await deps.answerCallback(query.id, 'اكتب تدوينك دلوقتي');
      await deps.sendUser(
        '⚖️ اكتب تدوينك الآن في رسالة نصية (سيُلحق بمسودة اليوم بأمان بدون مسح أي درجات سابقة). المهلة 15 دقيقة.'
      );
      return;
    }
    if (action === 'mu_sleep') {
      await deps.answerCallback(query.id, 'تصبح على خير 🌙');
      await deps.sendUser(
        '🌙 وضع النوم: سيب الموبايل على الشاحن بره السرير (مفيش عقوبة على النوم المتأخر — فقط تذكير لطيف لتهدئة يومك). تصبح على خير!'
      );
      return;
    }
    if (action === 'mu_minimal') {
      await deps.answerCallback(query.id, '⚡ يوم حد أدنى (30ث)');
      await deps.sendUser(
        '⚡ اختار حالتك اليوم (لن تُلفَّق أي درجات 10/10 — الفروع تبقى غير مقيّمة —):',
        buildMinimalCheckinKeyboard()
      );
      return;
    }
    const minimalCheckin = parseMinimalCheckinCallback(action);
    if (minimalCheckin) {
      if (minimalCheckin.kind === 'save') {
        if (!minimalCheckin.prayers || !minimalCheckin.workOrStudy) {
          // Never fabricate done/done: an incomplete selection only prompts.
          await deps.answerCallback(query.id, 'اختار حالة الصلاة وحالة الشغل الأول 🙏');
          return;
        }
        if (deps.saveMinimalCheckinFromBot) {
          await deps.saveMinimalCheckinFromBot({
            prayers: minimalCheckin.prayers,
            workOrStudy: minimalCheckin.workOrStudy,
            now,
          });
        }
        const prayerLabels: Record<string, string> = { done: 'تمام', partial: 'نص', missed: 'قصّرت' };
        const workLabels: Record<string, string> = { done: 'أنجزت', little: 'قليل', no: 'لأ' };
        await deps.answerCallback(query.id, '✅ تم حفظ يوم الحد الأدنى');
        await deps.sendUser(
          `✅ تم تسجيل يوم الحد الأدنى (صلاة: ${prayerLabels[minimalCheckin.prayers]} • شغل: ${workLabels[minimalCheckin.workOrStudy]}). الفروع تبقى «—» بدون درجات وهمية.`
        );
        return;
      }

      // Option tap: merge the tapped dimension with the other dimension carried
      // in the callback_data, acknowledge, and re-render the marked keyboard.
      const nextSelection =
        minimalCheckin.kind === 'prayer'
          ? { prayers: minimalCheckin.value, workOrStudy: minimalCheckin.workOrStudy }
          : { prayers: minimalCheckin.prayers, workOrStudy: minimalCheckin.value };
      await deps.answerCallback(query.id, 'تم الاختيار ✓');
      const messageId = query.message?.message_id;
      if (messageId && deps.editMessageReplyMarkup) {
        await deps
          .editMessageReplyMarkup(chatId, messageId, buildMinimalCheckinKeyboard(nextSelection))
          .catch(() => {});
      }
      return;
    }

    if (ctx.reportAlreadySent) {
      await deps.answerCallback(query.id, '🔒 تم إرسال التقرير الليلي وإغلاق اليوم.');
      return;
    }

    switch (action) {
      case 'start_study': {
        try {
          await deps.startStopwatchFromBot(now);
          await deps.answerCallback(query.id, '▶ تم تشغيل العداد!');
          await deps.sendUser('▶ تمام! تم تشغيل عداد المذاكرة الآن. بالتوفيق!');
        } catch (error) {
          if (error instanceof DayLockedError) {
            await deps.answerCallback(query.id, '🔒 اليوم مغلق بعد التقرير.');
          } else {
            throw error;
          }
        }
        return;
      }
      case 'break_15': {
        const breakUntil = new Date(now.getTime() + BREAK_DURATION_MS);
        await deps.setBreakUntil(breakUntil);
        await deps.answerCallback(query.id, '☕ استراحة 15 دقيقة');
        await deps.sendUser(
          '☕ استراحة سعيدة لمدة 15 دقيقة! ستعود المتابعة تلقائياً بعد انتهائها.'
        );
        return;
      }
      case 'lesson_60': {
        const startMin = ctx.nowMinutes;
        const endMin = Math.min(1440, startMin + 60);
        if (endMin > startMin) {
          await deps.createQuickLessonBlock({
            dateKey: ctx.dateKey,
            startMin,
            endMin,
          });
        }
        await deps.answerCallback(query.id, '📚 تم تسجيل درس 60 دقيقة');
        await deps.sendUser(
          '📚 تم تسجيل «في درس الآن» لمدة 60 دقيقة وإيقاف تنبيهات المراقبة خلالها.'
        );
        return;
      }
      case 'excuse_prompt': {
        if (
          ctx.awaitingExcuseReason &&
          ctx.excusePromptSentAt &&
          now.getTime() - ctx.excusePromptSentAt.getTime() < EXCUSE_PROMPT_TIMEOUT_MS
        ) {
          const remainingMs =
            EXCUSE_PROMPT_TIMEOUT_MS - (now.getTime() - ctx.excusePromptSentAt.getTime());
          const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
          await deps.answerCallback(
            query.id,
            `المهلة ما زالت سارية (${remainingMinutes} دقيقة متبقية)`
          );
          await deps.sendUser(
            `⏳ طلب العذر مفتوح بالفعل — تبقّى ${remainingMinutes} دقيقة من المهلة الحالية. اكتب سبب العذر / التعب في رسالة نصية الآن ليتم اعتماده:`
          );
          return;
        }

        const started = await deps.startExcusePrompt(now, ctx.dateKey);
        if (started === false) {
          await deps.answerCallback(query.id, 'طلب العذر مفتوح بالفعل');
          return;
        }
        await deps.answerCallback(query.id, 'اكتب سبب العذر خلال 10 دقائق');
        await deps.sendUser(
          '🤒 اكتب سبب العذر / التعب في رسالة نصية الآن (خلال 10 دقائق) ليتم اعتماد يوم العذر:'
        );
        return;
      }
      case 'runaway_ok': {
        try {
          await deps.heartbeatStopwatchFromBot(now);
          await deps.answerCallback(query.id, '✅ عاش! بالتوفيق');
          await deps.sendUser('✅ تم تأكيد استمرار المذاكرة وإعادة ضبط مؤقت المتابعة.');
        } catch (error) {
          if (error instanceof DayLockedError) {
            await deps.answerCallback(query.id, '🔒 اليوم مغلق بعد التقرير.');
          } else {
            throw error;
          }
        }
        return;
      }
      case 'runaway_stop': {
        try {
          await deps.pauseStopwatchFromBot(now);
          await deps.answerCallback(query.id, '⏸ تم إيقاف العداد');
          await deps.sendUser('⏸ تم إيقاف عداد المذاكرة الآن.');
        } catch (error) {
          if (error instanceof DayLockedError) {
            await deps.answerCallback(query.id, '🔒 اليوم مغلق بعد التقرير.');
          } else {
            throw error;
          }
        }
        return;
      }
      default: {
        await deps.answerCallback(query.id);
        return;
      }
    }
  }

  if (update.message) {
    const msg = update.message;
    const chatId = String(msg.chat.id);
    const fromId = msg.from ? String(msg.from.id) : null;
    const isPrivateChat = msg.chat.type === 'private';
    const text = (msg.text ?? '').trim();
    if (!text) {
      return;
    }

    // Pairing command: `/start <token>` or bare `/start`
    const startMatch = /^\/start(?:@\S+)?(?:\s+(\S+))?/i.exec(text);
    if (startMatch) {
      const token = startMatch[1]?.trim() ?? '';
      if (!token) {
        const alreadyUser = Boolean(
          ctx.userTelegramChatId &&
            chatId === ctx.userTelegramChatId &&
            (!ctx.ownerTelegramUserId || (fromId !== null && fromId === ctx.ownerTelegramUserId))
        );
        const alreadyFriend = Boolean(
          ctx.friendTelegramChatId &&
            chatId === ctx.friendTelegramChatId &&
            (!ctx.friendTelegramUserId || (fromId !== null && fromId === ctx.friendTelegramUserId))
        );
        if (alreadyUser || alreadyFriend) {
          await deps.sendDirectMessage(
            chatId,
            '👋 أهلاً بيك يا صديقي في بوت ميزان! الحساب مربوط وشغّال تمام.\n\nالأوامر السريعة: /menu • /today • /yesterday • /status • /motivate\nأو اختار من الأزرار تحت 👇',
            alreadyUser ? buildCompanionMenuKeyboard(resolveTelegramWebAppUrl()) : undefined
          );
        } else {
          await deps.sendDirectMessage(
            chatId,
            '👋 أهلاً بك في بوت ميزان! لربط حسابك افتح التطبيق ← 📊 التقارير ← ولّد كود الربط وأرسل الأمر:\n/start <الكود>'
          );
        }
        return;
      }

      if (ctx.pairTokenUser && constantTimeCompare(token, ctx.pairTokenUser)) {
        // Bidirectional self-pairing guard: user must NEVER share chat/user ID with friend.
        if (
          (ctx.friendTelegramChatId && chatId === ctx.friendTelegramChatId) ||
          (ctx.friendTelegramUserId && fromId && fromId === ctx.friendTelegramUserId)
        ) {
          await deps.sendDirectMessage(
            chatId,
            '❌ لا يمكن ربط نفس حساب تيليجرام كحساب المستخدم وحساب الصديق معًا.'
          );
          return;
        }
        await deps.bindTelegramChat({ role: 'user', chatId, userId: fromId, now });
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حسابك الشخصي بنجاح! أنا صاحبك في ميزان — هتلاقيني دايمًا معاك لتنبيهات المذاكرة، تقارير اليوم، والتشجيع.\n\nجرّب الأزرار تحت دلوقتي 👇',
          buildCompanionMenuKeyboard(resolveTelegramWebAppUrl())
        );
        return;
      }

      if (ctx.pairTokenFriend && constantTimeCompare(token, ctx.pairTokenFriend)) {
        // Bidirectional self-pairing guard: user and friend must NEVER share the same chat/user ID.
        if (
          (ctx.userTelegramChatId && chatId === ctx.userTelegramChatId) ||
          (ctx.ownerTelegramUserId && fromId && fromId === ctx.ownerTelegramUserId)
        ) {
          await deps.sendDirectMessage(
            chatId,
            '❌ لا يمكن ربط نفس حساب تيليجرام كحساب المستخدم وحساب الصديق معًا.'
          );
          return;
        }
        const bindRes = await deps.bindTelegramChat({
          role: 'friend',
          chatId,
          userId: fromId,
          now,
        });
        if (bindRes && bindRes.status === 'cooling_off') {
          await deps.sendDirectMessage(
            chatId,
            bindRes.message ??
              '⏳ تغيير شريك المتابعة يخضع لفترة تبريد 72 ساعة لمنع التلاعب — تم تسجيل الطلب وإبلاغ الشريك الحالي بإشعار محايد.'
          );
          return;
        }
        if (bindRes && bindRes.status === 'rejected') {
          await deps.sendDirectMessage(
            chatId,
            bindRes.message ?? '❌ تعذر إتمام ربط حساب الصديق.'
          );
          return;
        }
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حساب الصديق المتابع بنجاح!\nصفر تفاصيل خاصة أو ذنوب أو درجات ستصلك أبدًا — فقط تنبيه محايد عند انشغال يومين متتاليين بدون عذر.\n\nأكّد موافقتك بالزر تحت لتفعيل الدور (ويمكنك الاعتذار في أي وقت بـ /stop_partner):',
          bindRes?.consentAlertId
            ? buildFriendConsentKeyboard(bindRes.consentAlertId)
            : undefined
        );
        return;
      }

      return;
    }

    const ownerUserOk =
      !ctx.ownerTelegramUserId || (fromId !== null && fromId === ctx.ownerTelegramUserId);
    const friendUserOk =
      !ctx.friendTelegramUserId || (fromId !== null && fromId === ctx.friendTelegramUserId);
    const isPairedUser = Boolean(
      ctx.userTelegramChatId && chatId === ctx.userTelegramChatId && ownerUserOk
    );
    const isPairedFriend = Boolean(
      ctx.friendTelegramChatId && chatId === ctx.friendTelegramChatId && friendUserOk
    );
    if (
      isPairedUser &&
      !ctx.ownerTelegramUserId &&
      isPrivateChat &&
      fromId &&
      fromId === chatId &&
      deps.backfillTelegramUserId
    ) {
      await deps.backfillTelegramUserId({ role: 'user', userId: fromId });
    }
    if (
      isPairedFriend &&
      !ctx.friendTelegramUserId &&
      isPrivateChat &&
      fromId &&
      fromId === chatId &&
      deps.backfillTelegramUserId
    ) {
      await deps.backfillTelegramUserId({ role: 'friend', userId: fromId });
    }
    const lowerCmd = text.split(/\s+/)[0]?.toLowerCase().replace(/@\S+$/, '') ?? '';

    // Easy friend opt-out command (keeps friendship healthy)
    if (isPairedFriend && lowerCmd === '/stop_partner') {
      if (deps.disconnectFriendPartner) {
        await deps.disconnectFriendPartner({ chatId, now });
      }
      await deps.sendDirectMessage(
        chatId,
        '✅ تم إيقاف دور شريك المتابعة فورًا بناءً على طلبك. شكرًا لمساندتك!'
      );
      await deps.sendUser(
        'ℹ️ إشعار محايد: اعتذر شريك المتابعة عن إكمال الدور وتم فك الربط باحترام. يمكنك اختيار شريك آخر أو الاستمرار بالوضع الشخصي.'
      );
      return;
    }

    // Privacy Phase 2: friend /today, /report, /yesterday report pulls are disabled by default.
    if (isPairedUser && (lowerCmd === '/today' || lowerCmd === '/report')) {
      if (deps.replyWithReportPhoto) {
        await deps.replyWithReportPhoto({ chatId, dateKey: ctx.dateKey });
      }
      return;
    }

    if (isPairedUser && lowerCmd === '/yesterday') {
      if (deps.replyWithReportPhoto) {
        await deps.replyWithReportPhoto({
          chatId,
          dateKey: addDaysToDateKey(ctx.dateKey, -1),
        });
      }
      return;
    }

    // All personal commands & excuse replies are restricted strictly to the paired user chat ID
    if (!isPairedUser) {
      return;
    }

    if (lowerCmd === '/status') {
      if (deps.replyWithStatusSummary) {
        await deps.replyWithStatusSummary({ chatId, now });
      }
      return;
    }

    if (lowerCmd === '/menu' || lowerCmd === '/dashboard' || lowerCmd === '/help') {
      await deps.sendDirectMessage(
        chatId,
        '✨ أهلاً بيك يا بطل! ده مركز التحكم السريع بتاعك في ميزان — اختار أي زرار تحت:',
        buildCompanionMenuKeyboard(resolveTelegramWebAppUrl())
      );
      return;
    }

    if (lowerCmd === '/motivate') {
      await deps.sendDirectMessage(
        chatId,
        pickMotivationMessage(now.getTime()),
        buildCompanionMenuKeyboard(resolveTelegramWebAppUrl())
      );
      return;
    }

    // Capture Muhasaba journal reply (mutually exclusive with awaitingExcuseReason, works after reportAlreadySent).
    if (ctx.awaitingMuhasabaJournal && !ctx.awaitingExcuseReason) {
      const MUHASABA_PROMPT_TIMEOUT_MS = 15 * 60_000;
      if (
        ctx.muhasabaPromptSentAt &&
        now.getTime() - ctx.muhasabaPromptSentAt.getTime() >= MUHASABA_PROMPT_TIMEOUT_MS
      ) {
        if (deps.clearMuhasabaJournalPrompt) {
          await deps.clearMuhasabaJournalPrompt();
        }
        await deps.sendUser(
          '⏰ انتهت مهلة الـ15 دقيقة لإلحاق التدوين. اضغط «⚖️ محاسبة اليوم» مرة أخرى.'
        );
        return;
      }
      if (text.startsWith('/')) {
        await deps.sendUser('من فضلك اكتب تدوينك كنص واضح (وليس أمرًا).');
        return;
      }
      if (deps.appendMuhasabaJournalFromBot) {
        await deps.appendMuhasabaJournalFromBot({ text, now });
      }
      if (deps.clearMuhasabaJournalPrompt) {
        await deps.clearMuhasabaJournalPrompt();
      }
      await deps.sendUser('⚖️ تم إلحاق تدوينك بمسودة اليوم بأمان (لم تُمس أي درجات سابقة).');
      return;
    }

    if (ctx.awaitingExcuseReason) {
      if (ctx.reportAlreadySent) {
        await deps.sendUser('🔒 تم إرسال التقرير الليلي بالفعل وإغلاق اليوم.');
        return;
      }

      if (
        ctx.excusePromptSentAt &&
        now.getTime() - ctx.excusePromptSentAt.getTime() >= EXCUSE_PROMPT_TIMEOUT_MS
      ) {
        await deps.clearExpiredExcusePrompt();
        await deps.sendUser(
          '⏰ انتهت مهلة الـ 10 دقائق لكتابة سبب العذر. اضغط زر العذر مرة أخرى أو سجّله من التطبيق.'
        );
        return;
      }

      if (text.startsWith('/')) {
        await deps.sendUser('من فضلك اكتب سبب العذر كنص واضح (وليس أمراً).');
        return;
      }

      try {
        await deps.confirmExcuseFromBot({
          dateKey: ctx.dateKey,
          reason: text,
          now,
        });
        await deps.sendUser(
          `🤒 تم اعتماد اليوم كـ «يوم عذر».\nالسبب: ${text}\nلن تصلك تنبيهات مذاكرة اليوم، وسيُرسل التقرير الليلي في موعده.`
        );
      } catch (error) {
        if (error instanceof ExcuseLockedError) {
          if (error.reason === 'not_today') {
            await deps.sendUser(
              '⚠️ مش ممكن نسجّل عذر على اليوم ده — العذر متاح ليومك الحالي بس.'
            );
          } else {
            await deps.sendUser('🔒 تم إرسال التقرير الليلي بالفعل وإغلاق اليوم.');
          }
        } else {
          throw error;
        }
      }
    }
  }
}

async function closeOrphanPreviousSession(
  db: Database,
  openRow: typeof studySessions.$inferSelect,
  now: Date,
  dayEndAt: Date
): Promise<void> {
  const [reportRow] = await db
    .select({ sentAt: dailyReports.sentAt })
    .from(dailyReports)
    .where(eq(dailyReports.date, openRow.date))
    .limit(1);

  let closeMs = Math.min(dayEndAt.getTime(), now.getTime());
  if (reportRow?.sentAt) {
    closeMs = Math.min(closeMs, reportRow.sentAt.getTime());
  }
  const closeAt = new Date(Math.max(openRow.startedAt.getTime(), closeMs));

  const updated = await db
    .update(studySessions)
    .set({ endedAt: closeAt })
    .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)))
    .returning({ id: studySessions.id });

  if (updated.length > 0) {
    const snap = await getStopwatchSnapshot(openRow.date, { db, now });
    await runXpHookBestEffort(() =>
      syncStudyDayXp(snap.dateKey, snap.todayXpSeconds, snap.dailyXpTargetMin, db)
    );
  }
}

/** Creates production Neon Postgres + Telegram + Web Push dependencies for monitoring & webhook handlers. */
export function createProductionMonitoringDeps(
  options: ProductionMonitoringOptions = {}
): MonitoringDeps {
  const db = options.db ?? getDb();
  const initialNow = options.now ?? new Date();
  let currentDateKey = getCairoDateKey(initialNow);
  let cachedUserChatId: string | null = null;
  let cachedFriendChatId: string | null = null;

  const resolveUserChatId = async (): Promise<string | null> => {
    if (cachedUserChatId) return cachedUserChatId;
    const [row] = await db
      .select({ userTelegramChatId: appSettings.userTelegramChatId })
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);
    cachedUserChatId = row?.userTelegramChatId ?? null;
    return cachedUserChatId;
  };

  const resolveFriendChatId = async (): Promise<string | null> => {
    if (cachedFriendChatId) return cachedFriendChatId;
    const [row] = await db
      .select({ friendTelegramChatId: appSettings.friendTelegramChatId })
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);
    cachedFriendChatId = row?.friendTelegramChatId ?? null;
    return cachedFriendChatId;
  };

  return {
    async getContext(now: Date): Promise<MonitoringContext> {
      await ensureSeeded(db);

      const settingsRows = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .limit(1);
      const settings = settingsRows[0];
      if (!settings) {
        throw new Error('Failed to load app_settings singleton row');
      }

      const storedShifted = parseStoredShiftedDay(settings);
      // Unified logical day (Fajr-to-Fajr, active/pending shifted window aware).
      const logicalDay = await resolveLogicalDay(now, {
        db,
        prefetchedSettings: settings,
        ensurePrayerDayImpl: ensurePrayerDay,
        fetchImpl: options.fetchImpl,
      });
      const dateKey = logicalDay.key;
      // Only shifted «ابدأ من الآن» days force the report at an exact timestamp;
      // canonical Fajr-to-Fajr days keep the configured report time / before-sleep rule.
      const dayEndsAt = logicalDay.source === 'shift' ? logicalDay.dayEndsAt : null;

      currentDateKey = dateKey;
      const nowMinutes = getLogicalMinutes(now, dateKey);

      const basePrayerDay =
        logicalDay.todayPrayerDay && logicalDay.todayPrayerDay.date === dateKey
          ? logicalDay.todayPrayerDay
          : await ensurePrayerDay(dateKey, {
              db,
              fetchImpl: options.fetchImpl,
            });
      const prayerDay =
        storedShifted && storedShifted.dateKey === dateKey
          ? applyShiftedDayToPrayerDay(basePrayerDay, storedShifted)
          : basePrayerDay;

      await db
        .insert(monitoringState)
        .values({ date: dateKey })
        .onConflictDoNothing({ target: monitoringState.date });

      const [stateRows, reportRows, openRows, daySessions, rawBlocks] = await Promise.all([
        db
          .select()
          .from(monitoringState)
          .where(eq(monitoringState.date, dateKey))
          .limit(1),
        db
          .select({ id: dailyReports.id })
          .from(dailyReports)
          .where(eq(dailyReports.date, dateKey))
          .limit(1),
        db.select().from(studySessions).where(isNull(studySessions.endedAt)).limit(1),
        db.select().from(studySessions).where(eq(studySessions.date, dateKey)),
        db
          .select()
          .from(calendarBlocks)
          .where(or(eq(calendarBlocks.date, dateKey), isNull(calendarBlocks.date))),
      ]);

      const state = stateRows[0];

      cachedUserChatId = settings.userTelegramChatId;
      cachedFriendChatId = settings.friendTelegramChatId;

      let openSession: typeof studySessions.$inferSelect | null = openRows[0] ?? null;
      if (openSession && openSession.date < dateKey) {
        await closeOrphanPreviousSession(
          db,
          openSession,
          now,
          getLogicalDayEnd(openSession.date, settings)
        );
        openSession = null;
      }

      const todayOpenSession =
        openSession && openSession.date === dateKey ? openSession : null;

      const dayBlocks = expandRecurringBlocksForDate(rawBlocks, dateKey);
      const studySubBlocks = dayBlocks
        .filter((b) => b.kind === 'study_plan')
        .map((b) => ({ startMin: b.startMin, endMin: b.endMin }));
      const lessons = dayBlocks
        .filter((b) => b.suppressesMonitoring || b.kind === 'lesson')
        .map((b) => ({ startMin: b.startMin, endMin: b.endMin }));

      const strictWindows = computeActiveStrictWindows(
        prayerDay,
        studySubBlocks,
        lessons,
        { morningGraceMin: settings.morningGraceMin }
      );

      const strictWindow =
        strictWindows.find((w) => nowMinutes >= w.startMin && nowMinutes < w.endMin) ?? null;

      let lastActivityMs: number | null = null;
      const nowMs = now.getTime();
      for (const s of daySessions) {
        if (s.endedAt) {
          const endMs = s.endedAt.getTime();
          if (endMs <= nowMs && (lastActivityMs === null || endMs > lastActivityMs)) {
            lastActivityMs = endMs;
          }
        }
      }
      for (const lesson of lessons) {
        if (lesson.endMin <= nowMinutes) {
          const lessonEndMs = cairoDateTimeToUtc(dateKey, lesson.endMin).getTime();
          if (lastActivityMs === null || lessonEndMs > lastActivityMs) {
            lastActivityMs = lessonEndMs;
          }
        }
      }

      const resolvedReportMin = dayEndsAt
        ? getCairoMinutes(dayEndsAt)
        : resolveNightlyReportMinutes(
            settings.reportMode,
            settings.reportFixedTime,
            prayerDay.sleepMin
          );

      return {
        dateKey,
        nowMinutes,
        reportAlreadySent: reportRows.length > 0,
        resolvedReportMin,
        dayEndsAt,
        isExcused: prayerDay.isExcused,
        isStopwatchRunning: Boolean(todayOpenSession),
        activeSessionStartedAt: todayOpenSession ? todayOpenSession.startedAt : null,
        activeSessionLastActivityAt: todayOpenSession
          ? todayOpenSession.lastHeartbeatAt ?? todayOpenSession.startedAt
          : null,
        strictWindow,
        lastActivityAt: lastActivityMs !== null ? new Date(lastActivityMs) : null,
        pingSentAt: state?.pingSentAt ?? null,
        pingBlockCode: state?.pingBlockCode ?? null,
        awaitingExcuseReason: state?.awaitingExcuseReason ?? false,
        excusePromptSentAt: state?.excusePromptSentAt ?? null,
        awaitingMuhasabaJournal: Boolean(
          (state as { awaitingMuhasabaJournal?: boolean } | undefined)?.awaitingMuhasabaJournal
        ),
        muhasabaPromptSentAt:
          (state as { muhasabaPromptSentAt?: Date | null } | undefined)?.muhasabaPromptSentAt ??
          null,
        legacyFriendAlertsEnabled: false,
        cooldownUntil: state?.cooldownUntil ?? null,
        breakUntil: state?.breakUntil ?? null,
        lastRunawayPingAt: state?.lastRunawayPingAt ?? null,
        userTelegramChatId: settings.userTelegramChatId,
        friendTelegramChatId: settings.friendTelegramChatId,
        ownerTelegramUserId: settings.ownerTelegramUserId ?? null,
        friendTelegramUserId: settings.friendTelegramUserId ?? null,
        friendConsentStatus: settings.friendConsentStatus ?? 'none',
        pairTokenUser: settings.pairTokenUser,
        pairTokenFriend: settings.pairTokenFriend,
      };
    },

    async claimUpdateId(updateId, now) {
      return claimTelegramUpdateId(db, updateId, now);
    },

    async sendUser(text, keyboard) {
      const chatId = await resolveUserChatId();
      if (!chatId) return null;
      const res = await sendTelegramMessage(chatId, text, {
        replyMarkup: keyboard,
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });
      return res.messageId;
    },

    async sendDirectMessage(chatId, text, keyboard) {
      const res = await sendTelegramMessage(chatId, text, {
        replyMarkup: keyboard,
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });
      return res.messageId;
    },

    async sendPush(payload) {
      try {
        await sendWebPushToAll(payload, { db });
      } catch (error) {
        console.error('Web Push broadcast failed:', error);
      }
    },

    async sendFriend(text) {
      const chatId = await resolveFriendChatId();
      if (!chatId) return null;
      const res = await sendTelegramMessage(chatId, text, {
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });
      if (!res.ok && (res.httpStatus === 403 || res.errorCode === 403)) {
        // Persist delivery failure so owner sees bot-blocked state without losing audit.
        await db
          .update(monitoringState)
          .set({
            lastFriendDeliveryError: `HTTP ${res.httpStatus ?? res.errorCode}: ${res.description ?? 'forbidden'}`,
            lastFriendDeliveryAt: new Date(),
          } as Record<string, unknown>)
          .where(eq(monitoringState.date, currentDateKey))
          .catch(() => {});
        await sendWebPushToAll(
          {
            title: 'تنبيه الميزان',
            body: 'تعذر وصول تنبيه محايد لحساب شريك المتابعة (تأكد إن البوت مش معموله block).',
            tag: 'mizan-friend-delivery-error',
            url: '/',
          },
          { db }
        ).catch(() => {});
      }
      return res.messageId;
    },

    async clearPendingPing() {
      await db
        .update(monitoringState)
        .set({
          pingSentAt: null,
          pingBlockCode: null,
          pingTelegramMsgId: null,
        })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async clearExpiredExcusePrompt() {
      await db
        .update(monitoringState)
        .set({
          awaitingExcuseReason: false,
          excusePromptSentAt: null,
        })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async claimIdlePing({ pingSentAt, blockCode, cooldownCutoff }) {
      const rows = await db
        .update(monitoringState)
        .set({
          pingSentAt,
          pingBlockCode: blockCode,
        })
        .where(
          and(
            eq(monitoringState.date, currentDateKey),
            isNull(monitoringState.pingSentAt),
            or(
              isNull(monitoringState.cooldownUntil),
              lte(monitoringState.cooldownUntil, cooldownCutoff)
            )
          )
        )
        .returning({ date: monitoringState.date });
      return rows.length > 0;
    },

    async savePingTelegramMsgId(telegramMsgId) {
      await db
        .update(monitoringState)
        .set({ pingTelegramMsgId: telegramMsgId })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async claimEscalation({ pingSentAt, cooldownUntil }) {
      const rows = await db
        .update(monitoringState)
        .set({
          pingSentAt: null,
          pingBlockCode: null,
          pingTelegramMsgId: null,
          cooldownUntil,
        })
        .where(
          and(
            eq(monitoringState.date, currentDateKey),
            eq(monitoringState.pingSentAt, pingSentAt)
          )
        )
        .returning({ date: monitoringState.date });
      return rows.length > 0;
    },

    async claimRunawayPing({ at, cooldownCutoff }) {
      const rows = await db
        .update(monitoringState)
        .set({ lastRunawayPingAt: at })
        .where(
          and(
            eq(monitoringState.date, currentDateKey),
            or(
              isNull(monitoringState.lastRunawayPingAt),
              lte(monitoringState.lastRunawayPingAt, cooldownCutoff)
            )
          )
        )
        .returning({ date: monitoringState.date });
      return rows.length > 0;
    },

    async markPingSent({ pingSentAt, blockCode, telegramMsgId }) {
      await db
        .update(monitoringState)
        .set({
          pingSentAt,
          pingBlockCode: blockCode,
          pingTelegramMsgId: telegramMsgId,
        })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async markRunawayPingSent(at) {
      await db
        .update(monitoringState)
        .set({ lastRunawayPingAt: at })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async insertNeglect(input) {
      await db
        .insert(neglectLogs)
        .values({
          date: input.dateKey,
          blockCode: input.blockCode,
          detectedAt: input.detectedAt,
          minutesMissed: input.minutesMissed,
          reason: input.reason,
          friendAlerted: input.friendAlerted,
          dedupKey:
            input.dedupKey ??
            buildNeglectDedupKey(input.dateKey, input.blockCode, input.detectedAt),
        })
        .onConflictDoNothing();
    },

    async setCooldownUntil(until) {
      await db
        .update(monitoringState)
        .set({ cooldownUntil: until })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async closeOpenStopwatchAtReport(now, dayEndsAt) {
      const result = await lockAndCloseAtReportTime(currentDateKey, now, {
        db,
        fetchImpl: options.fetchImpl,
        dayEndAt: dayEndsAt ?? undefined,
      });
      return { autoPaused: result.autoPaused };
    },

    async buildAndFormatNightlyReport({ dateKey, now, autoPausedAtReport }) {
      const assembled = await assembleNightlyReportData(dateKey, {
        db,
        now,
        autoPausedAtReport,
        fetchImpl: options.fetchImpl,
      });
      return {
        payloadJson: assembled.data as unknown as Record<string, unknown>,
        text: assembled.text,
      };
    },

    async reserveDailyReport({ dateKey, now, payloadJson }) {
      const inserted = await db
        .insert(dailyReports)
        .values({
          date: dateKey,
          sentAt: now,
          payloadJson,
          deliveryStatus: 'pending',
          deliveryAttempts: 0,
        })
        .onConflictDoNothing({ target: dailyReports.date })
        .returning({ id: dailyReports.id });

      return inserted.length > 0;
    },

    async saveReportTelegramMessageId({ dateKey, messageId }) {
      await db
        .update(dailyReports)
        .set({ telegramMessageId: messageId })
        .where(eq(dailyReports.date, dateKey));
    },

    async recordDailyReportDeliveryResult({ dateKey, sent, messageId, error, now }) {
      await db
        .update(dailyReports)
        .set({
          deliveryStatus: sent ? 'sent' : 'failed',
          deliveryAttempts: sql`${dailyReports.deliveryAttempts} + 1`,
          lastDeliveryAttemptAt: now,
          lastDeliveryError: sent ? null : (error ?? 'delivery_failed').slice(0, 500),
          ...(sent ? { deliveredAt: now } : {}),
          ...(messageId !== null ? { telegramMessageId: messageId } : {}),
        })
        .where(eq(dailyReports.date, dateKey));
    },

    async answerCallback(callbackQueryId, text) {
      await answerTelegramCallbackQuery(callbackQueryId, text, {
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });
    },

    editMessageReplyMarkup,

    async startStopwatchFromBot(now) {
      await startStopwatch({}, now, { db, fetchImpl: options.fetchImpl });
      await db
        .update(monitoringState)
        .set({
          pingSentAt: null,
          pingBlockCode: null,
          pingTelegramMsgId: null,
          awaitingExcuseReason: false,
          excusePromptSentAt: null,
          breakUntil: null,
        })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async pauseStopwatchFromBot(now) {
      await pauseStopwatch(now, { db, fetchImpl: options.fetchImpl });
    },

    async heartbeatStopwatchFromBot(now) {
      await heartbeatStopwatch(now, { db, fetchImpl: options.fetchImpl });
      await db
        .update(monitoringState)
        .set({ lastRunawayPingAt: now })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async setBreakUntil(until) {
      await db
        .update(monitoringState)
        .set({
          breakUntil: until,
          pingSentAt: null,
          pingBlockCode: null,
          pingTelegramMsgId: null,
          awaitingExcuseReason: false,
          excusePromptSentAt: null,
        })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async createQuickLessonBlock({ dateKey, startMin, endMin }) {
      await createCalendarBlock(
        {
          date: dateKey,
          title: 'درس (من تليجرام)',
          kind: 'lesson',
          startMin,
          endMin,
          suppressesMonitoring: true,
        },
        { db }
      );
      await db
        .update(monitoringState)
        .set({
          pingSentAt: null,
          pingBlockCode: null,
          pingTelegramMsgId: null,
          awaitingExcuseReason: false,
          excusePromptSentAt: null,
        })
        .where(eq(monitoringState.date, dateKey));
    },

    async startExcusePrompt(now, dateKey) {
      const expireBefore = new Date(now.getTime() - EXCUSE_PROMPT_TIMEOUT_MS);
      const effectiveDateKey = dateKey ?? currentDateKey;
      const rows = await db
        .update(monitoringState)
        .set({
          awaitingExcuseReason: true,
          excusePromptSentAt: now,
        })
        .where(
          and(
            eq(monitoringState.date, effectiveDateKey),
            or(
              eq(monitoringState.awaitingExcuseReason, false),
              isNull(monitoringState.excusePromptSentAt),
              lte(monitoringState.excusePromptSentAt, expireBefore)
            )
          )
        )
        .returning({ date: monitoringState.date });
      return rows.length > 0;
    },

    async confirmExcuseFromBot({ dateKey, reason, now }) {
      await setDayExcuse(
        {
          dateKey,
          isExcused: true,
          reason,
        },
        { db, now, fetchImpl: options.fetchImpl }
      );
    },

    async bindTelegramChat({ role, chatId, userId, now }) {
      const effectiveNow = now ?? new Date();
      if (role === 'user') {
        cachedUserChatId = chatId;
        await db
          .update(appSettings)
          .set({
            userTelegramChatId: chatId,
            pairTokenUser: null,
            ...(userId ? { ownerTelegramUserId: userId } : {}),
          })
          .where(eq(appSettings.id, 1));
        return { status: 'bound' };
      }

      const [settingsRow] = await db
        .select({ friendTelegramChatId: appSettings.friendTelegramChatId })
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .limit(1);
      const existingFriendChatId = settingsRow?.friendTelegramChatId ?? null;

      // Anti-Disarm D2-01: changing an already-paired friend via `/start <token>`
      // MUST go through the 72h cooling-off period instead of overwriting immediately.
      if (existingFriendChatId && existingFriendChatId !== chatId) {
        await db
          .update(appSettings)
          .set({ pairTokenFriend: null })
          .where(eq(appSettings.id, 1));
        await requestRuleChange(
          { friendTelegramChatId: chatId },
          {
            db,
            now: effectiveNow,
            currentFriendChatId: existingFriendChatId,
            onDisarmNotice: async (message) => {
              await sendTelegramMessage(existingFriendChatId, message, {
                token: options.botToken,
                fetchImpl: options.fetchImpl,
              }).catch(() => {});
            },
          }
        );
        return {
          status: 'cooling_off',
          message:
            '⏳ يوجد شريك متابعة مربوط بالفعل. تم تسجيل طلب استبدال الشريك في فترة تبريد 72 ساعة وإرسال إشعار محايد للشريك الحالي.',
        };
      }

      cachedFriendChatId = chatId;
      const consentAlertId = `fc_${randomUUID().slice(0, 8)}`;
      await db
        .update(appSettings)
        .set({
          friendTelegramChatId: chatId,
          pairTokenFriend: null,
          friendConsentStatus: 'pending_consent',
          friendConsentAt: null,
          ...(userId ? { friendTelegramUserId: userId } : {}),
        })
        .where(eq(appSettings.id, 1));
      return { status: 'bound', consentAlertId };
    },

    async backfillTelegramUserId({ role, userId }) {
      if (role === 'user') {
        await db
          .update(appSettings)
          .set({ ownerTelegramUserId: userId })
          .where(and(eq(appSettings.id, 1), isNull(appSettings.ownerTelegramUserId)));
      } else {
        await db
          .update(appSettings)
          .set({ friendTelegramUserId: userId })
          .where(and(eq(appSettings.id, 1), isNull(appSettings.friendTelegramUserId)));
      }
    },

    async sendNightlyReportMedia({ dateKey, now, autoPausedAtReport }) {
      // Phase 2 privacy default: nightly study report goes ONLY to owner, never auto-sent to friend.
      const delivery = await deliverReportToTelegramTargets({
        dateKey,
        target: 'user',
        autoPausedAtReport,
        db,
        now,
        botToken: options.botToken,
        fetchImpl: options.fetchImpl,
      });
      return {
        primaryMessageId: delivery.userMessageId,
        sentToUser: delivery.sentToUser,
        sentToFriend: false,
        error: delivery.userError,
      };
    },

    async replyWithReportPhoto({ chatId, dateKey }) {
      const preview = await getNightlyReportPreview(dateKey, {
        db,
        now: options.now ?? new Date(),
        fetchImpl: options.fetchImpl,
      });
      await sendReportPhotoOrTextToChat({
        chatId,
        preview,
        text: preview.previewText,
        botToken: options.botToken,
        fetchImpl: options.fetchImpl,
      });
    },

    async replyWithStatusSummary({ chatId, now }) {
      const snap = await getStopwatchSnapshot(currentDateKey, {
        db,
        now,
        fetchImpl: options.fetchImpl,
      });
      const pct = computeStudyCompletionPercent(snap.todayXpSeconds, snap.dailyXpTargetMin);
      const studiedLabel = formatSecondsToHHMM(snap.todayXpSeconds);
      const targetLabel = formatMinutesToHHMM(snap.dailyXpTargetMin);
      const statusLine = snap.activeSession
        ? `▶️ العداد يعمل الآن (${snap.activeSession.subjectName ?? 'مذاكرة عامة'})`
        : snap.isLocked
          ? '🔒 تم إغلاق اليوم وإصدار التقرير'
          : '⏸ العداد متوقف حالياً';

      await sendTelegramMessage(
        chatId,
        `📊 ملخص اليوم (${snap.dateKey})\n⏱️ المذاكرة الفردية: ${studiedLabel} / ${targetLabel} (${pct}%)\n${statusLine}`,
        {
          token: options.botToken,
          fetchImpl: options.fetchImpl,
        }
      );
    },

    async handleFriendAlertAction({ action, alertId, chatId, now }) {
      const SCRIPT_TEXT = [
        '📞 اسكريبت 3 دقايق (صفر وعظ، صفر تحقيق):',
        '1) «النظام بعتلي إن بقالك يومين منشغل عن متابعتك. إيه أكتر حاجة شاغلاك اليومين دول؟»',
        '2) «من غير تفاصيل — إيه خطوة صغيرة واحدة هتعملها خلال 24 ساعة عشان ترجع؟»',
      ].join('\n');

      if (action === 'fr_sc') {
        return {
          callbackText: 'اسكريبت المكالمة',
          replyText: SCRIPT_TEXT,
          clearKeyboard: false,
        };
      }

      if (action === 'fr_ac') {
        await db
          .update(appSettings)
          .set({
            friendConsentStatus: 'consented',
            friendConsentAt: now,
          })
          .where(eq(appSettings.id, 1));
        await db
          .update(monitoringState)
          .set({ friendConsentStatus: 'consented' })
          .where(eq(monitoringState.date, currentDateKey))
          .catch(() => {});
        await db
          .update(friendAlertEvents)
          .set({
            status: 'called',
            respondedAt: now,
            consumedAt: now,
          })
          .where(and(eq(friendAlertEvents.shortId, alertId), isNull(friendAlertEvents.consumedAt)))
          .catch(() => {});
        return {
          callbackText: 'تم تأكيد موافقتك ✓',
          replyText: '✅ تم تفعيل دور شريك الالتزام. يمكنك الاعتذار في أي وقت بـ /stop_partner',
          clearKeyboard: true,
        };
      }

      // Atomic idempotent consume for fr_ok / fr_nr (never echoes private user state).
      const nextStatus = action === 'fr_ok' ? 'called' : 'no_reply';
      const consumedRows = await db
        .update(friendAlertEvents)
        .set({
          status: nextStatus,
          respondedAt: now,
          consumedAt: now,
        })
        .where(and(eq(friendAlertEvents.shortId, alertId), isNull(friendAlertEvents.consumedAt)))
        .returning({
          id: friendAlertEvents.id,
          alertType: friendAlertEvents.alertType,
          dateRangeKey: friendAlertEvents.dateRangeKey,
        })
        .catch(() => []);

      if (consumedRows.length === 0) {
        return {
          callbackText: 'تم تسجيل هذا التنبيه مسبقًا',
          replyText: '',
          clearKeyboard: true,
        };
      }

      if (action === 'fr_ok') {
        return {
          callbackText: 'تم تسجيل تواصلك ✓',
          replyText: '🙏 شكرًا لتواصلك مع صديقك — ده أكبر دعم ممكن.',
          clearKeyboard: true,
        };
      }

      // fr_nr (D2-17): escalate once to Level 2 follow-up per streak without revealing private metrics.
      const consumedAlert = consumedRows[0];
      if (consumedAlert.alertType === 'level1_missed') {
        const level2ShortId = `dm2_${randomUUID().slice(0, 8)}`;
        const reservedLevel2 = await db
          .insert(friendAlertEvents)
          .values({
            shortId: level2ShortId,
            alertType: 'level2_followup',
            dateRangeKey: consumedAlert.dateRangeKey,
            status: 'followup_sent',
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: friendAlertEvents.id })
          .catch(() => []);

        if (reservedLevel2.length > 0) {
          const sentLevel2 = await sendTelegramMessage(
            chatId,
            [
              '📌 ميزان — تذكير واحد أخير (متابعة المستوى الثاني)',
              'بما إن المحاولة الأولى ما ردّش عليها، لو متاح معاك جرّب محاولة اتصال صوتي واحدة أخرى فقط للاطمئنان عليه.',
              'بعد الرسالة دي البوت هيسكت تمامًا لنفس الفترة.',
            ].join('\n'),
            { token: options.botToken, fetchImpl: options.fetchImpl }
          );
          if (sentLevel2.ok && sentLevel2.messageId !== null) {
            await db
              .update(friendAlertEvents)
              .set({ telegramMessageId: sentLevel2.messageId })
              .where(eq(friendAlertEvents.id, reservedLevel2[0].id))
              .catch(() => {});
          } else {
            await db
              .delete(friendAlertEvents)
              .where(eq(friendAlertEvents.id, reservedLevel2[0].id))
              .catch(() => {});
          }
          return {
            callbackText: 'تم التصعيد للتذكير الأخير ✓',
            replyText: '',
            clearKeyboard: true,
          };
        }
      }

      await sendTelegramMessage(
        chatId,
        'تم التسجيل — جرّب محاولة اتصال صوتي واحدة أخرى فقط لو مناسب ليك.',
        { token: options.botToken, fetchImpl: options.fetchImpl }
      );
      return {
        callbackText: 'تم التسجيل ✓',
        replyText: '',
        clearKeyboard: true,
      };
    },

    async disconnectFriendPartner({ now }) {
      cachedFriendChatId = null;
      await db
        .update(appSettings)
        .set({
          friendTelegramChatId: null,
          friendTelegramUserId: null,
          friendConsentStatus: 'stopped',
          friendConsentAt: now,
          pairTokenFriend: null,
        })
        .where(eq(appSettings.id, 1));
      await db
        .update(monitoringState)
        .set({
          friendConsentStatus: 'stopped',
          lastFriendDeliveryError: null,
          lastFriendDeliveryAt: now,
        })
        .where(eq(monitoringState.date, currentDateKey))
        .catch(() => {});
    },

    async recordTelegramUrgeInterrupt({ now }) {
      const { dateKey } = await resolveMuhasabaDateKey(now, { db });
      await recordUrgeEvent(
        {
          dateKey,
          kind: 'rumination',
          outcome: 'resisted',
          triggerTag: 'telegram_interrupt',
        },
        { db, now }
      );
    },

    async startMuhasabaJournalPrompt(now) {
      const effectiveDateKey = currentDateKey;
      await db
        .insert(monitoringState)
        .values({ date: effectiveDateKey })
        .onConflictDoNothing({ target: monitoringState.date });
      await db
        .update(monitoringState)
        .set({
          awaitingMuhasabaJournal: true,
          muhasabaPromptSentAt: now,
          // Mutually exclusive with awaitingExcuseReason
          awaitingExcuseReason: false,
          excusePromptSentAt: null,
        })
        .where(eq(monitoringState.date, effectiveDateKey));
    },

    async clearMuhasabaJournalPrompt() {
      await db
        .update(monitoringState)
        .set({
          awaitingMuhasabaJournal: false,
          muhasabaPromptSentAt: null,
        })
        .where(eq(monitoringState.date, currentDateKey));
    },

    async appendMuhasabaJournalFromBot({ text, now }) {
      const { dateKey } = await resolveMuhasabaDateKey(now, { db });
      await upsertMuhasabaDraft(dateKey, text, 'append', db);
    },

    async saveMinimalCheckinFromBot({ prayers, workOrStudy, now }) {
      const { dateKey } = await resolveMuhasabaDateKey(now, { db });
      await saveMinimalCheckin(dateKey, { prayers, workOrStudy, selfControl: 'skip' }, db);
    },

    async checkDeadManSwitch(now) {
      await applyMaturedRuleChanges(db, now);
      const state = await ensureConsequenceState(db);
      if (!state.deadManEnabled) return;

      const [settingsRow] = await db
        .select({
          friendTelegramChatId: appSettings.friendTelegramChatId,
          friendConsentStatus: appSettings.friendConsentStatus,
        })
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .limit(1);
      const friendChatId = settingsRow?.friendTelegramChatId ?? (await resolveFriendChatId());
      if (!friendChatId) return;
      // Enforce persistent explicit partner consent (D2-13).
      if (settingsRow?.friendConsentStatus !== 'consented') return;

      const { dateKey: currentMuhasabaKey } = await resolveMuhasabaDateKey(now, { db });
      const existingAlerts = await db.select().from(friendAlertEvents);
      const preliminary = await evaluateDeadManSwitch(currentMuhasabaKey, { db });
      if (!preliminary.triggered || !preliminary.dateRangeKey) return;

      const streakStart = preliminary.dateRangeKey.split('..')[0];
      const latestClosed = preliminary.dateRangeKey.split('..')[1] ?? streakStart;
      const level1AlreadySentForStreak = existingAlerts.some(
        (a) => a.alertType === 'level1_missed' && a.dateRangeKey.startsWith(streakStart)
      );
      const level2AlreadySentForStreak = existingAlerts.some(
        (a) => a.alertType === 'level2_followup' && a.dateRangeKey.startsWith(streakStart)
      );
      const evaluation = await evaluateDeadManSwitch(currentMuhasabaKey, {
        db,
        level1AlreadySentForStreak,
        level2AlreadySentForStreak,
      });

      const alertType = evaluation.shouldSendLevel2
        ? 'level2_followup'
        : evaluation.shouldSendLevel1
          ? 'level1_missed'
          : null;
      if (!alertType) return;

      const streakRangeKey = evaluation.dateRangeKey;
      const alertId = `dm_${randomUUID().slice(0, 8)}`;

      // Atomic claim BEFORE sending to prevent duplicate friend alerts on overlapping ticks.
      const reserved = await db
        .insert(friendAlertEvents)
        .values({
          shortId: alertId,
          alertType,
          dateRangeKey: streakRangeKey,
          status: 'sent',
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: friendAlertEvents.id });
      if (reserved.length === 0) return;

      const msgText =
        alertType === 'level1_missed'
          ? [
              '📌 ميزان — متابعة محايدة',
              `مصطفى مشغول عن متابعة ميزان بقاله ${evaluation.consecutiveMissedDays} يوم متتالي (بدون عذر مسجّل).`,
              'لو مناسب معاك، مكالمة صوت 3 دقايق تسأله بس:',
              '1) إيه أكتر حاجة شاغلاك اليومين دول؟',
              '2) إيه خطوة صغيرة واحدة هتعملها خلال 24 ساعة؟',
            ].join('\n')
          : [
              '📌 ميزان — تذكير واحد أخير',
              `مستمر انشغال مصطفى عن المتابعة (${evaluation.consecutiveMissedDays} يوم متتالي).`,
              'لو متاح، اطمّن عليه بمكالمة صوت قصيرة — وبعد كده البوت هيسكت تمامًا لنفس الفترة.',
            ].join('\n');

      const sent = await sendTelegramMessage(friendChatId, msgText, {
        replyMarkup: buildFriendAlertKeyboard(alertId),
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });

      if (!sent.ok) {
        // Release claim so a transient failure retries on the next tick.
        await db
          .delete(friendAlertEvents)
          .where(eq(friendAlertEvents.id, reserved[0].id))
          .catch(() => {});
        if (sent.httpStatus === 403 || sent.errorCode === 403) {
          await db
            .update(monitoringState)
            .set({
              lastFriendDeliveryError: `HTTP ${sent.httpStatus ?? sent.errorCode}: ${sent.description ?? 'forbidden'}`,
              lastFriendDeliveryAt: now,
            })
            .where(eq(monitoringState.date, currentDateKey))
            .catch(() => {});
          await sendWebPushToAll(
            {
              title: 'تنبيه الميزان',
              body: 'تعذر وصول التنبيه المحايد لحساب شريك المتابعة (تحقق من عدم عمل block للبوت).',
              tag: 'mizan-friend-delivery-error',
              url: '/',
            },
            { db }
          ).catch(() => {});
        }
        return;
      }

      await db
        .update(friendAlertEvents)
        .set({ telegramMessageId: sent.messageId })
        .where(eq(friendAlertEvents.id, reserved[0].id));
      await db
        .update(consequenceState)
        .set({ deadManLastAlertDate: latestClosed, updatedAt: now })
        .where(eq(consequenceState.id, 1));
    },
  };
}

async function sendReportPhotoOrTextToChat(input: {
  chatId: string;
  preview: NightlyReportPreviewPayload;
  text: string;
  pngBuffer?: Buffer | null;
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ messageId: number | null; photoSent: boolean; error: string | null }> {
  let png = input.pngBuffer ?? null;
  if (!png) {
    try {
      png = await renderServerReportCardPng(input.preview, input.preview.subjectBreakdown);
    } catch (error) {
      console.error('Server PNG report card render failed, falling back to text:', error);
    }
  }

  if (png) {
    const filename = formatReportImageFilename(input.preview.dateKey);
    if (input.text.length <= 1024) {
      const photoRes = await sendTelegramPhoto(input.chatId, png, {
        caption: input.text,
        filename,
        token: input.botToken,
        fetchImpl: input.fetchImpl,
      });
      if (photoRes.ok) {
        return { messageId: photoRes.messageId, photoSent: true, error: null };
      }
    } else {
      const shortCaption = `📊 اسكرين تقرير الميزان — ${input.preview.dateKey} (${input.preview.percentage}%)`;
      const photoRes = await sendTelegramPhoto(input.chatId, png, {
        caption: shortCaption,
        filename,
        token: input.botToken,
        fetchImpl: input.fetchImpl,
      });
      const msgRes = await sendTelegramMessage(input.chatId, input.text, {
        token: input.botToken,
        fetchImpl: input.fetchImpl,
      });
      if (photoRes.ok || msgRes.ok) {
        return {
          messageId: photoRes.messageId ?? msgRes.messageId,
          photoSent: photoRes.ok,
          error: null,
        };
      }
    }
  }

  const fallback = await sendTelegramMessage(input.chatId, input.text, {
    token: input.botToken,
    fetchImpl: input.fetchImpl,
  });
  return {
    messageId: fallback.messageId,
    photoSent: false,
    error: fallback.ok
      ? null
      : fallback.description ?? (fallback.httpStatus ? `HTTP ${fallback.httpStatus}` : 'send_failed'),
  };
}

export interface DeliverTelegramReportOptions {
  dateKey: string;
  target?: 'both' | 'user' | 'friend';
  pngBuffer?: Buffer | null;
  autoPausedAtReport?: boolean;
  captionPrefix?: string;
  manualResendAwareness?: boolean;
  db?: Database;
  now?: Date;
  botToken?: string;
  fetchImpl?: typeof fetch;
}

export interface DeliverTelegramReportResult {
  dateKey: string;
  userPaired: boolean;
  friendPaired: boolean;
  sentToUser: boolean;
  sentToFriend: boolean;
  userMessageId: number | null;
  friendMessageId: number | null;
  userError: string | null;
  friendError: string | null;
  photoSent: boolean;
  alreadyDelivered?: boolean;
  preview: NightlyReportPreviewPayload;
}

/**
 * Renders (or uses a provided PNG buffer) and delivers the minimal report screenshot
 * plus report text to the paired user and/or friend Telegram chats.
 */
export async function deliverReportToTelegramTargets(
  options: DeliverTelegramReportOptions
): Promise<DeliverTelegramReportResult> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();
  const target = options.target ?? 'both';

  await ensureSeeded(db);

  const [settingsRows, preview] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
    getNightlyReportPreview(options.dateKey, {
      db,
      now,
      autoPausedAtReport: options.autoPausedAtReport,
      fetchImpl: options.fetchImpl,
    }),
  ]);

  let existingReport: { id: string; deliveryStatus: 'pending' | 'sent' | 'failed' } | null = null;
  let alreadyDelivered = false;
  if (options.manualResendAwareness) {
    const [rep] = await db
      .select({
        id: dailyReports.id,
        deliveryStatus: dailyReports.deliveryStatus,
      })
      .from(dailyReports)
      .where(eq(dailyReports.date, preview.dateKey))
      .limit(1);
    existingReport = rep ?? null;
    alreadyDelivered = rep?.deliveryStatus === 'sent';
  }

  const settings = settingsRows[0];
  const userChatId = settings?.userTelegramChatId ?? null;
  const friendChatId = settings?.friendTelegramChatId ?? null;

  let pngBuffer = options.pngBuffer ?? null;
  if (!pngBuffer && ((target !== 'friend' && userChatId) || (target !== 'user' && friendChatId))) {
    try {
      pngBuffer = await renderServerReportCardPng(preview, preview.subjectBreakdown);
    } catch (error) {
      console.error('Server PNG card render failed before Telegram send:', error);
    }
  }

  const effectivePrefix =
    options.captionPrefix ??
    (alreadyDelivered && (target === 'user' || target === 'both')
      ? '📋 نسخة يدوية من التقرير المحفوظ'
      : undefined);
  const fullText = effectivePrefix ? `${effectivePrefix}\n\n${preview.previewText}` : preview.previewText;
  let ownerFullText = fullText;
  let friendFullText = fullText;
  if (target === 'both' || target === 'user' || target === 'friend') {
    try {
      const unified = await assembleUnifiedReportBundle(options.dateKey, {
        db,
        now,
        lockDay: !alreadyDelivered && target === 'user',
      });
      const ownerExtra = [
        `🎯 مؤشر الإنجاز (DAI): ${unified.daiScore}/100${unified.debtBalanceAfter > 0 ? ` • دين: ${unified.debtBalanceAfter} د` : ''}`,
      ];
      if (unified.input.laptop) {
        ownerExtra.push(
          `💻 اللابتوب: تركيز ${unified.input.laptop.focusMinutes} د • مشتتات ${unified.input.laptop.distractionMinutes} د • صدّ ${unified.input.laptop.shieldBlocks ?? 0}`,
        );
      }
      if (unified.input.android) {
        ownerExtra.push(
          `📱 الموبايل: تركيز ${unified.input.android.focusMinutes} د • مشتتات ${unified.input.android.distractionMinutes} د • صدّ ${unified.input.android.shieldBlocks ?? 0}`,
        );
      }
      ownerFullText = `${fullText}\n\n${ownerExtra.join('\n')}`.slice(0, 4000);

      const blocksTotal =
        (unified.input.laptop?.shieldBlocks ?? 0) + (unified.input.android?.shieldBlocks ?? 0);
      const tamperTotal =
        (unified.input.laptop?.tamperAttempts ?? 0) + (unified.input.android?.tamperAttempts ?? 0);
      const friendExtra = [`🎯 الإنجاز اليومي: ${unified.daiScore}/100`];
      if (unified.input.laptop || unified.input.android) {
        friendExtra.push(`🛡️ الدرع (لابتوب + موبايل): صدّ ${blocksTotal} • تعطيل ${tamperTotal}`);
      }
      friendFullText = `${fullText}\n\n${friendExtra.join('\n')}`.slice(0, 4000);
    } catch {
      // Keep base report text when unified tables are unavailable in isolated tests.
    }
  }

  let userMessageId: number | null = null;
  let friendMessageId: number | null = null;
  let userError: string | null = null;
  let friendError: string | null = null;
  let sentToUser = false;
  let sentToFriend = false;
  let photoSent = false;

  if ((target === 'both' || target === 'friend') && friendChatId) {
    const res = await sendReportPhotoOrTextToChat({
      chatId: friendChatId,
      preview,
      text: friendFullText,
      pngBuffer,
      botToken: options.botToken,
      fetchImpl: options.fetchImpl,
    });
    friendMessageId = res.messageId;
    sentToFriend = res.messageId !== null;
    friendError = res.error;
    if (res.photoSent) photoSent = true;
  } else if (target === 'both' || target === 'friend') {
    friendError = 'friend_unpaired';
  }

  if ((target === 'both' || target === 'user') && userChatId) {
    const res = await sendReportPhotoOrTextToChat({
      chatId: userChatId,
      preview,
      text: ownerFullText,
      pngBuffer,
      botToken: options.botToken,
      fetchImpl: options.fetchImpl,
    });
    userMessageId = res.messageId;
    sentToUser = res.messageId !== null;
    userError = res.error;
    if (res.photoSent) photoSent = true;
  } else if (target === 'both' || target === 'user') {
    userError = 'user_unpaired';
  }

  if (
    options.manualResendAwareness &&
    existingReport &&
    !alreadyDelivered &&
    (target === 'user' || target === 'both')
  ) {
    await db
      .update(dailyReports)
      .set({
        deliveryStatus: sentToUser ? 'sent' : 'failed',
        deliveryAttempts: sql`${dailyReports.deliveryAttempts} + 1`,
        lastDeliveryAttemptAt: now,
        lastDeliveryError: sentToUser
          ? null
          : (userError ?? 'telegram_delivery_failed').slice(0, 500),
        ...(sentToUser ? { deliveredAt: now } : {}),
        ...(userMessageId !== null ? { telegramMessageId: userMessageId } : {}),
      })
      .where(eq(dailyReports.id, existingReport.id));
  }

  return {
    dateKey: preview.dateKey,
    userPaired: Boolean(userChatId),
    friendPaired: Boolean(friendChatId),
    sentToUser,
    sentToFriend,
    userMessageId,
    friendMessageId,
    userError,
    friendError,
    photoSent,
    ...(options.manualResendAwareness ? { alreadyDelivered } : {}),
    preview,
  };
}

/**
 * Retries reserved `daily_reports` rows whose Telegram delivery is still `pending` or `failed`,
 * with exponential backoff and a capped retry limit.
 */
export async function retryPendingDailyReports(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<{ attempted: number; sent: number; failed: number }> {
  const db = options.db ?? getDb();
  await ensureSeeded(db);

  const [settingsRow] = await db
    .select({ userTelegramChatId: appSettings.userTelegramChatId })
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  if (!settingsRow?.userTelegramChatId) {
    return { attempted: 0, sent: 0, failed: 0 };
  }

  const pendingRows = await db
    .select()
    .from(dailyReports)
    .where(
      and(
        inArray(dailyReports.deliveryStatus, ['pending', 'failed']),
        lt(dailyReports.deliveryAttempts, MAX_REPORT_DELIVERY_ATTEMPTS)
      )
    );

  let attempted = 0;
  let sent = 0;
  let failed = 0;

  for (const row of pendingRows) {
    if (row.lastDeliveryAttemptAt) {
      const backoffMs = computeReportRetryBackoffMs(row.deliveryAttempts);
      if (now.getTime() - row.lastDeliveryAttemptAt.getTime() < backoffMs) {
        continue;
      }
    }

    const claimedRows = await db
      .update(dailyReports)
      .set({
        deliveryAttempts: sql`${dailyReports.deliveryAttempts} + 1`,
        lastDeliveryAttemptAt: now,
      })
      .where(
        and(
          eq(dailyReports.id, row.id),
          ne(dailyReports.deliveryStatus, 'sent'),
          lt(dailyReports.deliveryAttempts, MAX_REPORT_DELIVERY_ATTEMPTS)
        )
      )
      .returning({ deliveryAttempts: dailyReports.deliveryAttempts });
    if (claimedRows.length === 0) {
      continue;
    }

    attempted += 1;
    const nextAttemptCount = claimedRows[0].deliveryAttempts;
    const delivery = await deliverReportToTelegramTargets({
      dateKey: row.date,
      target: 'user',
      captionPrefix: '🔁 إعادة إرسال تلقائية لتقرير محفوظ',
      db,
      now,
      botToken: options.botToken,
      fetchImpl: options.fetchImpl,
    });

    if (delivery.sentToUser) {
      sent += 1;
      await db
        .update(dailyReports)
        .set({
          deliveryStatus: 'sent',
          deliveredAt: now,
          lastDeliveryError: null,
          ...(delivery.userMessageId !== null
            ? { telegramMessageId: delivery.userMessageId }
            : {}),
        })
        .where(eq(dailyReports.id, row.id));
    } else {
      failed += 1;
      const errMsg = (delivery.userError ?? 'telegram_delivery_failed').slice(0, 500);
      await db
        .update(dailyReports)
        .set({
          deliveryStatus: 'failed',
          lastDeliveryError: errMsg,
        })
        .where(eq(dailyReports.id, row.id));

      if (nextAttemptCount >= MAX_REPORT_DELIVERY_ATTEMPTS) {
        await sendWebPushToAll(
          {
            title: 'تنبيه الميزان',
            body: `تعذر إرسال تقرير ${row.date} إلى تيليجرام بعد ${MAX_REPORT_DELIVERY_ATTEMPTS} محاولات — افتح التطبيق لمراجعته.`,
            tag: `mizan-report-failed-${row.date}`,
            url: '/',
          },
          { db }
        ).catch(() => {});
      }
    }
  }

  return { attempted, sent, failed };
}

/**
 * Finalizes, archives (`daily_reports`), and dispatches yesterday's nightly report +
 * screenshot if midnight crossed without an automated cron run — only when yesterday
 * had actual study sessions, neglect events, or an approved excuse day.
 */
export async function catchUpMissedPreviousDayReport(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<{ caughtUp: boolean; dateKey: string }> {
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const settings = settingsRows[0] ?? null;
  const storedShifted = parseStoredShiftedDay(settings);

  // Unified logical day (Fajr-to-Fajr + shifted window): the previous logical
  // day is always `key - 1`, never blindly Cairo-today minus one (which would
  // finalize the still-running day between midnight and Fajr).
  const logicalDay = await resolveLogicalDay(now, {
    db,
    prefetchedSettings: settings,
    ensurePrayerDayImpl: ensurePrayerDay,
    fetchImpl: options.fetchImpl,
  });
  const yesterdayKey = addDaysToDateKey(logicalDay.key, -1);
  // If yesterday itself was a shifted day that ended at Fajr today, clip its
  // open session at that exact boundary.
  const shiftedEndsAt =
    storedShifted?.dateKey === yesterdayKey ? storedShifted.endsAt : null;

  const [existingReportRows, sessionRows, neglectRows, prayerDayRows] = await Promise.all([
    db
      .select({ id: dailyReports.id })
      .from(dailyReports)
      .where(eq(dailyReports.date, yesterdayKey))
      .limit(1),
    db
      .select({ id: studySessions.id })
      .from(studySessions)
      .where(eq(studySessions.date, yesterdayKey))
      .limit(1),
    db
      .select({ id: neglectLogs.id })
      .from(neglectLogs)
      .where(eq(neglectLogs.date, yesterdayKey))
      .limit(1),
    db
      .select({ isExcused: prayerDays.isExcused })
      .from(prayerDays)
      .where(eq(prayerDays.date, yesterdayKey))
      .limit(1),
  ]);

  if (existingReportRows.length > 0) {
    return { caughtUp: false, dateKey: yesterdayKey };
  }

  const hadActivity =
    sessionRows.length > 0 ||
    neglectRows.length > 0 ||
    Boolean(prayerDayRows[0]?.isExcused);
  if (!hadActivity) {
    return { caughtUp: false, dateKey: yesterdayKey };
  }

  const closed = await lockAndCloseAtReportTime(yesterdayKey, now, {
    db,
    fetchImpl: options.fetchImpl,
    dayEndAt: shiftedEndsAt ?? undefined,
  });
  const assembled = await assembleNightlyReportData(yesterdayKey, {
    db,
    now,
    autoPausedAtReport: closed.autoPaused,
    fetchImpl: options.fetchImpl,
  });

  const inserted = await db
    .insert(dailyReports)
    .values({
      date: yesterdayKey,
      sentAt: now,
      payloadJson: assembled.data as unknown as Record<string, unknown>,
      deliveryStatus: 'pending',
      deliveryAttempts: 0,
    })
    .onConflictDoNothing({ target: dailyReports.date })
    .returning({ id: dailyReports.id });

  if (inserted.length === 0) {
    return { caughtUp: false, dateKey: yesterdayKey };
  }

  // Phase 2: nightly catch-up sends owner archive copy only (friend alerts happen via Dead-Man's Switch).
  const delivery = await deliverReportToTelegramTargets({
    dateKey: yesterdayKey,
    target: 'user',
    autoPausedAtReport: closed.autoPaused,
    captionPrefix: '📅 تقرير الأمس (تجميع وإرسال تلقائي)',
    db,
    now,
    botToken: options.botToken,
    fetchImpl: options.fetchImpl,
  });

  const primaryMsgId = delivery.userMessageId;
  await db
    .update(dailyReports)
    .set({
      deliveryStatus: delivery.sentToUser ? 'sent' : 'failed',
      deliveryAttempts: 1,
      lastDeliveryAttemptAt: now,
      lastDeliveryError: delivery.sentToUser
        ? null
        : (delivery.userError ?? 'telegram_delivery_failed').slice(0, 500),
      ...(delivery.sentToUser ? { deliveredAt: now } : {}),
      ...(primaryMsgId !== null ? { telegramMessageId: primaryMsgId } : {}),
    })
    .where(eq(dailyReports.date, yesterdayKey));

  return { caughtUp: true, dateKey: yesterdayKey };
}

/**
 * Lightweight overdue-report check called automatically by authenticated UI sessions
 * so missed-day catch-up or overdue nightly reports run even if external cron didn't fire.
 */
export async function autoCheckOverdueReportDelivery(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<{ caughtUpYesterday: boolean; sentToday: boolean; skippedLocked?: boolean }> {
  const db = options.db ?? getDb();
  const lockOwner = options.skipLock ? null : `auto_${randomUUID()}`;
  if (lockOwner) {
    const acquired = await acquireMonitorTickLock(db, lockOwner, now);
    if (!acquired) {
      return { caughtUpYesterday: false, sentToday: false, skippedLocked: true };
    }
  }

  try {
    await ensureSeeded(db);

    const settingsRows = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);
    const settings = settingsRows[0];

    // Unified logical day (Fajr-to-Fajr + shifted window). Between midnight and
    // Fajr this still points at yesterday's logical day, so the overdue check
    // never starts a new day's report early.
    const logicalDay = await resolveLogicalDay(now, {
      db,
      prefetchedSettings: settings,
      ensurePrayerDayImpl: ensurePrayerDay,
      fetchImpl: options.fetchImpl,
    });
    const nowMinutes = getLogicalMinutes(now, logicalDay.key);

    const catchUpRes = await catchUpMissedPreviousDayReport(now, {
      ...options,
      db,
      skipLock: true,
    });

    await retryPendingDailyReports(now, { ...options, db, skipLock: true }).catch((error) => {
      console.error('Pending report retry failed:', error);
    });

    const targetDateKey = logicalDay.key;
    const shiftedDay =
      logicalDay.source === 'shift'
        ? (logicalDay.activeShifted ?? logicalDay.pendingShifted)
        : null;

    const [existingReport] = await db
      .select({ id: dailyReports.id })
      .from(dailyReports)
      .where(eq(dailyReports.date, targetDateKey))
      .limit(1);

    let sentToday = false;
    if (!existingReport) {
      if (shiftedDay) {
        // Only the Fajr boundary can finalize a shifted day.
        if (now.getTime() >= shiftedDay.endsAt.getTime()) {
          const deps = createProductionMonitoringDeps({ ...options, db, now });
          const tickRes = await evaluateMonitoringTick(now, deps);
          sentToday = tickRes.action === 'nightly_report_sent';
        }
      } else {
        const prayerDay = await ensurePrayerDay(targetDateKey, {
          db,
          fetchImpl: options.fetchImpl,
        });
        const resolvedReportMin = resolveNightlyReportMinutes(
          settings?.reportMode ?? 'before_sleep',
          settings?.reportFixedTime ?? '21:00',
          prayerDay.sleepMin
        );
        if (nowMinutes >= resolvedReportMin) {
          const deps = createProductionMonitoringDeps({ ...options, db, now });
          const tickRes = await evaluateMonitoringTick(now, deps);
          sentToday = tickRes.action === 'nightly_report_sent';
        }
      }
    }

    return {
      caughtUpYesterday: catchUpRes.caughtUp,
      sentToday,
    };
  } finally {
    if (lockOwner) {
      await releaseMonitorTickLock(db, lockOwner);
    }
  }
}

/** Runs a full production monitoring cron tick using Neon Postgres, Telegram, and Web Push. */
export async function runProductionMonitorTick(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<MonitorTickOutcome> {
  const db = options.db ?? getDb();
  const lockOwner = options.skipLock ? null : `tick_${randomUUID()}`;
  if (lockOwner) {
    const acquired = await acquireMonitorTickLock(db, lockOwner, now);
    if (!acquired) {
      return { action: 'tick_skipped_locked', dateKey: getCairoDateKey(now) };
    }
  }

  try {
    try {
      await catchUpMissedPreviousDayReport(now, { ...options, db, skipLock: true });
    } catch (error) {
      console.error('Previous-day report catch-up failed:', error);
    }
    try {
      await retryPendingDailyReports(now, { ...options, db, skipLock: true });
    } catch (error) {
      console.error('Pending report retry failed:', error);
    }
    const deps = createProductionMonitoringDeps({ ...options, db, now });
    // Phase 2: Dead-Man runs idempotently inside the existing 2 daily crons even on zero-activity days.
    if (deps.checkDeadManSwitch) {
      try {
        await deps.checkDeadManSwitch(now);
      } catch (error) {
        console.error('Dead-Man switch check failed:', error);
      }
    }
    return await evaluateMonitoringTick(now, deps);
  } finally {
    if (lockOwner) {
      await releaseMonitorTickLock(db, lockOwner);
    }
  }
}

let spyInvocationCounter = 0;

export interface MonitoringSpy<T extends (...args: never[]) => unknown> {
  (...args: Parameters<T>): ReturnType<T>;
  _isMockFunction: true;
  getMockName(): string;
  mock: {
    calls: Parameters<T>[];
    contexts: unknown[];
    instances: unknown[];
    invocationCallOrder: number[];
    results: Array<{ type: 'return' | 'throw'; value: unknown }>;
    settledResults: Array<{ type: 'fulfilled' | 'rejected'; value: unknown }>;
    readonly lastCall: Parameters<T> | undefined;
  };
  mockClear(): void;
}

function createMonitoringSpy<T extends (...args: never[]) => unknown>(
  name: string,
  impl: T
): MonitoringSpy<T> {
  const state: MonitoringSpy<T>['mock'] = {
    calls: [],
    contexts: [],
    instances: [],
    invocationCallOrder: [],
    results: [],
    settledResults: [],
    get lastCall() {
      return state.calls[state.calls.length - 1];
    },
  };

  const fn = function (this: unknown, ...args: Parameters<T>): ReturnType<T> {
    state.calls.push(args);
    state.contexts.push(this);
    state.instances.push(this);
    state.invocationCallOrder.push(++spyInvocationCounter);
    try {
      const result = impl.apply(this, args) as ReturnType<T>;
      state.results.push({ type: 'return', value: result });
      const maybePromise = result as unknown;
      if (
        maybePromise &&
        typeof maybePromise === 'object' &&
        'then' in maybePromise &&
        typeof (maybePromise as PromiseLike<unknown>).then === 'function'
      ) {
        (maybePromise as Promise<unknown>).then(
          (val) => state.settledResults.push({ type: 'fulfilled', value: val }),
          (err) => state.settledResults.push({ type: 'rejected', value: err })
        );
      }
      return result;
    } catch (err) {
      state.results.push({ type: 'throw', value: err });
      throw err;
    }
  } as MonitoringSpy<T>;

  fn._isMockFunction = true;
  fn.getMockName = () => name;
  fn.mock = state;
  fn.mockClear = () => {
    state.calls = [];
    state.contexts = [];
    state.instances = [];
    state.invocationCallOrder = [];
    state.results = [];
    state.settledResults = [];
  };

  return fn;
}

/** Creates stateful in-memory monitoring dependencies & spies for fast deterministic testing. */
export function createTestMonitoringDeps(overrides: TestMonitoringOverrides = {}) {
  const spyFactory = {
    fn: <T extends (...args: never[]) => unknown>(impl: T) =>
      createMonitoringSpy('monitoringSpy', impl),
  };
  const state = {
    dateKey: overrides.dateKey,
    reportAlreadySent: overrides.reportAlreadySent ?? false,
    resolvedReportMin: overrides.resolvedReportMin ?? 1260,
    dayEndsAt: overrides.dayEndsAt ?? null,
    isExcused: overrides.isExcused ?? false,
    isStopwatchRunning: overrides.isStopwatchRunning ?? false,
    activeSessionStartedAt: overrides.activeSessionStartedAt ?? null,
    activeSessionLastActivityAt:
      overrides.activeSessionLastActivityAt !== undefined
        ? overrides.activeSessionLastActivityAt
        : overrides.isStopwatchRunning
          ? overrides.lastActivityAt ?? null
          : null,
    strictWindow: overrides.strictWindow ?? null,
    lastActivityAt: overrides.lastActivityAt ?? null,
    pingSentAt: overrides.pingSentAt ?? null,
    pingBlockCode: overrides.pingBlockCode ?? null,
    awaitingExcuseReason: overrides.awaitingExcuseReason ?? false,
    excusePromptSentAt: overrides.excusePromptSentAt ?? null,
    awaitingMuhasabaJournal: overrides.awaitingMuhasabaJournal ?? false,
    muhasabaPromptSentAt: overrides.muhasabaPromptSentAt ?? null,
    legacyFriendAlertsEnabled: overrides.legacyFriendAlertsEnabled ?? true,
    cooldownUntil: overrides.cooldownUntil ?? null,
    breakUntil: overrides.breakUntil ?? null,
    lastRunawayPingAt: overrides.lastRunawayPingAt ?? null,
    userTelegramChatId:
      overrides.userChatId !== undefined ? overrides.userChatId : 'user-chat-1',
    friendTelegramChatId:
      overrides.friendChatId !== undefined ? overrides.friendChatId : 'friend-chat-1',
    ownerTelegramUserId: overrides.ownerTelegramUserId ?? null,
    friendTelegramUserId: overrides.friendTelegramUserId ?? null,
    friendConsentStatus: overrides.friendConsentStatus ?? 'none',
    pairTokenUser: overrides.pairTokenUser ?? null,
    pairTokenFriend: overrides.pairTokenFriend ?? null,
  };

  let msgSeq = 100;

  const spies = {
    sendUser: spyFactory.fn<MonitoringDeps['sendUser']>(async () => ++msgSeq),
    sendDirectMessage: spyFactory.fn<MonitoringDeps['sendDirectMessage']>(async () => ++msgSeq),
    sendPush: spyFactory.fn<MonitoringDeps['sendPush']>(async () => {}),
    sendFriend: spyFactory.fn<MonitoringDeps['sendFriend']>(async () => ++msgSeq),
    clearPendingPing: spyFactory.fn<MonitoringDeps['clearPendingPing']>(async () => {
      state.pingSentAt = null;
      state.pingBlockCode = null;
    }),
    clearExpiredExcusePrompt: spyFactory.fn<MonitoringDeps['clearExpiredExcusePrompt']>(
      async () => {
        state.awaitingExcuseReason = false;
        state.excusePromptSentAt = null;
      }
    ),
    markPingSent: spyFactory.fn<MonitoringDeps['markPingSent']>(
      async ({ pingSentAt, blockCode }) => {
        state.pingSentAt = pingSentAt;
        state.pingBlockCode = blockCode;
      }
    ),
    markRunawayPingSent: spyFactory.fn<MonitoringDeps['markRunawayPingSent']>(async (at) => {
      state.lastRunawayPingAt = at;
    }),
    insertNeglect: spyFactory.fn<MonitoringDeps['insertNeglect']>(async () => {}),
    setCooldownUntil: spyFactory.fn<MonitoringDeps['setCooldownUntil']>(async (until) => {
      state.cooldownUntil = until;
    }),
    closeOpenStopwatchAtReport: spyFactory.fn<MonitoringDeps['closeOpenStopwatchAtReport']>(
      async () => {
        const autoPaused = Boolean(overrides.autoPausedAtReport && state.isStopwatchRunning);
        state.isStopwatchRunning = false;
        return { autoPaused };
      }
    ),
    buildAndFormatNightlyReport: spyFactory.fn<MonitoringDeps['buildAndFormatNightlyReport']>(
      async ({ dateKey }) => ({
        payloadJson: { dateKey },
        text: overrides.reportText ?? `تقرير الميزان الليلي — ${dateKey}`,
      })
    ),
    reserveDailyReport: spyFactory.fn<MonitoringDeps['reserveDailyReport']>(async () => {
      if (state.reportAlreadySent) {
        return false;
      }
      state.reportAlreadySent = true;
      return true;
    }),
    saveReportTelegramMessageId: spyFactory.fn<MonitoringDeps['saveReportTelegramMessageId']>(
      async () => {}
    ),
    answerCallback: spyFactory.fn<MonitoringDeps['answerCallback']>(async () => {}),
    startStopwatchFromBot: spyFactory.fn<MonitoringDeps['startStopwatchFromBot']>(async () => {
      state.isStopwatchRunning = true;
      state.pingSentAt = null;
      state.pingBlockCode = null;
      state.awaitingExcuseReason = false;
      state.excusePromptSentAt = null;
      state.breakUntil = null;
    }),
    pauseStopwatchFromBot: spyFactory.fn<MonitoringDeps['pauseStopwatchFromBot']>(async (now) => {
      state.isStopwatchRunning = false;
      state.lastActivityAt = now;
    }),
    heartbeatStopwatchFromBot: spyFactory.fn<MonitoringDeps['heartbeatStopwatchFromBot']>(
      async (now) => {
        state.activeSessionLastActivityAt = now;
        state.lastRunawayPingAt = now;
      }
    ),
    setBreakUntil: spyFactory.fn<MonitoringDeps['setBreakUntil']>(async (until) => {
      state.breakUntil = until;
      state.pingSentAt = null;
      state.pingBlockCode = null;
      state.awaitingExcuseReason = false;
      state.excusePromptSentAt = null;
    }),
    createQuickLessonBlock: spyFactory.fn<MonitoringDeps['createQuickLessonBlock']>(async () => {
      state.pingSentAt = null;
      state.pingBlockCode = null;
      state.awaitingExcuseReason = false;
      state.excusePromptSentAt = null;
    }),
    startExcusePrompt: spyFactory.fn<MonitoringDeps['startExcusePrompt']>(async (now) => {
      state.awaitingExcuseReason = true;
      state.excusePromptSentAt = now;
    }),
    confirmExcuseFromBot: spyFactory.fn<MonitoringDeps['confirmExcuseFromBot']>(async () => {
      state.isExcused = true;
      state.awaitingExcuseReason = false;
      state.excusePromptSentAt = null;
      state.pingSentAt = null;
      state.pingBlockCode = null;
    }),
    bindTelegramChat: spyFactory.fn<MonitoringDeps['bindTelegramChat']>(
      async ({ role, chatId }) => {
        if (role === 'user') {
          state.userTelegramChatId = chatId;
          state.pairTokenUser = null;
        } else {
          state.friendTelegramChatId = chatId;
          state.pairTokenFriend = null;
        }
      }
    ),
  };

  const deps: MonitoringDeps = {
    async getContext(now: Date): Promise<MonitoringContext> {
      return {
        dateKey: state.dateKey ?? getCairoDateKey(now),
        nowMinutes: getCairoMinutes(now),
        reportAlreadySent: state.reportAlreadySent,
        resolvedReportMin: state.resolvedReportMin,
        dayEndsAt: state.dayEndsAt,
        isExcused: state.isExcused,
        isStopwatchRunning: state.isStopwatchRunning,
        activeSessionStartedAt: state.activeSessionStartedAt,
        activeSessionLastActivityAt: state.activeSessionLastActivityAt,
        strictWindow: state.strictWindow,
        lastActivityAt: state.lastActivityAt,
        pingSentAt: state.pingSentAt,
        pingBlockCode: state.pingBlockCode,
        awaitingExcuseReason: state.awaitingExcuseReason,
        excusePromptSentAt: state.excusePromptSentAt,
        awaitingMuhasabaJournal: state.awaitingMuhasabaJournal,
        muhasabaPromptSentAt: state.muhasabaPromptSentAt,
        legacyFriendAlertsEnabled: state.legacyFriendAlertsEnabled,
        cooldownUntil: state.cooldownUntil,
        breakUntil: state.breakUntil,
        lastRunawayPingAt: state.lastRunawayPingAt,
        userTelegramChatId: state.userTelegramChatId,
        friendTelegramChatId: state.friendTelegramChatId,
        ownerTelegramUserId: state.ownerTelegramUserId,
        friendTelegramUserId: state.friendTelegramUserId,
        friendConsentStatus: state.friendConsentStatus,
        pairTokenUser: state.pairTokenUser,
        pairTokenFriend: state.pairTokenFriend,
      };
    },
    ...spies,
  };

  return { deps, spies, state };
}
