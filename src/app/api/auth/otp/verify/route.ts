import { NextResponse } from 'next/server';
import { isMizanOwnerEmail, isSupabaseAuthEnabled } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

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
  const token =
    typeof body === 'object' && body !== null && 'token' in body
      ? (body as { token?: unknown }).token
      : undefined;
  if (
    typeof email !== 'string' ||
    typeof token !== 'string' ||
    token.trim().length < 6 ||
    token.trim().length > 12 ||
    !/^\d+$/.test(token.trim())
  ) {
    return NextResponse.json({ error: 'أدخل البريد ورمز التحقق المكوّن من أرقام.' }, { status: 400, headers: noStore });
  }

  if (!isMizanOwnerEmail(email)) {
    return NextResponse.json({ error: 'البريد أو رمز التحقق غير صحيح.' }, { status: 401, headers: noStore });
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: email.trim(),
    token: token.trim(),
    type: 'email',
  });
  if (error || !data.user?.id || !isMizanOwnerEmail(data.user.email)) {
    return NextResponse.json({ error: 'البريد أو رمز التحقق غير صحيح أو منتهي.' }, { status: 401, headers: noStore });
  }

  return NextResponse.json({ ok: true }, { headers: noStore });
}
