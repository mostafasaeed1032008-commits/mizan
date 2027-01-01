'use client';

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react';
import {
  AlertTriangle,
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
import { getCairoSecondsOfDay } from '@/lib/time';
import { buildWhatsAppShareUrl } from '@/lib/whatsapp';
import {
  formatMinLabel,
  type PrayerDayResult,
} from '@/lib/ui-types';

export type ActiveTab = 'calendar' | 'focus' | 'habits' | 'journal' | 'reports' | 'achievements';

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

function formatRemainingShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  return `${hours}:${String(minutes).padStart(2, '0')}`;
}

/** Isolated 1-second timer leaf so Header ticks never re-render the calendar. */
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
      if (document.visibilityState === 'visible') {
        setTickMs(Date.now());
      }
    }, 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setTickMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const nextPrayer = computeNextPrayer(prayers, tickMs);
  if (!nextPrayer) return null;

  return (
    <b data-testid="next-prayer-countdown" dir="ltr" className="mz-countdown-value">
      {formatRemainingShort(nextPrayer.remainingSec)}
    </b>
  );
}

const DESKTOP_TABS: ReadonlyArray<{
  tab: ActiveTab;
  label: string;
  ariaLabel?: string;
}> = [
  { tab: 'calendar', label: 'اليوم', ariaLabel: 'اليوم — الرئيسية' },
  { tab: 'habits', label: 'العادات', ariaLabel: 'العادات والمهام' },
  { tab: 'journal', label: 'المحاسبة', ariaLabel: 'المحاسبة اليومية والمعايير' },
  { tab: 'achievements', label: 'الإنجازات', ariaLabel: 'الإنجازات والستيكرز' },
  { tab: 'reports', label: 'التقارير', ariaLabel: 'التقارير والإعدادات' },
];

