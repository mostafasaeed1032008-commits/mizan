import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { appSettings, getDb, urgeEvents } from '@/db';
import { isAuthenticatedRequest } from '@/lib/auth';
import { sendTelegramMessage } from '@/lib/telegram';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import {
  applyMaturedRuleChanges,
  cancelPendingRuleChange,
  completeKaffaraTask,
  ensureConsequenceState,
  evaluateDeadManSwitch,
  getTodayUrgeStats,
  recordUrgeEvent,
  requestRuleChange,
} from '@/lib/muhasaba/consequences';
import { MuhasabaValidationError } from '@/lib/muhasaba/engine';

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const db = getDb();
    const url = new URL(request.url);
    const includeDeadMan = url.searchParams.get('includeDeadMan') === '1';
    const [{ dateKey }, state, recentUrges] = await Promise.all([
      resolveMuhasabaDateKey(),
      applyMaturedRuleChanges(db),
      db.select().from(urgeEvents).orderBy(desc(urgeEvents.occurredAt)).limit(20),
    ]);
    const todayUrgeStats = await getTodayUrgeStats(dateKey, {
      db,
      maxRewardedPerDay: state.maxRewardedResistsPerDay,
    });
    const deadMan = includeDeadMan ? await evaluateDeadManSwitch(dateKey, { db }) : null;
    return NextResponse.json({ state, deadMan, recentUrges, todayUrgeStats, dateKey });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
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
  const rec = body as Record<string, unknown>;
  try {
    const { dateKey } = await resolveMuhasabaDateKey();
    if (rec.action === 'record_urge') {
      const outcome = rec.outcome === 'slipped' ? 'slipped' : rec.outcome === 'resisted' ? 'resisted' : null;
      if (!outcome) {
        return NextResponse.json({ error: 'Invalid outcome' }, { status: 400 });
      }
      const res = await recordUrgeEvent({
        dateKey,
        kind:
          rec.kind === 'telegram_search' || rec.kind === 'browser_urge' || rec.kind === 'other'
            ? rec.kind
            : 'rumination',
        outcome,
        triggerTag: typeof rec.triggerTag === 'string' ? rec.triggerTag : null,
        minutesToRecover:
          typeof rec.minutesToRecover === 'number' && Number.isFinite(rec.minutesToRecover)
            ? rec.minutesToRecover
            : null,
      });
      return NextResponse.json(res);
    }
    if (rec.action === 'complete_kaffara') {
      const state = await completeKaffaraTask(typeof rec.taskId === 'string' ? rec.taskId : '');
      return NextResponse.json({ state });
    }
    if (rec.action === 'cancel_rule_change') {
      const state = await cancelPendingRuleChange(typeof rec.changeId === 'string' ? rec.changeId : '');
      return NextResponse.json({ state });
    }
    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (err) {
    if (err instanceof MuhasabaValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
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
    await ensureConsequenceState(db);
    const [settings] = await db
      .select({
        userTelegramChatId: appSettings.userTelegramChatId,
        friendTelegramChatId: appSettings.friendTelegramChatId,
      })
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .limit(1);

    const patch = body as Record<string, unknown>;
    if (
      patch.friendTelegramChatId !== undefined &&
      typeof patch.friendTelegramChatId === 'string' &&
      patch.friendTelegramChatId.trim() &&
      settings?.userTelegramChatId &&
      patch.friendTelegramChatId.trim() === settings.userTelegramChatId
    ) {
      return NextResponse.json(
        { error: 'لا يمكن ربط نفس حساب تيليجرام كحساب المستخدم وحساب الصديق معًا' },
        { status: 400 },
      );
    }

    const currentFriendChatId = settings?.friendTelegramChatId ?? null;
    const res = await requestRuleChange(patch, {
      db,
      currentFriendChatId,
      onDisarmNotice: currentFriendChatId
        ? async (message) => {
            await sendTelegramMessage(currentFriendChatId, message).catch(() => {});
          }
        : undefined,
    });
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof MuhasabaValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
