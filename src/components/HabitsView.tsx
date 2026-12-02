'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  BookOpen,
  Building2,
  CheckCircle2,
  Circle,
  Clock,
  HeartHandshake,
  ListTodo,
  Lock,
  Minus,
  Plus,
  Sparkles,
} from 'lucide-react';
import { formatMinutesToHHMM, getCairoMinutes } from '@/lib/time';
import {
  getPrayerHabitLockState,
  type DailyHabitItem,
  type DailyHabitsAndTasksPayload,
  type PrayerDayResult,
} from '@/lib/ui-types';

export interface HabitsViewProps {
  habitsData: DailyHabitsAndTasksPayload | null;
  loading: boolean;
  todayPrayerDay?: PrayerDayResult | null;
  todayDateKey?: string;
  nowMs?: number;
  onToggleHabit: (input: {
    dateKey: string;
    habitId: string;
    completed: boolean;
    countValue?: number | null;
    inMosque?: boolean;
  }) => Promise<void>;
  onCreateCustomHabit: (input: {
    title: string;
    targetLabel?: string | null;
    tracksCount?: boolean;
  }) => Promise<void>;
  onToggleHabitArchive: (habitId: string, isActive: boolean) => Promise<void>;
  onToggleTodayTask: (taskId: string, completed: boolean) => Promise<void>;
  onSaveTomorrowTasks: (forDate: string, titles: string[]) => Promise<void>;
}