export const TopStatusBar = memo(function TopStatusBar({
  todayDateKey,
  cityName,
  prayerDay,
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
  const moreMenuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const onPointerDown = (event: globalThis.MouseEvent) => {
      const details = moreMenuRef.current;
      if (details?.open && !details.contains(event.target as Node)) {
        details.open = false;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && moreMenuRef.current?.open) {
        moreMenuRef.current.open = false;
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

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
  const nowMinuteOfDay = getCairoSecondsOfDay(new Date(nowMs)) / 60;
  const canStartNow = prayerDay ? nowMinuteOfDay >= prayerDay.prayers.fajr : false;

  const isTabActive = (tab: ActiveTab) =>
    tab === 'calendar' ? activeTab === 'calendar' || activeTab === 'focus' : activeTab === tab;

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
      <header className="mz-topbar">
        <div className="mz-topbar-inner">
          <div className="mz-topbar-row">
            <span className="mz-wordmark" aria-label="ميزان">
              ميزان
            </span>

            <div className="mz-topbar-end">
              <div
                className="mz-countdown"
                title={`${cityName} • ${todayDateKey}${
                  nextPrayer
                    ? ` • ${nextPrayer.label} ${formatMinLabel(nextPrayer.min)}`
                    : ''
                }`}
              >
                <span className="mz-countdown-label">
                  {nextPrayer ? `${nextPrayer.label} بعد` : 'الصلاة القادمة'}
                </span>
                <NextPrayerCountdown prayers={prayers} initialNowMs={nowMs} />
              </div>

              <div className="mz-top-actions">
                {onOpenMonitoring && (
                  <button
                    type="button"
                    onClick={onOpenMonitoring}
                    title={monitoringDetail ?? monitoringLabel}
                    aria-label={`حالة المتابعة: ${monitoringLabel}`}
                    data-testid="topbar-monitoring-status"
                    className={`mz-icon-btn mz-topbar-desktop-only ${
                      monitoringTone === 'success'
                        ? 'is-ok'
                        : monitoringTone === 'warning'
                          ? 'is-warn'
                          : monitoringTone === 'danger'
                            ? 'is-danger'
                            : ''
                    }`}
                  >
                    {monitoringTone === 'success' ? (
                      <ShieldCheck className="h-[18px] w-[18px]" />
                    ) : (
                      <ShieldAlert className="h-[18px] w-[18px]" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={openExcuseModal}
                  aria-label={prayerDay?.isExcused ? 'تعديل يوم العذر' : 'تفعيل يوم عذر'}
                  title={prayerDay?.isExcused ? 'يوم عذر مفعّل — تعديل' : 'تفعيل يوم عذر'}
                  data-testid="excuse-day-button"
                  className={`mz-icon-btn ${prayerDay?.isExcused ? 'is-warn' : ''}`}
                >
                  <ShieldAlert className="h-[18px] w-[18px]" />
                </button>

                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
                  title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
                  data-testid="theme-toggle-button"
                  className="mz-icon-btn"
                >
                  {theme === 'dark' ? (
                    <Sun className="h-[18px] w-[18px]" />
                  ) : (
                    <Moon className="h-[18px] w-[18px]" />
                  )}
                </button>

                {reportPreviewText && onOpenReportScreenshot && (
                  <button
                    type="button"
                    onClick={onOpenReportScreenshot}
                    aria-label="مشاركة التقرير كاسكرين"
                    title="مشاركة التقرير كاسكرين"
                    data-testid="topbar-screenshot-report-btn"
                    className="mz-icon-btn mz-topbar-desktop-only"
                  >
                    <ImageIcon className="h-[18px] w-[18px]" />
                  </button>
                )}

                <details ref={moreMenuRef} className="more-menu relative">
                  <summary
                    data-testid="topbar-more-menu"
                    aria-label="المزيد من الأدوات"
                    title="المزيد"
                    className="mz-icon-btn list-none"
                  >
                    <MoreHorizontal className="h-[18px] w-[18px]" />
                  </summary>
                  <div className="more-panel mz-more-panel absolute end-0 top-full mt-2 w-60 p-1.5 z-50 space-y-0.5">
                    {onOpenMonitoring && (
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMoreMenu(event);
                          onOpenMonitoring();
                        }}
                        className="mz-more-item mz-topbar-mobile-only"
                      >
                        {monitoringTone === 'success' ? (
                          <ShieldCheck className="h-4 w-4" />
                        ) : (
                          <ShieldAlert className="h-4 w-4" />
                        )}
                        <span>{monitoringLabel}</span>
                      </button>
                    )}

                    {reportPreviewText && onOpenReportScreenshot && (
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMoreMenu(event);
                          onOpenReportScreenshot();
                        }}
                        className="mz-more-item mz-topbar-mobile-only"
                      >
                        <ImageIcon className="h-4 w-4" />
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
                        className="mz-more-item"
                      >
                        <MessageCircle className="h-4 w-4" />
                        <span>إرسال التقرير على واتساب</span>
                      </a>
                    )}

                    <div className="my-1 h-px bg-[var(--border-subtle)]" />

                    <button
                      type="button"
                      onClick={(event) => {
                        closeMoreMenu(event);
                        onLogout();
                      }}
                      className="mz-more-item is-danger"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>تسجيل الخروج</span>
                    </button>
                  </div>
                </details>
              </div>
            </div>
          </div>

          {(prayerDay?.isShiftedDay ||
            (onStartNow && canStartNow && !isLocked) ||
            prayerDay?.needsNapWarning) && (
            <div className="mz-topbar-ribbon">
              {prayerDay?.isShiftedDay ? (
                <span
                  data-testid="shifted-day-badge"
                  className="mz-ribbon-chip is-gold"
                  title="اليوم بدأ من وقت صحوك وينتهي عند الفجر، والتقرير يتأجل لحد الفجر"
                >
                  <Moon className="h-3.5 w-3.5" />
                  <span>يوم ممتد حتى الفجر {formatMinLabel(prayerDay.sleepMin)}</span>
                </span>
              ) : onStartNow && canStartNow && !isLocked ? (
                <button
                  type="button"
                  onClick={onStartNow}
                  disabled={startNowBusy}
                  data-testid="start-now-button"
                  title="ابدأ يومك من دلوقتي لحد الفجر"
                  className="mz-ribbon-chip is-gold cursor-pointer disabled:opacity-50"
                >
                  <Sun className="h-3.5 w-3.5" />
                  <span>{startNowBusy ? 'بيفتح اليوم…' : 'ابدأ من الآن'}</span>
                </button>
              ) : null}

              {prayerDay?.needsNapWarning && (
                <div role="status" data-testid="summer-nap-banner" className="mz-banner is-gold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    تنبيه النوم الصيفي: مدة النوم الليلي (
                    {Math.round((prayerDay.overnightSleepMin / 60) * 10) / 10} س) أقل من الهدف —
                    يُنصح بقيلولة 30–40 دقيقة في البلوك 2.
                  </span>
                </div>
              )}
            </div>
          )}

          {prayerDay?.isExcused && (
            <div role="status" data-testid="excuse-active-banner" className="mz-banner is-gold mb-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span className="truncate sm:whitespace-normal">
                  <strong>اليوم مفعّل كيوم عذر / راحة:</strong>{' '}
                  {prayerDay.excuseReason || 'بدون تفاصيل'}
                </span>
              </div>
              {!isLocked && (
                <button
                  type="button"
                  onClick={openExcuseModal}
                  className="shrink-0 text-xs font-bold underline underline-offset-4 cursor-pointer"
                >
                  تعديل / إلغاء
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Desktop floating bottom navigation stays outside the blurred sticky header. */}
      <nav className="mz-desktop-nav" aria-label="التنقل الرئيسي">
        {DESKTOP_TABS.map((item) => (
          <button
            key={item.tab}
            type="button"
            onClick={() => onChangeTab(item.tab)}
            aria-label={item.ariaLabel}
            aria-current={isTabActive(item.tab) ? 'page' : undefined}
            className={`mz-nav-btn ${isTabActive(item.tab) ? 'is-active' : ''}`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {/* Excuse Day Modal */}
      {excuseModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="excuse-modal-title"
          className="mz-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4"
        >
          <div className="mz-modal-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 id="excuse-modal-title" className="text-lg font-bold">
                تفعيل يوم عذر / راحة اضطرارية
              </h2>
              <button
                type="button"
                onClick={() => setExcuseModalOpen(false)}
                aria-label="إغلاق"
                className="mz-icon-btn"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-[var(--text-muted)] leading-relaxed">
              تفعيل يوم العذر يوقف تنبيهات المتابعة لبقية اليوم، مع استمرار إرسال التقرير الليلي
              لصديقك متضمناً سبب العذر المكتوب هنا.
            </p>

            {isLocked ? (
              <div className="mz-banner is-clay text-sm">
                <span>تم إرسال التقرير الليلي وقفل تعديلات هذا اليوم.</span>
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
                    className="mz-field w-full p-3 text-sm"
                  />
                </div>

                {excuseError && (
                  <div role="alert" className="mz-banner is-clay text-xs">
                    {excuseError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {prayerDay?.isExcused && (
                    <button
                      type="button"
                      disabled={excuseBusy}
                      onClick={handleClearExcuse}
                      className="mz-pill mz-pill-outline !min-h-[44px] !px-4 !text-sm"
                    >
                      إلغاء العذر واستئناف المتابعة
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExcuseModalOpen(false)}
                    className="mz-pill mz-pill-ghost !min-h-[44px] !px-4 !text-sm"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={excuseBusy}
                    className="mz-pill mz-pill-primary !min-h-[44px] !px-5 !text-sm"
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
