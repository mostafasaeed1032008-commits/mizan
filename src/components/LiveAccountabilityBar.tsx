'use client';

import { useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  HandHeart,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
  Utensils,
} from 'lucide-react';
import {
  formatSecondsToHHMMSS,
  type ActivityKind,
  type DailyActivitiesSnapshot,
  type StopwatchSessionItem,
} from '@/lib/ui-types';

export interface LiveAccountabilityBarProps {
  snapshot: DailyActivitiesSnapshot | null;
  activeSession: StopwatchSessionItem | null;
  selectedSubjectName: string | null;
  isLocked: boolean;
  isExcused: boolean;
  busy: boolean;
  nowMs: number;
  errorMsg: string | null;
  onStartStudy: () => Promise<void>;
  onStartActivity: (input: {
    kind: ActivityKind;
    title?: string;
    note?: string | null;
    durationMin?: number;
  }) => Promise<void>;
  onStopActivity: () => Promise<void>;
}

function formatTimeHHMM(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return '';
  }
}

export function LiveAccountabilityBar({
  snapshot,
  activeSession,
  selectedSubjectName,
  isLocked,
  isExcused,
  busy,
  nowMs,
  errorMsg,
  onStartStudy,
  onStartActivity,
  onStopActivity,
}: LiveAccountabilityBarProps) {
  const [composerMode, setComposerMode] = useState<'none' | 'meal' | 'side_task'>('none');
  const [sideTitle, setSideTitle] = useState('مساعدة الأهل');
  const [sideDuration, setSideDuration] = useState(30);
  const [showLog, setShowLog] = useState(false);

  const activeActivity = snapshot?.activeActivity ?? null;
  const mealsUsed = snapshot?.mealsUsedToday ?? 0;
  const maxMeals = snapshot?.maxDailyMeals ?? 3;
  const mealsRemaining = snapshot?.mealsRemaining ?? Math.max(0, maxMeals - mealsUsed);
  const ledger = snapshot?.ledger;

  const remainingActivitySec = activeActivity
    ? Math.max(0, Math.floor((Date.parse(activeActivity.plannedEndAt) - nowMs) / 1000))
    : 0;

  async function handleSideSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = sideTitle.trim() || 'مساعدة الأهل / مهمة جانبية';
    await onStartActivity({
      kind: 'side_task',
      title: trimmed,
      durationMin: sideDuration,
    });
    setComposerMode('none');
  }

  async function handleMealSelect(mealTitle: string) {
    await onStartActivity({
      kind: 'meal',
      title: mealTitle,
      durationMin: 25,
    });
    setComposerMode('none');
  }

  const totalLedgerMinutes = ledger
    ? Math.max(
        1,
        ledger.studyMinutes +
          ledger.lessonMinutes +
          ledger.mealMinutes +
          ledger.prayerMinutes +
          ledger.sideTaskMinutes +
          ledger.breakMinutes +
          ledger.unaccountedMinutes
      )
    : 1;

  const ledgerSegments = ledger
    ? [
        {
          key: 'study',
          label: 'مذاكرة',
          minutes: ledger.studyMinutes,
          colorClass: 'bg-emerald-500',
          textClass: 'text-[var(--tone-emerald-strong)]',
        },
        {
          key: 'lesson',
          label: 'دروس',
          minutes: ledger.lessonMinutes,
          colorClass: 'bg-violet-500',
          textClass: 'text-[var(--tone-purple-strong)]',
        },
        {
          key: 'meal',
          label: `وجبات (${mealsUsed}/${maxMeals})`,
          minutes: ledger.mealMinutes,
          colorClass: 'bg-amber-500',
          textClass: 'text-[var(--tone-amber-strong)]',
        },
        {
          key: 'prayer',
          label: 'صلاة',
          minutes: ledger.prayerMinutes,
          colorClass: 'bg-sky-500',
          textClass: 'text-[var(--tone-blue-strong)]',
        },
        {
          key: 'side',
          label: 'أهل / جانبية',
          minutes: ledger.sideTaskMinutes,
          colorClass: 'bg-teal-500',
          textClass: 'text-[var(--tone-teal-strong)]',
        },
        {
          key: 'break',
          label: 'استراحة',
          minutes: ledger.breakMinutes,
          colorClass: 'bg-slate-400',
          textClass: 'text-[var(--text-muted)]',
        },
        {
          key: 'unaccounted',
          label: 'غير مفسّر',
          minutes: ledger.unaccountedMinutes,
          colorClass: 'bg-rose-500/80',
          textClass: 'text-[var(--tone-red-strong)]',
        },
      ]
    : [];

  return (
    <section
      aria-label="المتابعة الحية وسجل اليوم"
      data-testid="live-accountability-bar"
      className="mizan-card rounded-2xl overflow-hidden"
    >
      {/* Row 1: Current State & Quick Activity Switcher */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Live State Summary */}
        <div className="flex items-center gap-2.5 min-w-0">
          {isExcused ? (
            <>
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-[var(--tone-amber-strong)]">
                  يوم عذر مفعل — التنبيهات متوقفة
                </p>
              </div>
            </>
          ) : activeSession ? (
            <>
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate">
                  تذاكر الآن:{' '}
                  <span className="text-[var(--tone-emerald-strong)]">
                    {activeSession.subjectName ?? selectedSubjectName ?? 'مذاكرة عامة'}
                  </span>
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  العداد يعمل بأمان — لن يتم إرسال تنبيهات غفلة
                </p>
              </div>
            </>
          ) : activeActivity ? (
            <>
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-[var(--text-primary)] flex flex-wrap items-center gap-2">
                  <span>النشاط الحالي: {activeActivity.title}</span>
                  <span className="tabular-nums text-xs font-extrabold text-[var(--tone-blue-strong)]">
                    باقي {formatSecondsToHHMMSS(remainingActivitySec)}
                  </span>
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  تم إيقاف التنبيهات مؤقتاً — وتعود المراقبة فور انتهاء الوقت
                </p>
              </div>
            </>
          ) : (
            <>
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-[var(--tone-amber-strong)] shrink-0" />
                  <span>الوضع الحالي غير محدد (لم تبدأ مذاكرة أو نشاطاً)</span>
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  اختر ما تفعله الآن حتى يُحسب يومك بدقة ولا يصلك أو لصديقك تنبيه غفلة
                </p>
              </div>
            </>
          )}
        </div>

        {/* 1-Click Action Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          {!activeSession && (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={() => void onStartStudy()}
              data-testid="quick-start-study-btn"
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer transition"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>ابدأ المذاكرة</span>
            </button>
          )}

          {activeActivity && (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={() => void onStopActivity()}
              data-testid="stop-activity-btn"
              className="px-3 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer transition"
            >
              <Square className="h-3 w-3 fill-current text-[var(--tone-red-strong)]" />
              <span>إنهاء النشاط</span>
            </button>
          )}

          <button
            type="button"
            disabled={isLocked || busy || mealsRemaining === 0}
            onClick={() => setComposerMode((m) => (m === 'meal' ? 'none' : 'meal'))}
            data-testid="quick-meal-btn"
            title={
              mealsRemaining === 0
                ? 'تم استهلاك الحد الأقصى للوجبات اليوم (3 وجبات)'
                : `تسجيل وجبة (متبقي ${mealsRemaining} من ${maxMeals})`
            }
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              composerMode === 'meal'
                ? 'tone-amber'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)]'
            }`}
          >
            <Utensils className="h-3.5 w-3.5 text-[var(--tone-amber-strong)]" />
            <span className="tabular-nums">
              {mealsRemaining > 0 ? `وجبة (${mealsRemaining}/${maxMeals})` : `وجبات (${mealsUsed}/${maxMeals})`}
            </span>
          </button>

          <button
            type="button"
            disabled={isLocked || busy}
            onClick={() => setComposerMode((m) => (m === 'side_task' ? 'none' : 'side_task'))}
            data-testid="quick-side-task-btn"
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-45 ${
              composerMode === 'side_task'
                ? 'tone-teal'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)]'
            }`}
          >
            <HandHeart className="h-3.5 w-3.5 text-[var(--tone-teal-strong)]" />
            <span>مساعدة أهلي / مهمة</span>
          </button>

          <button
            type="button"
            disabled={isLocked || busy}
            onClick={() =>
              void onStartActivity({ kind: 'prayer', title: 'وقت صلاة', durationMin: 15 })
            }
            data-testid="quick-prayer-btn"
            className="px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer transition"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--tone-blue-strong)]" />
            <span>صلاة 15د</span>
          </button>

          <button
            type="button"
            disabled={isLocked || busy}
            onClick={() =>
              void onStartActivity({ kind: 'break', title: 'استراحة قصيرة', durationMin: 15 })
            }
            data-testid="quick-break-btn"
            className="px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer transition"
          >
            <Coffee className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>استراحة 15د</span>
          </button>
        </div>
      </div>

      {/* Inline Meal Selector Popover */}
      {composerMode === 'meal' && mealsRemaining > 0 && (
        <div className="px-4 py-2.5 border-t border-[var(--border-subtle)]/70 bg-[var(--bg-surface-elevated)]/65 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--text-secondary)]">
            اختر الوجبة (تُحسب 25 دقيقة — متبقي {mealsRemaining} من {maxMeals} اليوم):
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {['وجبة الفطار', 'وجبة الغداء', 'وجبة العشاء'].map((mealName) => (
              <button
                key={mealName}
                type="button"
                disabled={busy}
                onClick={() => void handleMealSelect(mealName)}
                className="px-3 py-1 rounded-lg border tone-amber font-bold hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {mealName} (25د)
              </button>
            ))}
            <button
              type="button"
              onClick={() => setComposerMode('none')}
              className="px-2.5 py-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* Inline Side Task / Family Help Form */}
      {composerMode === 'side_task' && (
        <form
          onSubmit={handleSideSubmit}
          className="px-4 py-2.5 border-t border-[var(--border-subtle)]/70 bg-[var(--bg-surface-elevated)]/65 flex flex-wrap items-center gap-2 text-xs"
        >
          <input
            type="text"
            value={sideTitle}
            onChange={(e) => setSideTitle(e.target.value)}
            placeholder="مثال: مساعدة والدتي في طلبات البيت..."
            className="flex-1 min-w-[200px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs"
          />
          <div className="flex items-center gap-1">
            {[15, 30, 45, 60].map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => setSideDuration(mins)}
                className={`px-2 py-1 rounded-lg border tabular-nums font-semibold cursor-pointer ${
                  sideDuration === mins
                    ? 'tone-teal'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                }`}
              >
                {mins}د
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-bold cursor-pointer disabled:opacity-50"
          >
            تأكيد وتسجيل
          </button>
          <button
            type="button"
            onClick={() => setComposerMode('none')}
            className="px-2 py-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            إلغاء
          </button>
        </form>
      )}

      {errorMsg && (
        <div role="alert" className="px-4 py-2 border-t border-[var(--tone-red-border)] tone-red text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {/* Row 2: "أين ذهب يومي؟" Time Accountability Ledger */}
      {ledger && (
        <div className="px-4 py-2.5 border-t border-[var(--border-subtle)]/70 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[var(--text-muted)]">
              <span className="font-bold text-[var(--text-secondary)]">أين ذهب يومي؟</span>
              {ledgerSegments
                .filter((s) => s.minutes > 0 || s.key === 'study' || s.key === 'unaccounted')
                .map((seg) => (
                  <span key={seg.key} className="inline-flex items-center gap-1.5 tabular-nums">
                    <span className={`h-2 w-2 rounded-full ${seg.colorClass}`} />
                    <span>{seg.label}:</span>
                    <strong className={seg.textClass}>{seg.minutes}د</strong>
                  </span>
                ))}
            </div>

            {snapshot && snapshot.activities.length > 0 && (
              <button
                type="button"
                onClick={() => setShowLog((v) => !v)}
                className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
              >
                <span>سجل الأنشطة ({snapshot.activities.length})</span>
                {showLog ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>

          {/* Proportional Stacked Timeline Bar */}
          <div
            className="h-1.5 w-full rounded-full bg-[var(--bg-surface-elevated)] overflow-hidden flex"
            aria-label="توزيع وقت اليوم"
          >
            {ledgerSegments.map((seg) => {
              if (seg.minutes <= 0) return null;
              const widthPct = Math.max(2, Math.round((seg.minutes / totalLedgerMinutes) * 100));
              return (
                <div
                  key={seg.key}
                  className={`${seg.colorClass} h-full transition-all duration-300`}
                  style={{ width: `${widthPct}%` }}
                  title={`${seg.label}: ${seg.minutes} دقيقة`}
                />
              );
            })}
          </div>

          {showLog && snapshot && snapshot.activities.length > 0 && (
            <div className="pt-1.5 flex flex-wrap gap-1.5">
              {snapshot.activities.map((item) => (
                <span
                  key={item.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1 text-[11px] tabular-nums"
                >
                  <Clock className="h-3 w-3 text-[var(--text-muted)]" />
                  <span className="font-semibold text-[var(--text-primary)]">{item.title}</span>
                  <span className="text-[var(--text-muted)]">
                    {formatTimeHHMM(item.startedAt)} ({item.durationMin}د)
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
