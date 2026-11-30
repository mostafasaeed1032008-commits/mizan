'use client';

import { useState, type FormEvent } from 'react';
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
  onChangeTab: (tab: ActiveTab) => void;
  onOpenReportScreenshot?: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  onSubmitExcuse: (payload: { isExcused: boolean; reason?: string }) => Promise<void>;
}

export function TopStatusBar({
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
  onChangeTab,
  onOpenReportScreenshot,
  onToggleTheme,
  onLogout,
  onSubmitExcuse,
}: TopStatusBarProps) {
  const [excuseModalOpen, setExcuseModalOpen] = useState(false);
  const [excuseReason, setExcuseReason] = useState('');
  const [excuseError, setExcuseError] = useState<string | null>(null);
  const [excuseBusy, setExcuseBusy] = useState(false);

  const gregorianLabel = formatArabicGregorianDate(todayDateKey);
  const hijriLabel = formatArabicHijriDate(todayDateKey);

  const nowSecOfDay = getCairoSecondsOfDay(new Date(nowMs));
  const prayers = prayerDay
    ? [
        { key: 'fajr', label: 'الفجر', min: prayerDay.prayers.fajr },
        { key: 'dhuhr', label: 'الظهر', min: prayerDay.prayers.dhuhr },
        { key: 'asr', label: 'العصر', min: prayerDay.prayers.asr },
        { key: 'maghrib', label: 'المغرب', min: prayerDay.prayers.maghrib },
        { key: 'isha', label: 'العشاء', min: prayerDay.prayers.isha },
      ]
    : [];

  let nextPrayer: { key: string; label: string; remainingSec: number } | null = null;
  if (prayers.length > 0) {
    const upcoming = prayers.find((p) => p.min * 60 > nowSecOfDay);
    if (upcoming) {
      nextPrayer = {
        key: upcoming.key,
        label: upcoming.label,
        remainingSec: upcoming.min * 60 - nowSecOfDay,
      };
    } else {
      const fajr = prayers[0];
      nextPrayer = {
        key: fajr.key,
        label: fajr.label,
        remainingSec: 86400 - nowSecOfDay + fajr.min * 60,
      };
    }
  }

  const targetSeconds = Math.max(60, dailyXpTargetMin * 60);
  const xpPercent = Math.min(100, Math.round((liveXpSeconds / targetSeconds) * 100));
  const sleepMin = prayerDay?.sleepMin ?? 1350;
  const sleepSecRemaining =
    sleepMin * 60 >= nowSecOfDay
      ? sleepMin * 60 - nowSecOfDay
      : 86400 - nowSecOfDay + sleepMin * 60;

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
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur md:sticky md:top-0 z-30">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-5 py-2.5 space-y-2.5">
          {/* Row 1: Brand + Dates + Navigation + Theme & Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 shrink-0 rounded-xl border tone-emerald flex items-center justify-center font-extrabold">
                م
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-base sm:text-lg">ميزان</span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                    {cityName}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {gregorianLabel}
                  {hijriLabel ? ` • ${hijriLabel}` : ''}
                </p>
              </div>
            </div>

            {/* Desktop Navigation Pills */}
            <nav
              aria-label="التنقل الرئيسي"
              className="hidden md:flex items-center gap-1.5 rounded-xl bg-[var(--bg-surface-elevated)] p-1 border border-[var(--border-subtle)]"
            >
              <button
                type="button"
                onClick={() => onChangeTab('calendar')}
                className={`px-3 py-1.5 rounded-lg text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  activeTab === 'calendar' || activeTab === 'focus'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <CalendarDays className="h-4 w-4" />
                <span>📅 الكالندر</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('habits')}
                className={`px-3 py-1.5 rounded-lg text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  activeTab === 'habits'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <CheckSquare className="h-4 w-4" />
                <span>✅ العادات والمهام</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('reports')}
                className={`px-3 py-1.5 rounded-lg text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  activeTab === 'reports'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>📊 التقارير والإعدادات</span>
              </button>
            </nav>

            {/* Utility Actions */}
            <div className="flex items-center gap-2 flex-wrap">
              {reportPreviewText && onOpenReportScreenshot && (
                <button
                  type="button"
                  onClick={onOpenReportScreenshot}
                  data-testid="topbar-screenshot-report-btn"
                  title="فتح كارت التقرير المينيمال ومشاركته كصورة"
                  className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold border tone-blue hover:brightness-105 transition flex items-center gap-1.5 cursor-pointer"
                >
                  <ImageIcon className="h-4 w-4" />
                  <span>اسكرين التقرير</span>
                </button>
              )}

              {reportPreviewText && (
                <a
                  href={buildWhatsAppShareUrl(reportPreviewText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="topbar-whatsapp-report-btn"
                  title="إرسال التقرير اليومي على واتساب لصحابك بضغطة واحدة"
                  className="px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold border tone-emerald hover:brightness-105 transition flex items-center gap-1.5"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>واتساب التقرير</span>
                </a>
              )}

              <button
                type="button"
                onClick={openExcuseModal}
                data-testid="excuse-day-button"
                className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                  prayerDay?.isExcused
                    ? 'tone-amber'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <ShieldAlert className="h-4 w-4" />
                <span>{prayerDay?.isExcused ? 'يوم عذر مفعل' : 'يوم عذر / راحة'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
                title={theme === 'dark' ? 'الوضع النهاري ☀️' : 'الوضع الليلي 🌙'}
                data-testid="theme-toggle-button"
                className="h-9 w-9 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] flex items-center justify-center transition cursor-pointer"
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-indigo-600" />
                )}
              </button>

              <button
                type="button"
                onClick={onLogout}
                title="تسجيل الخروج"
                className="px-2.5 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-red-500/15 hover:border-red-500/40 text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1 transition cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">خروج</span>
              </button>
            </div>
          </div>

          {/* Row 2: 5 Prayer Pills + Daily Solo XP Progress + Sleep Target */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-[var(--border-subtle)]/70">
            {/* 5 Prayer Pills */}
            <div
              data-testid="prayer-pills-strip"
              className="flex flex-wrap items-center gap-1.5"
            >
              {prayers.map((prayer) => {
                const isNext = nextPrayer?.key === prayer.key;
                return (
                  <div
                    key={prayer.key}
                    className={`px-2.5 py-1 rounded-lg text-xs flex items-center gap-1.5 border transition ${
                      isNext
                        ? 'tone-emerald font-bold'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <span>🕌 {prayer.label}</span>
                    <span className="tabular-nums font-semibold">{formatMinLabel(prayer.min)}</span>
                  </div>
                );
              })}

              {nextPrayer && (
                <span
                  data-testid="next-prayer-countdown"
                  className="text-xs px-2.5 py-1 rounded-lg border tone-blue font-semibold tabular-nums"
                >
                  القادمة ({nextPrayer.label}): {formatSecondsToHHMMSS(nextPrayer.remainingSec)}
                </span>
              )}
            </div>

            {/* Daily Solo XP Progress & Bedtime */}
            <div className="flex flex-wrap items-center gap-3">
              <div
                data-testid="top-xp-progress"
                className="flex items-center gap-2.5 bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl px-3 py-1.5"
              >
                <span className="text-xs font-semibold text-[var(--text-secondary)]">Solo XP</span>
                <span className="text-xs font-bold tabular-nums text-[var(--tone-emerald-strong)]">
                  {formatSecondsToHHMM(liveXpSeconds)} / {formatMinLabel(dailyXpTargetMin)}
                </span>
                <div className="w-20 sm:w-28 h-2 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${xpPercent}%` }}
                  />
                </div>
                <span className="text-[11px] tabular-nums text-[var(--text-muted)]">{xpPercent}%</span>
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl px-3 py-1.5 text-xs">
                <Clock className="h-3.5 w-3.5 text-[var(--tone-indigo-strong)]" />
                <span className="font-semibold text-[var(--text-secondary)]">نوم</span>
                <span className="font-bold tabular-nums text-[var(--tone-indigo-text)]">
                  {formatMinLabel(sleepMin)}
                </span>
                <span className="text-[var(--text-muted)] tabular-nums">
                  (متبقي {formatSecondsToHHMM(sleepSecRemaining)})
                </span>
              </div>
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
}
