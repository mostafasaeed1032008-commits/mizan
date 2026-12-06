import { createHash, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';
import {
  appSettings,
  calendarBlocks,
  dailyActivities,
  dailyReports,
  getDb,
  monitoringState,
  neglectLogs,
  prayerDays,
  studySessions,
  subjects,
  type ActivityKind,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  MealLimitError,
  closeExpiredActivities,
  getDailyActivitiesSnapshot,
  startDailyActivity,
  stopCurrentActivity,
} from './activity-service';
import { createCalendarBlock, expandRecurringBlocksForDate } from './calendar-service';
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
  buildRunawayPingKeyboard,
  buildStrictPingKeyboard,
  buildSubjectPickerKeyboard,
  sendTelegramMessage,
  sendTelegramPhoto,
  type TelegramInlineKeyboardMarkup,
  type TelegramUpdate,
} from './telegram';
import {
  addDaysToDateKey,
  cairoDateTimeToUtc,
  formatMinutesToHHMM,
  getCairoDateKey,
  getCairoMinutes,
} from './time';
import type { NightlyReportPreviewPayload } from './ui-types';

const ESCALATION_THRESHOLD_MS = 15 * 60_000;
const EXCUSE_PROMPT_TIMEOUT_MS = 10 * 60_000;
const ESCALATION_COOLDOWN_MS = 30 * 60_000;
const BREAK_DURATION_MS = 15 * 60_000;
const RUNAWAY_THRESHOLD_MS = 180 * 60_000;
const RUNAWAY_COOLDOWN_MS = 60 * 60_000;

export interface ActiveMonitoringActivity {
  id: string;
  kind: ActivityKind;
  title: string;
  plannedEndAt: Date;
}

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
  idlePingThresholdMin?: number;
  friendAlertAllBlocks?: boolean;
  activeActivity?: ActiveMonitoringActivity | null;
  mealsUsedToday?: number;
  maxDailyMeals?: number;
  lastSubjectId?: string | null;
  lastSubjectName?: string | null;
  availableSubjects?: Array<{ id: string; name: string }>;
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
  startStopwatchFromBot(now: Date, subjectId?: string | null): Promise<string | null>;
  pauseStopwatchFromBot(now: Date): Promise<void>;
  heartbeatStopwatchFromBot(now: Date): Promise<void>;
  setBreakUntil(until: Date): Promise<void>;
  startActivityFromBot?: (input: {
    kind: ActivityKind;
    title?: string;
    durationMin?: number;
    now: Date;
  }) => Promise<{ title: string; mealsUsedToday: number; maxDailyMeals: number }>;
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
}

