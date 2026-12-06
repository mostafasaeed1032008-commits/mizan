'use client';

import Image from 'next/image';
import { memo, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckSquare,
  BarChart3,
  Clock,
  Image as ImageIcon,
  LogOut,
  MessageCircle,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { getCairoSecondsOfDay } from '@/lib/time';
import { buildWhatsAppShareUrl } from '@/lib/whatsapp';
import {
  formatArabicGregorianDate,
  formatArabicHijriDate,
  formatMinLabel,
  formatSecondsToHHMM,
  formatSecondsToHHMMSS,
  type PrayerDayResult,
} from '@/lib/ui-types';

export type ActiveTab = 'calendar' | 'focus' | 'habits' | 'reports';

export interface TopStatusBarProps {
  todayDateKey: string;
  cityName: string;
  prayerDay: PrayerDayResult | null;
  liveXpSeconds: number;
  dailyXpTargetMin: number;
  nowMs: number;
  isLocked: boolean;
  theme: 'dark' | 'light';
  activeTab: ActiveTab;
  reportPreviewText?: string | null;
  monitoringTone?: 'success' | 'warning' | 'danger' | 'neutral';
  monitoringLabel?: string;
  monitoringDetail?: string;
  onChangeTab: (tab: ActiveTab) => void;
  onOpenMonitoring?: () => void;
  onOpenReportScreenshot?: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  onSubmitExcuse: (payload: { isExcused: boolean; reason?: string }) => Promise<void>;
}

type PrayerEntry = { key: string; label: string; min: number };

function computeNextPrayer(
  prayers: ReadonlyArray<PrayerEntry>,
  nowMs: number
): { key: string; label: string; remainingSec: number } | null {
  if (prayers.length === 0) return null;
  const nowSecOfDay = getCairoSecondsOfDay(new Date(nowMs));
  const upcoming = prayers.find((p) => p.min * 60 > nowSecOfDay);
  if (upcoming) {
    return {
      key: upcoming.key,
      label: upcoming.label,
      remainingSec: upcoming.min * 60 - nowSecOfDay,
    };
  }
  const fajr = prayers[0];
  return {
    key: fajr.key,
    label: fajr.label,
    remainingSec: 86400 - nowSecOfDay + fajr.min * 60,
  };
}

/** Isolated 1-second timer leaf so Header prayer ticks never re-render CalendarCanvas. */
function NextPrayerCountdown({
  prayers,
  initialNowMs,
}: {
  prayers: ReadonlyArray<PrayerEntry>;
  initialNowMs: number;
}) {
  const [tickMs, setTickMs] = useState<number>(initialNowMs);

  useEffect(() => {
    const id = window.setInterval(() => {
      setTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const nextPrayer = computeNextPrayer(prayers, tickMs);
  if (!nextPrayer) return null;

  return (
    <span
      data-testid="next-prayer-countdown"
      className="font-semibold tabular-nums text-[var(--tone-blue-strong)]"
    >
      • القادمة ({nextPrayer.label}): {formatSecondsToHHMMSS(nextPrayer.remainingSec)}
    </span>
  );
}

export const TopStatusBar = memo(function TopStatusBar({
  todayDateKey,
  cityName,
  prayerDay,
  liveXpSeconds,
  dailyXpTargetMin,
  nowMs,
  isLocked,
  theme,
  activeTab,
  reportPreviewText = null,
  monitoringTone = 'neutral',
  monitoringLabel = 'المتابعة',
  monitoringDetail,
  onChangeTab,
  onOpenMonitoring,
  onOpenReportScreenshot,
  onToggleTheme,
  onLogout,
  onSubmitExcuse,
}: TopStatusBarProps) {
  const [excuseModalOpen, setExcuseModalOpen] = useState(false);
  const [excuseReason, setExcuseReason] = useState('');
  const [excuseError, setExcuseError] = useState<string | null>(null);
  const [excuseBusy, setExcuseBusy] = useState(false);

  const gregorianLabel = useMemo(() => formatArabicGregorianDate(todayDateKey), [todayDateKey]);
  const hijriLabel = useMemo(() => formatArabicHijriDate(todayDateKey), [todayDateKey]);

  const prayers = useMemo<PrayerEntry[]>(
    () =>
      prayerDay
        ? [
            { key: 'fajr', label: 'الفجر', min: prayerDay.prayers.fajr },
            { key: 'dhuhr', label: 'الظهر', min: prayerDay.prayers.dhuhr },
            { key: 'asr', label: 'العصر', min: prayerDay.prayers.asr },
            { key: 'maghrib', label: 'المغرب', min: prayerDay.prayers.maghrib },
            { key: 'isha', label: 'العشاء', min: prayerDay.prayers.isha },
          ]
        : [],
    [prayerDay]
  );

  const nextPrayer = computeNextPrayer(prayers, nowMs);

  const targetSeconds = Math.max(60, dailyXpTargetMin * 60);
  const xpPercent = Math.min(100, Math.round((liveXpSeconds / targetSeconds) * 100));
  const sleepMin = prayerDay?.sleepMin ?? 1350;
  // sleepSecRemaining removed — compact UI shows sleepMin label only (no countdown in row 2)

  function openExcuseModal() {
    setExcuseReason(prayerDay?.excuseReason ?? '');
    setExcuseError(null);
    setExcuseModalOpen(true);
  }

  async function handleExcuseSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExcuseError(null);
    const trimmed = excuseReason.trim();
    if (trimmed.length === 0) {
      setExcuseError('يرجى كتابة سبب واضح لتفعيل يوم العذر');
      return;
    }

    setExcuseBusy(true);
    try {
      await onSubmitExcuse({ isExcused: true, reason: trimmed });
      setExcuseModalOpen(false);
    } catch (error) {
      setExcuseError(error instanceof Error ? error.message : 'تعذر حفظ يوم العذر');
    } finally {
      setExcuseBusy(false);
    }
  }

  async function handleClearExcuse() {
    setExcuseError(null);
    setExcuseBusy(true);
    try {
      await onSubmitExcuse({ isExcused: false });
      setExcuseModalOpen(false);
    } catch (error) {
      setExcuseError(error instanceof Error ? error.message : 'تعذر إلغاء يوم العذر');
    } finally {
      setExcuseBusy(false);
    }
  }

  return (
    <>
      <header className="border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/90 backdrop-blur-md md:sticky md:top-0 z-30">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-5 py-2 space-y-1.5">
          {/* Row 1: Brand + Clean Nav + Compact Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Image
                src="/logo.png"
                alt="شعار ميزان"
                width={36}
                height={36}
                priority
                className="h-9 w-9 shrink-0 rounded-xl object-cover shadow-xs ring-1 ring-amber-400/25"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-base tracking-tight">ميزان</span>
                  <span className="hidden sm:inline text-xs text-[var(--text-muted)] truncate">
                    {cityName} • {gregorianLabel}
                    {hijriLabel ? ` (${hijriLabel})` : ''}
                  </span>
                </div>
                <p className="sm:hidden text-[11px] text-[var(--text-muted)] truncate">
                  {gregorianLabel}
                </p>
              </div>
            </div>

            {/* Desktop Minimal Navigation */}
            <nav
              aria-label="التنقل الرئيسي"
              className="hidden md:flex items-center gap-1 rounded-xl bg-[var(--bg-surface-elevated)]/80 p-1 border border-[var(--border-subtle)]"
            >
              <button
                type="button"
                onClick={() => onChangeTab('calendar')}
                className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                  activeTab === 'calendar' || activeTab === 'focus'
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                <span>الكالندر</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('habits')}
                className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                  activeTab === 'habits'
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                <span>العادات والمهام</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('reports')}
                className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                  activeTab === 'reports'
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                <span>التقارير والإعدادات</span>
              </button>
            </nav>

            {/* Quiet Utility Cluster */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {onOpenMonitoring && (
                <button
                  type="button"
                  onClick={onOpenMonitoring}
                  title={monitoringDetail ?? monitoringLabel}
                  aria-label={`حالة المتابعة: ${monitoringLabel}`}
                  data-testid="topbar-monitoring-status"
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                    monitoringTone === 'success'
                      ? 'tone-emerald'
                      : monitoringTone === 'warning'
                        ? 'tone-amber'
                        : monitoringTone === 'danger'
                          ? 'tone-red'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {monitoringTone === 'success' ? (
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="hidden sm:inline">{monitoringLabel}</span>
                </button>
              )}

              {reportPreviewText && onOpenReportScreenshot && (
                <button
                  type="button"
                  onClick={onOpenReportScreenshot}
                  data-testid="topbar-screenshot-report-btn"
                  title="فتح كارت التقرير المينيمال ومشاركته كصورة"
                  className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] transition flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-[var(--tone-blue-strong)] shrink-0" />
                  <span>اسكرين</span>
                </button>
              )}

              {reportPreviewText && (
                <a
                  href={buildWhatsAppShareUrl(reportPreviewText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="topbar-whatsapp-report-btn"
                  title="إرسال التقرير اليومي على واتساب لصحابك بضغطة واحدة"
                  className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 hover:bg-emerald-500/10 text-[var(--tone-emerald-strong)] transition flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>واتساب</span>
                </a>
              )}

              <button
                type="button"
                onClick={openExcuseModal}
                data-testid="excuse-day-button"
                className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  prayerDay?.isExcused
                    ? 'tone-amber'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{prayerDay?.isExcused ? 'يوم عذر مفعل' : 'يوم عذر'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
                title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
                data-testid="theme-toggle-button"
                className="h-8 w-8 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 hover:bg-[var(--bg-surface-hover)] flex items-center justify-center shrink-0 transition cursor-pointer"
              >
                {theme === 'dark' ? (
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <Moon className="h-3.5 w-3.5 text-indigo-600" />
                )}
              </button>

              <button
                type="button"
                onClick={onLogout}
                title="تسجيل الخروج"
                aria-label="تسجيل الخروج"
                className="h-8 w-8 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 hover:bg-red-500/15 text-[var(--text-muted)] hover:text-[var(--tone-red-strong)] flex items-center justify-center shrink-0 transition cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Row 2: Whisper-Quiet Prayer Line & XP Summary (Zero Box Clutter) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]/50 text-xs text-[var(--text-muted)]">
            <div
              data-testid="prayer-pills-strip"
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              {prayers.map((prayer) => {
                const isNext = nextPrayer?.key === prayer.key;
                return (
                  <span
                    key={prayer.key}
                    className={`inline-flex items-center gap-1 tabular-nums transition-colors ${
                      isNext
                        ? 'rounded-full border border-[var(--tone-emerald-border)]/70 bg-[var(--tone-emerald-bg)] px-2 py-0.5 text-[var(--tone-emerald-strong)] font-bold'
                        : ''
                    }`}
                  >
                    <span>{prayer.label}</span>
                    <span>{formatMinLabel(prayer.min)}</span>
                  </span>
                );
              })}

              <NextPrayerCountdown prayers={prayers} initialNowMs={nowMs} />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div
                data-testid="top-xp-progress"
                className="flex items-center gap-2 tabular-nums"
              >
                <span className="font-semibold text-[var(--tone-emerald-strong)]">
                  Solo XP {formatSecondsToHHMM(liveXpSeconds)} / {formatMinLabel(dailyXpTargetMin)}
                </span>
                <div className="w-16 sm:w-20 h-1.5 rounded-full bg-[var(--bg-surface-elevated)] overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${xpPercent}%` }}
                  />
                </div>
                <span className="text-[11px]">{xpPercent}%</span>
              </div>

              <span className="hidden sm:inline-flex items-center gap-1 tabular-nums">
                <Clock className="h-3 w-3 text-[var(--tone-indigo-strong)]" />
                <span>نوم {formatMinLabel(sleepMin)}</span>
              </span>
            </div>
          </div>

          {/* Summer Nap Warning Banner */}
          {prayerDay?.needsNapWarning && (
            <div
              role="status"
              data-testid="summer-nap-banner"
              className="rounded-xl border tone-amber px-3.5 py-2 text-xs sm:text-sm flex items-center gap-2"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--tone-amber-strong)]" />
              <span>
                تنبيه النوم الصيفي: مدة النوم الليلي ({Math.round(prayerDay.overnightSleepMin / 60 * 10) / 10} س) أقل من الهدف — يُنصح بقيلولة 30–40 دقيقة في البلوك 2.
              </span>
            </div>
          )}

          {/* Active Excuse Day Banner */}
          {prayerDay?.isExcused && (
            <div
              role="status"
              data-testid="excuse-active-banner"
              className="rounded-xl border tone-amber px-3.5 py-2 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--tone-amber-strong)]" />
                <span>
                  <strong>اليوم مفعّل كيوم عذر / راحة:</strong> {prayerDay.excuseReason || 'بدون تفاصيل'}
                </span>
              </div>
              {!isLocked && (
                <button
                  type="button"
                  onClick={openExcuseModal}
                  className="text-xs font-bold underline hover:opacity-80 cursor-pointer"
                >
                  تعديل / إلغاء
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Excuse Day Modal */}
      {excuseModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="excuse-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl mizan-card p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="excuse-modal-title" className="text-lg font-bold">
                تفعيل يوم عذر / راحة اضطرارية
              </h2>
              <button
                type="button"
                onClick={() => setExcuseModalOpen(false)}
                aria-label="إغلاق"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
              تفعيل يوم العذر يوقف تنبيهات المتابعة لبقية اليوم، مع استمرار إرسال التقرير الليلي لصديقك متضمناً سبب العذر المكتوب هنا.
            </p>

            {isLocked ? (
              <div className="rounded-xl border tone-red p-3 text-sm">
                🔒 تم إرسال التقرير الليلي وقفل تعديلات هذا اليوم.
              </div>
            ) : (
              <form onSubmit={handleExcuseSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="excuse-reason-input" className="block text-sm font-semibold">
                    سبب العذر (إلزامي)
                  </label>
                  <textarea
                    id="excuse-reason-input"
                    rows={3}
                    value={excuseReason}
                    onChange={(e) => setExcuseReason(e.target.value)}
                    placeholder="مثال: إرهاق شديد أو ظرف عائلي طارئ..."
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-amber-500/60"
                  />
                </div>

                {excuseError && (
                  <div
                    role="alert"
                    className="rounded-xl border tone-red px-3 py-2 text-xs"
                  >
                    {excuseError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {prayerDay?.isExcused && (
                    <button
                      type="button"
                      disabled={excuseBusy}
                      onClick={handleClearExcuse}
                      className="px-4 py-2 rounded-xl border tone-emerald text-sm font-semibold hover:opacity-90 cursor-pointer"
                    >
                      إلغاء العذر واستئناف المتابعة
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExcuseModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={excuseBusy}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
                  >
                    {excuseBusy ? 'جارٍ الحفظ...' : 'حفظ سبب العذر'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
});
