import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/db';
import {
  authenticateMobileDevice,
  createPairingCode,
  MobileAuthError,
  pairMobileDevice,
  revokeMobileDevice,
} from '../mobile-auth';

interface StoredPairing {
  codeHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

interface StoredDevice {
  id: string;
  label: string;
  platform: string;
  tokenHash: string;
  appVersion: string | null;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createFakeMobileAuthDb() {
  const pairings = new Map<string, StoredPairing>();
  const devices = new Map<string, StoredDevice>();
  let seq = 0;

  const db = {
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if ('codeHash' in vals) {
          const row: StoredPairing = {
            codeHash: String(vals.codeHash),
            expiresAt: vals.expiresAt as Date,
            consumedAt: null,
            createdAt: new Date(),
          };
          pairings.set(row.codeHash, row);
          return {
            returning: async () => [row],
          };
        }
        const id = `11111111-1111-4111-8111-${String(++seq).padStart(12, '0')}`;
        const row: StoredDevice = {
          id,
          label: String(vals.label),
          platform: String(vals.platform ?? 'android'),
          tokenHash: String(vals.tokenHash),
          appVersion: (vals.appVersion as string | null) ?? null,
          lastSeenAt: null,
          revokedAt: null,
          createdAt: new Date(),
        };
        devices.set(id, row);
        return {
          returning: async () => [row],
        };
      },
    }),
    _findPairingByHash(hash: string) {
      return pairings.get(hash) ?? null;
    },
    _findDeviceByTokenHash(hash: string) {
      return [...devices.values()].find((d) => d.tokenHash === hash) ?? null;
    },
    _findDeviceById(id: string) {
      return devices.get(id) ?? null;
    },
    _pairings: pairings,
    _devices: devices,
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => [],
        }),
      }),
    }),
  } as unknown as Database & {
    _pairings: Map<string, StoredPairing>;
    _devices: Map<string, StoredDevice>;
  };

  return db;
}

describe('mobile-auth', () => {
  const originalPasscode = process.env.APP_PASSCODE;
  const originalHash = process.env.APP_PASSCODE_HASH;

  afterEach(() => {
    process.env.APP_PASSCODE = originalPasscode;
    process.env.APP_PASSCODE_HASH = originalHash;
    vi.restoreAllMocks();
  });

  it('creates an ephemeral pairing code stored only as a SHA-256 hash', async () => {
    const db = createFakeMobileAuthDb();
    const now = new Date('2026-12-06T12:00:00.000Z');
    const created = await createPairingCode({ db, now });

    expect(created.code).toMatch(/^[A-Z0-9]{8}$/);
    expect(created.expiresAt).toBe('2026-12-06T12:10:00.000Z');
    const stored = db._pairings.get(sha256(created.code));
    expect(stored).toBeDefined();
    expect(stored?.codeHash).not.toBe(created.code);
    expect(stored?.consumedAt).toBeNull();
  });

  it('pairs via pairingCode once, issues Bearer token hashed at rest, and rejects replay', async () => {
    const db = createFakeMobileAuthDb();
    const now = new Date('2026-12-06T12:00:00.000Z');
    const { code } = await createPairingCode({ db, now });

    // Wire lookup/update behavior via injectable ops or mock store overrides:
    let consumed = false;
    const pairingHash = sha256(code);
    const fullDb = {
      ...db,
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              const row = db._pairings.get(pairingHash);
              return row ? [row] : [];
            },
          }),
        }),
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              const row = db._pairings.get(pairingHash);
              if (!row || consumed || row.expiresAt.getTime() <= now.getTime()) {
                return [];
              }
              consumed = true;
              row.consumedAt = (patch.consumedAt as Date) ?? now;
              return [row];
            },
          }),
        }),
      }),
    } as unknown as Database;

    const paired = await pairMobileDevice(
      { label: 'Samsung S23', appVersion: '1.4', pairingCode: code },
      { db: fullDb, now }
    );

    expect(paired.ownerTimezone).toBe('Africa/Cairo');
    expect(paired.deviceToken.length).toBeGreaterThanOrEqual(32);
    const device = db._devices.get(paired.deviceId);
    expect(device?.tokenHash).toBe(sha256(paired.deviceToken));
    expect(device?.label).toBe('Samsung S23');

    await expect(
      pairMobileDevice(
        { label: 'Samsung S23', pairingCode: code },
        { db: fullDb, now }
      )
    ).rejects.toMatchObject({ status: 401 });
  });

  it('pairs via owner passcode fallback and rejects invalid passcode', async () => {
    delete process.env.APP_PASSCODE_HASH;
    process.env.APP_PASSCODE = 'secret-pass-123';
    const db = createFakeMobileAuthDb();

    await expect(
      pairMobileDevice({ label: 'Pixel', passcode: 'wrong' }, { db })
    ).rejects.toBeInstanceOf(MobileAuthError);

    const paired = await pairMobileDevice(
      { label: 'Pixel', passcode: 'secret-pass-123' },
      { db }
    );
    expect(paired.deviceId).toBeTruthy();
    expect(paired.deviceToken).toBeTruthy();
  });

  it('authenticates valid Bearer tokens and blocks missing or revoked devices', async () => {
    const db = createFakeMobileAuthDb();
    delete process.env.APP_PASSCODE_HASH;
    process.env.APP_PASSCODE = 'secret-pass-123';

    const paired = await pairMobileDevice(
      { label: 'Galaxy', passcode: 'secret-pass-123' },
      { db }
    );

    const deviceRow = db._devices.get(paired.deviceId)!;
    const authDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [deviceRow],
          }),
        }),
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              if ('revokedAt' in patch) {
                deviceRow.revokedAt = patch.revokedAt as Date;
                return [deviceRow];
              }
              return [deviceRow];
            },
          }),
        }),
      }),
    } as unknown as Database;

    const missingRes = await authenticateMobileDevice(
      new Request('https://mizan.local/api/v1/mobile/state'),
      { db: authDb }
    );
    expect(missingRes).toEqual({ ok: false, status: 401, error: 'Authentication required.' });

    const validRes = await authenticateMobileDevice(
      new Request('https://mizan.local/api/v1/mobile/state', {
        headers: { Authorization: `Bearer ${paired.deviceToken}` },
      }),
      { db: authDb }
    );
    expect(validRes).toEqual({ ok: true, deviceId: paired.deviceId });

    const revoked = await revokeMobileDevice(paired.deviceId, { db: authDb });
    expect(revoked).toBe(true);

    const afterRevokeRes = await authenticateMobileDevice(
      new Request('https://mizan.local/api/v1/mobile/state', {
        headers: { Authorization: `Bearer ${paired.deviceToken}` },
      }),
      { db: authDb }
    );
    expect(afterRevokeRes).toEqual({
      ok: false,
      status: 403,
      error: 'Device has been revoked.',
    });
  });
});
