import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const state = {
    applied: new Set<string>(),
    appliedInserts: 0,
    telemetryInserts: 0,
  };
  const mobileAppliedOps = { __name: 'mobileAppliedOps', opId: 'opId' };
  const mobileDailyTelemetry = {
    __name: 'mobileDailyTelemetry',
    date: 'date',
    deviceId: 'deviceId',
  };
  const getDb = vi.fn(() => ({
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if (table === mobileAppliedOps) {
          return {
            onConflictDoNothing: () => ({
              returning: async () => {
                state.appliedInserts += 1;
                const opId = vals.opId as string;
                if (state.applied.has(opId)) return [];
                state.applied.add(opId);
                return [{ opId }];
              },
            }),
          };
        }
        return {
          onConflictDoUpdate: async () => {
            state.telemetryInserts += 1;
          },
        };
      },
    }),
    delete: (table: unknown) => ({
      where: (cond: unknown) => {
        if (table === mobileAppliedOps) {
          const chunks = (cond as { queryChunks?: Array<{ value?: unknown } | unknown> })
            ?.queryChunks;
          if (Array.isArray(chunks)) {
            for (const c of chunks) {
              if (typeof c === 'string' && state.applied.has(c)) {
                state.applied.delete(c);
              } else if (c && typeof c === 'object' && 'value' in c && typeof (c as { value?: unknown }).value === 'string') {
                state.applied.delete((c as { value: string }).value);
              }
            }
          }
        }
        return Promise.resolve([]);
      },
    }),
  }));
  const authenticateMobileDevice = vi.fn();
  const touchMobileDevice = vi.fn();
  const resolveMuhasabaDateKey = vi.fn();
  const recordUrgeEvent = vi.fn();
  const buildMobilePolicyPayload = vi.fn();
  return {
    state,
    mobileAppliedOps,
    mobileDailyTelemetry,
    getDb,
    authenticateMobileDevice,
    touchMobileDevice,
    resolveMuhasabaDateKey,
    recordUrgeEvent,
    buildMobilePolicyPayload,
  };
});

vi.mock('@/db', () => ({
  getDb: mocks.getDb,
  mobileAppliedOps: mocks.mobileAppliedOps,
  mobileDailyTelemetry: mocks.mobileDailyTelemetry,
}));
vi.mock('@/lib/mobile-auth', () => ({
  authenticateMobileDevice: mocks.authenticateMobileDevice,
  touchMobileDevice: mocks.touchMobileDevice,
}));
vi.mock('@/lib/muhasaba/day-key', () => ({
  resolveMuhasabaDateKey: mocks.resolveMuhasabaDateKey,
}));
vi.mock('@/lib/muhasaba/consequences', () => ({
  recordUrgeEvent: mocks.recordUrgeEvent,
}));
vi.mock('../policy/route', () => ({
  buildMobilePolicyPayload: mocks.buildMobilePolicyPayload,
}));

import {
  POST,
  findForbiddenMobileKey,
  validateAndNormalizeMobileOps,
} from '../events/route';

const DEVICE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OP1 = '11111111-1111-4111-8111-111111111111';
const OP2 = '22222222-2222-4222-8222-222222222222';

function postRequest(body: unknown): Request {
  return new Request('http://localhost/api/v1/mobile/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.state.applied.clear();
  mocks.state.appliedInserts = 0;
  mocks.state.telemetryInserts = 0;
  vi.clearAllMocks();

  mocks.authenticateMobileDevice.mockResolvedValue({ ok: true, deviceId: DEVICE_ID });
  mocks.touchMobileDevice.mockResolvedValue(undefined);
  mocks.resolveMuhasabaDateKey.mockResolvedValue({ dateKey: '2026-12-30', fajrMin: 310 });
  mocks.recordUrgeEvent.mockResolvedValue(undefined);
  mocks.buildMobilePolicyPayload.mockResolvedValue({ dateKey: '2026-12-30' });
});

