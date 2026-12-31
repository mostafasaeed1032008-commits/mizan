import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabasePublicConfig, isMizanOwnerEmail, isSupabaseAuthEnabled } from './config';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORIES = new Set([
  'communication',
  'education',
  'focus',
  'games',
  'other',
  'social',
  'video',
]);
const DEVICE_FIELDS = new Set(['deviceId', 'label', 'platform']);
const BATCH_FIELDS = new Set(['deviceId', 'events']);
const EVENT_FIELDS = new Set(['eventId', 'localDate', 'timezone', 'category', 'minutes']);
const CONSENT_FIELDS = new Set(['enabled']);

export interface DeviceRegistration {
  deviceId: string;
  label: string;
  platform: 'android' | 'web' | 'windows';
}

export interface DailyUsageEvent {
  eventId: string;
  localDate: string;
  timezone: string;
  category: string;
  minutes: number;
}

export interface DailyUsageBatch {
  deviceId: string;
  events: DailyUsageEvent[];
}

export interface UsageConsentUpdate {
  enabled: boolean;
}

type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyFields(value: Record<string, unknown>, fields: Set<string>): boolean {
  return Object.keys(value).every((key) => fields.has(key));
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isValidTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isValidLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseDeviceRegistration(input: unknown): Validation<DeviceRegistration> {
  if (!isRecord(input) || !hasOnlyFields(input, DEVICE_FIELDS)) {
    return { ok: false, error: 'Invalid device registration.' };
  }

  const { deviceId, label, platform } = input;
  if (
    !isUuid(deviceId) ||
    typeof label !== 'string' ||
    label.trim().length < 1 ||
    label.trim().length > 80 ||
    (platform !== 'android' && platform !== 'web' && platform !== 'windows')
  ) {
    return { ok: false, error: 'Invalid device registration.' };
  }

  return { ok: true, value: { deviceId, label: label.trim(), platform } };
}

export function parseDailyUsageBatch(input: unknown): Validation<DailyUsageBatch> {
  if (!isRecord(input) || !hasOnlyFields(input, BATCH_FIELDS) || !isUuid(input.deviceId)) {
    return { ok: false, error: 'Invalid usage batch.' };
  }

  if (!Array.isArray(input.events) || input.events.length < 1 || input.events.length > 100) {
    return { ok: false, error: 'A batch must contain between 1 and 100 events.' };
  }

  const events: DailyUsageEvent[] = [];
  for (const rawEvent of input.events) {
    if (!isRecord(rawEvent) || !hasOnlyFields(rawEvent, EVENT_FIELDS)) {
      return { ok: false, error: 'Invalid usage event.' };
    }

    const { eventId, localDate, timezone, category, minutes } = rawEvent;
    if (
      !isUuid(eventId) ||
      !isValidLocalDate(localDate) ||
      !isValidTimezone(timezone) ||
      typeof category !== 'string' ||
      !CATEGORIES.has(category) ||
      typeof minutes !== 'number' ||
      !Number.isInteger(minutes) ||
      minutes < 0 ||
      minutes > 1440
    ) {
      return { ok: false, error: 'Invalid usage event.' };
    }

    events.push({ eventId, localDate, timezone, category, minutes });
  }

  if (new Set(events.map((event) => event.eventId)).size !== events.length) {
    return { ok: false, error: 'Usage event IDs must be unique within a batch.' };
  }

  return { ok: true, value: { deviceId: input.deviceId, events } };
}

export function parseUsageConsentUpdate(input: unknown): Validation<UsageConsentUpdate> {
  if (
    !isRecord(input) ||
    !hasOnlyFields(input, CONSENT_FIELDS) ||
    typeof input.enabled !== 'boolean'
  ) {
    return { ok: false, error: 'Invalid consent update.' };
  }
  return { ok: true, value: { enabled: input.enabled } };
}

export type SyncAuthentication =
  | { ok: true; client: SupabaseClient; userId: string }
  | { ok: false; error: string; status: number };

export async function authenticateSyncRequest(request: Request): Promise<SyncAuthentication> {
  if (!isSupabaseAuthEnabled()) {
    return { ok: false, error: 'Sync is not enabled.', status: 503 };
  }

  const authorization = request.headers.get('authorization');
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  if (!match || match[1].length > 4096) {
    return { ok: false, error: 'Authentication required.', status: 401 };
  }

  const config = getSupabasePublicConfig();
  if (!config) {
    return { ok: false, error: 'Sync is not enabled.', status: 503 };
  }

  const client = createClient(config.url, config.publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: {
      headers: { Authorization: `Bearer ${match[1]}` },
    },
  });
  const { data, error } = await client.auth.getUser(match[1]);
  if (error || !data.user?.id || !isMizanOwnerEmail(data.user.email)) {
    return { ok: false, error: 'Authentication required.', status: 401 };
  }

  return { ok: true, client, userId: data.user.id };
}
