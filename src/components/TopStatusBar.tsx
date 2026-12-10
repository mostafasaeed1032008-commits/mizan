'use client';

import Image from 'next/image';
import { memo, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckSquare,
  BarChart3,
  Image as ImageIcon,
  LogOut,
  MessageCircle,
  Moon,
  MoreHorizontal,
  ShieldAlert,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { toScoreSeconds } from '@/lib/counter';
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
  onStartNow?: () => void;
  startNowBusy?: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onSubmitExcuse: (payload: { isExcused: boolean; reason?: string }) => Promise<void>;
}

type PrayerEntry = { key: string; label: string; min: number };

function computeNextPrayer(
  prayers: ReadonlyArray<PrayerEntry>,
  nowMs: number
): { key: string; label: string; min: number; remainingSec: number } | null {
  if (prayers.length === 0) return null;
  const nowSecOfDay = getCairoSecondsOfDay(new Date(nowMs));
  const upcoming = prayers.find((p) => p.min * 60 > nowSecOfDay);
  if (upcoming) {
    return {
      key: upcoming.key,
      label: upcoming.label,
      min: upcoming.min,
      remainingSec: upcoming.min * 60 - nowSecOfDay,
    };
  }
  const fajr = prayers[0];
  return {
    key: fajr.key,
    label: fajr.label,
    min: fajr.min,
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
      className="font-semibold tabular-nums text-[var(--tone-emerald-strong)]"
    >
      بعد {formatSecondsToHHMMSS(nextPrayer.remainingSec)}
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
  onStartNow,
  startNowBusy = false,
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
  const prayerSummary = prayers
    .map((prayer) => `${prayer.label} ${formatMinLabel(prayer.min)}`)
    .join(' • ');
  const nowMinuteOfDay = getCairoSecondsOfDay(new Date(nowMs)) / 60;
  const canStartNow = prayerDay ? nowMinuteOfDay >= prayerDay.prayers.fajr : false;

  const targetSeconds = Math.max(60, dailyXpTargetMin * 60);
  const xpPercent = Math.min(100, Math.round((liveXpSeconds / targetSeconds) * 100));
  const scoreSeconds = toScoreSeconds(liveXpSeconds);

  function closeMoreMenu(event: MouseEvent<HTMLElement>) {
    event.currentTarget.closest('details')?.removeAttribute('open');
  }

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
      <header className="app-header border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/90 backdrop-blur-md md:sticky md:top-0 z-30">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-5 py-2">
          {/* Row 1: Brand + nav + quiet utilities */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Image
                src="/logo.png"
                alt="شعار ميزان"
                width={34}
                height={34}
                priority
                className="h-8 w-8 shrink-0 rounded-xl object-cover shadow-xs ring-1 ring-[var(--accent-gold)]/30"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="shrink-0 font-extrabold text-sm sm:text-base tracking-tight">ميزان</span>
                  <span
                    className="hidden xl:block min-w-0 truncate text-[11px] text-[var(--text-muted)]"
                    title={`${cityName} • ${gregorianLabel}${hijriLabel ? ` • ${hijriLabel}` : ''}`}
                  >
                    {gregorianLabel}
                    {hijriLabel ? <span className="hidden xl:inline"> • {hijriLabel}</span> : null}
                  </span>
                </div>
                <p className="sm:hidden text-[10px] text-[var(--text-muted)] truncate">
                  {gregorianLabel}
                </p>
              </div>
            </div>

            <nav
              aria-label="التنقل الرئيسي"
              className="hidden md:flex items-center gap-0.5 rounded-full bg-[var(--bg-surface-elevated)]/70 p-0.5 border border-[var(--border-subtle)]/70"
            >
              <button
                type="button"
                onClick={() => onChangeTab('calendar')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  activeTab === 'calendar' || activeTab === 'focus'
                    ? 'nav-active'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                <span>الكالندر</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('habits')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  activeTab === 'habits'
                    ? 'nav-active'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>العادات</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('reports')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  activeTab === 'reports'
                    ? 'nav-active'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span>التقارير</span>
              </button>
            </nav>

            <div className="flex items-center gap-1 shrink-0">
              {onOpenMonitoring && (
                <button
                  type="button"
                  onClick={onOpenMonitoring}
                  title={monitoringDetail ?? monitoringLabel}
                  aria-label={`حالة المتابعة: ${monitoringLabel}`}
                  data-testid="topbar-monitoring-status"
                  className={`h-8 px-2 rounded-full text-[11px] font-bold border transition flex items-center gap-1.5 cursor-pointer ${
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
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden xl:inline">{monitoringLabel}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
                title={theme === 'dark' ? 'الوضع النهاري ☀️' : 'الوضع الليلي 🌙'}
                data-testid="theme-toggle-button"
                className="h-8 w-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 hover:bg-[var(--bg-surface-hover)] flex items-center justify-center transition cursor-pointer"
              >
                {theme === 'dark' ? (
                  <Sun className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                ) : (
                  <Moon className="h-3.5 w-3.5 text-[var(--accent-emerald)]" />
                )}
              </button>

              <details className="more-menu relative">
                <summary
                  data-testid="topbar-more-menu"
                  aria-label="المزيد من الأدوات"
                  title="المزيد"
                  className="h-8 w-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 hover:bg-[var(--bg-surface-hover)] flex items-center justify-center transition cursor-pointer"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </summary>
                <div className="more-panel absolute end-0 top-full mt-2 w-56 p-1.5 z-50 space-y-0.5">
                  {reportPreviewText && onOpenReportScreenshot && (
                    <button
                      type="button"
                      onClick={(event) => {
                        closeMoreMenu(event);
                        onOpenReportScreenshot();
                      }}
                      data-testid="topbar-screenshot-report-btn"
                      className="w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 text-start text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-[var(--tone-blue-strong)]" />
                      <span>مشاركة التقرير كاسكرين</span>
                    </button>
                  )}

                  {reportPreviewText && (
                    <a
                      href={buildWhatsAppShareUrl(reportPreviewText)}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="topbar-whatsapp-report-btn"
                      onClick={closeMoreMenu}
                      className="w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 text-start text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <MessageCircle className="h-3.5 w-3.5 text-[var(--tone-emerald-strong)]" />
                      <span>إرسال التقرير على واتساب</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={(event) => {
                      closeMoreMenu(event);
                      openExcuseModal();
                    }}
                    data-testid="excuse-day-button"
                    className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 text-start hover:bg-[var(--bg-surface-hover)] cursor-pointer ${
                      prayerDay?.isExcused
                        ? 'text-[var(--tone-amber-strong)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>{prayerDay?.isExcused ? 'يوم عذر مفعّل — تعديل' : 'تفعيل يوم عذر'}</span>
                  </button>

                  <div className="h-px my-1 bg-[var(--border-subtle)]" />

                  <button
                    type="button"
                    onClick={(event) => {
                      closeMoreMenu(event);
                      onLogout();
                    }}
                    className="w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 text-start text-[var(--tone-red-strong)] hover:bg-[var(--tone-red-bg)] cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>تسجيل الخروج</span>
                  </button>
                </div>
              </details>
            </div>
          </div>

          {/* Row 2: one calm line for prayer + counter + real study time */}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border-subtle)]/50 pt-1.5 text-[11px] sm:text-xs text-[var(--text-muted)]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[var(--text-secondary)]">القادمة</span>
              <span
                className="inline-flex items-center gap-1 rounded-full border tone-emerald px-2 py-0.5 font-bold"
                title={prayerSummary}
              >
                {nextPrayer ? `${nextPrayer.label} ${formatMinLabel(nextPrayer.min)}` : '—'}
              </span>
              <NextPrayerCountdown prayers={prayers} initialNowMs={nowMs} />
              <span className="hidden xl:inline truncate opacity-70" title={prayerSummary}>
                {prayerSummary}
              </span>
              {prayerDay?.isShiftedDay ? (
                <span
                  data-testid="shifted-day-badge"
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 px-2 py-0.5 font-bold text-[var(--accent-gold)]"
                  title="اليوم بدأ من وقت صحوك وينتهي عند الفجر، والتقرير يتأجل لحد الفجر"
                >
                  <Moon className="h-3 w-3" />
                  <span>يوم ممتد حتى الفجر {formatMinLabel(prayerDay.sleepMin)}</span>
                </span>
              ) : (
                onStartNow &&
                canStartNow &&
                !isLocked && (
                  <button
                    type="button"
                    onClick={onStartNow}
                    disabled={startNowBusy}
                    data-testid="start-now-button"
                    title="ابدأ يومك من دلوقتي لحد الفجر"
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/10 px-2.5 py-0.5 font-bold text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/20 transition disabled:opacity-50 cursor-pointer"
                  >
                    <Sun className="h-3 w-3" />
                    <span>{startNowBusy ? 'بيفتح اليوم…' : 'ابدأ من الآن'}</span>
                  </button>
                )
              )}
            </div>

            <div
              data-testid="top-xp-progress"
              className="flex items-center gap-2 tabular-nums"
            >
              <span>
                عدّادك{' '}
                <strong className="text-[var(--tone-emerald-strong)]">
                  {formatSecondsToHHMM(scoreSeconds)}
                </strong>
              </span>
              <span className="opacity-40">•</span>
              <span>
                فعلي {formatSecondsToHHMM(liveXpSeconds)} / {formatMinLabel(dailyXpTargetMin)}
              </span>
              <div className="hidden sm:block w-16 h-1.5 rounded-full bg-[var(--bg-surface-elevated)] overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${xpPercent}%` }}
                />
              </div>
              <span className="text-[10px] opacity-70">{xpPercent}%</span>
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
