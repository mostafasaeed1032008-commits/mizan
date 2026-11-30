import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  dailyReports,
  getDb,
  monitoringState,
  neglectLogs,
  studySessions,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { createCalendarBlock, expandRecurringBlocksForDate } from './calendar-service';
import { ExcuseLockedError, setDayExcuse } from './habits-service';
import { ensurePrayerDay } from './prayer-day-service';
import { sendWebPushToAll, type PushPayload } from './push';
import {
  assembleNightlyReportData,
  formatBlockCodeLabel,
  resolveNightlyReportMinutes,
} from './report-builder';
import { computeActiveStrictWindows, type StrictWindow } from './schedule';
import {
  DayLockedError,
  heartbeatStopwatch,
  lockAndCloseAtReportTime,
  pauseStopwatch,
  startStopwatch,
} from './stopwatch-service';
import {
  answerTelegramCallbackQuery,
  buildRunawayPingKeyboard,
  buildStrictPingKeyboard,
  sendTelegramMessage,
  type TelegramInlineKeyboardMarkup,
  type TelegramUpdate,
} from './telegram';
import {
  cairoDateTimeToUtc,
  formatMinutesToHHMM,
  getCairoDateKey,
  getCairoMinutes,
} from './time';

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
  isExcused: boolean;
  isStopwatchRunning: boolean;
  activeSessionLastActivityAt: Date | null;
  strictWindow: StrictWindow | null;
  lastActivityAt: Date | null;
  pingSentAt: Date | null;
  pingBlockCode: BlockCode | null;
  awaitingExcuseReason: boolean;
  excusePromptSentAt: Date | null;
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
  closeOpenStopwatchAtReport(now: Date): Promise<{ autoPaused: boolean }>;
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
  startStopwatchFromBot(now: Date): Promise<void>;
  pauseStopwatchFromBot(now: Date): Promise<void>;
  heartbeatStopwatchFromBot(now: Date): Promise<void>;
  setBreakUntil(until: Date): Promise<void>;
  createQuickLessonBlock(input: {
    dateKey: string;
    startMin: number;
    endMin: number;
  }): Promise<void>;
  startExcusePrompt(now: Date): Promise<void>;
  confirmExcuseFromBot(input: {
    dateKey: string;
    reason: string;
    now: Date;
  }): Promise<void>;
  bindTelegramChat(input: { role: 'user' | 'friend'; chatId: string }): Promise<void>;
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
  isExcused?: boolean;
  isStopwatchRunning?: boolean;
  activeSessionLastActivityAt?: Date | null;
  strictWindow?: StrictWindow | null;
  lastActivityAt?: Date | null;
  pingSentAt?: Date | null;
  pingBlockCode?: BlockCode | null;
  awaitingExcuseReason?: boolean;
  excusePromptSentAt?: Date | null;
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

  // 1b. Nightly report trigger due
  if (nowMinutes >= ctx.resolvedReportMin) {
    const { autoPaused } = await deps.closeOpenStopwatchAtReport(now);
    const { payloadJson, text } = await deps.buildAndFormatNightlyReport({
      dateKey,
      now,
      autoPausedAtReport: autoPaused,
    });

    const reserved = await deps.reserveDailyReport({ dateKey, now, payloadJson });
    if (!reserved) {
      return { action: 'day_already_reported', dateKey };
    }

    const messageId = await deps.sendFriend(text);
    if (messageId !== null) {
      await deps.saveReportTelegramMessageId({ dateKey, messageId });
    }

    if (autoPaused) {
      await deps.sendUser(
        '⏸ تم إيقاف العداد تلقائياً عند موعد التقرير الليلي وإرسال التقرير لصديقك.'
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
      const friendAlerted = escalatedBlockCode === 'block_1';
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
    const chatId = query.message ? String(query.message.chat.id) : String(query.from.id);

    if (!ctx.userTelegramChatId || chatId !== ctx.userTelegramChatId) {
      return;
    }

    if (ctx.reportAlreadySent) {
      await deps.answerCallback(query.id, '🔒 تم إرسال التقرير الليلي وإغلاق اليوم.');
      return;
    }

    const action = query.data ?? '';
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

        await deps.startExcusePrompt(now);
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

    // Pairing command: `/start <token>`
    const startMatch = /^\/start(?:@\S+)?(?:\s+(\S+))?/i.exec(text);
    if (startMatch) {
      const token = startMatch[1]?.trim() ?? '';
      if (!token) {
        return;
      }

      if (ctx.pairTokenUser && constantTimeCompare(token, ctx.pairTokenUser)) {
        await deps.bindTelegramChat({ role: 'user', chatId });
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حسابك الشخصي بنجاح! ستصلك تنبيهات المذاكرة والتقارير التلقائية هنا.'
        );
        return;
      }

      if (ctx.pairTokenFriend && constantTimeCompare(token, ctx.pairTokenFriend)) {
        await deps.bindTelegramChat({ role: 'friend', chatId });
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حساب الصديق المتابع بنجاح! ستصلك تنبيهات الميزان والتقرير الليلي اليومي هنا.'
        );
        return;
      }

      return;
    }

    // All other text messages are accepted strictly from the paired user chat ID
    if (!ctx.userTelegramChatId || chatId !== ctx.userTelegramChatId) {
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
          await deps.sendUser('🔒 تم إرسال التقرير الليلي بالفعل وإغلاق اليوم.');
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
  now: Date
): Promise<void> {
  const [reportRow] = await db
    .select({ sentAt: dailyReports.sentAt })
    .from(dailyReports)
    .where(eq(dailyReports.date, openRow.date))
    .limit(1);

  const endOfDayMs = cairoDateTimeToUtc(openRow.date, 1439).getTime() + 59_000;
  let closeMs = Math.min(endOfDayMs, now.getTime());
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
      const dateKey = getCairoDateKey(now);
      currentDateKey = dateKey;
      const nowMinutes = getCairoMinutes(now);

      await ensureSeeded(db);

      const prayerDay = await ensurePrayerDay(dateKey, {
        db,
        fetchImpl: options.fetchImpl,
      });

      await db
        .insert(monitoringState)
        .values({ date: dateKey })
        .onConflictDoNothing({ target: monitoringState.date });

      const [
        settingsRows,
        stateRows,
        reportRows,
        openRows,
        daySessions,
        rawBlocks,
      ] = await Promise.all([
        db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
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

      const settings = settingsRows[0];
      if (!settings) {
        throw new Error('Failed to load app_settings singleton row');
      }
      const state = stateRows[0];

      cachedUserChatId = settings.userTelegramChatId;
      cachedFriendChatId = settings.friendTelegramChatId;

      let openSession: typeof studySessions.$inferSelect | null = openRows[0] ?? null;
      if (openSession && openSession.date < dateKey) {
        await closeOrphanPreviousSession(db, openSession, now);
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

      const resolvedReportMin = resolveNightlyReportMinutes(
        settings.reportMode,
        settings.reportFixedTime,
        prayerDay.sleepMin
      );

      return {
        dateKey,
        nowMinutes,
        reportAlreadySent: reportRows.length > 0,
        resolvedReportMin,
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

    async closeOpenStopwatchAtReport(now) {
      const result = await lockAndCloseAtReportTime(currentDateKey, now, {
        db,
        fetchImpl: options.fetchImpl,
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
        .where(eq(monitoringState.date, getCairoDateKey(now)));
    },

    async pauseStopwatchFromBot(now) {
      await pauseStopwatch(now, { db, fetchImpl: options.fetchImpl });
    },

    async heartbeatStopwatchFromBot(now) {
      await heartbeatStopwatch(now, { db, fetchImpl: options.fetchImpl });
      await db
        .update(monitoringState)
        .set({ lastRunawayPingAt: now })
        .where(eq(monitoringState.date, getCairoDateKey(now)));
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

    async startExcusePrompt(now) {
      const expireBefore = new Date(now.getTime() - EXCUSE_PROMPT_TIMEOUT_MS);
      await db
        .update(monitoringState)
        .set({
          awaitingExcuseReason: true,
          excusePromptSentAt: now,
        })
        .where(
          and(
            eq(monitoringState.date, getCairoDateKey(now)),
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
  };
}

/** Runs a full production monitoring cron tick using Neon Postgres, Telegram, and Web Push. */
export async function runProductionMonitorTick(
  now: Date = new Date(),
  options: ProductionMonitoringOptions = {}
): Promise<MonitorTickOutcome> {
  const deps = createProductionMonitoringDeps({ ...options, now });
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
        isExcused: state.isExcused,
        isStopwatchRunning: state.isStopwatchRunning,
        activeSessionLastActivityAt: state.activeSessionLastActivityAt,
        strictWindow: state.strictWindow,
        lastActivityAt: state.lastActivityAt,
        pingSentAt: state.pingSentAt,
        pingBlockCode: state.pingBlockCode,
        awaitingExcuseReason: state.awaitingExcuseReason,
        excusePromptSentAt: state.excusePromptSentAt,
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
