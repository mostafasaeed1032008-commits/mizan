import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PushValidationError } from '@/lib/push';
import { ReportValidationError } from '@/lib/report-builder';

const mockIsAuthenticatedRequest = vi.fn<() => Promise<boolean>>();
const mockRunProductionMonitorTick = vi.fn();
const mockHandleTelegramUpdate = vi.fn();
const mockCreateProductionMonitoringDeps = vi.fn(() => ({ tag: 'prod-deps' }));
const mockGetNightlyReportPreview = vi.fn();
const mockGetReportsArchive = vi.fn();
const mockRenderServerReportCardPng = vi.fn();
const mockDeliverReportToTelegramTargets = vi.fn();
const mockAutoCheckOverdueReportDelivery = vi.fn();
const mockSavePushSubscription = vi.fn();
const mockRemovePushSubscription = vi.fn();
const mockGetVapidDiagnostics = vi.fn();
const mockGetDb = vi.fn();

vi.mock('@/lib/auth', () => ({
  isAuthenticatedRequest: () => mockIsAuthenticatedRequest(),
}));

vi.mock('@/lib/monitoring-engine', async () => {
  const actual = await vi.importActual<typeof import('@/lib/monitoring-engine')>(
    '@/lib/monitoring-engine'
  );
  return {
    ...actual,
    runProductionMonitorTick: (...args: unknown[]) => mockRunProductionMonitorTick(...args),
    handleTelegramUpdate: (...args: unknown[]) => mockHandleTelegramUpdate(...args),
    createProductionMonitoringDeps: () => mockCreateProductionMonitoringDeps(),
    deliverReportToTelegramTargets: (...args: unknown[]) =>
      mockDeliverReportToTelegramTargets(...args),
    autoCheckOverdueReportDelivery: (...args: unknown[]) =>
      mockAutoCheckOverdueReportDelivery(...args),
  };
});

vi.mock('@/lib/report-builder', async () => {
  const actual = await vi.importActual<typeof import('@/lib/report-builder')>(
    '@/lib/report-builder'
  );
  return {
    ...actual,
    getNightlyReportPreview: (...args: unknown[]) => mockGetNightlyReportPreview(...args),
    getReportsArchive: (...args: unknown[]) => mockGetReportsArchive(...args),
  };
});

vi.mock('@/lib/report-server-image', () => ({
  renderServerReportCardPng: (...args: unknown[]) => mockRenderServerReportCardPng(...args),
}));

vi.mock('@/lib/push', async () => {
  const actual = await vi.importActual<typeof import('@/lib/push')>('@/lib/push');
  return {
    ...actual,
    savePushSubscription: (...args: unknown[]) => mockSavePushSubscription(...args),
    removePushSubscription: (...args: unknown[]) => mockRemovePushSubscription(...args),
    getVapidDiagnostics: () => mockGetVapidDiagnostics(),
  };
});

vi.mock('@/db', async () => {
  const actual = await vi.importActual<typeof import('@/db')>('@/db');
  return {
    ...actual,
    getDb: () => mockGetDb(),
  };
});

import { GET as getCronCatchup } from '../cron/catchup/route';
import { GET as getCronMonitor, POST as postCronMonitor } from '../cron/monitor/route';
import { POST as postSessionMonitorTick } from '../monitoring/tick/route';
import { POST as postTelegramWebhook } from '../telegram/webhook/route';
import { GET as getReportArchive } from '../reports/archive/route';
import { GET as getReportImage } from '../reports/image/route';
import { GET as getReportPreview } from '../reports/preview/route';
import { POST as postReportSendTelegram } from '../reports/send-telegram/route';
import {
  DELETE as deletePushSubscribe,
  GET as getPushSubscribe,
  POST as postPushSubscribe,
} from '../push/subscribe/route';

