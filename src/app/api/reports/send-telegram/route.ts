import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import {
  autoCheckOverdueReportDelivery,
  deliverReportToTelegramTargets,
} from '@/lib/monitoring-engine';
import { getEffectiveDateKey } from '@/lib/day-window';
import { ReportValidationError } from '@/lib/report-builder';

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const contentType = request.headers.get('content-type') ?? '';
    let dateKey: string | null = null;
    let target: 'both' | 'user' | 'friend' = 'both';
    let mode: 'send' | 'auto_check' = 'send';
    let pngBuffer: Buffer | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const rawDate = form.get('dateKey');
      const rawTarget = form.get('target');
      const rawMode = form.get('mode');
      const rawPhoto = form.get('photo');

      if (typeof rawDate === 'string' && rawDate.trim()) {
        dateKey = rawDate.trim();
      }
      if (rawTarget === 'user' || rawTarget === 'friend' || rawTarget === 'both') {
        target = rawTarget;
      }
      if (rawMode === 'auto_check') {
        mode = 'auto_check';
      }
      if (rawPhoto instanceof Blob && rawPhoto.size > 0 && rawPhoto.size <= 4 * 1024 * 1024) {
        pngBuffer = Buffer.from(await rawPhoto.arrayBuffer());
      }
    } else {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof body.dateKey === 'string' && body.dateKey.trim()) {
        dateKey = body.dateKey.trim();
      }
      if (body.target === 'user' || body.target === 'friend' || body.target === 'both') {
        target = body.target;
      }
      if (body.mode === 'auto_check') {
        mode = 'auto_check';
      }
    }

    if (mode === 'auto_check') {
      const autoRes = await autoCheckOverdueReportDelivery();
      return NextResponse.json({ ok: true, mode: 'auto_check', ...autoRes });
    }

    const resolvedDateKey = dateKey ?? (await getEffectiveDateKey());
    const result = await deliverReportToTelegramTargets({
      dateKey: resolvedDateKey,
      target,
      pngBuffer,
      manualResendAwareness: true,
    });

    if (!result.userPaired && !result.friendPaired) {
      return NextResponse.json(
        {
          error:
            'لا يوجد أي حساب تيليجرام مربوط بعد. ولّد كود الربط من قسم تيليجرام بالأسفل ثم أرسله للبوت أولاً.',
        },
        { status: 400 }
      );
    }

    if (!result.sentToUser && !result.sentToFriend) {
      return NextResponse.json(
        {
          error:
            target === 'friend' && !result.friendPaired
              ? 'حساب الصديق غير مربوط على تيليجرام بعد — اختر إرسالاً لحسابك أو اربط حساب الصديق أولاً.'
              : 'تعذر إرسال التقرير إلى تيليجرام. تأكد من تفعيل البوت TELEGRAM_BOT_TOKEN وصلاحية الربط.',
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      dateKey: result.dateKey,
      sentToUser: result.sentToUser,
      sentToFriend: result.sentToFriend,
      photoSent: result.photoSent,
      userPaired: result.userPaired,
      friendPaired: result.friendPaired,
      alreadyDelivered: Boolean(result.alreadyDelivered),
    });
  } catch (error) {
    if (error instanceof ReportValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to deliver report screenshot to Telegram:', error);
    return NextResponse.json({ error: 'تعذر إرسال التقرير إلى تيليجرام' }, { status: 500 });
  }
}
