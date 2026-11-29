import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictError,
  DayLockedError,
  ValidationError,
  type StopwatchSnapshot,
} from '@/lib/stopwatch-service';

const mockIsAuthenticatedRequest = vi.fn<() => Promise<boolean>>();
const mockGetStopwatchSnapshot = vi.fn();
const mockStartStopwatch = vi.fn();
const mockPauseStopwatch = vi.fn();
const mockLapStopwatch = vi.fn();
const mockAddManualAdjustment = vi.fn();
const mockHeartbeatStopwatch = vi.fn();

vi.mock('@/lib/auth', () => ({
  isAuthenticatedRequest: () => mockIsAuthenticatedRequest(),
}));

vi.mock('@/lib/stopwatch-service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/stopwatch-service')>(
    '@/lib/stopwatch-service'
  );
  return {
    ...actual,
    getStopwatchSnapshot: (...args: unknown[]) => mockGetStopwatchSnapshot(...args),
    startStopwatch: (...args: unknown[]) => mockStartStopwatch(...args),
    pauseStopwatch: (...args: unknown[]) => mockPauseStopwatch(...args),
    lapStopwatch: (...args: unknown[]) => mockLapStopwatch(...args),
    addManualAdjustment: (...args: unknown[]) => mockAddManualAdjustment(...args),
    heartbeatStopwatch: (...args: unknown[]) => mockHeartbeatStopwatch(...args),
  };
});

import { GET as getStopwatchRoute } from '../route';
import { POST as startStopwatchRoute } from '../start/route';
import { POST as pauseStopwatchRoute } from '../pause/route';
import { POST as lapStopwatchRoute } from '../lap/route';
import { POST as manualStopwatchRoute } from '../manual/route';
import { POST as heartbeatStopwatchRoute } from '../heartbeat/route';

const sampleSnapshot: StopwatchSnapshot = {
  dateKey: '2026-11-29',
  isLocked: false,
  dailyXpTargetMin: 360,
  todayXpSeconds: 1800,
  currentBlockCode: 'block_1',
  isBlock4Protected: false,
  activeSession: null,
  sessions: [],
};

describe('stopwatch API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAuthenticatedRequest.mockResolvedValue(true);
    mockGetStopwatchSnapshot.mockResolvedValue(sampleSnapshot);
    mockStartStopwatch.mockResolvedValue(sampleSnapshot);
    mockPauseStopwatch.mockResolvedValue(sampleSnapshot);
    mockLapStopwatch.mockResolvedValue(sampleSnapshot);
    mockAddManualAdjustment.mockResolvedValue(sampleSnapshot);
    mockHeartbeatStopwatch.mockResolvedValue(sampleSnapshot);
  });

  it('enforces 401 authentication across all 6 stopwatch routes', async () => {
    mockIsAuthenticatedRequest.mockResolvedValue(false);

    const responses = await Promise.all([
      getStopwatchRoute(new Request('http://localhost/api/stopwatch')),
      startStopwatchRoute(new Request('http://localhost/api/stopwatch/start', { method: 'POST' })),
      pauseStopwatchRoute(),
      lapStopwatchRoute(new Request('http://localhost/api/stopwatch/lap', { method: 'POST' })),
      manualStopwatchRoute(
        new Request('http://localhost/api/stopwatch/manual', {
          method: 'POST',
          body: JSON.stringify({}),
        })
      ),
      heartbeatStopwatchRoute(),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it('maps DayLockedError to HTTP 403 and ValidationError / 23503 to HTTP 400', async () => {
    mockStartStopwatch.mockRejectedValueOnce(new DayLockedError('Date is locked'));
    const lockedRes = await startStopwatchRoute(
      new Request('http://localhost/api/stopwatch/start', { method: 'POST', body: '{}' })
    );
    expect(lockedRes.status).toBe(403);

    mockLapStopwatch.mockRejectedValueOnce(new ValidationError('No active stopwatch session'));
    const badLapRes = await lapStopwatchRoute(
      new Request('http://localhost/api/stopwatch/lap', { method: 'POST', body: '{}' })
    );
    expect(badLapRes.status).toBe(400);

    mockLapStopwatch.mockRejectedValueOnce(new ConflictError('Concurrent lap conflict'));
    const conflictLapRes = await lapStopwatchRoute(
      new Request('http://localhost/api/stopwatch/lap', { method: 'POST', body: '{}' })
    );
    expect(conflictLapRes.status).toBe(409);

    mockAddManualAdjustment.mockRejectedValueOnce(
      Object.assign(new Error('fk'), { code: '23503' })
    );
    const fkRes = await manualStopwatchRoute(
      new Request('http://localhost/api/stopwatch/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateKey: '2026-11-29',
          subjectId: '11111111-1111-4111-8111-111111111111',
          startMin: 300,
          endMin: 360,
          reason: 'نسيت التشغيل',
        }),
      })
    );
    expect(fkRes.status).toBe(400);

    const badJsonRes = await startStopwatchRoute(
      new Request('http://localhost/api/stopwatch/start', {
        method: 'POST',
        body: '{invalid',
      })
    );
    expect(badJsonRes.status).toBe(400);
  });

  it('returns snapshot payloads on valid requests', async () => {
    const getRes = await getStopwatchRoute(
      new Request('http://localhost/api/stopwatch?date=2026-11-29')
    );
    expect(getRes.status).toBe(200);
    expect(mockGetStopwatchSnapshot).toHaveBeenCalledWith('2026-11-29');

    const startRes = await startStopwatchRoute(
      new Request('http://localhost/api/stopwatch/start', { method: 'POST' })
    );
    expect(startRes.status).toBe(200);
    expect(mockStartStopwatch).toHaveBeenCalledWith({});

    const pauseRes = await pauseStopwatchRoute();
    expect(pauseRes.status).toBe(200);

    const lapRes = await lapStopwatchRoute(
      new Request('http://localhost/api/stopwatch/lap', {
        method: 'POST',
        body: JSON.stringify({ notes: 'chapter 2' }),
      })
    );
    expect(lapRes.status).toBe(200);
    expect(mockLapStopwatch).toHaveBeenCalledWith({ notes: 'chapter 2' });

    const manualRes = await manualStopwatchRoute(
      new Request('http://localhost/api/stopwatch/manual', {
        method: 'POST',
        body: JSON.stringify({
          dateKey: '2026-11-29',
          startMin: 300,
          endMin: 360,
          reason: 'مراجعة',
        }),
      })
    );
    expect(manualRes.status).toBe(201);

    const hbRes = await heartbeatStopwatchRoute();
    expect(hbRes.status).toBe(200);
  });
});
