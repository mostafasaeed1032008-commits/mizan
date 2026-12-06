import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  WebhookTargetValidationError,
  getPublishReadinessSnapshot,
  resolveAllowedWebhookTargetUrl,
  verifySameOriginMutation,
} from '@/lib/publish-readiness';
import {
  getTelegramWebhookInfo,
  setTelegramBotCommands,
  setTelegramWebhook,
} from '@/lib/telegram';

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const readiness = getPublishReadinessSnapshot();
  const webhookInfo = readiness.telegramBotConfigured
    ? await getTelegramWebhookInfo()
    : {
        ok: false,
        configured: false,
        urlHost: null,
        urlPath: null,
        hasCustomCertificate: false,
        pendingUpdateCount: 0,
        lastErrorMessage: null,
      };

  return NextResponse.json({
    readiness,
    webhookInfo,
  });
}

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!verifySameOriginMutation(request)) {
    return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
  }

  let body: { targetMode?: unknown } = {};
  try {
    const raw = await request.text();
    if (raw.trim()) {
      body = JSON.parse(raw) as { targetMode?: unknown };
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const targetMode: 'shared' | 'current' =
    body.targetMode === 'current' ? 'current' : 'shared';

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!botToken || !webhookSecret) {
    return NextResponse.json(
      {
        error:
          'متغيرات TELEGRAM_BOT_TOKEN و TELEGRAM_WEBHOOK_SECRET غير مضبوطة في Secrets على الخادم بعد.',
      },
      { status: 400 }
    );
  }

  try {
    const targetWebhookUrl = resolveAllowedWebhookTargetUrl(targetMode, request.headers);
    const [webhookOk, commandsOk] = await Promise.all([
      setTelegramWebhook(targetWebhookUrl, webhookSecret, { token: botToken }),
      setTelegramBotCommands({ token: botToken }),
    ]);

    if (!webhookOk) {
      return NextResponse.json(
        {
          error:
            'تعذر تسجيل رابط Webhook لدى تيليجرام. تأكد من صحة TELEGRAM_BOT_TOKEN وتكرار المحاولة بعد النشر.',
        },
        { status: 502 }
      );
    }

    const webhookInfo = await getTelegramWebhookInfo({ token: botToken });
    return NextResponse.json({
      ok: true,
      commandsRegistered: commandsOk,
      targetWebhookUrl,
      readiness: getPublishReadinessSnapshot(),
      webhookInfo,
    });
  } catch (error) {
    if (error instanceof WebhookTargetValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Telegram webhook registration failed:', error);
    return NextResponse.json(
      { error: 'فشل تسجيل Webhook تيليجرام على الخادم' },
      { status: 500 }
    );
  }
}
