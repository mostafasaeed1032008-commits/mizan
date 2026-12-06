import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { getVapidDiagnostics, sendWebPushToAll } from '@/lib/push';

function describePushDeliveryFailure(failureStatusCounts: Record<string, number>): string {
  if (failureStatusCounts['401'] || failureStatusCounts['403']) {
    return 'خدمة الإشعارات رفضت بيانات التحقق (HTTP 401/403). غالبًا الاشتراك أُنشئ بمفتاح VAPID مختلف؛ أعد تفعيل هذا الجهاز بعد تحديث الصفحة.';
  }
  if (failureStatusCounts['404'] || failureStatusCounts['410']) {
    return 'انتهت صلاحية اشتراك هذا الجهاز وحُذف. أعد تفعيل تنبيهات الجهاز الآن.';
  }
  if (failureStatusCounts['400']) {
    return 'خدمة الإشعارات رفضت بيانات الاشتراك (HTTP 400). أوقف تنبيهات هذا الجهاز ثم فعّلها من جديد.';
  }
  if (failureStatusCounts['429'] || Object.keys(failureStatusCounts).some((code) => Number(code) >= 500)) {
    return 'خدمة الإشعارات مشغولة مؤقتًا. انتظر قليلًا ثم أعد الاختبار.';
  }
  return 'تعذر الوصول إلى خدمة الإشعارات. تحقق من اتصال Brave بالإنترنت ومن إعدادات Shields لهذا الموقع.';
}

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
              ? describePushDeliveryFailure(result.failureStatusCounts)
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
