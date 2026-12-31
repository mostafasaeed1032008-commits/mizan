import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import {
  appSettings,
  consequenceState,
  getDb,
  prayerDays,
  type PrayerName,
  type PrayerOffsetsMap,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { isAuthenticatedRequest } from '@/lib/auth';
import { sendTelegramMessage } from '@/lib/telegram';
import { formatMinutesToHHMM, parseHHMM } from '@/lib/time';
import { parseWhatsAppFriendsList, WhatsAppPhoneValidationError } from '@/lib/whatsapp';

const RULE_COOLING_OFF_MS = 72 * 60 * 60 * 1000;

const PRAYER_NAMES: readonly PrayerName[] = [
  'Fajr',
  'Sunrise',
  'Dhuhr',
  'Asr',
  'Maghrib',
  'Isha',
];

class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsValidationError';
  }
}

function assertIntInRange(value: unknown, field: string, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new SettingsValidationError(`${field} must be an integer between ${min} and ${max}`);
  }
  return value as number;
}

/**
 * Telegram chat IDs are numeric (negative for groups). An empty string or null
 * unlinks the account, which lets the UI remove a stale pairing without SQL.
 */
function parseTelegramChatId(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new SettingsValidationError(`${field} must be a Telegram chat ID string or null`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (!/^-?\d{5,20}$/.test(trimmed)) {
    throw new SettingsValidationError(`${field} must contain only digits (5–20 characters)`);
  }
  return trimmed;
}

function parseSettingsPatch(
  raw: Record<string, unknown>,
  current: typeof appSettings.$inferSelect
): {
  patch: Partial<typeof appSettings.$inferInsert>;
  scheduleChanged: boolean;
} {
  const patch: Partial<typeof appSettings.$inferInsert> = {};
  let scheduleChanged = false;

  if (raw.cityName !== undefined) {
    if (typeof raw.cityName !== 'string' || raw.cityName.trim().length === 0) {
      throw new SettingsValidationError('cityName must be a non-empty string');
    }
    const trimmed = raw.cityName.trim();
    patch.cityName = trimmed;
    if (trimmed !== current.cityName) scheduleChanged = true;
  }

  if (raw.lat !== undefined) {
    if (typeof raw.lat !== 'number' || !Number.isFinite(raw.lat) || raw.lat < -90 || raw.lat > 90) {
      throw new SettingsValidationError('lat must be a finite number between -90 and 90');
    }
    patch.lat = raw.lat;
    if (raw.lat !== current.lat) scheduleChanged = true;
  }

  if (raw.lng !== undefined) {
    if (typeof raw.lng !== 'number' || !Number.isFinite(raw.lng) || raw.lng < -180 || raw.lng > 180) {
      throw new SettingsValidationError('lng must be a finite number between -180 and 180');
    }
    patch.lng = raw.lng;
    if (raw.lng !== current.lng) scheduleChanged = true;
  }

  if (raw.prayerMethod !== undefined) {
    const method = assertIntInRange(raw.prayerMethod, 'prayerMethod', 0, 99);
    patch.prayerMethod = method;
    if (method !== current.prayerMethod) scheduleChanged = true;
  }

  if (raw.globalOffsetMin !== undefined) {
    const offset = assertIntInRange(raw.globalOffsetMin, 'globalOffsetMin', -180, 180);
    patch.globalOffsetMin = offset;
    if (offset !== current.globalOffsetMin) scheduleChanged = true;
  }

  if (raw.prayerOffsetsJson !== undefined) {
    if (
      !raw.prayerOffsetsJson ||
      typeof raw.prayerOffsetsJson !== 'object' ||
      Array.isArray(raw.prayerOffsetsJson)
    ) {
      throw new SettingsValidationError('prayerOffsetsJson must be an object');
    }
    const inputOffsets = raw.prayerOffsetsJson as Record<string, unknown>;
    const merged: PrayerOffsetsMap = { ...current.prayerOffsetsJson };
    for (const [key, val] of Object.entries(inputOffsets)) {
      if (!PRAYER_NAMES.includes(key as PrayerName)) {
        throw new SettingsValidationError(`Unknown prayer offset key "${key}"`);
      }
      merged[key as PrayerName] = assertIntInRange(val, `prayerOffsetsJson.${key}`, -180, 180);
    }
    patch.prayerOffsetsJson = merged;
    if (PRAYER_NAMES.some((name) => merged[name] !== current.prayerOffsetsJson[name])) {
      scheduleChanged = true;
    }
  }

  if (raw.wakeOffsetMin !== undefined) {
    const val = assertIntInRange(raw.wakeOffsetMin, 'wakeOffsetMin', 0, 180);
    patch.wakeOffsetMin = val;
    if (val !== current.wakeOffsetMin) scheduleChanged = true;
  }

  if (raw.sleepTargetMin !== undefined) {
    const val = assertIntInRange(raw.sleepTargetMin, 'sleepTargetMin', 180, 720);
    patch.sleepTargetMin = val;
    if (val !== current.sleepTargetMin) scheduleChanged = true;
  }

  if (raw.morningGraceMin !== undefined) {
    patch.morningGraceMin = assertIntInRange(raw.morningGraceMin, 'morningGraceMin', 0, 180);
  }

  if (raw.dailyXpTargetMin !== undefined) {
    patch.dailyXpTargetMin = assertIntInRange(raw.dailyXpTargetMin, 'dailyXpTargetMin', 30, 960);
  }

  if (raw.reportMode !== undefined) {
    if (raw.reportMode !== 'before_sleep' && raw.reportMode !== 'fixed') {
      throw new SettingsValidationError('reportMode must be "before_sleep" or "fixed"');
    }
    patch.reportMode = raw.reportMode;
  }

  if (raw.reportFixedTime !== undefined) {
    if (typeof raw.reportFixedTime !== 'string') {
      throw new SettingsValidationError('reportFixedTime must be an HH:MM string');
    }
    try {
      const min = parseHHMM(raw.reportFixedTime);
      patch.reportFixedTime = formatMinutesToHHMM(min);
    } catch {
      throw new SettingsValidationError('reportFixedTime must be a valid HH:MM time (00:00..23:59)');
    }
  }

  if (raw.theme !== undefined) {
    if (raw.theme !== 'dark' && raw.theme !== 'light') {
      throw new SettingsValidationError('theme must be "dark" or "light"');
    }
    patch.theme = raw.theme;
  }

  if (raw.userTelegramChatId !== undefined) {
    patch.userTelegramChatId = parseTelegramChatId(
      raw.userTelegramChatId,
      'userTelegramChatId'
    );
  }

  if (raw.friendTelegramChatId !== undefined) {
    patch.friendTelegramChatId = parseTelegramChatId(
      raw.friendTelegramChatId,
      'friendTelegramChatId'
    );
  }

  if (raw.regeneratePairToken !== undefined) {
    if (
      raw.regeneratePairToken !== 'user' &&
      raw.regeneratePairToken !== 'friend' &&
      raw.regeneratePairToken !== 'both'
    ) {
      throw new SettingsValidationError('regeneratePairToken must be "user", "friend", or "both"');
    }
    if (raw.regeneratePairToken === 'user' || raw.regeneratePairToken === 'both') {
      patch.pairTokenUser = randomBytes(12).toString('hex');
    }
    if (raw.regeneratePairToken === 'friend' || raw.regeneratePairToken === 'both') {
      patch.pairTokenFriend = randomBytes(12).toString('hex');
    }
  }

  if (raw.whatsappFriendsJson !== undefined) {
    try {
      patch.whatsappFriendsJson = parseWhatsAppFriendsList(raw.whatsappFriendsJson);
    } catch (err) {
      throw new SettingsValidationError(
        err instanceof WhatsAppPhoneValidationError ? err.message : 'قائمة أصدقاء واتساب غير صالحة'
      );
    }
  }

  return { patch, scheduleChanged };
}

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const db = getDb();
    await ensureSeeded(db);
    const [settingsRow] = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);

    if (!settingsRow) {
      return NextResponse.json({ error: 'Settings not found' }, { status: 404 });
    }
    return NextResponse.json(settingsRow);
  } catch (error) {
    console.error('Failed to load settings:', error);
    return NextResponse.json({ error: 'Failed to load settings' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  try {
    const db = getDb();
    await ensureSeeded(db);

    const [current] = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);

    if (!current) {
      return NextResponse.json({ error: 'Settings not found' }, { status: 404 });
    }

    const { patch, scheduleChanged } = parseSettingsPatch(
      body as Record<string, unknown>,
      current
    );

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No updatable fields provided' }, { status: 400 });
    }

    // Hard-reject self-pairing: user and friend must NEVER share the same Telegram chat_id
    const effectiveUserChatId =
      patch.userTelegramChatId !== undefined
        ? patch.userTelegramChatId
        : current.userTelegramChatId;
    const effectiveFriendChatId =
      patch.friendTelegramChatId !== undefined
        ? patch.friendTelegramChatId
        : current.friendTelegramChatId;
    if (
      effectiveUserChatId &&
      effectiveFriendChatId &&
      effectiveUserChatId === effectiveFriendChatId
    ) {
      return NextResponse.json(
        { error: 'لا يمكن ربط نفس حساب تيليجرام كحساب المستخدم وحساب الصديق معًا' },
        { status: 400 }
      );
    }

    // Anti-Disarm: changing or clearing an already-bound friendTelegramChatId triggers
    // an immediate neutral disarm notice to the current friend + 72h cooling-off pending change
    let pendingFriendChangeNotice: {
      pendingField: 'friendTelegramChatId';
      requestedValue: string | null;
      appliesAt: string;
    } | null = null;
    if (
      patch.friendTelegramChatId !== undefined &&
      current.friendTelegramChatId &&
      patch.friendTelegramChatId !== current.friendTelegramChatId
    ) {
      const requestedValue = patch.friendTelegramChatId;
      const appliesAt = new Date(Date.now() + RULE_COOLING_OFF_MS).toISOString();
      delete patch.friendTelegramChatId;

      await sendTelegramMessage(
        current.friendTelegramChatId,
        'ℹ️ إشعار محايد من ميزان: تم تقديم طلب لتعديل أو إيقاف ربط شريك المتابعة (مهلة تأكيد 72 ساعة قبل التنفيذ). شكراً لوقتك.'
      ).catch(() => {});

      try {
        const [csRow] = await db
          .select()
          .from(consequenceState)
          .where(eq(consequenceState.id, 1))
          .limit(1);
        const existingPending = Array.isArray(csRow?.pendingRuleChangesJson)
          ? csRow.pendingRuleChangesJson
          : [];
        const nextPending = [
          ...existingPending.filter((item) => !('friendTelegramChatId' in (item?.changes ?? {}))),
          {
            id: `rc_fr_${Date.now().toString(36)}`,
            changes: { friendTelegramChatId: requestedValue },
            requestedAt: new Date().toISOString(),
            effectiveAt: appliesAt,
            notifiedFriend: true,
          },
        ];
        if (csRow) {
          await db
            .update(consequenceState)
            .set({ pendingRuleChangesJson: nextPending, updatedAt: new Date() })
            .where(eq(consequenceState.id, 1));
        }
      } catch {
        // Keep API safe if Phase 2 migration SQL hasn't been pushed to Neon yet.
      }

      pendingFriendChangeNotice = {
        pendingField: 'friendTelegramChatId',
        requestedValue,
        appliesAt,
      };
    }

    if (Object.keys(patch).length === 0 && pendingFriendChangeNotice) {
      return NextResponse.json(
        {
          ...current,
          pendingFriendChange: pendingFriendChangeNotice,
          message: 'تم إشعار الصديق الحالي وتفعيل مهلة 72 ساعة قبل تنفيذ التعديل.',
        },
        { status: 202 }
      );
    }

    const [updated] = await db
      .update(appSettings)
      .set(patch)
      .where(eq(appSettings.id, 1))
      .returning();

    // Invalidate cached prayer_days blocks while preserving excuse state (isExcused/excuseReason/excusedAt)
    if (scheduleChanged) {
      await db
        .update(prayerDays)
        .set({ blocksJson: {}, updatedAt: new Date() });
    }

    return NextResponse.json(
      pendingFriendChangeNotice
        ? { ...updated, pendingFriendChange: pendingFriendChangeNotice }
        : updated
    );
  } catch (error) {
    if (error instanceof SettingsValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to update settings:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}
