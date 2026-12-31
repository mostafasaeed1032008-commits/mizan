import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  consequenceState,
  dailyMuhasabaReports,
  dailyReports,
  friendAlertEvents,
  getDb,
  monitoringState,
  muhasabaBranches,
  muhasabaBranchScores,
  muhasabaStandards,
  neglectLogs,
  prayerDays,
  studySessions,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  applyMaturedRuleChanges,
  ensureConsequenceState,
  recordUrgeEvent,
} from './muhasaba/consequences';
import { resolveMuhasabaDateKey } from './muhasaba/day-key';
import { saveMinimalCheckin, upsertMuhasabaDraft } from './muhasaba/engine';
import { computeDayEvaluationSummary, isMinimalDayWithinWeeklyCap } from './muhasaba/scoring';
import { createCalendarBlock, expandRecurringBlocksForDate } from './calendar-service';
import {
  applyShiftedDayToPrayerDay,
  getLogicalMinutes,
  parseStoredShiftedDay,
} from './day-window';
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

export interface MonitoringContext {
  dateKey: string;
  nowMinutes: number;
  reportAlreadySent: boolean;
  resolvedReportMin: number;
  /** When set, the logical day ends at this exact timestamp (shifted «ابدأ من الآن» day). */
  dayEndsAt: Date | null;
  isExcused: boolean;
  isStopwatchRunning: boolean;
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
}