describe('validateAndNormalizeMobileOps', () => {
  it('normalizes valid ops and skips non-object entries', () => {
    const result = validateAndNormalizeMobileOps([
      null,
      'raw',
      [1, 2],
      {
        opId: ` ${OP1} `,
        opType: 'urge_event',
        payload: {
          kind: 'browser_urge',
          outcome: 'resisted',
          triggerTag: 'late_night',
          minutesToRecover: 12,
        },
      },
      { opId: OP2, opType: 'curfew_ack' },
      { opId: OP2, opType: 'tamper_signal' },
    ]);

    expect(result).toEqual({
      ok: true,
      ops: [
        {
          opId: OP1,
          opType: 'urge_event',
          urge: {
            kind: 'browser_urge',
            outcome: 'resisted',
            triggerTag: 'late_night',
            minutesToRecover: 12,
          },
        },
        { opId: OP2, opType: 'curfew_ack' },
        { opId: OP2, opType: 'tamper_signal' },
      ],
    });
  });

  it('defaults unknown urge kind to other and omits optional payload fields', () => {
    const result = validateAndNormalizeMobileOps([
      {
        opId: OP1,
        opType: 'urge_event',
        payload: { kind: 'unknown_kind', outcome: 'slipped' },
      },
    ]);

    expect(result).toEqual({
      ok: true,
      ops: [
        {
          opId: OP1,
          opType: 'urge_event',
          urge: {
            kind: 'other',
            outcome: 'slipped',
            triggerTag: null,
            minutesToRecover: null,
          },
        },
      ],
    });
  });

  it('treats missing/non-array ops as an empty list', () => {
    expect(validateAndNormalizeMobileOps(undefined)).toEqual({ ok: true, ops: [] });
    expect(validateAndNormalizeMobileOps({})).toEqual({ ok: true, ops: [] });
  });

  it('rejects invalid opId or opType', () => {
    expect(validateAndNormalizeMobileOps([{ opId: 'bad', opType: 'curfew_ack' }])).toEqual({
      ok: false,
      error: 'Invalid mobile opId or opType.',
    });
    expect(validateAndNormalizeMobileOps([{ opId: OP1, opType: 'unknown' }])).toEqual({
      ok: false,
      error: 'Invalid mobile opId or opType.',
    });
  });

  it('rejects urge_event with invalid or missing outcome', () => {
    expect(
      validateAndNormalizeMobileOps([
        { opId: OP1, opType: 'urge_event', payload: { kind: 'rumination', outcome: 'maybe' } },
      ]),
    ).toEqual({ ok: false, error: 'Invalid urge_event outcome.' });

    expect(
      validateAndNormalizeMobileOps([{ opId: OP1, opType: 'urge_event', payload: null }]),
    ).toEqual({ ok: false, error: 'Invalid urge_event outcome.' });
  });

  it('allows duplicate opIds for execution-time conflict handling', () => {
    const result = validateAndNormalizeMobileOps([
      { opId: OP1, opType: 'curfew_ack' },
      { opId: OP1, opType: 'curfew_ack' },
    ]);

    expect(result).toEqual({
      ok: true,
      ops: [
        { opId: OP1, opType: 'curfew_ack' },
        { opId: OP1, opType: 'curfew_ack' },
      ],
    });
  });
});

describe('mobile events privacy denylist', () => {
  it('still rejects forbidden keys and allows clean op payloads', () => {
    expect(findForbiddenMobileKey({ ops: [{ payload: { packageName: 'com.foo' } }] })).toBe(
      'packageName',
    );
    expect(findForbiddenMobileKey({ ops: [{ payload: { lastDomain: 'x.com' } }] })).toBe(
      'lastDomain',
    );
    expect(findForbiddenMobileKey({ ops: [{ payload: { note: 'free text' } }] })).toBe('note');
    expect(
      findForbiddenMobileKey({
        ops: [
          {
            opId: OP1,
            opType: 'urge_event',
            payload: { kind: 'rumination', outcome: 'resisted', triggerTag: 'late_night' },
          },
        ],
      }),
    ).toBeNull();
  });
});

