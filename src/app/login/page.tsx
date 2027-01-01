'use client';

import Image from 'next/image';
import { Suspense, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Lock } from 'lucide-react';

const SUPABASE_AUTH_ENABLED = process.env.NEXT_PUBLIC_SUPABASE_AUTH_ENABLED === 'true';

function resolveSafeNextPath(rawNext: string | null): string {
  if (
    !rawNext ||
    !rawNext.startsWith('/') ||
    rawNext.startsWith('//') ||
    rawNext.includes('\\') ||
    /[\r\n]/.test(rawNext)
  ) {
    return '/';
  }
  return rawNext;
}

function EmailOtpLoginForm({ onSwitchToPasscode }: { onSwitchToPasscode: () => void }) {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [sent, setSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const callbackError = searchParams.get('error');
  const callbackErrorText =
    callbackError === 'link'
      ? 'رابط الدخول منتهي أو غير صالح. اطلب رمزاً جديداً أو استخدم رمز الدخول الشخصي.'
      : callbackError === 'owner'
        ? 'هذا البريد غير مفعّل لحساب ميزان.'
        : callbackError === 'auth_disabled'
          ? 'الدخول بالبريد غير مفعّل على هذا الخادم.'
          : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (!email.trim()) {
      setErrorMsg('أدخل البريد الإلكتروني المرتبط بحساب ميزان.');
      return;
    }
    if (sent && !/^\d{6,12}$/.test(token.trim())) {
      setErrorMsg('أدخل رمز التحقق المرسل إلى بريدك.');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(
        sent ? '/api/auth/otp/verify' : '/api/auth/otp/start',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify(sent ? { email, token } : { email }),
        }
      );
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setErrorMsg(data?.error || 'تعذر إكمال تسجيل الدخول، حاول مجددًا.');
        return;
      }

      if (!sent) {
        setSent(true);
        return;
      }

      window.location.assign(resolveSafeNextPath(searchParams.get('next')));
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم، تحقق من الشبكة.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <section className="mz-login-card w-full max-w-md rounded-2xl mizan-card p-7 space-y-6">
        <div className="flex flex-col items-center text-center gap-3">
          <Image
            src="/logo.png"
            alt="شعار ميزان"
            width={80}
            height={80}
            priority
            className="h-20 w-20 rounded-2xl object-cover shadow-lg ring-1 ring-amber-400/30"
          />
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">ميزان</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              تسجيل الدخول الآمن إلى حسابك
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {callbackErrorText && (
            <div role="alert" className="rounded-xl border tone-amber px-3.5 py-2.5 text-sm">
              {callbackErrorText}
            </div>
          )}

          <div className="space-y-2">
            <label htmlFor="email" className="block text-sm font-semibold text-[var(--text-secondary)]">
              البريد الإلكتروني
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoFocus
              autoComplete="email"
              required
              maxLength={254}
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-4 py-3 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
            />
          </div>

          {sent && (
            <div className="space-y-2">
              <label htmlFor="otp" className="block text-sm font-semibold text-[var(--text-secondary)]">
                رمز التحقق
              </label>
              <div className="relative">
                <input
                  id="otp"
                  name="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  maxLength={12}
                  placeholder="أدخل الرمز المرسل إلى بريدك"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-4 py-3 pe-11 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                />
                <Lock className="h-4 w-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-3.5 pointer-events-none" />
              </div>
              <p role="status" className="text-xs leading-relaxed text-[var(--text-muted)]">
                وصلك إيميل؟ اضغط رابط الدخول الموجود في الرسالة مباشرة، أو أدخل الرمز إن كان
                مكتوباً فيها. لو الرسالة فيها رابط فقط، استخدم الزر بالأسفل للدخول برمزك الشخصي.
              </p>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="rounded-xl border tone-red px-3.5 py-2.5 text-sm">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-4 py-3 text-base font-bold text-white transition cursor-pointer"
          >
            {isSubmitting ? 'جارٍ التحقق...' : sent ? 'تأكيد الرمز' : 'إرسال رمز الدخول'}
          </button>
          {sent && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setToken('');
                setSent(false);
                setErrorMsg(null);
              }}
              className="w-full text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              تغيير البريد
            </button>
          )}

          <button
            type="button"
            onClick={onSwitchToPasscode}
            className="w-full text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--accent-emerald)] underline underline-offset-4"
          >
            الدخول برمز شخصي بدل البريد
          </button>
        </form>

        <p className="text-xs text-center text-[var(--text-muted)]">
          حساب شخصي خاص • رمز التحقق صالح للاستخدام مرة واحدة
        </p>
      </section>
    </main>
  );
}

function LoginForm({ onSwitchToEmail }: { onSwitchToEmail?: () => void }) {
  const searchParams = useSearchParams();
  const [passcode, setPasscode] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (passcode.trim().length === 0) {
      setErrorMsg('يرجى إدخال رمز الدخول');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ passcode }),
      });

      if (!response.ok) {
        if (response.status === 401) {
          setErrorMsg('رمز الدخول غير صحيح');
        } else {
          const data = (await response.json().catch(() => null)) as { error?: string } | null;
          setErrorMsg(data?.error || 'تعذر تسجيل الدخول، حاول مرة أخرى');
        }
        return;
      }

      const nextPath = resolveSafeNextPath(searchParams.get('next'));
      window.location.assign(nextPath);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم، تحقق من الشبكة');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <section className="mz-login-card w-full max-w-md rounded-2xl mizan-card p-7 space-y-6">
        <div className="flex flex-col items-center text-center gap-3">
          <Image
            src="/logo.png"
            alt="شعار ميزان"
            width={80}
            height={80}
            priority
            className="h-20 w-20 rounded-2xl object-cover shadow-lg ring-1 ring-amber-400/30"
          />
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">ميزان</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              نظام المتابعة اليومية وتنظيم البلوكات الخمسة
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="passcode"
              className="block text-sm font-semibold text-[var(--text-secondary)]"
            >
              رمز الدخول الشخصي
            </label>
            <div className="relative">
              <input
                id="passcode"
                name="passcode"
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="أدخل رمز الدخول"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-4 py-3 pe-11 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
              />
              <Lock className="h-4 w-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-3.5 pointer-events-none" />
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border tone-red px-3.5 py-2.5 text-sm"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-4 py-3 text-base font-bold text-white transition cursor-pointer"
          >
            {isSubmitting ? 'جارٍ التحقق...' : 'دخول'}
          </button>

          {onSwitchToEmail && (
            <button
              type="button"
              onClick={onSwitchToEmail}
              className="w-full text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--accent-emerald)] underline underline-offset-4"
            >
              الدخول بالبريد الإلكتروني بدل الرمز
            </button>
          )}
        </form>

        <p className="text-xs text-center text-[var(--text-muted)]">
          حساب شخصي خاص • بتوقيت القاهرة (المحمودية، البحيرة)
        </p>
      </section>
    </main>
  );
}

export default function LoginPage() {
  const [usePasscode, setUsePasscode] = useState(!SUPABASE_AUTH_ENABLED);

  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-muted)]">
          جارٍ التحميل...
        </main>
      }
    >
      {SUPABASE_AUTH_ENABLED && !usePasscode ? (
        <EmailOtpLoginForm onSwitchToPasscode={() => setUsePasscode(true)} />
      ) : (
        <LoginForm
          onSwitchToEmail={
            SUPABASE_AUTH_ENABLED ? () => setUsePasscode(false) : undefined
          }
        />
      )}
    </Suspense>
  );
}
