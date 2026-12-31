import { describe, expect, it } from 'vitest';
import {
  parsePullQuery,
  parseSyncAck,
  parseSyncPush,
} from '../supabase/sync-contracts';

const UUID = '11111111-1111-4111-8111-111111111111';
const DEVICE = '22222222-2222-4222-8222-222222222222';

function validOp(overrides: Record<string, unknown> = {}) {
  return {
    opId: UUID,
    entity: 'user_settings',
    entityId: UUID,
    opType: 'UPSERT',
    payload: { daily_distracting_limit_minutes: 60 },
    origin: 'android',
    deviceId: DEVICE,
    revision: 1,
    clientUpdatedAt: '2026-12-06T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('sync contracts', () => {
  it('accepts a valid op', () => {
    const result = parseSyncPush({ ops: [validOp()] });
    expect(result.ok).toBe(true);
    const winResult = parseSyncPush({ ops: [validOp({ origin: 'windows' })] });
    expect(winResult.ok).toBe(true);
  });

  it('rejects unknown fields', () => {
    const result = parseSyncPush({ ops: [validOp({ surprise: 1 })] });
    expect(result.ok).toBe(false);
  });

  it('rejects selectedPackages in payload', () => {
    const result = parseSyncPush({
      ops: [validOp({ entity: 'schedule_blocks', payload: { selectedPackages: ['com.x'] } })],
    });
    expect(result.ok).toBe(false);
  });

  it('rejects duplicate op ids', () => {
    const result = parseSyncPush({ ops: [validOp(), validOp()] });
    expect(result.ok).toBe(false);
  });

  it('rejects XP entities in MVP A', () => {
    const result = parseSyncPush({ ops: [validOp({ entity: 'xp_events' })] });
    expect(result.ok).toBe(false);
  });

  it('parses ack and pull query', () => {
    expect(parseSyncAck({ deviceId: DEVICE, lastServerSeq: 12 }).ok).toBe(true);
    expect(parseSyncAck({ deviceId: DEVICE, lastServerSeq: -1 }).ok).toBe(false);
    expect(parsePullQuery(new URL('https://x.test/api/v1/sync/pull?cursor=3&limit=10')).ok).toBe(true);
    expect(parsePullQuery(new URL('https://x.test/api/v1/sync/pull?cursor=x')).ok).toBe(false);
  });
});
