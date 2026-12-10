import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { isMizanOwnerEmail, isSupabaseAuthEnabled } from '@/lib/supabase/config';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  if (!isSupabaseAuthEnabled()) {
    return NextResponse.json(
      { error: 'تسجيل الدخول بالبريد غير مفعّل على الخادم.' },
      { status: 503, headers: noStore }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'بيانات الطلب غير صالحة.' }, { status: 400, headers: noStore });
  }

  const email =
    typeof body === 'object' && body !== null && 'email' in body
      ? (body as { email?: unknown }).email
      : undefined;
  if (
    typeof email !== 'string' ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    return NextResponse.json({ error: 'أدخل بريدًا إلكترونيًا صالحًا.' }, { status: 400, headers: noStore });
  }

  if (!isMizanOwnerEmail(email)) {
    return NextResponse.json(
      { error: 'هذا البريد غير مفعّل لحساب ميزان.' },
      { status: 403, headers: noStore }
    );
  }

  const supabase = await createSupabaseServerClient();
  const origin = new URL(request.url).origin;
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim(),
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${origin}/auth/callback?next=/`,
    },
  });
  if (error) {
    console.error('Supabase email OTP request failed', error.code ?? error.name);
    return NextResponse.json(
      { error: 'تعذر إرسال رمز التحقق. تحقق من إعدادات البريد وحاول مجددًا.' },
      { status: 503, headers: noStore }
    );
  }

  return NextResponse.json({ ok: true }, { headers: noStore });
}
