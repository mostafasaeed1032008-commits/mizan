import { describe, expect, it, vi } from 'vitest';
import {
  buildNeglectDedupKey,
  computeReportRetryBackoffMs,
  createTestMonitoringDeps,
  evaluateMonitoringTick,
  handleTelegramUpdate,
  MAX_REPORT_DELIVERY_ATTEMPTS,
} from '../monitoring-engine';
import { sendTelegramPhoto } from '../telegram';
import { describeMonitoringAction, monitoringActionTone } from '../ui-types';

describe('Wave 3 reliability hardening', () => {
  it('computes deterministic 15-minute neglect dedup keys and capped exponential retry backoff', () => {
    const t1 = new Date('2026-12-31T10:01:00Z');
    const t2 = new Date('2026-12-31T10:14:59Z');
    const t3 = new Date('2026-12-31T10:15:00Z');

    expect(buildNeglectDedupKey('2026-12-31', 'block_1', t1)).toBe(
      buildNeglectDedupKey('2026-12-31', 'block_1', t2)
    );
    expect(buildNeglectDedupKey('2026-12-31', 'block_1', t1)).not.toBe(
      buildNeglectDedupKey('2026-12-31', 'block_1', t3)
    );

    expect(computeReportRetryBackoffMs(1)).toBe(5 * 60_000);
    expect(computeReportRetryBackoffMs(2)).toBe(10 * 60_000);
    expect(computeReportRetryBackoffMs(3)).toBe(20 * 60_000);
    expect(computeReportRetryBackoffMs(4)).toBe(40 * 60_000);
    expect(computeReportRetryBackoffMs(5)).toBe(60 * 60_000);
    expect(computeReportRetryBackoffMs(10)).toBe(60 * 60_000);
    expect(MAX_REPORT_DELIVERY_ATTEMPTS).toBe(5);
  });

  it('deduplicates replayed Telegram webhook update_ids via claimUpdateId', async () => {
    const seen = new Set<number>();
    const { deps, spies } = createTestMonitoringDeps({ userChatId: '1001' });
    deps.claimUpdateId = vi.fn(async (id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    const update = {
      update_id: 999001,
      message: { message_id: 1, chat: { id: 1001, type: 'private' }, from: { id: 1001 }, text: '/motivate' },
    };

    await handleTelegramUpdate(update, deps, new Date('2026-12-31T12:00:00Z'));
    await handleTelegramUpdate(update, deps, new Date('2026-12-31T12:00:05Z'));

    expect(deps.claimUpdateId).toHaveBeenCalledTimes(2);
    expect(spies.sendDirectMessage).toHaveBeenCalledTimes(1);
  });

  it('skips duplicate idle ping, runaway ping, and escalation when atomic claims return false', async () => {
    const now = new Date('2026-12-31T08:00:00Z');
    const idleCase = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      lastActivityAt: new Date('2026-12-31T07:40:00Z'),
    });
    idleCase.deps.claimIdlePing = vi.fn(async () => false);
    const idleRes = await evaluateMonitoringTick(now, idleCase.deps);
    expect(idleRes.action).toBe('ping_waiting');
    expect(idleCase.spies.sendUser).not.toHaveBeenCalled();

    const escCase = createTestMonitoringDeps({
      strictWindow: { blockCode: 'block_1', startMin: 335, endMin: 695 },
      pingSentAt: new Date('2026-12-31T07:40:00Z'),
      pingBlockCode: 'block_1',
    });
    escCase.deps.claimEscalation = vi.fn(async () => false);
    const escRes = await evaluateMonitoringTick(now, escCase.deps);
    expect(escRes.action).toBe('cooldown');
    expect(escCase.spies.insertNeglect).not.toHaveBeenCalled();
    expect(escCase.spies.sendFriend).not.toHaveBeenCalled();

    const runCase = createTestMonitoringDeps({
      isStopwatchRunning: true,
      activeSessionStartedAt: new Date('2026-12-31T04:00:00Z'),
      activeSessionLastActivityAt: new Date('2026-12-31T07:59:30Z'),
    });
    runCase.deps.claimRunawayPing = vi.fn(async () => false);
    const runRes = await evaluateMonitoringTick(now, runCase.deps);
    expect(runRes.action).toBe('stopwatch_running');
    expect(runCase.spies.sendUser).not.toHaveBeenCalled();
  });

  it('detects runaway sessions by session age even when browser heartbeat is fresh (D1-04)', async () => {
    const now = new Date('2026-12-31T10:00:00Z');
    const { deps, spies } = createTestMonitoringDeps({
      isStopwatchRunning: true,
      // Started 3h05m ago, yet last heartbeat was only 20 seconds ago.
      activeSessionStartedAt: new Date('2026-12-31T06:55:00Z'),
      activeSessionLastActivityAt: new Date('2026-12-31T09:59:40Z'),
    });

    const res = await evaluateMonitoringTick(now, deps);
    expect(res.action).toBe('runaway_ping_sent');
    expect(spies.sendUser).toHaveBeenCalledTimes(1);
    expect(spies.markRunawayPingSent).toHaveBeenCalledWith(now);
  });

  it('records daily report delivery failure instead of silently locking with no error state (T3.3)', async () => {
    const recordSpy = vi.fn(async () => {});
    const { deps } = createTestMonitoringDeps({
      dateKey: '2026-12-31',
      resolvedReportMin: 1260,
      legacyFriendAlertsEnabled: false,
    });
    deps.sendNightlyReportMedia = vi.fn(async () => ({
      primaryMessageId: null,
      sentToUser: false,
      sentToFriend: false,
      error: 'HTTP 502: bad gateway',
    }));
    deps.recordDailyReportDeliveryResult = recordSpy;

    const now = new Date('2026-12-31T19:05:00Z');
    const res = await evaluateMonitoringTick(now, deps);
    expect(res.action).toBe('nightly_report_sent');
    expect(recordSpy).toHaveBeenCalledWith({
      dateKey: '2026-12-31',
      sent: false,
      messageId: null,
      error: 'HTTP 502: bad gateway',
      now,
    });
  });

  it('enforces sender user ID verification, bidirectional self-pairing, and 72h cooling-off message on partner replacement', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      userChatId: '1001',
      friendChatId: '2002',
      ownerTelegramUserId: '1001',
      friendTelegramUserId: '2002',
      pairTokenUser: 'user-tok',
      pairTokenFriend: 'friend-tok',
    });

    // Reject spoofed from.id even when chat.id matches owner
    await handleTelegramUpdate(
      {
        update_id: 700,
        message: { message_id: 1, chat: { id: 1001, type: 'private' }, from: { id: 9999 }, text: '/motivate' },
      },
      deps
    );
    expect(spies.sendDirectMessage).not.toHaveBeenCalled();

    // Reject user token when sent by the friend account (bidirectional self-pairing check)
    await handleTelegramUpdate(
      {
        update_id: 701,
        message: { message_id: 2, chat: { id: 2002, type: 'private' }, from: { id: 2002 }, text: '/start user-tok' },
      },
      deps
    );
    expect(spies.bindTelegramChat).not.toHaveBeenCalled();

    // Partner change returns cooling_off instead of overwriting immediately
    deps.bindTelegramChat = vi.fn(async () => ({
      status: 'cooling_off' as const,
      message: '⏳ فترة تبريد 72 ساعة مفعّلة',
    }));
    await handleTelegramUpdate(
      {
        update_id: 702,
        message: { message_id: 3, chat: { id: 3003, type: 'private' }, from: { id: 3003 }, text: '/start friend-tok' },
      },
      deps
    );
    expect(spies.sendDirectMessage).toHaveBeenCalledWith(
      '3003',
      expect.stringContaining('72 ساعة')
    );
  });

  it('does not falsely claim the friend was alerted when friendAlerted is false', () => {
    expect(describeMonitoringAction('escalated', false)).toBe('تم تسجيل حالة إهمال وتنبيهك');
    expect(describeMonitoringAction('escalated')).toBe('تم تسجيل حالة إهمال وتنبيهك');
    expect(describeMonitoringAction('escalated', true)).toBe('تم التصعيد وإبلاغ الصديق');
    expect(describeMonitoringAction('tick_skipped_locked')).toContain('تخطي الفحص');
    expect(monitoringActionTone('tick_skipped_locked')).toBe('neutral');
  });

  it('propagates HTTP error details from sendTelegramPhoto', async () => {
    const fetchMock = vi.fn(async () => new Response('Forbidden: bot blocked', { status: 403 }));
    const res = await sendTelegramPhoto('2002', new Uint8Array([1, 2, 3]), {
      token: 'fake-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(403);
    expect(res.errorCode).toBe(403);
    expect(res.description).toContain('Forbidden');
  });
});