describe('Task 7 API route guards & handlers', () => {
  const originalCronSecret = process.env.CRON_SECRET;
  const originalTelegramSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = 'cron-sec-xyz';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'tg-sec-xyz';
    mockIsAuthenticatedRequest.mockResolvedValue(true);
    mockRunProductionMonitorTick.mockResolvedValue({
      action: 'outside_strict_window',
      dateKey: '2026-11-29',
    });
    mockHandleTelegramUpdate.mockResolvedValue(undefined);
    mockGetNightlyReportPreview.mockResolvedValue({
      dateKey: '2026-11-29',
      previewText: 'تقرير',
    });
    mockSavePushSubscription.mockResolvedValue({
      id: 'sub-1',
      endpoint: 'https://push.example/1',
    });
    mockRemovePushSubscription.mockResolvedValue(true);
    mockGetVapidDiagnostics.mockReturnValue({
      configured: true,
      publicKey: 'pub-key',
      issue: null,
    });
    mockGetDb.mockReturnValue({
      select: () => ({
        from: () => Promise.resolve([{ total: 2 }]),
      }),
    });
  });

  afterEach(() => {
    process.env.CRON_SECRET = originalCronSecret;
    process.env.TELEGRAM_WEBHOOK_SECRET = originalTelegramSecret;
  });

  it('/api/cron/monitor rejects invalid/missing CRON_SECRET on GET & POST and runs tick when authorized', async () => {
    const unauthGet = await getCronMonitor(new Request('http://localhost/api/cron/monitor'));
    expect(unauthGet.status).toBe(401);

    const unauthPost = await postCronMonitor(
      new Request('http://localhost/api/cron/monitor', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong' },
      })
    );
    expect(unauthPost.status).toBe(401);

    process.env.CRON_SECRET = '';
    const emptySecretRes = await getCronMonitor(
      new Request('http://localhost/api/cron/monitor', {
        headers: { Authorization: 'Bearer ' },
      })
    );
    expect(emptySecretRes.status).toBe(401);

    process.env.CRON_SECRET = 'cron-sec-xyz';
    const okGet = await getCronMonitor(
      new Request('http://localhost/api/cron/monitor', {
        headers: { Authorization: 'Bearer cron-sec-xyz' },
      })
    );
    expect(okGet.status).toBe(200);

    const okPost = await postCronMonitor(
      new Request('http://localhost/api/cron/monitor', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-sec-xyz' },
      })
    );
    expect(okPost.status).toBe(200);
    expect(mockRunProductionMonitorTick).toHaveBeenCalledTimes(2);
  });

  it('/api/telegram/webhook enforces X-Telegram-Bot-Api-Secret-Token and validates JSON', async () => {
    const unauth = await postTelegramWebhook(
      new Request('http://localhost/api/telegram/webhook', {
        method: 'POST',
        body: JSON.stringify({ update_id: 1 }),
      })
    );
    expect(unauth.status).toBe(401);

    const badJson = await postTelegramWebhook(
      new Request('http://localhost/api/telegram/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'tg-sec-xyz' },
        body: '{invalid',
      })
    );
    expect(badJson.status).toBe(400);

    const nonObj = await postTelegramWebhook(
      new Request('http://localhost/api/telegram/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'tg-sec-xyz' },
        body: JSON.stringify([1, 2, 3]),
      })
    );
    expect(nonObj.status).toBe(400);

    const okRes = await postTelegramWebhook(
      new Request('http://localhost/api/telegram/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'tg-sec-xyz' },
        body: JSON.stringify({ update_id: 42 }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(mockHandleTelegramUpdate).toHaveBeenCalledWith(
      { update_id: 42 },
      { tag: 'prod-deps' }
    );
  });

  it('/api/monitoring/tick requires an authenticated session and runs a monitoring tick', async () => {
    mockIsAuthenticatedRequest.mockResolvedValueOnce(false);
    const unauthorized = await postSessionMonitorTick();
    expect(unauthorized.status).toBe(401);
    expect(mockRunProductionMonitorTick).not.toHaveBeenCalled();

    const response = await postSessionMonitorTick();
    expect(response.status).toBe(200);
    expect(mockRunProductionMonitorTick).toHaveBeenCalledOnce();
  });

  it('/api/reports/preview enforces auth, validates date query, and returns preview', async () => {
    mockIsAuthenticatedRequest.mockResolvedValueOnce(false);
    const unauth = await getReportPreview(new Request('http://localhost/api/reports/preview'));
    expect(unauth.status).toBe(401);

    mockGetNightlyReportPreview.mockRejectedValueOnce(new ReportValidationError('Invalid date'));
    const badDate = await getReportPreview(
      new Request('http://localhost/api/reports/preview?date=invalid')
    );
    expect(badDate.status).toBe(400);

    const ok = await getReportPreview(
      new Request('http://localhost/api/reports/preview?date=2026-11-29')
    );
    expect(ok.status).toBe(200);
    expect(mockGetNightlyReportPreview).toHaveBeenCalledWith('2026-11-29');

    const defaultPreview = await getReportPreview(
      new Request('http://localhost/api/reports/preview')
    );
    expect(defaultPreview.status).toBe(200);
    expect(mockGetNightlyReportPreview).toHaveBeenCalledWith(undefined);
  });

  it('/api/push/subscribe enforces auth across GET/POST/DELETE and validates payloads', async () => {
    mockIsAuthenticatedRequest.mockResolvedValue(false);
    expect((await getPushSubscribe()).status).toBe(401);
    expect(
      (
        await postPushSubscribe(
          new Request('http://localhost/api/push/subscribe', { method: 'POST', body: '{}' })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await deletePushSubscribe(
          new Request('http://localhost/api/push/subscribe', { method: 'DELETE', body: '{}' })
        )
      ).status
    ).toBe(401);

    mockIsAuthenticatedRequest.mockResolvedValue(true);

    const statusRes = await getPushSubscribe();
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      configured: true,
      publicKey: 'pub-key',
      configurationIssue: null,
      subscriptionCount: 2,
    });

    mockSavePushSubscription.mockRejectedValueOnce(new PushValidationError('Invalid endpoint'));
    const badPost = await postPushSubscribe(
      new Request('http://localhost/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint: 'bad' }),
      })
    );
    expect(badPost.status).toBe(400);

    const okPost = await postPushSubscribe(
      new Request('http://localhost/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: 'https://push.example/1',
          keys: { p256dh: 'p', auth: 'a' },
        }),
      })
    );
    expect(okPost.status).toBe(201);

    const okDel = await deletePushSubscribe(
      new Request('http://localhost/api/push/subscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint: 'https://push.example/1' }),
      })
    );
    expect(okDel.status).toBe(200);
    expect(mockRemovePushSubscription).toHaveBeenCalledWith('https://push.example/1');

    const okQueryDel = await deletePushSubscribe(
      new Request('http://localhost/api/push/subscribe?endpoint=https%3A%2F%2Fpush.example%2F2', {
        method: 'DELETE',
      })
    );
    expect(okQueryDel.status).toBe(200);
    expect(mockRemovePushSubscription).toHaveBeenCalledWith('https://push.example/2');
  });

  it('guards and serves /api/cron/catchup, /api/reports/archive, /api/reports/image, and /api/reports/send-telegram', async () => {
    const unauthCatchup = await getCronCatchup(new Request('http://localhost/api/cron/catchup'));
    expect(unauthCatchup.status).toBe(401);

    const okCatchup = await getCronCatchup(
      new Request('http://localhost/api/cron/catchup', {
        headers: { Authorization: 'Bearer cron-sec-xyz' },
      })
    );
    expect(okCatchup.status).toBe(200);

    mockGetReportsArchive.mockResolvedValueOnce([{ dateKey: '2026-12-01', soloXpSeconds: 28280 }]);
    const archiveRes = await getReportArchive(
      new Request('http://localhost/api/reports/archive?days=30')
    );
    expect(archiveRes.status).toBe(200);
    expect(await archiveRes.json()).toEqual({
      items: [{ dateKey: '2026-12-01', soloXpSeconds: 28280 }],
    });

    mockRenderServerReportCardPng.mockResolvedValueOnce(Buffer.from([137, 80, 78, 71]));
    const imgRes = await getReportImage(
      new Request('http://localhost/api/reports/image?date=2026-12-01&download=1')
    );
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get('content-type')).toBe('image/png');
    expect(imgRes.headers.get('content-disposition')).toContain('mizan-report-2026-11-29.png');

    mockAutoCheckOverdueReportDelivery.mockResolvedValueOnce({
      caughtUpYesterday: true,
      sentToday: false,
    });
    const autoRes = await postReportSendTelegram(
      new Request('http://localhost/api/reports/send-telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto_check' }),
      })
    );
    expect(autoRes.status).toBe(200);
    expect(await autoRes.json()).toMatchObject({ caughtUpYesterday: true });

    mockDeliverReportToTelegramTargets.mockResolvedValueOnce({
      dateKey: '2026-12-01',
      userPaired: false,
      friendPaired: false,
      sentToUser: false,
      sentToFriend: false,
      userMessageId: null,
      friendMessageId: null,
      photoSent: false,
    });
    const noPairRes = await postReportSendTelegram(
      new Request('http://localhost/api/reports/send-telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateKey: '2026-12-01' }),
      })
    );
    expect(noPairRes.status).toBe(400);
  });
});
