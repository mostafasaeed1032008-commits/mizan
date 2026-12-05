import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { getVapidDiagnostics, sendWebPushToAll } from '@/lib/push';

/** Sends a one-off verification notification to every registered browser. */
export async function POST() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const vapid = getVapidDiagnostics();
  if (!vapid.configured) {
    return NextResponse.json(
      {
        ok: false,
        error:
          vapid.issue === 'mismatch'
            ? 'مفتاحا VAPID العام والخاص غير متطابقين على الخادم.'
            : vapid.issue === 'invalid'
              ? 'صيغة مفاتيح VAPID على الخادم غير صالحة.'
              : 'مفاتيح VAPID غير مهيأة على الخادم.',
        configurationIssue: vapid.issue,
      },
      { status: 409 }
    );
  }

  try {
    const result = await sendWebPushToAll({
      title: 'ميزان — إشعار تجريبي',
      body: 'تمام! قناة تنبيهات هذا الجهاز تعمل. هكذا ستصلك متابعة الميزان.',
      tag: 'mizan-test',
      url: '/',
    });

    if (result.sent === 0) {
      return NextResponse.json(
        {
          ok: false,
          ...result,
          error:
            result.failed > 0
              ? 'فشل توصيل الإشعار للجهاز. جرّب إعادة تفعيل التنبيهات من هذا المتصفح.'
              : 'لا يوجد جهاز مسجّل بعد. فعّل تنبيهات هذا الجهاز أولاً.',
        },
        { status: 409 }
      );
    }

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('Failed to send test push:', error);
    return NextResponse.json({ ok: false, error: 'تعذر إرسال الإشعار التجريبي.' }, { status: 500 });
  }
}