export type MonitorTickAction =
  | 'day_already_reported'
  | 'nightly_report_sent'
  | 'excused_day'
  | 'stopwatch_running'
  | 'activity_active'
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
  activityTitle?: string;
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
  idlePingThresholdMin?: number;
  friendAlertAllBlocks?: boolean;
  activeActivity?: ActiveMonitoringActivity | null;
  mealsUsedToday?: number;
  maxDailyMeals?: number;
  lastSubjectId?: string | null;
  lastSubjectName?: string | null;
  availableSubjects?: Array<{ id: string; name: string }>;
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
  lastSubjectName?: string | null;
}): string {
  const lines = [
    `🚨 تنبيه فوري من الميزان (${formatBlockCodeLabel(params.blockCode)})`,
    `الوقت: ${params.timeLabel}`,
    `مرّ ${params.minutesMissed} دقيقة بدون مذاكرة أو تسجيل نشاط محدد (وجبة / صلاة / مهمة جانبية).`,
  ];
  if (params.lastSubjectName) {
    lines.push(`آخر مادة محددة: ${params.lastSubjectName}`);
  }
  return lines.join('\n');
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

    let messageId: number | null = null;
    if (deps.sendNightlyReportMedia) {
      const delivery = await deps.sendNightlyReportMedia({
        dateKey,
        text,
        now,
        autoPausedAtReport: autoPaused,
      });
      messageId = delivery.primaryMessageId;
    } else {
      messageId = await deps.sendFriend(text);
    }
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

  // 4b. Active tracked activity (meal / prayer / family side_task / break): suppress idle alerts
  if (ctx.activeActivity && now.getTime() < ctx.activeActivity.plannedEndAt.getTime()) {
    if (ctx.pingSentAt !== null) {
      await deps.clearPendingPing();
    }
    if (ctx.awaitingExcuseReason) {
      await deps.clearExpiredExcusePrompt();
    }
    return {
      action: 'activity_active',
      dateKey,
      activityTitle: ctx.activeActivity.title,
    };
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
      const friendAlerted = Boolean(ctx.friendAlertAllBlocks) || escalatedBlockCode === 'block_1';
      const minutesMissed = Math.max(15, Math.floor(elapsedPingMs / 60_000));
      await deps.insertNeglect({
        dateKey,
        blockCode: escalatedBlockCode,
        detectedAt: now,
        minutesMissed,
        reason: 'تجاهل متابعة بدون مذاكرة أو نشاط محدد',
        friendAlerted,
      });

      if (friendAlerted) {
        await deps.sendFriend(
          buildFriendNeglectAlertText({
            timeLabel: formatMinutesToHHMM(nowMinutes),
            blockCode: escalatedBlockCode,
            minutesMissed,
            lastSubjectName: ctx.lastSubjectName,
          })
        );
        if (ctx.friendAlertAllBlocks) {
          const mealsRemaining = Math.max(0, (ctx.maxDailyMeals ?? 3) - (ctx.mealsUsedToday ?? 0));
          await deps.sendUser(
            `🚨 تم إرسال تنبيه متابعة لصديقك بسبب مرور ${minutesMissed} دقيقة بدون مذاكرة أو نشاط محدد. حدّد حالتك الآن:`,
            buildStrictPingKeyboard({
              mealsRemaining,
              maxDailyMeals: ctx.maxDailyMeals ?? 3,
              lastSubjectName: ctx.lastSubjectName,
            })
          );
        }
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
  const idleThresholdMs =
    (ctx.idlePingThresholdMin && ctx.idlePingThresholdMin > 0
      ? ctx.idlePingThresholdMin
      : 10) * 60_000;

  if (elapsedIdleMs >= idleThresholdMs && idleThresholdMs > 0) {
    const mealsUsed = ctx.mealsUsedToday ?? 0;
    const maxMeals = ctx.maxDailyMeals ?? 3;
    const mealsRemaining = Math.max(0, maxMeals - mealsUsed);
    const subjectNote = ctx.lastSubjectName
      ? `\nآخر مادة محددة: ${ctx.lastSubjectName}`
      : '';
    const pingText = [
      `⏰ متابعة الميزان (${formatBlockCodeLabel(effectiveWindow.blockCode)})`,
      `مرّ ${idleMinutes} دقيقة بدون تشغيل المذاكرة أو تسجيل نشاط محدد (وجبة / صلاة / مهمة جانبية).${subjectNote}`,
      'بتعمل إيه دلوقتي؟',
    ].join('\n');

    const telegramMsgId = await deps.sendUser(
      pingText,
      buildStrictPingKeyboard({
        mealsRemaining,
        maxDailyMeals: maxMeals,
        lastSubjectName: ctx.lastSubjectName,
      })
    );
    await deps.sendPush({
      title: 'تنبيه الميزان',
      body: `مرّ ${idleMinutes} دقيقة بدون مذاكرة أو نشاط محدد (${formatBlockCodeLabel(effectiveWindow.blockCode)})`,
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
    if (action.startsWith('subj:')) {
      const subjectId = action.slice('subj:'.length).trim() || null;
      try {
        const subjectName = await deps.startStopwatchFromBot(now, subjectId);
        await deps.answerCallback(query.id, '▶ تم تشغيل العداد!');
        await deps.sendUser(
          subjectName
            ? `▶ تمام! بدأت المذاكرة الآن في مادة: ${subjectName}. بالتوفيق!`
            : '▶ تمام! تم تشغيل عداد المذاكرة الآن. بالتوفيق!'
        );
      } catch (error) {
        if (error instanceof DayLockedError) {
          await deps.answerCallback(query.id, '🔒 اليوم مغلق بعد التقرير.');
        } else {
          throw error;
        }
      }
      return;
    }

    switch (action) {
      case 'start_study': {
        try {
          const subjectName = await deps.startStopwatchFromBot(now, ctx.lastSubjectId ?? null);
          await deps.answerCallback(query.id, '▶ تم تشغيل العداد!');
          await deps.sendUser(
            subjectName
              ? `▶ تمام! تم تشغيل عداد المذاكرة (${subjectName}). بالتوفيق!`
              : '▶ تمام! تم تشغيل عداد المذاكرة الآن. بالتوفيق!'
          );
        } catch (error) {
          if (error instanceof DayLockedError) {
            await deps.answerCallback(query.id, '🔒 اليوم مغلق بعد التقرير.');
          } else {
            throw error;
          }
        }
        return;
      }
      case 'pick_subject': {
        await deps.answerCallback(query.id, 'اختر المادة');
        await deps.sendUser(
          '📘 اختر المادة اللي هتبدأ تذاكرها دلوقتي:',
          buildSubjectPickerKeyboard(ctx.availableSubjects ?? [])
        );
        return;
      }
      case 'start_meal': {
        if (deps.startActivityFromBot) {
          try {
            const res = await deps.startActivityFromBot({
              kind: 'meal',
              durationMin: 25,
              now,
            });
            await deps.answerCallback(query.id, `🍽️ ${res.title}`);
            await deps.sendUser(
              `🍽️ صحة وهنا! تم تسجيل «${res.title}» (${res.mealsUsedToday}/${res.maxDailyMeals}) لمدة 25 دقيقة. هتتوقف التنبيهات خلالها وترجع تلقائياً بعدها.`
            );
          } catch (error) {
            if (error instanceof MealLimitError) {
              await deps.answerCallback(query.id, '⚠️ استهلكت الـ 3 وجبات اليوم');
              await deps.sendUser(
                '⚠️ تم استهلاك الـ 3 وجبات المحددة لليوم بالفعل. ارجع للمذاكرة أو سجّل مهمة جانبية لو في ظرف.'
              );
            } else {
              throw error;
            }
          }
        } else {
          const breakUntil = new Date(now.getTime() + 25 * 60_000);
          await deps.setBreakUntil(breakUntil);
          await deps.answerCallback(query.id, '🍽️ تم تسجيل وجبة');
        }
        return;
      }
      case 'start_side_30': {
        if (deps.startActivityFromBot) {
          const res = await deps.startActivityFromBot({
            kind: 'side_task',
            title: 'مساعدة الأهل / مهمة جانبية',
            durationMin: 30,
            now,
          });
          await deps.answerCallback(query.id, '🤝 تم تسجيل المهمة');
          await deps.sendUser(
            `🤝 ربنا يباركلك! تم تسجيل «${res.title}» لمدة 30 دقيقة وإيقاف تنبيهات الغفلة خلالها.`
          );
        } else {
          await deps.setBreakUntil(new Date(now.getTime() + 30 * 60_000));
          await deps.answerCallback(query.id, '🤝 مساعدة الأهل 30د');
        }
        return;
      }
      case 'start_prayer_15': {
        if (deps.startActivityFromBot) {
          await deps.startActivityFromBot({
            kind: 'prayer',
            title: 'وقت صلاة',
            durationMin: 15,
            now,
          });
        } else {
          await deps.setBreakUntil(new Date(now.getTime() + 15 * 60_000));
        }
        await deps.answerCallback(query.id, '🕌 تقبل الله');
        await deps.sendUser('🕌 تقبل الله! تم تسجيل وقت صلاة (15 دقيقة).');
        return;
      }
      case 'break_15': {
        const breakUntil = new Date(now.getTime() + BREAK_DURATION_MS);
        if (deps.startActivityFromBot) {
          await deps.startActivityFromBot({
            kind: 'break',
            title: 'استراحة قصيرة',
            durationMin: 15,
            now,
          });
        }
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
            '👋 أهلاً بك في بوت ميزان! الحساب مربوط ويعمل بنجاح.\n\nالأوامر المتاحة:\n• /study أو /subject — بدء المذاكرة أو اختيار المادة\n• /meal — تسجيل وجبة (بحد أقصى 3 يومياً)\n• /family — تسجيل مساعدة الأهل / مهمة جانبية\n• /prayer — تسجيل وقت صلاة\n• /status — ملخص ساعات اليوم وأين ذهب يومي\n• /today أو /yesterday — اسكرين وتقرير اليوم/الأمس'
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
          '✅ تم ربط حسابك الشخصي بنجاح! ستصلك تنبيهات المذاكرة واسكرينات التقارير التلقائية هنا.\n\nجرب: /status أو /subject أو /meal أو /family'
        );
        return;
      }

      if (ctx.pairTokenFriend && constantTimeCompare(token, ctx.pairTokenFriend)) {
        await deps.bindTelegramChat({ role: 'friend', chatId });
        await deps.sendDirectMessage(
          chatId,
          '✅ تم ربط حساب الصديق المتابع بنجاح! ستصلك تنبيهات الميزان واسكرين التقرير الليلي هنا.\n\nيمكنك أيضاً طلب التقرير بـ /today أو /yesterday'
        );
        return;
      }

      return;
    }

    const isPairedUser = Boolean(ctx.userTelegramChatId && chatId === ctx.userTelegramChatId);
    const isPairedFriend = Boolean(ctx.friendTelegramChatId && chatId === ctx.friendTelegramChatId);
    const lowerCmd = text.split(/\s+/)[0]?.toLowerCase().replace(/@\S+$/, '') ?? '';
    const cmdArg = text.slice(text.split(/\s+/)[0]?.length ?? 0).trim();

    // Both paired user & paired friend may request today's / yesterday's privacy-safe report card
    if ((isPairedUser || isPairedFriend) && (lowerCmd === '/today' || lowerCmd === '/report')) {
      if (deps.replyWithReportPhoto) {
        await deps.replyWithReportPhoto({ chatId, dateKey: ctx.dateKey });
      }
      return;
    }

    if ((isPairedUser || isPairedFriend) && lowerCmd === '/yesterday') {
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

    if (lowerCmd === '/subject') {
      await deps.sendDirectMessage(
        chatId,
        '📘 اختر المادة التي تذاكرها الآن:',
        buildSubjectPickerKeyboard(ctx.availableSubjects ?? [])
      );
      return;
    }

    if (lowerCmd === '/study') {
      try {
        const subjectName = await deps.startStopwatchFromBot(now, ctx.lastSubjectId ?? null);
        await deps.sendDirectMessage(
          chatId,
          subjectName
            ? `▶ تم تشغيل عداد المذاكرة (${subjectName}). بالتوفيق!`
            : '▶ تم تشغيل عداد المذاكرة الآن. بالتوفيق!'
        );
      } catch (error) {
        if (error instanceof DayLockedError) {
          await deps.sendDirectMessage(chatId, '🔒 اليوم مغلق بعد إرسال التقرير.');
        } else {
          throw error;
        }
      }
      return;
    }

    if (lowerCmd === '/stop') {
      try {
        await deps.pauseStopwatchFromBot(now);
        const mealsRemaining = Math.max(0, (ctx.maxDailyMeals ?? 3) - (ctx.mealsUsedToday ?? 0));
        await deps.sendDirectMessage(
          chatId,
          '⏸ تم إيقاف عداد المذاكرة. لو وقفت عشان وجبة أو مساعدة أهلك أو صلاة حدّد حالتك من هنا عشان متاخدش تنبيه غفلة:',
          buildStrictPingKeyboard({
            mealsRemaining,
            maxDailyMeals: ctx.maxDailyMeals ?? 3,
            lastSubjectName: ctx.lastSubjectName,
          })
        );
      } catch (error) {
        if (error instanceof DayLockedError) {
          await deps.sendDirectMessage(chatId, '🔒 اليوم مغلق بعد إرسال التقرير.');
        } else {
          throw error;
        }
      }
      return;
    }

    if (lowerCmd === '/meal') {
      if (deps.startActivityFromBot) {
        try {
          const res = await deps.startActivityFromBot({
            kind: 'meal',
            title: cmdArg || undefined,
            durationMin: 25,
            now,
          });
          await deps.sendDirectMessage(
            chatId,
            `🍽️ صحة وهنا! تم تسجيل «${res.title}» (${res.mealsUsedToday}/${res.maxDailyMeals}) لمدة 25 دقيقة.`
          );
        } catch (error) {
          if (error instanceof MealLimitError) {
            await deps.sendDirectMessage(
              chatId,
              '⚠️ استهلكت الـ 3 وجبات المسموح بها اليوم بالفعل.'
            );
          } else {
            throw error;
          }
        }
      }
      return;
    }

    if (lowerCmd === '/family' || lowerCmd === '/side') {
      if (deps.startActivityFromBot) {
        const res = await deps.startActivityFromBot({
          kind: 'side_task',
          title: cmdArg || 'مساعدة الأهل / مهمة جانبية',
          durationMin: 30,
          now,
        });
        await deps.sendDirectMessage(
          chatId,
          `🤝 تم تسجيل «${res.title}» لمدة 30 دقيقة وإيقاف التنبيهات خلالها.`
        );
      }
      return;
    }

    if (lowerCmd === '/prayer') {
      if (deps.startActivityFromBot) {
        await deps.startActivityFromBot({
          kind: 'prayer',
          title: 'وقت صلاة',
          durationMin: 15,
          now,
        });
        await deps.sendDirectMessage(chatId, '🕌 تقبل الله! تم تسجيل وقت صلاة (15 دقيقة).');
      }
      return;
    }

    if (lowerCmd === '/break') {
      if (deps.startActivityFromBot) {
        await deps.startActivityFromBot({
          kind: 'break',
          title: 'استراحة قصيرة',
          durationMin: 15,
          now,
        });
      } else {
        await deps.setBreakUntil(new Date(now.getTime() + BREAK_DURATION_MS));
      }
      await deps.sendDirectMessage(chatId, '☕ تم تفعيل استراحة 15 دقيقة.');
      return;
    }

    if (lowerCmd === '/help') {
      await deps.sendDirectMessage(
        chatId,
        [
          'الأوامر المتاحة في بوت ميزان:',
          '• /study — تشغيل عداد المذاكرة فوراً',
          '• /subject — اختيار المادة التي تذاكرها الآن',
          '• /stop — إيقاف المذاكرة وتحديد النشاط التالي',
          '• /meal — تسجيل وجبة (حد أقصى 3 يومياً)',
          '• /family [السبب] — مساعدة الأهل / مهمة جانبية (30د)',
          '• /prayer — تسجيل وقت صلاة (15د)',
          '• /break — استراحة 15 دقيقة',
          '• /status — عرض وضع العداد وأين ذهب يومك',
          '• /today أو /yesterday — اسكرين وتقرير اليوم/الأمس',
        ].join('\n')
      );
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
      await closeExpiredActivities(db, now);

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
        dayActivities,
        subjectRows,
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
        db
          .select()
          .from(dailyActivities)
          .where(eq(dailyActivities.date, dateKey))
          .orderBy(asc(dailyActivities.startedAt)),
        db
          .select({ id: subjects.id, name: subjects.name })
          .from(subjects)
          .where(eq(subjects.isArchived, false))
          .orderBy(asc(subjects.name)),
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
        {
          morningGraceMin: settings.morningGraceMin,
          monitorBlock2Always: settings.monitorBlock2Always ?? true,
        }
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
      for (const act of dayActivities) {
        const endMs = act.endedAt ? act.endedAt.getTime() : act.plannedEndAt.getTime();
        if (endMs <= nowMs && (lastActivityMs === null || endMs > lastActivityMs)) {
          lastActivityMs = endMs;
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

      const activeActivityRow =
        dayActivities.find(
          (a) => a.endedAt === null && a.plannedEndAt.getTime() > nowMs
        ) ?? null;
      const mealsUsedToday = dayActivities.filter((a) => a.kind === 'meal').length;

      const latestSessionWithSubject = [...daySessions]
        .reverse()
        .find((s) => Boolean(s.subjectId));
      const lastSubjectId =
        todayOpenSession?.subjectId ??
        latestSessionWithSubject?.subjectId ??
        subjectRows[0]?.id ??
        null;
      const lastSubjectName =
        subjectRows.find((s) => s.id === lastSubjectId)?.name ?? null;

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
        idlePingThresholdMin: settings.idlePingMinutes ?? 5,
        friendAlertAllBlocks: settings.friendAlertAllBlocks ?? true,
        activeActivity: activeActivityRow
          ? {
              id: activeActivityRow.id,
              kind: activeActivityRow.kind,
              title: activeActivityRow.title,
              plannedEndAt: activeActivityRow.plannedEndAt,
            }
          : null,
        mealsUsedToday,
        maxDailyMeals: settings.maxDailyMeals ?? 3,
        lastSubjectId,
        lastSubjectName,
        availableSubjects: subjectRows,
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

    async startStopwatchFromBot(now, subjectId) {
      await stopCurrentActivity({ db, now, fetchImpl: options.fetchImpl });
      const snap = await startStopwatch(
        subjectId ? { subjectId } : {},
        now,
        { db, fetchImpl: options.fetchImpl }
      );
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
      return snap.activeSession?.subjectName ?? null;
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

    async startActivityFromBot({ kind, title, durationMin, now }) {
      const snapshot = await startDailyActivity(
        {
          kind,
          title,
          durationMin,
          source: 'telegram',
        },
        { db, now, fetchImpl: options.fetchImpl }
      );
      return {
        title: snapshot.activeActivity?.title ?? title ?? 'نشاط محدد',
        mealsUsedToday: snapshot.mealsUsedToday,
        maxDailyMeals: snapshot.maxDailyMeals,
      };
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

    async sendNightlyReportMedia({ dateKey, now, autoPausedAtReport }) {
      const delivery = await deliverReportToTelegramTargets({
        dateKey,
        target: 'both',
        autoPausedAtReport,
        db,
        now,
        botToken: options.botToken,
        fetchImpl: options.fetchImpl,
      });
      return {
        primaryMessageId: delivery.friendMessageId ?? delivery.userMessageId,
        sentToUser: delivery.sentToUser,
        sentToFriend: delivery.sentToFriend,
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
      const dateKey = getCairoDateKey(now);
      const [snap, activitySnap] = await Promise.all([
        getStopwatchSnapshot(dateKey, {
          db,
          now,
          fetchImpl: options.fetchImpl,
        }),
        getDailyActivitiesSnapshot(dateKey, {
          db,
          now,
          fetchImpl: options.fetchImpl,
        }),
      ]);
      const pct = computeStudyCompletionPercent(snap.todayXpSeconds, snap.dailyXpTargetMin);
      const studiedLabel = formatSecondsToHHMM(snap.todayXpSeconds);
      const targetLabel = formatMinutesToHHMM(snap.dailyXpTargetMin);
      const statusLine = snap.activeSession
        ? `▶️ العداد يعمل الآن (${snap.activeSession.subjectName ?? 'مذاكرة عامة'})`
        : activitySnap.activeActivity
          ? `📌 نشاط مسجّل الآن: ${activitySnap.activeActivity.title}`
          : snap.isLocked
            ? '🔒 تم إغلاق اليوم وإصدار التقرير'
            : '⏸ العداد متوقف حالياً (بدون نشاط محدد)';

      const ledger = activitySnap.ledger;
      const lines = [
        `📊 ملخص اليوم (${snap.dateKey})`,
        `⏱️ المذاكرة الفردية: ${studiedLabel} / ${targetLabel} (${pct}%)`,
        statusLine,
        '',
        '🧭 أين ذهب يومك حتى الآن:',
        `• مذاكرة: ${ledger.studyMinutes} د | دروس: ${ledger.lessonMinutes} د`,
        `• وجبات: ${ledger.mealMinutes} د (${activitySnap.mealsUsedToday}/${activitySnap.maxDailyMeals}) | صلاة: ${ledger.prayerMinutes} د`,
        `• مهام جانبية/أهل: ${ledger.sideTaskMinutes} د | استراحة: ${ledger.breakMinutes} د`,
        `• وقت غير مفسّر: ${ledger.unaccountedMinutes} د`,
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        token: options.botToken,
        fetchImpl: options.fetchImpl,
      });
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
  const todayKey = getCairoDateKey(now);
  const yesterdayKey = addDaysToDateKey(todayKey, -1);

  await ensureSeeded(db);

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

  const delivery = await deliverReportToTelegramTargets({
    dateKey: yesterdayKey,
    target: 'both',
    autoPausedAtReport: closed.autoPaused,
    captionPrefix: '📅 تقرير الأمس (تجميع وإرسال تلقائي)',
    db,
    now,
    botToken: options.botToken,
    fetchImpl: options.fetchImpl,
  });

  const primaryMsgId = delivery.friendMessageId ?? delivery.userMessageId;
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
  const todayKey = getCairoDateKey(now);
  const nowMinutes = getCairoMinutes(now);

  const catchUpRes = await catchUpMissedPreviousDayReport(now, { ...options, db });

  const [settingsRows, prayerDay, existingToday] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
    ensurePrayerDay(todayKey, { db, fetchImpl: options.fetchImpl }),
    db
      .select({ id: dailyReports.id })
      .from(dailyReports)
      .where(eq(dailyReports.date, todayKey))
      .limit(1),
  ]);

  let sentToday = false;
  if (existingToday.length === 0) {
    const resolvedReportMin = resolveNightlyReportMinutes(
      settingsRows[0]?.reportMode ?? 'before_sleep',
      settingsRows[0]?.reportFixedTime ?? '21:00',
      prayerDay.sleepMin
    );
    if (nowMinutes >= resolvedReportMin) {
      const deps = createProductionMonitoringDeps({ ...options, db, now });
      const tickRes = await evaluateMonitoringTick(now, deps);
      sentToday = tickRes.action === 'nightly_report_sent';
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
    idlePingThresholdMin: overrides.idlePingThresholdMin ?? 10,
    friendAlertAllBlocks: overrides.friendAlertAllBlocks ?? false,
    activeActivity: overrides.activeActivity ?? null,
    mealsUsedToday: overrides.mealsUsedToday ?? 0,
    maxDailyMeals: overrides.maxDailyMeals ?? 3,
    lastSubjectId: overrides.lastSubjectId ?? null,
    lastSubjectName: overrides.lastSubjectName ?? null,
    availableSubjects: overrides.availableSubjects ?? [],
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
    startStopwatchFromBot: spyFactory.fn<MonitoringDeps['startStopwatchFromBot']>(
      async (_now, subjectId) => {
        state.isStopwatchRunning = true;
        state.activeActivity = null;
        state.pingSentAt = null;
        state.pingBlockCode = null;
        state.awaitingExcuseReason = false;
        state.excusePromptSentAt = null;
        state.breakUntil = null;
        const resolvedId = subjectId ?? state.lastSubjectId;
        const found = state.availableSubjects.find((s) => s.id === resolvedId);
        if (found) {
          state.lastSubjectId = found.id;
          state.lastSubjectName = found.name;
          return found.name;
        }
        return state.lastSubjectName;
      }
    ),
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
    startActivityFromBot: spyFactory.fn<NonNullable<MonitoringDeps['startActivityFromBot']>>(
      async ({ kind, title, durationMin = 25, now }) => {
        if (kind === 'meal' && state.mealsUsedToday >= state.maxDailyMeals) {
          throw new MealLimitError();
        }
        if (kind === 'meal') {
          state.mealsUsedToday += 1;
        }
        state.isStopwatchRunning = false;
        const actTitle =
          title ??
          (kind === 'meal'
            ? 'وجبة'
            : kind === 'side_task'
              ? 'مساعدة الأهل / مهمة جانبية'
              : kind === 'prayer'
                ? 'وقت صلاة'
                : 'استراحة قصيرة');
        state.activeActivity = {
          id: `act-${Date.now()}`,
          kind,
          title: actTitle,
          plannedEndAt: new Date(now.getTime() + durationMin * 60_000),
        };
        state.breakUntil =
          kind === 'break' ? new Date(now.getTime() + durationMin * 60_000) : null;
        state.pingSentAt = null;
        state.pingBlockCode = null;
        state.awaitingExcuseReason = false;
        state.excusePromptSentAt = null;
        return {
          title: actTitle,
          mealsUsedToday: state.mealsUsedToday,
          maxDailyMeals: state.maxDailyMeals,
        };
      }
    ),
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
        idlePingThresholdMin: state.idlePingThresholdMin,
        friendAlertAllBlocks: state.friendAlertAllBlocks,
        activeActivity: state.activeActivity,
        mealsUsedToday: state.mealsUsedToday,
        maxDailyMeals: state.maxDailyMeals,
        lastSubjectId: state.lastSubjectId,
        lastSubjectName: state.lastSubjectName,
        availableSubjects: state.availableSubjects,
      };
    },
    ...spies,
  };

  return { deps, spies, state };
}