export interface MonitoringDeps {
  getContext(now: Date): Promise<MonitoringContext>;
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
  startExcusePrompt(now: Date, dateKey?: string): Promise<void>;
  confirmExcuseFromBot(input: {
    dateKey: string;
    reason: string;
    now: Date;
  }): Promise<void>;
  bindTelegramChat(input: { role: 'user' | 'friend'; chatId: string }): Promise<void>;
  sendNightlyReportMedia?: (input: {
    dateKey: string;
    text: string;
    now: Date;
    autoPausedAtReport: boolean;
  }) => Promise<{
    primaryMessageId: number | null;
    sentToUser: boolean;
    sentToFriend: boolean;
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
  | 'idle_below_threshold';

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
}

export interface TestMonitoringOverrides {
  dateKey?: string;
  reportAlreadySent?: boolean;
  resolvedReportMin?: number;
  dayEndsAt?: Date | null;
  isExcused?: boolean;
  isStopwatchRunning?: boolean;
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
    if (deps.sendNightlyReportMedia) {
      const delivery = await deps.sendNightlyReportMedia({
        dateKey,
        text,
        now,
        autoPausedAtReport: autoPaused,
      });
      messageId = delivery.primaryMessageId;
    } else if (ctx.legacyFriendAlertsEnabled !== false) {
      messageId = await deps.sendFriend(text);
    } else {
      // Phase 2 default: nightly study report stays private to owner (no auto-send to friend).
      messageId = await deps.sendUser(text);
    }
    if (messageId !== null) {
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

    if (ctx.activeSessionLastActivityAt) {
      const runawayElapsedMs = now.getTime() - ctx.activeSessionLastActivityAt.getTime();
      const runawayCooldownOk =
        !ctx.lastRunawayPingAt ||
        now.getTime() - ctx.lastRunawayPingAt.getTime() >= RUNAWAY_COOLDOWN_MS;

      if (runawayElapsedMs >= RUNAWAY_THRESHOLD_MS && runawayCooldownOk) {
        const runawayText =
          '⏱️ الستوبوتش شغال بقاله 3 ساعات متواصلة — لسه بتذاكر ولا نسيته مفتوح؟';
        await deps.sendUser(runawayText, buildRunawayPingKeyboard());
        await deps.sendPush({
          title: 'تنبيه الميزان',
          body: runawayText,
          tag: 'mizan-runaway',
          url: '/',
        });
        await deps.markRunawayPingSent(now);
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

      await deps.setCooldownUntil(new Date(now.getTime() + ESCALATION_COOLDOWN_MS));
      await deps.clearPendingPing();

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
    await deps.markPingSent({
      pingSentAt: now,
      blockCode: effectiveWindow.blockCode,
      telegramMsgId,
    });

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
  const ctx = await deps.getContext(now);

  if (update.callback_query) {
    const query = update.callback_query;
    const fromId = String(query.from.id);
    const chatId = query.message ? String(query.message.chat.id) : fromId;
    const action = query.data ?? '';

    // 1. Route friend callbacks BEFORE owner check and ABOVE reportAlreadySent.
    // Anti-spoofing: require BOTH query.from.id AND message.chat.id === friendTelegramChatId.
    const friendCallbackMatch = /^(fr_ok|fr_nr|fr_sc|fr_ac):([A-Za-z0-9_-]{1,36})$/.exec(action);
    if (friendCallbackMatch) {
      if (
        !ctx.friendTelegramChatId ||
        chatId !== ctx.friendTelegramChatId ||
        fromId !== ctx.friendTelegramChatId
      ) {
        return;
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

    if (!ctx.userTelegramChatId || chatId !== ctx.userTelegramChatId) {
      return;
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

        await deps.startExcusePrompt(now, ctx.dateKey);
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
    const text = (msg.text ?? '').trim();
    if (!text) {
      return;
    }

    // Pairing command: `/start <token>` or bare `/start`
    const startMatch = /^\/start(?:@\S+)?(?:\s+(\S+))?/i.exec(text);
    if (startMatch) {
      const token = startMatch[1]?.trim() ?? '';
      if (!token) {
        const alreadyUser = Boolean(ctx.userTelegramChatId && chatId === ctx.userTelegramChatId);
        const alreadyFriend = Boolean(ctx.friendTelegramChatId && chatId === ctx.friendTelegramChatId);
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
        await deps.bindTelegramChat({ role: 'user', chatId });
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حسابك الشخصي بنجاح! أنا صاحبك في ميزان — هتلاقيني دايمًا معاك لتنبيهات المذاكرة، تقارير اليوم، والتشجيع.\n\nجرّب الأزرار تحت دلوقتي 👇',
          buildCompanionMenuKeyboard(resolveTelegramWebAppUrl())
        );
        return;
      }

      if (ctx.pairTokenFriend && constantTimeCompare(token, ctx.pairTokenFriend)) {
        // Hard-reject self-pairing: user and friend must NEVER share the same chat_id.
        if (ctx.userTelegramChatId && chatId === ctx.userTelegramChatId) {
          await deps.sendDirectMessage(
            chatId,
            '❌ لا يمكن ربط نفس حساب تيليجرام كحساب المستخدم وحساب الصديق معًا.'
          );
          return;
        }
        await deps.bindTelegramChat({ role: 'friend', chatId });
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حساب الصديق المتابع بنجاح!\nصفر تفاصيل خاصة أو ذنوب أو درجات ستصلك أبدًا — فقط تنبيه محايد عند انشغال يومين متتاليين بدون عذر.\n\nيمكنك الاعتذار عن الدور في أي وقت بإرسال: /stop_partner'
        );
        return;
      }

      return;
    }

    const isPairedUser = Boolean(ctx.userTelegramChatId && chatId === ctx.userTelegramChatId);
    const isPairedFriend = Boolean(ctx.friendTelegramChatId && chatId === ctx.friendTelegramChatId);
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

  await db
    .update(studySessions)
    .set({ endedAt: closeAt })
    .where(and(eq(studySessions.id, openRow.id), isNull(studySessions.endedAt)));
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
        pairTokenUser: settings.pairTokenUser,
        pairTokenFriend: settings.pairTokenFriend,
      };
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
      await db.insert(neglectLogs).values({
        date: input.dateKey,
        blockCode: input.blockCode,
        detectedAt: input.detectedAt,
        minutesMissed: input.minutesMissed,
        reason: input.reason,
        friendAlerted: input.friendAlerted,
      });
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
      await db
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
        );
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

    async bindTelegramChat({ role, chatId }) {
      if (role === 'user') {
        cachedUserChatId = chatId;
        await db
          .update(appSettings)
          .set({ userTelegramChatId: chatId, pairTokenUser: null })
          .where(eq(appSettings.id, 1));
      } else {
        cachedFriendChatId = chatId;
        await db
          .update(appSettings)
          .set({ friendTelegramChatId: chatId, pairTokenFriend: null })
          .where(eq(appSettings.id, 1));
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
        .returning({ id: friendAlertEvents.id })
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

      // fr_nr: neutral acknowledgment without revealing private metrics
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
        .set({ friendTelegramChatId: null, pairTokenFriend: null })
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

      const friendChatId = await resolveFriendChatId();
      if (!friendChatId) return;

      const { dateKey: currentMuhasabaKey } = await resolveMuhasabaDateKey(now, { db });
      const lookbackDays = Math.max(state.deadManThresholdDays + 2, 7);
      const closedDates: string[] = [];
      for (let i = 1; i <= lookbackDays; i += 1) {
        closedDates.push(addDaysToDateKey(currentMuhasabaKey, -i));
      }
      const monthPrefix = closedDates[0].slice(0, 7);
      const weekCutoff = addDaysToDateKey(currentMuhasabaKey, -7);

      const [reports, scores, pDays, standards, branches, existingAlerts] = await Promise.all([
        db.select().from(dailyMuhasabaReports),
        db.select().from(muhasabaBranchScores),
        db.select().from(prayerDays),
        db.select().from(muhasabaStandards),
        db.select().from(muhasabaBranches),
        db.select().from(friendAlertEvents),
      ]);

      // Hydrate branchId -> standardSlug accurately (never hardcode 'worship')
      const standardSlugById = new Map(standards.map((s) => [s.id, s.slug]));
      const standardSlugByBranchId = new Map<string, string>();
      for (const b of branches) {
        const slug = standardSlugById.get(b.standardId);
        if (slug) standardSlugByBranchId.set(b.id, slug);
      }

      const activeStandardsCount = Math.max(1, standards.filter((s) => !s.isArchived).length);
      const reportByDate = new Map(reports.map((r) => [r.date, r]));
      const prayerDayByDate = new Map(pDays.map((p) => [p.date, p]));
      const scoresByReport = new Map<
        string,
        Array<{ standardSlug: string; state: 'scored' | 'unmentioned' | 'not_applicable'; score: number | null }>
      >();
      for (const sc of scores) {
        const standardSlug = standardSlugByBranchId.get(sc.branchId);
        if (!standardSlug) continue;
        const list = scoresByReport.get(sc.reportId) ?? [];
        list.push({ standardSlug, state: sc.state, score: sc.score });
        scoresByReport.set(sc.reportId, list);
      }

      const usedExcusedThisMonth = pDays.filter(
        (p) => p.isExcused && p.date.startsWith(monthPrefix) && p.date < currentMuhasabaKey
      ).length;
      const usedMinimalThisWeek = reports.filter(
        (r) => r.status === 'minimal' && r.date >= weekCutoff && r.date < currentMuhasabaKey
      ).length;

      let consecutiveMissedDays = 0;
      for (let idx = 0; idx < closedDates.length; idx += 1) {
        const dk = closedDates[idx];
        const pd = prayerDayByDate.get(dk);
        const rep = reportByDate.get(dk);
        let safe = false;

        if (pd?.isExcused) {
          safe = usedExcusedThisMonth <= state.excuseDeadManMonthlyCap;
        } else if (rep?.status === 'evaluated') {
          const summary = computeDayEvaluationSummary({
            branchScores: scoresByReport.get(rep.id) ?? [],
            activeStandardsCount,
            passThresholdPct: state.passThresholdPct,
            minStandardsCovered: state.minStandardsCovered,
          });
          safe = summary.isPassing;
        } else if (rep?.status === 'minimal') {
          safe = isMinimalDayWithinWeeklyCap(
            Math.max(0, usedMinimalThisWeek - 1),
            state.minDayCapPerWeek
          );
        }

        if (!safe && consecutiveMissedDays === idx) {
          consecutiveMissedDays += 1;
        } else {
          break;
        }
      }

      if (consecutiveMissedDays < state.deadManThresholdDays) return;

      const latestClosed = closedDates[0];
      const streakStart = closedDates[consecutiveMissedDays - 1];
      const alertType =
        consecutiveMissedDays >= state.deadManThresholdDays + 1
          ? 'level2_followup'
          : 'level1_missed';
      const streakRangeKey = `${streakStart}..${latestClosed}`;

      // Cap Level 1 & Level 2 to at most 1 alert per streak.
      const alreadySentForLevel = existingAlerts.some(
        (a) => a.alertType === alertType && a.dateRangeKey.startsWith(streakStart)
      );
      if (alreadySentForLevel || state.deadManLastAlertDate === latestClosed) return;

      const alertId = `dm_${Date.now().toString(36).slice(-8)}`;
      const msgText =
        alertType === 'level1_missed'
          ? [
              '📌 ميزان — متابعة محايدة',
              `مصطفى مشغول عن متابعة ميزان بقاله ${consecutiveMissedDays} يوم متتالي (بدون عذر مسجّل).`,
              'لو مناسب معاك، مكالمة صوت 3 دقايق تسأله بس:',
              '1) إيه أكتر حاجة شاغلاك اليومين دول؟',
              '2) إيه خطوة صغيرة واحدة هتعملها خلال 24 ساعة؟',
            ].join('\n')
          : [
              '📌 ميزان — تذكير واحد أخير',
              `مستمر انشغال مصطفى عن المتابعة (${consecutiveMissedDays} يوم متتالي).`,
              'لو متاح، اطمّن عليه بمكالمة صوت قصيرة — وبعد كده البوت هيسكت تمامًا لنفس الفترة.',
            ].join('\n');

      const sent = await sendTelegramMessage(friendChatId, msgText, {
        replyMarkup: buildFriendAlertKeyboard(alertId),
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });

      if (!sent.ok && (sent.httpStatus === 403 || sent.errorCode === 403)) {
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
        return;
      }

      if (sent.ok) {
        await db
          .insert(friendAlertEvents)
          .values({
            shortId: alertId,
            alertType,
            dateRangeKey: streakRangeKey,
            telegramMessageId: sent.messageId,
            status: 'sent',
            createdAt: now,
          })
          .onConflictDoNothing();
        await db
          .update(consequenceState)
          .set({ deadManLastAlertDate: latestClosed, updatedAt: now })
          .where(eq(consequenceState.id, 1));
      }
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
}): Promise<{ messageId: number | null; photoSent: boolean }> {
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
        return { messageId: photoRes.messageId, photoSent: true };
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
        };
      }
    }
  }