describe('POST /api/v1/mobile/events pre-validation', () => {
  it('returns 400 with zero writes when an urge_event outcome is invalid', async () => {
    const res = await POST(
      postRequest({
        appVersion: '1.2.3',
        dailyTelemetry: { totalScreenMin: 30 },
        ops: [
          { opId: OP1, opType: 'curfew_ack' },
          { opId: OP2, opType: 'urge_event', payload: { kind: 'rumination', outcome: 'maybe' } },
        ],
      }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid urge_event outcome.' });
    expect(mocks.touchMobileDevice).not.toHaveBeenCalled();
    expect(mocks.state.telemetryInserts).toBe(0);
    expect(mocks.state.appliedInserts).toBe(0);
    expect(mocks.recordUrgeEvent).not.toHaveBeenCalled();
  });

  it('returns 400 with zero writes when a later op has invalid opId/opType', async () => {
    const res = await POST(
      postRequest({
        dailyTelemetry: { totalScreenMin: 30 },
        ops: [
          { opId: OP1, opType: 'curfew_ack' },
          { opId: 'not-a-uuid', opType: 'curfew_ack' },
        ],
      }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid mobile opId or opType.' });
    expect(mocks.touchMobileDevice).not.toHaveBeenCalled();
    expect(mocks.state.telemetryInserts).toBe(0);
    expect(mocks.state.appliedInserts).toBe(0);
    expect(mocks.recordUrgeEvent).not.toHaveBeenCalled();
  });

  it('rejects a body containing forbidden privacy fields before any write', async () => {
    const res = await POST(
      postRequest({
        ops: [{ opId: OP1, opType: 'curfew_ack', payload: { packageName: 'com.foo' } }],
      }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Forbidden privacy field rejected: packageName' });
    expect(mocks.touchMobileDevice).not.toHaveBeenCalled();
    expect(mocks.state.appliedInserts).toBe(0);
  });

  it('allows retrying the same opId after an invalid-outcome 400 since nothing was persisted', async () => {
    const invalidRes = await POST(
      postRequest({
        ops: [{ opId: OP1, opType: 'urge_event', payload: { kind: 'rumination', outcome: 'bad' } }],
      }),
    );
    expect(invalidRes.status).toBe(400);
    expect(mocks.state.appliedInserts).toBe(0);

    const retryRes = await POST(
      postRequest({
        ops: [{ opId: OP1, opType: 'urge_event', payload: { kind: 'rumination', outcome: 'resisted' } }],
      }),
    );
    expect(retryRes.status).toBe(200);
    const retryBody = await retryRes.json();
    expect(retryBody.acceptedOpIds).toEqual([OP1]);
    expect(retryBody.duplicateOpIds).toEqual([]);
    expect(mocks.recordUrgeEvent).toHaveBeenCalledTimes(1);
  });

  it('records first duplicate opId as accepted and subsequent same-request duplicate as duplicate', async () => {
    const res = await POST(
      postRequest({
        dailyTelemetry: { totalScreenMin: 30 },
        ops: [
          {
            opId: OP1,
            opType: 'urge_event',
            payload: {
              kind: 'browser_urge',
              outcome: 'resisted',
              triggerTag: 'late_night',
              minutesToRecover: 12,
            },
          },
          {
            opId: OP1,
            opType: 'urge_event',
            payload: { kind: 'browser_urge', outcome: 'resisted' },
          },
        ],
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.acceptedOpIds).toEqual([OP1]);
    expect(body.duplicateOpIds).toEqual([OP1]);
    expect(mocks.state.telemetryInserts).toBe(1);
    expect(mocks.state.appliedInserts).toBe(2);
    expect(mocks.recordUrgeEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordUrgeEvent).toHaveBeenCalledWith(
      {
        dateKey: '2026-12-30',
        kind: 'browser_urge',
        outcome: 'resisted',
        triggerTag: 'late_night',
        minutesToRecover: 12,
      },
      { db: expect.anything(), now: expect.any(Date) },
    );
  });

  it('releases mobile_applied_ops claim on recordUrgeEvent failure so retries never drop events (B-01/D2-15)', async () => {
    mocks.recordUrgeEvent.mockRejectedValueOnce(new Error('transient_db_blip'));

    const partialRes = await POST(
      postRequest({
        ops: [
          { opId: OP1, opType: 'urge_event', payload: { kind: 'rumination', outcome: 'resisted' } },
          { opId: OP2, opType: 'curfew_ack' },
        ],
      }),
    );
    expect(partialRes.status).toBe(207);
    const partialBody = await partialRes.json();
    expect(partialBody.acceptedOpIds).toEqual([OP2]);
    expect(partialBody.failedOps).toHaveLength(1);
    expect(partialBody.failedOps[0].opId).toBe(OP1);

    // Retry succeeds because OP1 claim was released
    const retryRes = await POST(
      postRequest({
        ops: [
          { opId: OP1, opType: 'urge_event', payload: { kind: 'rumination', outcome: 'resisted' } },
        ],
      }),
    );
    expect(retryRes.status).toBe(200);
    const retryBody = await retryRes.json();
    expect(retryBody.acceptedOpIds).toEqual([OP1]);
    expect(retryBody.failedOps).toEqual([]);
  });

  it('rejects oversized op batches (>50) and out-of-window telemetry dates (>7 days)', async () => {
    const tooManyOps = Array.from({ length: 51 }, (_, i) => ({
      opId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      opType: 'curfew_ack',
    }));
    const batchRes = await POST(postRequest({ ops: tooManyOps }));
    expect(batchRes.status).toBe(400);

    const staleTelRes = await POST(
      postRequest({ dailyTelemetry: { date: '2025-01-01', totalScreenMin: 10 } }),
    );
    expect(staleTelRes.status).toBe(400);
  });
});
