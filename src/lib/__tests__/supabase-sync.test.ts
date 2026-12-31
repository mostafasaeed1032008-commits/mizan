import { describe, expect, it } from 'vitest';
import {
  parseDailyUsageBatch,
  parseDeviceRegistration,
  parseUsageConsentUpdate,
} from '../supabase/sync';

const DEVICE_ID = '123e4567-e89b-42d3-a456-426614174000';
const EVENT_ID = '123e4567-e89b-42d3-a456-426614174001';

describe('Supabase sync payload validation', () => {
  it('accepts a minimal device registration and trims the display label', () => {
    expect(
      parseDeviceRegistration({
        deviceId: DEVICE_ID,
        label: '  My phone  ',
        platform: 'android',
      })
    ).toEqual({
      ok: true,
      value: { deviceId: DEVICE_ID, label: 'My phone', platform: 'android' },
    });
    expect(
      parseDeviceRegistration({
        deviceId: DEVICE_ID,
        label: '  Mizan Laptop  ',
        platform: 'windows',
      })
    ).toEqual({
      ok: true,
      value: { deviceId: DEVICE_ID, label: 'Mizan Laptop', platform: 'windows' },
    });
  });

  it('rejects unknown device fields and unsupported platforms', () => {
    expect(
      parseDeviceRegistration({
        deviceId: DEVICE_ID,
        label: 'Phone',
        platform: 'android',
        packageNames: ['private.app'],
      }).ok
    ).toBe(false);

    expect(
      parseDeviceRegistration({
        deviceId: DEVICE_ID,
        label: 'Phone',
        platform: 'ios',
      }).ok
    ).toBe(false);
  });

  it('accepts category totals while rejecting app-level detail and duplicate event IDs', () => {
    const event = {
      eventId: EVENT_ID,
      localDate: '2026-06-06',
      timezone: 'Africa/Cairo',
      category: 'focus',
      minutes: 25,
    };

    expect(parseDailyUsageBatch({ deviceId: DEVICE_ID, events: [event] })).toEqual({
      ok: true,
      value: { deviceId: DEVICE_ID, events: [event] },
    });
    expect(
      parseDailyUsageBatch({
        deviceId: DEVICE_ID,
        events: [{ ...event, packageName: 'private.app' }],
      }).ok
    ).toBe(false);
    expect(
      parseDailyUsageBatch({ deviceId: DEVICE_ID, events: [event, event] }).ok
    ).toBe(false);
  });

  it.each([
    ['invalid calendar date', { localDate: '2026-02-30' }],
    ['invalid timezone', { timezone: 'not/a-zone' }],
    ['unsupported category', { category: 'browser' }],
    ['out-of-range duration', { minutes: 1441 }],
    ['non-integer duration', { minutes: 1.5 }],
  ])('rejects %s', (_description, override) => {
    expect(
      parseDailyUsageBatch({
        deviceId: DEVICE_ID,
        events: [
          {
            eventId: EVENT_ID,
            localDate: '2026-06-06',
            timezone: 'Africa/Cairo',
            category: 'focus',
            minutes: 25,
            ...override,
          },
        ],
      }).ok
    ).toBe(false);
  });

  it('caps the batch size at 100 events', () => {
    const events = Array.from({ length: 101 }, (_, index) => ({
      eventId: `123e4567-e89b-42d3-a456-${index.toString().padStart(12, '0')}`,
      localDate: '2026-06-06',
      timezone: 'Africa/Cairo',
      category: 'focus',
      minutes: 1,
    }));

    expect(parseDailyUsageBatch({ deviceId: DEVICE_ID, events }).ok).toBe(false);
  });

  it('accepts only an explicit boolean for usage-consent updates', () => {
    expect(parseUsageConsentUpdate({ enabled: true })).toEqual({
      ok: true,
      value: { enabled: true },
    });
    expect(parseUsageConsentUpdate({ enabled: 'true' }).ok).toBe(false);
    expect(parseUsageConsentUpdate({ enabled: true, userId: DEVICE_ID }).ok).toBe(false);
  });
});
