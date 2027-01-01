import { describe, expect, it, vi } from 'vitest';
import { createECDH } from 'node:crypto';
import type { Database } from '@/db';
import { DayLockedError } from '../stopwatch-service';
import { ExcuseLockedError } from '../habits-service';
import {
  PushValidationError,
  getVapidDiagnostics,
  sendWebPushToAll,
  validatePushSubscriptionInput,
} from '../push';
import { resolveNightlyReportMinutes } from '../report-builder';
import {
  answerTelegramCallbackQuery,
  sendTelegramMessage,
  sendTelegramPhoto,
} from '../telegram';
import {
  createTestMonitoringDeps,
  evaluateMonitoringTick,
  handleTelegramUpdate,
  verifyCronAuthorization,
  verifyTelegramSecret,
} from '../monitoring-engine';

describe('monitoring state machine & endpoint guards', () => {
  it('validates VAPID keys without exposing the private key', () => {
    const publicEnv = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateEnv = process.env.VAPID_PRIVATE_KEY;
    const subjectEnv = process.env.VAPID_SUBJECT;

    try {
      delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      delete process.env.VAPID_PRIVATE_KEY;
      expect(getVapidDiagnostics()).toEqual({
        configured: false,
        publicKey: null,
        issue: 'missing',
      });

      const privateKey = Buffer.alloc(32);
      privateKey[31] = 1;
      const ecdh = createECDH('prime256v1');
      ecdh.setPrivateKey(privateKey);
      const publicKey = ecdh.getPublicKey(undefined, 'uncompressed').toString('base64url');
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = publicKey;
      process.env.VAPID_PRIVATE_KEY = privateKey.toString('base64url');
      process.env.VAPID_SUBJECT = 'mailto:test@example.com';

      expect(getVapidDiagnostics()).toEqual({
        configured: true,
        publicKey,
        issue: null,
      });

      const otherPrivateKey = Buffer.alloc(32);
      otherPrivateKey[31] = 2;
      process.env.VAPID_PRIVATE_KEY = otherPrivateKey.toString('base64url');
      expect(getVapidDiagnostics()).toEqual({
        configured: false,
        publicKey: null,
        issue: 'mismatch',
      });

      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'not-a-vapid-key';
      expect(getVapidDiagnostics()).toEqual({
        configured: false,
        publicKey: null,
        issue: 'invalid',
      });
    } finally {
      if (publicEnv === undefined) delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      else process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = publicEnv;
      if (privateEnv === undefined) delete process.env.VAPID_PRIVATE_KEY;
      else process.env.VAPID_PRIVATE_KEY = privateEnv;
      if (subjectEnv === undefined) delete process.env.VAPID_SUBJECT;
      else process.env.VAPID_SUBJECT = subjectEnv;
    }
  });

  it('rejects missing CRON_SECRET and invalid Telegram webhook secret (Review Focus #5)', () => {
    expect(verifyCronAuthorization(null, 'secret-123')).toBe(false);
    expect(verifyCronAuthorization('Bearer secret-123', '')).toBe(false);
    expect(verifyCronAuthorization('secret-123', 'secret-123')).toBe(false);
    expect(verifyCronAuthorization('Bearer wrong', 'secret-123')).toBe(false);
    expect(verifyCronAuthorization('Bearer short', 'much-longer-secret-123')).toBe(false);
    expect(verifyCronAuthorization('Bearer secret-123', 'secret-123')).toBe(true);

    expect(verifyTelegramSecret(null, 'tg-sec')).toBe(false);
    expect(verifyTelegramSecret('tg-sec', '')).toBe(false);
    expect(verifyTelegramSecret('bad', 'tg-sec')).toBe(false);
    expect(verifyTelegramSecret('much-longer-bad-secret', 'tg-sec')).toBe(false);
    expect(verifyTelegramSecret('tg-sec', 'tg-sec')).toBe(true);
  });

  it('pings at 10m idle in Block 1 and escalates + alerts friend at 15m unanswered', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      lastActivityAt: new Date('2026-11-29T03:48:00Z'), // 05:48 Cairo, 12m idle at 06:00 Cairo
      pingSentAt: null,
    });
    const res1 = await evaluateMonitoringTick(new Date('2026-11-29T04:00:00Z'), deps);
    expect(res1.action).toBe('ping_sent');
    expect(spies.sendUser).toHaveBeenCalledTimes(1);
    expect(spies.sendPush).toHaveBeenCalledTimes(1);
    expect(spies.sendFriend).not.toHaveBeenCalled();

    const escalated = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      pingSentAt: new Date('2026-11-29T04:00:00Z'),
      pingBlockCode: 'block_1',
    });
    const res2 = await evaluateMonitoringTick(new Date('2026-11-29T04:16:00Z'), escalated.deps);
    expect(res2.action).toBe('escalated');
    expect(escalated.spies.insertNeglect).toHaveBeenCalledWith(
      expect.objectContaining({ blockCode: 'block_1', friendAlerted: true })
    );
    expect(escalated.spies.sendFriend).toHaveBeenCalledTimes(1);
    expect(escalated.spies.setCooldownUntil).toHaveBeenCalledWith(new Date('2026-11-29T04:46:00Z'));
    expect(escalated.spies.clearPendingPing).toHaveBeenCalledTimes(1);
  });

  it('escalates in Block 3 without immediate friend alert and respects 30m cooldown', async () => {
    const block3Esc = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_3', startMin: 895, endMin: 1120 },
      pingSentAt: new Date('2026-11-29T13:10:00Z'),
      pingBlockCode: 'block_3',
    });
    const res = await evaluateMonitoringTick(new Date('2026-11-29T13:26:00Z'), block3Esc.deps);
    expect(res.action).toBe('escalated');
    expect(block3Esc.spies.insertNeglect).toHaveBeenCalledWith(
      expect.objectContaining({ blockCode: 'block_3', friendAlerted: false })
    );
    expect(block3Esc.spies.sendFriend).not.toHaveBeenCalled();

    // Subsequent tick within 30m cooldown must not ping again
    const cooldownTick = await evaluateMonitoringTick(
      new Date('2026-11-29T13:40:00Z'),
      block3Esc.deps
    );
    expect(cooldownTick.action).toBe('cooldown');
    expect(block3Esc.spies.sendUser).not.toHaveBeenCalled();

    // Tick after 30m cooldown expires triggers next ping when still idle
    const afterCooldown = await evaluateMonitoringTick(
      new Date('2026-11-29T13:57:00Z'),
      block3Esc.deps
    );
    expect(afterCooldown.action).toBe('ping_sent');
    expect(block3Esc.spies.sendUser).toHaveBeenCalledTimes(1);
  });

  it('cancels pending ping on boundary exit and expires unanswered excuse prompt after 10m (Review Focus #5)', async () => {
    const boundary = createTestMonitoringDeps({
      strictWindow: null, // now inside prayer buffer / Block 4
      pingSentAt: new Date('2026-11-29T09:30:00Z'),
      pingBlockCode: 'block_1',
    });
    const bRes = await evaluateMonitoringTick(new Date('2026-11-29T09:46:00Z'), boundary.deps);
    expect(bRes.action).toBe('ping_cancelled_boundary');
    expect(boundary.spies.clearPendingPing).toHaveBeenCalledTimes(1);
    expect(boundary.spies.insertNeglect).not.toHaveBeenCalled();
    expect(boundary.spies.sendFriend).not.toHaveBeenCalled();

    const expiredExcuse = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      awaitingExcuseReason: true,
      excusePromptSentAt: new Date('2026-11-29T04:00:00Z'),
      pingSentAt: new Date('2026-11-29T03:55:00Z'),
      pingBlockCode: 'block_1',
    });
    const eRes = await evaluateMonitoringTick(new Date('2026-11-29T04:12:00Z'), expiredExcuse.deps);
    expect(expiredExcuse.spies.clearExpiredExcusePrompt).toHaveBeenCalledTimes(1);
    expect(eRes.action).toBe('escalated');
  });

  it('holds escalation while excuse prompt is under 10m and skips monitoring on excused days', async () => {
    const waitingExcuse = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      awaitingExcuseReason: true,
      excusePromptSentAt: new Date('2026-11-29T04:05:00Z'),
      pingSentAt: new Date('2026-11-29T03:45:00Z'),
      pingBlockCode: 'block_1',
    });
    const waitRes = await evaluateMonitoringTick(new Date('2026-11-29T04:10:00Z'), waitingExcuse.deps);
    expect(waitRes.action).toBe('awaiting_excuse');
    expect(waitingExcuse.spies.insertNeglect).not.toHaveBeenCalled();

    const excused = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      isExcused: true,
      resolvedReportMin: 1260,
    });
    const excRes = await evaluateMonitoringTick(new Date('2026-11-29T06:00:00Z'), excused.deps);
    expect(excRes.action).toBe('excused_day');
    expect(excused.spies.sendUser).not.toHaveBeenCalled();

    // Excused day STILL sends the nightly report at report time
    const reportRes = await evaluateMonitoringTick(new Date('2026-11-29T19:00:00Z'), excused.deps);
    expect(reportRes.action).toBe('nightly_report_sent');
    expect(excused.spies.sendFriend).toHaveBeenCalledTimes(1);
  });

  it('clears pending ping when stopwatch runs and triggers runaway check-in at 180m with 60m cooldown', async () => {
    const running = createTestMonitoringDeps({
      isStopwatchRunning: true,
      activeSessionLastActivityAt: new Date('2026-11-29T04:00:00Z'),
      pingSentAt: new Date('2026-11-29T03:55:00Z'),
      pingBlockCode: 'block_1',
    });

    const normalRun = await evaluateMonitoringTick(new Date('2026-11-29T05:00:00Z'), running.deps);
    expect(normalRun.action).toBe('stopwatch_running');
    expect(running.spies.clearPendingPing).toHaveBeenCalledTimes(1);
    expect(running.spies.sendUser).not.toHaveBeenCalled();

    const runawayTick = await evaluateMonitoringTick(new Date('2026-11-29T07:01:00Z'), running.deps);
    expect(runawayTick.action).toBe('runaway_ping_sent');
    expect(running.spies.sendUser).toHaveBeenCalledTimes(1);
    expect(running.spies.markRunawayPingSent).toHaveBeenCalledWith(new Date('2026-11-29T07:01:00Z'));

    // Next tick 20m later must not spam runaway check-in
    const cooldownRun = await evaluateMonitoringTick(new Date('2026-11-29T07:21:00Z'), running.deps);
    expect(cooldownRun.action).toBe('stopwatch_running');
    expect(running.spies.sendUser).toHaveBeenCalledTimes(1);
  });

  it('sends nightly report idempotently at report time, auto-pauses open stopwatch, and locks subsequent ticks', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      resolvedReportMin: 1260, // 21:00 Cairo = 19:00Z
      isStopwatchRunning: true,
      autoPausedAtReport: true,
      reportText: 'تقرير الميزان الليلي',
    });

    const firstTick = await evaluateMonitoringTick(new Date('2026-11-29T19:00:00Z'), deps);
    expect(firstTick.action).toBe('nightly_report_sent');
    expect(spies.closeOpenStopwatchAtReport).toHaveBeenCalledTimes(1);
    expect(spies.reserveDailyReport).toHaveBeenCalledTimes(1);
    expect(spies.sendFriend).toHaveBeenCalledTimes(1);
    expect(spies.sendUser).toHaveBeenCalledTimes(1); // auto-pause notice

    // Second tick (already reported) never sends duplicate report or monitoring alerts
    const secondTick = await evaluateMonitoringTick(new Date('2026-11-29T19:05:00Z'), deps);
    expect(secondTick.action).toBe('day_already_reported');
    expect(spies.sendFriend).toHaveBeenCalledTimes(1);
  });

  it('handles Telegram /start pairing, inline callbacks, excuse text replies, and ignores unknown chats', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      userChatId: null,
      friendChatId: null,
      pairTokenUser: 'user-tok-1',
      pairTokenFriend: 'friend-tok-2',
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
    });

    // Unrecognized chat command / callback ignored
    await handleTelegramUpdate(
      {
        update_id: 1,
        callback_query: {
          id: 'cb-stranger',
          from: { id: 99999 },
          message: { message_id: 1, chat: { id: 99999 } },
          data: 'start_study',
        },
      },
      deps
    );
    expect(spies.startStopwatchFromBot).not.toHaveBeenCalled();

    // Pair user and friend via /start <token>
    await handleTelegramUpdate(
      {
        update_id: 2,
        message: { message_id: 2, chat: { id: 1001 }, text: '/start user-tok-1' },
      },
      deps
    );
    expect(spies.bindTelegramChat).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'user', chatId: '1001' })
    );

    await handleTelegramUpdate(
      {
        update_id: 3,
        message: { message_id: 3, chat: { id: 2002 }, text: '/start friend-tok-2' },
      },
      deps
    );
    expect(spies.bindTelegramChat).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'friend', chatId: '2002' })
    );

    // Inline callbacks from paired user
    await handleTelegramUpdate(
      {
        update_id: 4,
        callback_query: {
          id: 'cb-1',
          from: { id: 1001 },
          message: { message_id: 10, chat: { id: 1001 } },
          data: 'start_study',
        },
      },
      deps
    );
    expect(spies.startStopwatchFromBot).toHaveBeenCalledTimes(1);
    expect(spies.answerCallback).toHaveBeenCalledWith('cb-1', expect.any(String));

    await handleTelegramUpdate(
      {
        update_id: 5,
        callback_query: {
          id: 'cb-2',
          from: { id: 1001 },
          message: { message_id: 11, chat: { id: 1001 } },
          data: 'break_15',
        },
      },
      deps
    );
    expect(spies.setBreakUntil).toHaveBeenCalledTimes(1);

    await handleTelegramUpdate(
      {
        update_id: 6,
        callback_query: {
          id: 'cb-3',
          from: { id: 1001 },
          message: { message_id: 12, chat: { id: 1001 } },
          data: 'lesson_60',
        },
      },
      deps
    );
    expect(spies.createQuickLessonBlock).toHaveBeenCalledTimes(1);

    await handleTelegramUpdate(
      {
        update_id: 7,
        callback_query: {
          id: 'cb-4',
          from: { id: 1001 },
          message: { message_id: 13, chat: { id: 1001 } },
          data: 'excuse_prompt',
        },
      },
      deps
    );
    expect(spies.startExcusePrompt).toHaveBeenCalledTimes(1);

    // Text reply while awaitingExcuseReason === true saves excuse
    await handleTelegramUpdate(
      {
        update_id: 8,
        message: { message_id: 14, chat: { id: 1001 }, text: 'سخونية ودور برد' },
      },
      deps
    );
    expect(spies.confirmExcuseFromBot).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'سخونية ودور برد' })
    );

    // Runaway callbacks
    await handleTelegramUpdate(
      {
        update_id: 9,
        callback_query: {
          id: 'cb-5',
          from: { id: 1001 },
          message: { message_id: 15, chat: { id: 1001 } },
          data: 'runaway_ok',
        },
      },
      deps
    );
    expect(spies.heartbeatStopwatchFromBot).toHaveBeenCalledTimes(1);

    await handleTelegramUpdate(
      {
        update_id: 10,
        callback_query: {
          id: 'cb-6',
          from: { id: 1001 },
          message: { message_id: 16, chat: { id: 1001 } },
          data: 'runaway_stop',
        },
      },
      deps
    );
    expect(spies.pauseStopwatchFromBot).toHaveBeenCalledTimes(1);

    // Friend chat messages cannot trigger user excuse or commands
    await handleTelegramUpdate(
      {
        update_id: 11,
        message: { message_id: 17, chat: { id: 2002 }, text: 'رسالة من الصديق' },
      },
      deps
    );
    expect(spies.confirmExcuseFromBot).toHaveBeenCalledTimes(1);
  });

  it('suppresses monitoring during active 15m break and resets idle window after break expires', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      breakUntil: new Date('2026-11-29T04:15:00Z'), // 06:15 Cairo
    });

    const duringBreak = await evaluateMonitoringTick(new Date('2026-11-29T04:10:00Z'), deps);
    expect(duringBreak.action).toBe('outside_strict_window');
    expect(spies.sendUser).not.toHaveBeenCalled();

    // 5 minutes after break ended -> below 10m idle threshold
    const justAfterBreak = await evaluateMonitoringTick(new Date('2026-11-29T04:20:00Z'), deps);
    expect(justAfterBreak.action).toBe('idle_below_threshold');
    expect(spies.sendUser).not.toHaveBeenCalled();

    // 10 minutes after break ended -> ping fires
    const tenMinAfterBreak = await evaluateMonitoringTick(new Date('2026-11-29T04:25:00Z'), deps);
    expect(tenMinAfterBreak.action).toBe('ping_sent');
    expect(spies.sendUser).toHaveBeenCalledTimes(1);
  });

  it('prevents duplicate nightly friend report on concurrent reserve race and supports fixed report mode', async () => {
    expect(resolveNightlyReportMinutes('before_sleep', '21:00', 1275)).toBe(1260);
    expect(resolveNightlyReportMinutes('fixed', '20:30', 1275)).toBe(1230);

    const { deps, spies } = createTestMonitoringDeps({
      resolvedReportMin: 1260,
    });
    spies.reserveDailyReport = Object.assign(
      vi.fn(async () => false),
      { mockClear: () => {} }
    ) as unknown as typeof spies.reserveDailyReport;
    deps.reserveDailyReport = spies.reserveDailyReport;

    const raced = await evaluateMonitoringTick(new Date('2026-11-29T19:00:00Z'), deps);
    expect(raced.action).toBe('day_already_reported');
    expect(spies.sendFriend).not.toHaveBeenCalled();
  });

  it('rejects expired excuse text replies arrived >= 10 minutes after prompt', async () => {
    const t0 = new Date('2026-11-29T04:00:00Z');
    const { deps, spies } = createTestMonitoringDeps({
      userChatId: '1001',
      awaitingExcuseReason: true,
      excusePromptSentAt: t0,
    });

    await handleTelegramUpdate(
      {
        update_id: 20,
        message: { message_id: 30, chat: { id: 1001 }, text: 'سبب متأخر' },
      },
      deps,
      new Date('2026-11-29T04:11:00Z')
    );

    expect(spies.clearExpiredExcusePrompt).toHaveBeenCalledTimes(1);
    expect(spies.confirmExcuseFromBot).not.toHaveBeenCalled();
  });

  it('sends Telegram messages cleanly and handles missing token or HTTP errors safely', async () => {
    const fetchOk = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, result: { message_id: 555 } }),
    })) as unknown as typeof fetch;

    const sent = await sendTelegramMessage('1001', 'مرحبا', {
      token: 'bot-tok',
      fetchImpl: fetchOk,
    });
    expect(sent).toEqual({ ok: true, messageId: 555 });

    const missingTok = await sendTelegramMessage('1001', 'مرحبا', {
      token: '',
      fetchImpl: fetchOk,
    });
    expect(missingTok).toMatchObject({ ok: false, messageId: null });

    const answered = await answerTelegramCallbackQuery('cb-9', 'تم', {
      token: 'bot-tok',
      fetchImpl: fetchOk,
    });
    expect(answered).toBe(true);
  });

  it('validates Web Push subscriptions and prunes expired 410 subscriptions', async () => {
    expect(() =>
      validatePushSubscriptionInput({
        endpoint: 'ftp://invalid.example/push',
        keys: { p256dh: 'abc', auth: 'def' },
      })
    ).toThrow(PushValidationError);

    const deletedEndpoints: string[] = [];
    const mockDb = {
      select: () => ({
        from: () =>
          Promise.resolve([
            {
              id: 'sub-1',
              endpoint: 'https://push.example/valid',
              p256dh: 'p1',
              auth: 'a1',
              createdAt: new Date(),
            },
            {
              id: 'sub-2',
              endpoint: 'https://push.example/expired',
              p256dh: 'p2',
              auth: 'a2',
              createdAt: new Date(),
            },
          ]),
      }),
      delete: () => ({
        where: () => {
          deletedEndpoints.push('expired');
          return Promise.resolve([]);
        },
      }),
    } as unknown as Database;

    const sendNotification = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('/expired')) {
        throw Object.assign(new Error('Gone'), { statusCode: 410 });
      }
      return { statusCode: 201, body: '', headers: {} };
    });

    const res = await sendWebPushToAll(
      { title: 'الميزان', body: 'ابدأ المذاكرة' },
      {
        db: mockDb,
        vapidConfig: {
          subject: 'mailto:test@example.com',
          publicKey: 'pub-key',
          privateKey: 'priv-key',
        },
        webPushClient: { sendNotification },
      }
    );

    expect(res).toEqual({ sent: 1, failed: 1, removedExpired: 1 });
    expect(deletedEndpoints).toHaveLength(1);
  });

  it('clears stale pending ping across strict-window gaps and post-ping study activity without escalating', async () => {
    // Cron missed gap between Block 1 (ping at 11:25 Cairo = 09:25Z) and Block 3 (now 15:00 Cairo = 13:00Z)
    const crossBlock = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_3', startMin: 895, endMin: 1120 }, // 14:55..18:40 Cairo
      pingSentAt: new Date('2026-11-29T09:25:00Z'),
      pingBlockCode: 'block_1',
    });
    const crossRes = await evaluateMonitoringTick(new Date('2026-11-29T13:00:00Z'), crossBlock.deps);
    expect(crossRes.action).toBe('idle_below_threshold');
    expect(crossBlock.spies.clearPendingPing).toHaveBeenCalledTimes(1);
    expect(crossBlock.spies.insertNeglect).not.toHaveBeenCalled();
    expect(crossBlock.spies.sendFriend).not.toHaveBeenCalled();

    // User started and paused stopwatch on web between cron ticks after a ping
    const postPingStudy = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      pingSentAt: new Date('2026-11-29T04:00:00Z'),
      pingBlockCode: 'block_1',
      lastActivityAt: new Date('2026-11-29T04:08:00Z'), // 06:08 Cairo > 06:00 ping
    });
    const studyRes = await evaluateMonitoringTick(
      new Date('2026-11-29T04:16:00Z'),
      postPingStudy.deps
    );
    expect(studyRes.action).toBe('idle_below_threshold');
    expect(postPingStudy.spies.clearPendingPing).toHaveBeenCalledTimes(1);
    expect(postPingStudy.spies.insertNeglect).not.toHaveBeenCalled();
    expect(postPingStudy.spies.sendFriend).not.toHaveBeenCalled();
  });

  it('monitors Block 2 only inside explicit study_plan window and handles locked races gracefully in webhook', async () => {
    const block2NoPlan = createTestMonitoringDeps({
      strictWindow: null,
    });
    const noPlanRes = await evaluateMonitoringTick(
      new Date('2026-11-29T10:30:00Z'),
      block2NoPlan.deps
    );
    expect(noPlanRes.action).toBe('outside_strict_window');

    const block2PlanEsc = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_2', startMin: 750, endMin: 810 }, // 12:30..13:30
      pingSentAt: new Date('2026-11-29T10:40:00Z'), // 12:40 Cairo
      pingBlockCode: 'block_2',
    });
    const escRes = await evaluateMonitoringTick(
      new Date('2026-11-29T10:56:00Z'),
      block2PlanEsc.deps
    );
    expect(escRes.action).toBe('escalated');
    expect(block2PlanEsc.spies.insertNeglect).toHaveBeenCalledWith(
      expect.objectContaining({ blockCode: 'block_2', friendAlerted: false })
    );
    expect(block2PlanEsc.spies.sendFriend).not.toHaveBeenCalled();

    // Race condition: day locks between getContext and pauseStopwatchFromBot / confirmExcuseFromBot
    const lockedRace = createTestMonitoringDeps({
      userChatId: '1001',
      awaitingExcuseReason: true,
      excusePromptSentAt: new Date('2026-11-29T18:55:00Z'),
    });
    lockedRace.deps.pauseStopwatchFromBot = vi.fn(async () => {
      throw new DayLockedError('locked');
    });
    lockedRace.deps.confirmExcuseFromBot = vi.fn(async () => {
      throw new ExcuseLockedError('locked');
    });

    await expect(
      handleTelegramUpdate(
        {
          update_id: 30,
          callback_query: {
            id: 'cb-race-stop',
            from: { id: 1001 },
            message: { message_id: 1, chat: { id: 1001 } },
            data: 'runaway_stop',
          },
        },
        lockedRace.deps,
        new Date('2026-11-29T18:59:00Z')
      )
    ).resolves.toBeUndefined();
    expect(lockedRace.spies.answerCallback).toHaveBeenCalledWith(
      'cb-race-stop',
      expect.stringContaining('مغلق')
    );

    await expect(
      handleTelegramUpdate(
        {
          update_id: 31,
          message: { message_id: 2, chat: { id: 1001 }, text: 'تعب شديد' },
        },
        lockedRace.deps,
        new Date('2026-11-29T18:59:00Z')
      )
    ).resolves.toBeUndefined();
    expect(lockedRace.spies.sendUser).toHaveBeenCalledWith(
      expect.stringContaining('إغلاق اليوم')
    );
  });

  it('preserves active awaiting_excuse_reason across strict-window boundary exit within 10m deadline', async () => {
    const { deps, spies, state } = createTestMonitoringDeps({
      userChatId: '1001',
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 }, // ends 11:35 Cairo (09:35Z)
      pingSentAt: new Date('2026-11-29T09:25:00Z'), // 11:25 Cairo
      pingBlockCode: 'block_1',
    });

    // User taps excuse_prompt 2m before Dhuhr buffer
    await handleTelegramUpdate(
      {
        update_id: 40,
        callback_query: {
          id: 'cb-excuse-boundary',
          from: { id: 1001 },
          message: { message_id: 40, chat: { id: 1001 } },
          data: 'excuse_prompt',
        },
      },
      deps,
      new Date('2026-11-29T09:33:00Z')
    );
    expect(spies.startExcusePrompt).toHaveBeenCalledTimes(1);

    // Cron runs after exiting Block 1 into Dhuhr buffer -> cancels pending ping silently
    state.strictWindow = null;
    const boundaryRes = await evaluateMonitoringTick(new Date('2026-11-29T09:36:00Z'), deps);
    expect(boundaryRes.action).toBe('ping_cancelled_boundary');
    expect(spies.clearPendingPing).toHaveBeenCalledTimes(1);
    expect(state.pingSentAt).toBeNull();
    expect(state.awaitingExcuseReason).toBe(true);

    // User sends written excuse reason 7m after tapping prompt (still within 10m window)
    await handleTelegramUpdate(
      {
        update_id: 41,
        message: { message_id: 41, chat: { id: 1001 }, text: 'صداع شديد وإرهاق' },
      },
      deps,
      new Date('2026-11-29T09:40:00Z')
    );
    expect(spies.confirmExcuseFromBot).toHaveBeenCalledWith({
      dateKey: '2026-11-29',
      reason: 'صداع شديد وإرهاق',
      now: new Date('2026-11-29T09:40:00Z'),
    });
    expect(state.isExcused).toBe(true);
    expect(state.awaitingExcuseReason).toBe(false);
  });

  it('does not reset excusePromptSentAt on repeated excuse_prompt clicks within 10m and still escalates at 15m', async () => {
    const tPing = new Date('2026-11-29T04:00:00Z');
    const tPrompt = new Date('2026-11-29T04:02:00Z');
    const { deps, spies, state } = createTestMonitoringDeps({
      userChatId: '1001',
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      pingSentAt: tPing,
      pingBlockCode: 'block_1',
    });

    // First excuse_prompt tap opens the 10-minute deadline
    await handleTelegramUpdate(
      {
        update_id: 50,
        callback_query: {
          id: 'cb-exc-1',
          from: { id: 1001 },
          message: { message_id: 50, chat: { id: 1001 } },
          data: 'excuse_prompt',
        },
      },
      deps,
      tPrompt
    );
    expect(spies.startExcusePrompt).toHaveBeenCalledTimes(1);
    expect(state.awaitingExcuseReason).toBe(true);
    expect(state.excusePromptSentAt).toEqual(tPrompt);

    // Repeated excuse_prompt tap 8m later must NOT overwrite excusePromptSentAt
    const tRepeat = new Date('2026-11-29T04:10:00Z');
    await handleTelegramUpdate(
      {
        update_id: 51,
        callback_query: {
          id: 'cb-exc-2',
          from: { id: 1001 },
          message: { message_id: 50, chat: { id: 1001 } },
          data: 'excuse_prompt',
        },
      },
      deps,
      tRepeat
    );
    expect(spies.startExcusePrompt).toHaveBeenCalledTimes(1);
    expect(state.excusePromptSentAt).toEqual(tPrompt);
    expect(spies.answerCallback).toHaveBeenLastCalledWith(
      'cb-exc-2',
      expect.stringContaining('2')
    );
    expect(spies.sendUser).toHaveBeenLastCalledWith(
      expect.stringContaining('2 دقيقة')
    );

    // At tPrompt + 10m (04:12Z): still < 15m from ping (04:00Z), prompt expires -> ping_waiting
    const tExpire = new Date('2026-11-29T04:12:00Z');
    const waitRes = await evaluateMonitoringTick(tExpire, deps);
    expect(spies.clearExpiredExcusePrompt).toHaveBeenCalledTimes(1);
    expect(state.awaitingExcuseReason).toBe(false);
    expect(waitRes.action).toBe('ping_waiting');

    // At tPing + 15m (04:15Z): escalates normally instead of being blocked indefinitely
    const tEscalate = new Date('2026-11-29T04:15:00Z');
    const escRes = await evaluateMonitoringTick(tEscalate, deps);
    expect(escRes.action).toBe('escalated');
    expect(spies.insertNeglect).toHaveBeenCalledTimes(1);
    expect(spies.sendFriend).toHaveBeenCalledTimes(1);
  });

  it('uploads PNG screenshots via sendTelegramPhoto and ignores missing tokens safely', async () => {
    const missing = await sendTelegramPhoto('1001', Buffer.from([1, 2, 3]), {
      token: '',
      caption: 'تقرير',
    });
    expect(missing).toEqual({
      ok: false,
      messageId: null,
      httpStatus: null,
      errorCode: null,
      description: 'missing_token',
    });

    let capturedUrl = '';
    let capturedBody: FormData | null = null;
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = init?.body as FormData;
      return new Response(JSON.stringify({ ok: true, result: { message_id: 404 } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const okRes = await sendTelegramPhoto('9988', Buffer.from([137, 80, 78, 71]), {
      token: 'bot-tok-test',
      caption: 'A'.repeat(1500),
      filename: 'mizan-report-2026-12-01.png',
      fetchImpl: mockFetch,
    });

    expect(okRes).toEqual({ ok: true, messageId: 404 });
    expect(capturedUrl).toBe('https://api.telegram.org/botbot-tok-test/sendPhoto');
    expect(capturedBody).not.toBeNull();
    expect(capturedBody!.get('chat_id')).toBe('9988');
    expect((capturedBody!.get('caption') as string).length).toBe(1024);
    expect(capturedBody!.get('photo')).toBeTruthy();
  });

  it('uses sendNightlyReportMedia when available and handles /start, /yesterday, /report, /status commands', async () => {
    const mediaSpy = vi.fn(async () => ({
      primaryMessageId: 555,
      sentToUser: true,
      sentToFriend: true,
    }));
    const replyPhotoSpy = vi.fn(async () => {});
    const replyStatusSpy = vi.fn(async () => {});

    const { deps, spies } = createTestMonitoringDeps({
      userChatId: '1001',
      friendChatId: '2002',
      resolvedReportMin: 1260,
    });
    deps.sendNightlyReportMedia = mediaSpy;
    deps.replyWithReportPhoto = replyPhotoSpy;
    deps.replyWithStatusSummary = replyStatusSpy;

    const tickRes = await evaluateMonitoringTick(new Date('2026-11-29T19:00:00Z'), deps);
    expect(tickRes.action).toBe('nightly_report_sent');
    expect(mediaSpy).toHaveBeenCalledTimes(1);
    expect(spies.sendFriend).not.toHaveBeenCalled();
    expect(spies.saveReportTelegramMessageId).toHaveBeenCalledWith({
      dateKey: '2026-11-29',
      messageId: 555,
    });

    // /start without token gives paired guidance instead of silent return
    await handleTelegramUpdate(
      { update_id: 90, message: { message_id: 90, chat: { id: 1001 }, text: '/start' } },
      deps,
      new Date('2026-12-02T00:10:00+02:00')
    );
    expect(spies.sendDirectMessage).toHaveBeenCalledWith(
      '1001',
      expect.stringContaining('/yesterday'),
      expect.objectContaining({ inline_keyboard: expect.any(Array) })
    );

    // /yesterday sends yesterday report card to requesting paired chat (including friend!)
    await handleTelegramUpdate(
      { update_id: 91, message: { message_id: 91, chat: { id: 2002 }, text: '/yesterday' } },
      deps,
      new Date('2026-12-02T00:10:00+02:00')
    );
    expect(replyPhotoSpy).not.toHaveBeenCalled();

    // /report from user sends today report card
    await handleTelegramUpdate(
      { update_id: 92, message: { message_id: 92, chat: { id: 1001 }, text: '/report' } },
      deps,
      new Date('2026-12-02T00:10:00+02:00')
    );
    expect(replyPhotoSpy).toHaveBeenCalledWith({
      chatId: '1001',
      dateKey: '2026-12-02',
    });

    // /status from user triggers live status reply
    await handleTelegramUpdate(
      { update_id: 93, message: { message_id: 93, chat: { id: 1001 }, text: '/status' } },
      deps,
      new Date('2026-12-02T00:10:00+02:00')
    );
    expect(replyStatusSpy).toHaveBeenCalledTimes(1);
  });

  it('Phase 2: blocks self-pairing, isolates friend callbacks above reportAlreadySent, disables legacy block_1 friend alerts, and runs late-night Muhasaba buttons', async () => {
    const friendActionSpy = vi.fn(async () => ({
      replyText: 'تم تسجيل تواصلك.',
      callbackText: 'تم التسجيل ✓',
      clearKeyboard: false,
    }));
    const disconnectSpy = vi.fn(async () => {});
    const urgeSpy = vi.fn(async () => {});
    const startJournalSpy = vi.fn(async () => {});
    const appendJournalSpy = vi.fn(async () => {});
    const clearJournalSpy = vi.fn(async () => {});
    const minSaveSpy = vi.fn(async () => {});

    const { deps, spies, state } = createTestMonitoringDeps({
      userChatId: '1001',
      friendChatId: '2002',
      pairTokenFriend: 'friend-tok-self',
      reportAlreadySent: true,
      legacyFriendAlertsEnabled: false,
    });
    deps.handleFriendAlertAction = friendActionSpy;
    deps.disconnectFriendPartner = disconnectSpy;
    deps.recordTelegramUrgeInterrupt = urgeSpy;
    deps.startMuhasabaJournalPrompt = startJournalSpy;
    deps.appendMuhasabaJournalFromBot = appendJournalSpy;
    deps.clearMuhasabaJournalPrompt = clearJournalSpy;
    deps.saveMinimalCheckinFromBot = minSaveSpy;

    // 1. Self-pairing rejected (user === friend)
    await handleTelegramUpdate(
      { update_id: 101, message: { message_id: 101, chat: { id: 1001 }, text: '/start friend-tok-self' } },
      deps
    );
    expect(spies.bindTelegramChat).not.toHaveBeenCalled();

    // 2. Spoofed friend callback (owner from.id trying to click friend button) rejected
    await handleTelegramUpdate(
      {
        update_id: 102,
        callback_query: {
          id: 'cb-spoof',
          from: { id: 1001 },
          message: { message_id: 50, chat: { id: 2002 } },
          data: 'fr_ok:alert-123',
        },
      },
      deps
    );
    expect(friendActionSpy).not.toHaveBeenCalled();

    // 3. Valid friend callback works even when reportAlreadySent === true
    await handleTelegramUpdate(
      {
        update_id: 103,
        callback_query: {
          id: 'cb-fr-ok',
          from: { id: 2002 },
          message: { message_id: 50, chat: { id: 2002 } },
          data: 'fr_ok:alert-123',
        },
      },
      deps
    );
    expect(friendActionSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'fr_ok', alertId: 'alert-123', chatId: '2002' })
    );

    // 4. Friend /stop_partner disconnects cleanly
    await handleTelegramUpdate(
      { update_id: 104, message: { message_id: 104, chat: { id: 2002 }, text: '/stop_partner' } },
      deps
    );
    expect(disconnectSpy).toHaveBeenCalledTimes(1);

    // 5. Late-night user buttons work even when reportAlreadySent === true (no privacy leak to friend)
    await handleTelegramUpdate(
      {
        update_id: 105,
        callback_query: {
          id: 'cb-urge',
          from: { id: 1001 },
          message: { message_id: 60, chat: { id: 1001 } },
          data: 'mu_urge',
        },
      },
      deps
    );
    expect(urgeSpy).toHaveBeenCalledTimes(1);
    expect(spies.sendFriend).not.toHaveBeenCalled();

    await handleTelegramUpdate(
      {
        update_id: 106,
        callback_query: {
          id: 'cb-journal',
          from: { id: 1001 },
          message: { message_id: 61, chat: { id: 1001 } },
          data: 'mu_journal',
        },
      },
      deps
    );
    expect(startJournalSpy).toHaveBeenCalledTimes(1);

    state.awaitingMuhasabaJournal = true;
    state.muhasabaPromptSentAt = new Date('2026-12-02T00:00:00Z');
    await handleTelegramUpdate(
      { update_id: 107, message: { message_id: 107, chat: { id: 1001 }, text: 'تدوينة آخر الليل' } },
      deps,
      new Date('2026-12-02T00:05:00Z')
    );
    expect(appendJournalSpy).toHaveBeenCalledWith(expect.objectContaining({ text: 'تدوينة آخر الليل' }));
    expect(clearJournalSpy).toHaveBeenCalledTimes(1);

    await handleTelegramUpdate(
      {
        update_id: 108,
        callback_query: {
          id: 'cb-min-save',
          from: { id: 1001 },
          message: { message_id: 62, chat: { id: 1001 } },
          data: 'mu_min_save|partial|little',
        },
      },
      deps
    );
    expect(minSaveSpy).toHaveBeenCalledTimes(1);
    expect(minSaveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ prayers: 'partial', workOrStudy: 'little' })
    );

    // A bare/incomplete save must NOT fabricate done/done or persist again.
    await handleTelegramUpdate(
      {
        update_id: 109,
        callback_query: {
          id: 'cb-min-incomplete',
          from: { id: 1001 },
          message: { message_id: 62, chat: { id: 1001 } },
          data: 'mu_min_save',
        },
      },
      deps
    );
    expect(minSaveSpy).toHaveBeenCalledTimes(1);

    // An option tap merges the other dimension carried in callback_data and
    // re-renders the keyboard with a fully-encoded save button.
    const editMarkupSpy = vi.fn(
      async (_chatId: string, _messageId: number, _markup: unknown) => true
    );
    (deps as { editMessageReplyMarkup?: unknown }).editMessageReplyMarkup = editMarkupSpy;
    await handleTelegramUpdate(
      {
        update_id: 110,
        callback_query: {
          id: 'cb-min-tap',
          from: { id: 1001 },
          message: { message_id: 63, chat: { id: 1001 } },
          data: 'mu_mp:missed|no',
        },
      },
      deps
    );
    expect(editMarkupSpy).toHaveBeenCalledTimes(1);
    const renderedMarkup = editMarkupSpy.mock.calls[0][2] as {
      inline_keyboard: Array<Array<{ callback_data: string }>>;
    };
    expect(renderedMarkup.inline_keyboard[2][0].callback_data).toBe('mu_min_save|missed|no');
    // Tapping options alone never persists.
    expect(minSaveSpy).toHaveBeenCalledTimes(1);

    // 6. Legacy block_1 friend escalation is suppressed when legacyFriendAlertsEnabled=false
    const legacyOff = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      pingSentAt: new Date('2026-11-29T04:00:00Z'),
      pingBlockCode: 'block_1',
      legacyFriendAlertsEnabled: false,
    });
    const esc = await evaluateMonitoringTick(new Date('2026-11-29T04:16:00Z'), legacyOff.deps);
    expect(esc.action).toBe('escalated');
    expect(esc.friendAlerted).toBe(false);
    expect(legacyOff.spies.sendFriend).not.toHaveBeenCalled();
  });
});
