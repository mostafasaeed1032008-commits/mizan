import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExcuseLockedError,
  type SetDayExcuseResult,
} from '@/lib/habits-service';

const mockIsAuthenticatedRequest = vi.fn<() => Promise<boolean>>();
const mockStartShiftedDayNow = vi.fn();
const mockGetEffectiveDateKey = vi.fn<() => Promise<string>>();
const mockSetDayExcuse = vi.fn();

vi.mock('@/lib/auth', () => ({
  isAuthenticatedRequest: () => mockIsAuthenticatedRequest(),
}));

vi.mock('@/lib/day-window', async () => {
  const actual = await vi.importActual<typeof import('@/lib/day-window')>('@/lib/day-window');
  return {
    ...actual,
    startShiftedDayNow: (...args: unknown[]) => mockStartShiftedDayNow(...args),
    getEffectiveDateKey: (...args: unknown[]) => mockGetEffectiveDateKey(...(args as [])),
  };
});

vi.mock('@/lib/habits-service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/habits-service')>(
    '@/lib/habits-service'
  );
  return {
    ...actual,
    setDayExcuse: (...args: unknown[]) => mockSetDayExcuse(...args),
  };
});

import { ShiftedDayError, ShiftedDayPendingError } from '@/lib/day-window';
import { POST as postStartNow } from '../day/start-now/route';
import { POST as postExcuse } from '../day/excuse/route';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/day', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('day routes (after-midnight & shifted-day states)', () => {
  beforeEach(() => {
    mockIsAuthenticatedRequest.mockReset();
    mockStartShiftedDayNow.mockReset();
    mockGetEffectiveDateKey.mockReset();
    mockSetDayExcuse.mockReset();
    mockIsAuthenticatedRequest.mockResolvedValue(true);
  });

  it('/api/day/start-now starts a shift window and maps pending/locked errors', async () => {
    mockStartShiftedDayNow.mockResolvedValueOnce({
      alreadyActive: false,
      window: {
        dateKey: '2026-12-31',
        startedAt: new Date('2026-12-31T20:00:00.000Z'),
        endsAt: new Date('2027-01-01T03:20:00.000Z'),
      },
    });
    const ok = await postStartNow();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      ok: true,
      alreadyActive: false,
      dateKey: '2026-12-31',
      startedAt: '2026-12-31T20:00:00.000Z',
      endsAt: '2027-01-01T03:20:00.000Z',
    });

    mockStartShiftedDayNow.mockRejectedValueOnce(new ShiftedDayPendingError('pending report'));
    const pending = await postStartNow();
    expect(pending.status).toBe(409);
    expect(await pending.json()).toEqual({ error: 'pending report' });

    mockStartShiftedDayNow.mockRejectedValueOnce(new ShiftedDayError('before fajr'));
    const invalid = await postStartNow();
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'before fajr' });
  });

  it('/api/day/start-now requires authentication', async () => {
    mockIsAuthenticatedRequest.mockResolvedValueOnce(false);
    const res = await postStartNow();
    expect(res.status).toBe(401);
    expect(mockStartShiftedDayNow).not.toHaveBeenCalled();
  });

  it('/api/day/excuse defaults to the effective shifted day key after midnight', async () => {
    mockGetEffectiveDateKey.mockResolvedValueOnce('2026-12-31');
    mockSetDayExcuse.mockResolvedValueOnce({
      dateKey: '2026-12-31',
      isExcused: true,
      excuseReason: 'مرض',
      excusedAt: '2026-12-31T23:00:00.000Z',
    } satisfies SetDayExcuseResult);

    const res = await postExcuse(jsonRequest({ isExcused: true, reason: 'مرض' }));
    expect(res.status).toBe(200);
    expect(mockSetDayExcuse).toHaveBeenCalledWith({
      dateKey: '2026-12-31',
      isExcused: true,
      reason: 'مرض',
    });
    expect(await res.json()).toMatchObject({
      dateKey: '2026-12-31',
      isExcused: true,
    });
  });

  it('/api/day/excuse returns the real domain error (not a fake report-sent claim)', async () => {
    mockGetEffectiveDateKey.mockResolvedValueOnce('2026-12-31');
    mockSetDayExcuse.mockRejectedValueOnce(
      new ExcuseLockedError('Excuse day can only be updated for today', 'not_today')
    );
    const res = await postExcuse(jsonRequest({ isExcused: true, reason: 'مرض' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Excuse day can only be updated for today' });
  });
});