  const fallback = await sendTelegramMessage(input.chatId, input.text, {
    token: input.botToken,
    fetchImpl: input.fetchImpl,
  });
  return { messageId: fallback.messageId, photoSent: false };
}

export interface DeliverTelegramReportOptions {
  dateKey: string;
  target?: 'both' | 'user' | 'friend';
  pngBuffer?: Buffer | null;
  autoPausedAtReport?: boolean;
  captionPrefix?: string;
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
  photoSent: boolean;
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

  const fullText = options.captionPrefix
    ? `${options.captionPrefix}\n\n${preview.previewText}`
    : preview.previewText;

  let userMessageId: number | null = null;
  let friendMessageId: number | null = null;
  let sentToUser = false;
  let sentToFriend = false;
  let photoSent = false;

  if ((target === 'both' || target === 'friend') && friendChatId) {
    const res = await sendReportPhotoOrTextToChat({
      chatId: friendChatId,
      preview,
      text: fullText,
      pngBuffer,
      botToken: options.botToken,
      fetchImpl: options.fetchImpl,
    });
    friendMessageId = res.messageId;
    sentToFriend = res.messageId !== null;
    if (res.photoSent) photoSent = true;
  }

  if ((target === 'both' || target === 'user') && userChatId) {
    const res = await sendReportPhotoOrTextToChat({
      chatId: userChatId,
      preview,
      text: fullText,
      pngBuffer,
      botToken: options.botToken,
      fetchImpl: options.fetchImpl,
    });
    userMessageId = res.messageId;
    sentToUser = res.messageId !== null;
    if (res.photoSent) photoSent = true;
  }