export function HabitsView({
  habitsData,
  loading,
  todayPrayerDay = null,
  todayDateKey,
  nowMs,
  onToggleHabit,
  onCreateCustomHabit,
  onToggleHabitArchive,
  onToggleTodayTask,
  onSaveTomorrowTasks,
}: HabitsViewProps) {
  const [customTitle, setCustomTitle] = useState('');
  const [customTarget, setCustomTarget] = useState('');
  const [customTracksCount, setCustomTracksCount] = useState(false);
  const [customBusy, setCustomBusy] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  const [draftTomorrow, setDraftTomorrow] = useState<[string, string, string] | null>(null);
  const [tasksBusy, setTasksBusy] = useState(false);
  const [tasksSavedMsg, setTasksSavedMsg] = useState<string | null>(null);
  const [tasksError, setTasksError] = useState<string | null>(null);

  const [quranDraft, setQuranDraft] = useState<{
    habitId: string;
    syncedValue: number;
    valueStr: string;
  } | null>(null);
  const quranDebounceRef = useRef<number | null>(null);

  const [fallbackNowMs] = useState(() => Date.now());

  useEffect(() => {
    return () => {
      if (quranDebounceRef.current !== null) {
        window.clearTimeout(quranDebounceRef.current);
      }
    };
  }, []);

  if (loading && !habitsData) {
    return (
      <section className="rounded-2xl mizan-card p-8 text-center text-sm text-[var(--text-muted)]">
        جارٍ تحميل العادات اليومية والمهام...
      </section>
    );
  }

  if (!habitsData) {
    return null;
  }

  const { dateKey, tomorrowDateKey, preservedDuaText, habits, todayTasks } = habitsData;
  const effectiveTodayKey = todayDateKey ?? dateKey;
  const isFutureDate = dateKey > effectiveTodayKey;
  const nowMinCairo = getCairoMinutes(new Date(nowMs ?? fallbackNowMs));
  const tomorrowByPos = new Map(habitsData.tomorrowTasks.map((t) => [t.position, t.title]));
  const baseTomorrowInputs: [string, string, string] = [
    tomorrowByPos.get(1) ?? '',
    tomorrowByPos.get(2) ?? '',
    tomorrowByPos.get(3) ?? '',
  ];
  const tomorrowInputs = draftTomorrow ?? baseTomorrowInputs;
  const prayerHabits = habits.filter((h) => h.category === 'prayer');
  const quranHabit = habits.find((h) => h.key === 'quran_daily') ?? null;
  const duaHabit = habits.find((h) => h.key === 'dua_barakah') ?? null;
  const worshipOtherHabits = habits.filter(
    (h) => h.category === 'worship' && h.key !== 'quran_daily' && h.key !== 'dua_barakah'
  );
  const wellnessAndCustomHabits = habits.filter(
    (h) => h.category === 'wellness' || h.category === 'custom'
  );

  async function handleQuranCountChange(habit: DailyHabitItem, nextCount: number) {
    if (quranDebounceRef.current !== null) {
      window.clearTimeout(quranDebounceRef.current);
      quranDebounceRef.current = null;
    }
    setQuranDraft(null);
    const safeCount = Math.max(0, Math.floor(nextCount));
    await onToggleHabit({
      dateKey,
      habitId: habit.id,
      completed: safeCount >= 1,
      countValue: safeCount,
    });
  }

  function handleQuranTypedInput(habit: DailyHabitItem, rawStr: string) {
    setQuranDraft({ habitId: habit.id, syncedValue: habit.countValue, valueStr: rawStr });
    if (quranDebounceRef.current !== null) {
      window.clearTimeout(quranDebounceRef.current);
    }
    const parsed = Math.max(0, Math.floor(Number(rawStr) || 0));
    quranDebounceRef.current = window.setTimeout(() => {
      quranDebounceRef.current = null;
      void onToggleHabit({
        dateKey,
        habitId: habit.id,
        completed: parsed >= 1,
        countValue: parsed,
      });
    }, 350);
  }

  async function handleCreateCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCustomError(null);
    const trimmed = customTitle.trim();
    if (trimmed.length === 0) {
      setCustomError('يرجى كتابة اسم العادة الجديدة');
      return;
    }

    setCustomBusy(true);
    try {
      await onCreateCustomHabit({
        title: trimmed,
        targetLabel: customTarget.trim() ? customTarget.trim() : null,
        tracksCount: customTracksCount,
      });
      setCustomTitle('');
      setCustomTarget('');
      setCustomTracksCount(false);
    } catch (error) {
      setCustomError(error instanceof Error ? error.message : 'تعذر إنشاء العادة');
    } finally {
      setCustomBusy(false);
    }
  }

  async function handleSaveTomorrowSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTasksSavedMsg(null);
    setTasksError(null);
    setTasksBusy(true);
    try {
      await onSaveTomorrowTasks(tomorrowDateKey, tomorrowInputs);
      setDraftTomorrow(null);
      setTasksSavedMsg('تم حفظ أهم 3 مهام لغدٍ بنجاح');
    } catch (error) {
      setTasksError(error instanceof Error ? error.message : 'تعذر حفظ مهام الغد');
    } finally {
      setTasksBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Privacy Header */}
      <div className="rounded-2xl border tone-emerald px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-sm">
          <Lock className="h-4 w-4 text-[var(--tone-emerald-strong)] shrink-0" />
          <span>
            <strong>منطقة خاصة بك وحدك:</strong> الصلوات، الأذكار، القرآن، والدعاء لا تُرسل أبداً في تقرير الصديق.
          </span>
        </div>
        <span className="text-xs text-[var(--text-muted)] tabular-nums">{dateKey}</span>
      </div>

      {isFutureDate && (
        <div
          data-testid="habits-future-lock-banner"
          className="rounded-xl border tone-amber px-4 py-2.5 text-xs font-semibold flex items-center gap-2"
        >
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            أنت تستعرض يوماً قادماً ({dateKey}). لا يمكن تسجيل الصلوات أو العادات قبل حلول يومها.
          </span>
        </div>
      )}

      {/* Prominent Serene Preserved Dua Card */}
      <section
        aria-label="دعاء البركة والتوفيق والنفع"
        data-testid="preserved-dua-card"
        className="rounded-2xl mizan-dua-card p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[var(--tone-amber-text)] font-bold text-sm sm:text-base">
            <Sparkles className="h-5 w-5 text-[var(--tone-amber-strong)]" />
            <span>دعاء البركة والتوفيق والنفع</span>
          </div>

          {duaHabit && (
            <button
              type="button"
              disabled={isFutureDate && !duaHabit.completed}
              title={isFutureDate && !duaHabit.completed ? 'يُفتح في يومه' : undefined}
              onClick={() =>
                void onToggleHabit({
                  dateKey,
                  habitId: duaHabit.id,
                  completed: !duaHabit.completed,
                })
              }
              className={`px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold border flex items-center gap-1.5 transition ${
                duaHabit.completed
                  ? 'border-emerald-500 bg-emerald-600 text-white cursor-pointer'
                  : isFutureDate
                    ? 'border-[var(--border-subtle)] text-[var(--text-faint)] opacity-55 cursor-not-allowed'
                    : 'tone-amber hover:opacity-90 cursor-pointer'
              }`}
            >
              {duaHabit.completed ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Circle className="h-4 w-4" />
              )}
              <span>{duaHabit.completed ? 'تم الدعاء اليوم' : 'تمت القراءة'}</span>
            </button>
          )}
        </div>

        <blockquote className="text-base sm:text-xl leading-loose font-semibold text-[var(--text-primary)]">
          {preservedDuaText}
        </blockquote>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 5 Daily Prayers */}
        <section className="rounded-2xl mizan-card p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <HeartHandshake className="h-5 w-5 text-[var(--tone-emerald-strong)]" />
              <span>الصلوات الخمس</span>
            </h2>
            <span className="text-xs font-bold tabular-nums text-[var(--tone-emerald-strong)]">
              {prayerHabits.filter((p) => p.completed).length} / {prayerHabits.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {prayerHabits.map((prayer) => {
              const prayerLock = getPrayerHabitLockState(
                prayer.key,
                dateKey,
                effectiveTodayKey,
                todayPrayerDay?.prayers,
                nowMinCairo
              );
              const lockPositive = prayerLock.isLocked;
              const adhanLabel =
                prayerLock.adhanMin !== null ? formatMinutesToHHMM(prayerLock.adhanMin) : null;
              const disableMain = !prayer.completed && lockPositive;
              const disableMosque = !prayer.inMosque && lockPositive;

              return (
                <div
                  key={prayer.id}
                  className={`rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 transition ${
                    lockPositive && !prayer.completed
                      ? 'bg-[var(--bg-surface-elevated)]/55'
                      : 'bg-[var(--bg-surface-elevated)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-sm">🕌 {prayer.title}</span>
                    {adhanLabel && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                        <Clock className="h-3 w-3 opacity-75" />
                        {adhanLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={disableMain}
                      title={disableMain ? (prayerLock.reason ?? undefined) : undefined}
                      data-testid={`prayer-toggle-${prayer.key}`}
                      onClick={() =>
                        void onToggleHabit({
                          dateKey,
                          habitId: prayer.id,
                          completed: !prayer.completed,
                          inMosque: !prayer.completed ? prayer.inMosque : false,
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition flex items-center gap-1.5 ${
                        prayer.completed
                          ? 'tone-emerald cursor-pointer'
                          : disableMain
                            ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 text-[var(--text-faint)] opacity-70 cursor-not-allowed'
                            : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer'
                      }`}
                    >
                      {disableMain ? (
                        <>
                          <Lock className="h-3 w-3 shrink-0" />
                          <span>{adhanLabel ? `يفتح ${adhanLabel}` : 'مقفل'}</span>
                        </>
                      ) : (
                        <span>{prayer.completed ? '✓ صلّيت في وقتها' : 'صلّيت في وقتها'}</span>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={disableMosque}
                      title={disableMosque ? (prayerLock.reason ?? undefined) : undefined}
                      data-testid={`prayer-mosque-${prayer.key}`}
                      onClick={() =>
                        void onToggleHabit({
                          dateKey,
                          habitId: prayer.id,
                          completed: prayer.inMosque ? prayer.completed : true,
                          inMosque: !prayer.inMosque,
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1 transition ${
                        prayer.inMosque
                          ? 'tone-blue cursor-pointer'
                          : disableMosque
                            ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 text-[var(--text-faint)] opacity-55 cursor-not-allowed'
                            : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] cursor-pointer'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      <span>في المسجد</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Quran Pages Stepper + Worship Habits */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <h2 className="text-base font-extrabold flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[var(--tone-amber-strong)]" />
            <span>القرآن والأذكار والعبادات</span>
          </h2>

          {/* Quran Daily Stepper Card */}
          {quranHabit && (
            <div
              data-testid="quran-habit-card"
              className="rounded-xl border tone-amber p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-[var(--text-primary)]">{quranHabit.title}</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {quranHabit.targetLabel || 'صفحة واحدة يومياً على الأقل'}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="إنقاص صفحات القرآن"
                    data-testid="quran-decrement-btn"
                    onClick={() => void handleQuranCountChange(quranHabit, quranHabit.countValue - 1)}
                    className="h-8 w-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] flex items-center justify-center hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    min={0}
                    aria-label="عدد صفحات القرآن"
                    data-testid="quran-pages-input"
                    value={
                      quranDraft &&
                      quranDraft.habitId === quranHabit.id &&
                      quranDraft.syncedValue === quranHabit.countValue
                        ? quranDraft.valueStr
                        : quranHabit.countValue
                    }
                    onChange={(e) => handleQuranTypedInput(quranHabit, e.target.value)}
                    onBlur={(e) => {
                      if (quranDebounceRef.current !== null) {
                        void handleQuranCountChange(quranHabit, Number(e.target.value) || 0);
                      }
                    }}
                    className="w-16 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] px-2 py-1 text-center text-sm font-extrabold tabular-nums disabled:opacity-50"
                    disabled={isFutureDate}
                  />
                  <button
                    type="button"
                    aria-label="زيادة صفحات القرآن"
                    data-testid="quran-increment-btn"
                    disabled={isFutureDate}
                    onClick={() => void handleQuranCountChange(quranHabit, quranHabit.countValue + 1)}
                    className="h-8 w-8 rounded-lg border tone-emerald flex items-center justify-center hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Qiyam & Adhkar */}
          <div className="space-y-2">
            {worshipOtherHabits.map((habit) => {
              const locked = isFutureDate && !habit.completed;
              return (
                <button
                  key={habit.id}
                  type="button"
                  disabled={locked}
                  onClick={() =>
                    void onToggleHabit({
                      dateKey,
                      habitId: habit.id,
                      completed: !habit.completed,
                    })
                  }
                  className={`w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm transition ${
                    locked ? 'opacity-55 cursor-not-allowed' : 'hover:bg-[var(--bg-surface-hover)] cursor-pointer'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {habit.completed ? (
                      <CheckCircle2 className="h-5 w-5 text-[var(--tone-emerald-strong)] shrink-0" />
                    ) : locked ? (
                      <Lock className="h-4 w-4 text-[var(--text-faint)] shrink-0" />
                    ) : (
                      <Circle className="h-5 w-5 text-[var(--text-muted)] shrink-0" />
                    )}
                    <span className={habit.completed ? 'line-through text-[var(--text-muted)]' : 'font-semibold'}>
                      {habit.title}
                    </span>
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">
                    {habit.completed ? 'مكتمل' : locked ? 'يفتح في يومه' : 'لم يُنجز'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Wellness, Custom Habits & Top 3 Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Wellness + Custom Habits + Creator */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold">الصحة والعادات المخصصة</h2>
            <span className="text-xs font-bold tabular-nums text-[var(--text-muted)]">
              {wellnessAndCustomHabits.filter((h) => h.completed).length} / {wellnessAndCustomHabits.length}
            </span>
          </div>

          <div className="space-y-2">
            {wellnessAndCustomHabits.map((habit) => {
              const locked = isFutureDate && !habit.completed;
              return (
                <div
                  key={habit.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() =>
                      void onToggleHabit({
                        dateKey,
                        habitId: habit.id,
                        completed: !habit.completed,
                        countValue: habit.tracksCount ? Math.max(1, habit.countValue || 1) : 0,
                      })
                    }
                    className={`flex items-center gap-2.5 text-sm text-start ${
                      locked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    {habit.completed ? (
                      <CheckCircle2 className="h-5 w-5 text-[var(--tone-emerald-strong)] shrink-0" />
                    ) : locked ? (
                      <Lock className="h-4 w-4 text-[var(--text-faint)] shrink-0" />
                    ) : (
                      <Circle className="h-5 w-5 text-[var(--text-muted)] shrink-0" />
                    )}
                    <div>
                      <div className={habit.completed ? 'line-through text-[var(--text-muted)]' : 'font-semibold'}>
                        {habit.title}
                      </div>
                      {habit.targetLabel && (
                        <div className="text-xs text-[var(--text-muted)]">{habit.targetLabel}</div>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-2">
                    {habit.tracksCount && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuranCountChange(habit, Math.max(0, habit.countValue - 1))
                          }
                          className="h-7 w-7 rounded border border-[var(--border-strong)] flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-8 text-center text-xs font-bold tabular-nums">
                          {habit.countValue}
                        </span>
                        <button
                          type="button"
                          disabled={isFutureDate}
                          onClick={() => void handleQuranCountChange(habit, habit.countValue + 1)}
                          className="h-7 w-7 rounded border border-[var(--border-strong)] flex items-center justify-center disabled:opacity-50 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {habit.category === 'custom' && (
                      <button
                        type="button"
                        title="أرشفة العادة"
                        onClick={() => void onToggleHabitArchive(habit.id, false)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--tone-amber-strong)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                      >
                        <Archive className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <form
            onSubmit={handleCreateCustomSubmit}
            className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5"
          >
            <div className="text-xs font-bold text-[var(--text-secondary)]">+ إضافة عادة مخصصة</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="اسم العادة (مثال: مراجعة الكلمات)"
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={customTarget}
                onChange={(e) => setCustomTarget(e.target.value)}
                placeholder="الهدف (اختياري، مثال: 20 دقيقة)"
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={customTracksCount}
                  onChange={(e) => setCustomTracksCount(e.target.checked)}
                  className="rounded"
                />
                <span>تتبع عداد رقمي</span>
              </label>
              <button
                type="submit"
                disabled={customBusy}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {customBusy ? 'جارٍ الإضافة...' : 'إضافة عادة'}
              </button>
            </div>

            {customError && (
              <div role="alert" className="rounded-xl border tone-red px-3 py-2 text-xs">
                {customError}
              </div>
            )}
          </form>
        </section>

        {/* Top 3 Priority Tasks (Today + Tomorrow) */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <ListTodo className="h-5 w-5 text-[var(--tone-blue-strong)]" />
              <span>أهم 3 مهام (Top 3 Tasks)</span>
            </h2>
            {todayTasks.length > 0 && (
              <span className="text-xs font-bold tabular-nums text-[var(--tone-blue-strong)]">
                {todayTasks.filter((t) => t.completed).length} / {todayTasks.length}
              </span>
            )}
          </div>

          {/* Today's Top 3 Tasks */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-[var(--text-secondary)]">
              مهام اليوم ({dateKey})
            </div>
            {todayTasks.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                لم يتم تحديد مهام لهذا اليوم مسبقاً.
              </p>
            ) : (
            <div className="space-y-1.5">
              {todayTasks.map((task) => {
                const taskLocked = isFutureDate && !task.completed;
                return (
                  <button
                    key={task.id}
                    type="button"
                    disabled={taskLocked}
                    title={taskLocked ? 'تُفتح للتعليم في يومها' : undefined}
                    onClick={() => void onToggleTodayTask(task.id, !task.completed)}
                    className={`w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3.5 py-2 flex items-center justify-between gap-2.5 text-sm ${
                      taskLocked
                        ? 'opacity-60 cursor-not-allowed'
                        : 'hover:bg-[var(--bg-surface-hover)] cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {task.completed ? (
                        <CheckCircle2 className="h-4 w-4 text-[var(--tone-emerald-strong)] shrink-0" />
                      ) : taskLocked ? (
                        <Lock className="h-3.5 w-3.5 text-[var(--text-faint)] shrink-0" />
                      ) : (
                        <Circle className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                      )}
                      <span className={task.completed ? 'line-through text-[var(--text-muted)]' : ''}>
                        {task.position}. {task.title}
                      </span>
                    </span>
                    {taskLocked && (
                      <span className="text-[11px] text-[var(--text-faint)] shrink-0">
                        تُفتح في يومها
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Tomorrow's Top 3 Tasks Editor */}
        <form
          onSubmit={handleSaveTomorrowSubmit}
          className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[var(--text-secondary)]">
              تجهيز أهم 3 مهام لغدٍ ({tomorrowDateKey})
            </div>
            <span
              data-testid="tomorrow-tasks-plan-badge"
              className="inline-flex items-center gap-1 rounded-full border tone-blue px-2.5 py-0.5 text-[11px] font-semibold"
            >
              <Lock className="h-3 w-3 shrink-0" />
              <span>للتخطيط فقط — التحديد يفتح غداً</span>
            </span>
          </div>

            {([0, 1, 2] as const).map((idx) => (
              <input
                key={idx}
                type="text"
                aria-label={`مهمة الغد رقم ${idx + 1}`}
                value={tomorrowInputs[idx]}
                onChange={(e) => {
                  const next: [string, string, string] = [...tomorrowInputs];
                  next[idx] = e.target.value;
                  setDraftTomorrow(next);
                }}
                placeholder={`المهمة ${idx + 1} لغدٍ...`}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
              />
            ))}

            {tasksError && (
              <div role="alert" className="rounded-xl border tone-red px-3 py-2 text-xs">
                {tasksError}
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              {tasksSavedMsg ? (
                <span className="text-xs text-[var(--tone-emerald-strong)] font-semibold">{tasksSavedMsg}</span>
              ) : (
                <span />
              )}
              <button
                type="submit"
                disabled={tasksBusy}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {tasksBusy ? 'جارٍ الحفظ...' : 'حفظ مهام الغد'}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
