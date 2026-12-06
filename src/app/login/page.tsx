'use client';

import Image from 'next/image';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { ExternalLink, Eye, EyeOff, Lock } from 'lucide-react';

function resolveSafeNextPath(rawNext: string | null): string {
  if (!rawNext || !rawNext.startsWith('/') || rawNext.startsWith('//')) {
    return '/';
  }
  return rawNext;
}

function LoginForm() {
  const searchParams = useSearchParams();
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);
  const [iframeCookieBlocked, setIframeCookieBlocked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { authenticated?: boolean; configured?: boolean };
      })
      .then((data) => {
        if (!active || !data) return;
        if (typeof data.configured === 'boolean') {
          setServerConfigured(data.configured);
        }
        if (data.authenticated) {
          const nextPath = resolveSafeNextPath(searchParams.get('next'));
          window.location.assign(nextPath);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [searchParams]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);
    setIframeCookieBlocked(false);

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
        cache: 'no-store',
        body: JSON.stringify({ passcode }),
      });

      if (!response.ok) {
        if (response.status === 401) {
          setErrorMsg('رمز الدخول غير صحيح');
        } else if (response.status === 500) {
          setServerConfigured(false);
          setErrorMsg(
            'متغيرات الدخول (AUTH_SECRET و APP_PASSCODE_HASH) غير مفعّلة في Secrets على الخادم بعد. أضفها في إعدادات Secrets ثم أعد تشغيل المعاينة أو النشر.'
          );
        } else {
          const data = (await response.json().catch(() => null)) as { error?: string } | null;
          setErrorMsg(data?.error || 'تعذر تسجيل الدخول، حاول مرة أخرى');
        }
        return;
      }

      const nextPath = resolveSafeNextPath(searchParams.get('next'));
      const verifySession = await fetch('/api/auth/session', {
        credentials: 'same-origin',
        cache: 'no-store',
      })
        .then((r) => (r.ok ? (r.json() as Promise<{ authenticated?: boolean }>) : null))
        .catch(() => null);

      if (verifySession && verifySession.authenticated === false) {
        setIframeCookieBlocked(true);
        setErrorMsg(
          'رمز الدخول صحيح، لكن المتصفح حظر حفظ جلسة الدخول داخل نافذة المعاينة المضمّنة. افتح التطبيق في نافذة مستقلة للدخول مباشرة.'
        );
        return;
      }

      window.location.assign(nextPath);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم، تحقق من الشبكة');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <section className="w-full max-w-md rounded-2xl mizan-card p-7 space-y-6">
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

        {serverConfigured === false && !errorMsg && (
          <div role="status" className="rounded-xl border tone-amber px-3.5 py-2.5 text-xs leading-relaxed">
            تنبيه: متغيرات الدخول السرية غير مضبوطة في <strong>Secrets</strong> على الخادم حالياً. أضف{' '}
            <code className="font-mono" dir="ltr">AUTH_SECRET</code> و{' '}
            <code className="font-mono" dir="ltr">APP_PASSCODE_HASH</code> ثم أعد التشغيل.
          </div>
        )}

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
                type={showPasscode ? 'text' : 'password'}
                dir="ltr"
                autoFocus
                autoComplete="current-password"
                placeholder="أدخل رمز الدخول"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-11 py-3 text-base text-[var(--text-primary)] text-center placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
              />
              <Lock className="h-4 w-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                aria-label={showPasscode ? 'إخفاء الرمز' : 'إظهار الرمز'}
                className="absolute top-1/2 -translate-y-1/2 end-3 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border tone-red px-3.5 py-2.5 text-xs sm:text-sm space-y-2 leading-relaxed"
            >
              <p>{errorMsg}</p>
              {iframeCookieBlocked && (
                <a
                  href="/login"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>فتح في نافذة جديدة</span>
                </a>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-4 py-3 text-base font-bold text-white transition cursor-pointer"
          >
            {isSubmitting ? 'جارٍ التحقق...' : 'دخول'}
          </button>
        </form>

        <p className="text-xs text-center text-[var(--text-muted)]">
          حساب شخصي خاص • بتوقيت القاهرة (المحمودية، البحيرة)
        </p>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-muted)]">
          جارٍ التحميل...
        </main>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