  return {
    dateKey: preview.dateKey,
    userPaired: Boolean(userChatId),
    friendPaired: Boolean(friendChatId),
    sentToUser,
    sentToFriend,
    userMessageId,
    friendMessageId,
    photoSent,
    preview,
  };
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
  if (primaryMsgId !== null) {
    await db
      .update(dailyReports)
      .set({ telegramMessageId: primaryMsgId })
      .where(eq(dailyReports.date, yesterdayKey));
  }

  return { caughtUp: true, dateKey: yesterdayKey };
}

/**
 * Lightweight overdue-report check called automatically by authenticated UI sessions
 * so missed-day catch-up or overdue nightly reports run even if external cron didn't fire.
 */
export async function autoCheckOverdueReportDelivery(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<{ caughtUpYesterday: boolean; sentToday: boolean }> {
  const db = options.db ?? getDb();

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

  const catchUpRes = await catchUpMissedPreviousDayReport(now, { ...options, db });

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
}

/** Runs a full production monitoring cron tick using Neon Postgres, Telegram, and Web Push. */
export async function runProductionMonitorTick(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<MonitorTickOutcome> {
  try {
    await catchUpMissedPreviousDayReport(now, options);
  } catch (error) {
    console.error('Previous-day report catch-up failed:', error);
  }
  const deps = createProductionMonitoringDeps({ ...options, now });
  // Phase 2: Dead-Man runs idempotently inside the existing 2 daily crons even on zero-activity days.
  if (deps.checkDeadManSwitch) {
    try {
      await deps.checkDeadManSwitch(now);
    } catch (error) {
      console.error('Dead-Man switch check failed:', error);
    }
  }
  return evaluateMonitoringTick(now, deps);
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
        pairTokenUser: state.pairTokenUser,
        pairTokenFriend: state.pairTokenFriend,
      };
    },
    ...spies,
  };

  return { deps, spies, state };
}
