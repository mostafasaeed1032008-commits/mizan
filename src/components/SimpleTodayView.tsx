'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatMinutesToHHMM, getCairoMinutes } from '@/lib/time';
import {
  PRAYER_HABIT_KEY_TO_FIELD,
  type DailyHabitItem,
  type PrayerDayResult,
  type TopTaskItem,
} from '@/lib/ui-types';

export type SimpleNextActionKind = 'locked' | 'running' | 'prayer' | 'task' | 'muhasaba' | 'study';

export interface SimpleNextAction {
  kind: SimpleNextActionKind;
  title: string;
  detail: string;
  habitId?: string;
  habitTitle?: string;
  taskTitle?: string;
}

const PRAYER_FIELD_LABELS: Record<string, string> = {
  fajr: 'الفجر',
  sunrise: 'الشروق',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
};

const OBLIGATORY_PRAYER_FIELDS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;

/**
 * Pure "one next step" derivation for the simple anti-procrastination view.
 * Priority: locked day > overdue unmarked prayer > running timer > first
 * unfinished top task > evening muhasaba window > a single short study session.
 */
export function computeSimpleNextAction(input: {
  nowMs: number;
  prayerDay: PrayerDayResult | null;
  habits: DailyHabitItem[] | null;
  topTasks: TopTaskItem[];
  isRunning: boolean;
  isLocked: boolean;
}): SimpleNextAction {
  if (input.isLocked) {
    return {
      kind: 'locked',
      title: 'اليوم اتقفل بالتقرير الليلي',
      detail: 'خد نفس — بكرة صفحة جديدة. راجع تقريرك أو نام بدري.',
    };
  }

  const nowMin = getCairoMinutes(new Date(input.nowMs));
  const habitByKey = new Map((input.habits ?? []).map((h) => [h.key, h]));

  if (input.prayerDay) {
    for (const field of OBLIGATORY_PRAYER_FIELDS) {
      const habitKey = `prayer_${field}`;
      const habit = habitByKey.get(habitKey);
      const prayerMin = input.prayerDay.prayers[field];
      if (habit && !habit.completed && prayerMin <= nowMin) {
        return {
          kind: 'prayer',
          title: `صلّي ${PRAYER_FIELD_LABELS[field]} دلوقتي`,
          detail: `وقتها كان ${formatMinutesToHHMM(prayerMin)} — خمس دقايق وترجع للي كنت بتعمله.`,
          habitId: habit.id,
          habitTitle: habit.title,
        };
      }
    }
  }

  if (input.isRunning) {
    return {
      kind: 'running',
      title: 'العداد شغال — كمّل في جلستك',
      detail: 'متفتحش حاجة جديدة. لما تخلص الجلسة خد استراحة حقيقية بعيد عن الشاشة.',
    };
  }

  const openTask = input.topTasks.find((t) => !t.completed);
  if (openTask) {
    return {
      kind: 'task',
      title: `أهم مهمة: ${openTask.title}`,
      detail: 'خطوة صغيرة منها دلوقتي تكسبك اليوم كله. ابدأ العداد واشتغل عليها.',
      taskTitle: openTask.title,
    };
  }

  const sleepMin = input.prayerDay?.sleepMin ?? 1410;
  if (nowMin >= Math.max(0, sleepMin - 90)) {
    return {
      kind: 'muhasaba',
      title: 'سجّل محاسبة اليوم قبل النوم',
      detail: 'دقيقتين بس: صلاة النهاردة، مذاكرة النهاردة، وإيه اللي هيحصل بكرة.',
    };
  }

  return {
    kind: 'study',
    title: 'ابدأ بجلسة تركيز واحدة',
    detail: '25 دقيقة بس — وبعدها قرّر تكمل أو تاخد استراحة. متفتحش مشروع جديد دلوقتي.',
  };
}

interface FocusMissionPayload {
  mission: {
    id: string;
    title: string;
    estimatedMin: number;
    steps: string[];
  };
}

const FALLBACK_MISSION: FocusMissionPayload['mission'] = {
  id: 'study_unblock',
  title: 'فك عقدة الهروب من المذاكرة',
  estimatedMin: 3,
  steps: [
    'اكتب في ورقة سطر واحد: «إيه الحتة اللي مضايقاني دلوقتي؟»',
    'اختار أصغر خطوة تاخد 5 دقايق بس (سؤال واحد أو نص صفحة).',
    'اقفل السوشيال وابدأها فورًا قبل ما ترجع تفكّر.',
  ],
};

export interface SimpleTodayViewProps {
  dateKey: string;
  prayerDay: PrayerDayResult | null;
  habits: DailyHabitItem[] | null;
  topTasks: TopTaskItem[];
  nowMs: number;
  isRunning: boolean;
  isLocked: boolean;
  busy: boolean;
  onStart: () => void;
  onPause: () => void;
  onOpenFocus: () => void;
  onOpenMuhasaba: () => void;
  onToggleHabit: (habitId: string, completed: boolean) => void;
  onToggleTask: (taskId: string, completed: boolean) => void;
  daiSlot?: ReactNode;
}

export function SimpleTodayView(props: SimpleTodayViewProps) {
  const {
    prayerDay,
    habits,
    topTasks,
    nowMs,
    isRunning,
    isLocked,
    busy,
    onStart,
    onPause,
    onOpenFocus,
    onOpenMuhasaba,
    onToggleHabit,
    onToggleTask,
    daiSlot,
  } = props;

  const action = computeSimpleNextAction({
    nowMs,
    prayerDay,
    habits,
    topTasks,
    isRunning,
    isLocked,
  });

  const [mission, setMission] = useState<FocusMissionPayload['mission']>(FALLBACK_MISSION);
  const [seenMissionIds, setSeenMissionIds] = useState<string[]>([]);
  const [resistFeedback, setResistFeedback] = useState<string | null>(null);
  const [resistBusy, setResistBusy] = useState(false);
  const [resisted, setResisted] = useState(false);

  const fetchMission = useCallback(
    async (excludeIds: string[]): Promise<FocusMissionPayload['mission'] | null> => {
      try {
        const qs = new URLSearchParams({ trigger: 'study_escape' });
        if (excludeIds.length > 0) qs.set('exclude', excludeIds.join(','));
        const res = await fetch(`/api/achievement/focus-mission?${qs.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return null;
        const json = (await res.json()) as FocusMissionPayload;
        return json.mission?.id ? json.mission : null;
      } catch {
        // Keep the built-in fallback mission; the card stays useful offline.
        return null;
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    fetchMission([]).then((next) => {
      if (next && !cancelled) setMission(next);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchMission]);

  const handleNextMission = () => {
    const nextSeen = Array.from(new Set([...seenMissionIds, mission.id]));
    setSeenMissionIds(nextSeen);
    setResisted(false);
    setResistFeedback(null);
    fetchMission(nextSeen).then((next) => {
      if (next) setMission(next);
    });
  };

  const handleResisted = async () => {
    if (resistBusy || resisted) return;
    setResistBusy(true);
    try {
      const res = await fetch('/api/muhasaba/consequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record_urge',
          outcome: 'resisted',
          kind: 'browser_urge',
          triggerTag: 'study_escape',
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        rewardStatus?: string;
        rewardedMinutes?: number;
        cooldownRemainingMin?: number;
      } | null;
      setResisted(true);
      if (res.ok && json?.rewardStatus === 'rewarded' && json.rewardedMinutes) {
        setResistFeedback(
          `عاش! قاومت وسجّلتها — ليك ${json.rewardedMinutes} دقيقة ترفيه في رصيدك.`
        );
      } else if (res.ok) {
        setResistFeedback('عاش! اتسجّلت مقاومتك. كمّل في خطوتك الصغيرة دي.');
      } else {
        setResistFeedback('عملت الخطوة الصح — سجّلها من تبويب المحاسبة لو ما اتحفظتش دلوقتي.');
      }
    } catch {
      setResisted(true);
      setResistFeedback('عملت الخطوة الصح — كمّل فيها وسيب التسجيل علينا.');
    } finally {
      setResistBusy(false);
    }
  };

  const prayerHabits = (habits ?? []).filter((h) => h.category === 'prayer');
  const otherHabits = (habits ?? []).filter((h) => h.category !== 'prayer').slice(0, 8);
  const prayersDone = prayerHabits.filter((h) => h.completed).length;

  const habitButtonClass = (completed: boolean) =>
    `flex min-h-11 items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-sm font-semibold transition ${
      completed
        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
        : 'border-[#223c33] bg-[#0c1714] text-[#eef3ef] hover:border-[#ddbb78]/60'
    }`;

  return (
    <section
      data-testid="simple-today-view"
      aria-label="وضع اليوم البسيط — خطوة واحدة دلوقتي"
      className="rounded-[28px] border border-[#223c33] bg-[#11201b]/95 p-5 shadow-sm"
    >
      <p className="text-[11px] font-bold tracking-wide text-[#ddbb78]">يوم بلا تسويف</p>
      <h2 className="mt-1 text-xl font-extrabold text-[#eef3ef] sm:text-2xl">
        متدورش على مشاريع جديدة — اعمل الخطوة اللي تحت دي بس
      </h2>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="rounded-3xl border border-[#2f4e44] bg-[#0c1714]/80 p-5">
          <p className="text-xs font-bold text-[#97aca4]">أقرب خطوة مهمة</p>
          <h3 className="mt-1.5 text-lg font-extrabold leading-snug text-[#eef3ef] sm:text-xl">
            {action.title}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#97aca4]">{action.detail}</p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {action.kind === 'prayer' && action.habitId ? (
              <button
                type="button"
                data-testid="simple-primary-action-btn"
                disabled={busy || isLocked}
                onClick={() => onToggleHabit(action.habitId!, true)}
                className="min-h-12 flex-1 rounded-full bg-[#2e8469] px-6 text-base font-extrabold text-white transition hover:bg-[#35967a] disabled:opacity-50 sm:flex-none sm:px-8"
              >
                صلّيت — علّمها ✓
              </button>
            ) : action.kind === 'muhasaba' ? (
              <button
                type="button"
                data-testid="simple-primary-action-btn"
                onClick={onOpenMuhasaba}
                className="min-h-12 flex-1 rounded-full bg-[#2e8469] px-6 text-base font-extrabold text-white transition hover:bg-[#35967a] sm:flex-none sm:px-8"
              >
                سجّل محاسبة اليوم ⚖️
              </button>
            ) : action.kind === 'locked' ? (
              <button
                type="button"
                data-testid="simple-primary-action-btn"
                onClick={onOpenMuhasaba}
                className="min-h-12 flex-1 rounded-full bg-[#2e8469] px-6 text-base font-extrabold text-white transition hover:bg-[#35967a] sm:flex-none sm:px-8"
              >
                شوف تقرير النهاردة
              </button>
            ) : isRunning ? (
              <button
                type="button"
                data-testid="simple-primary-action-btn"
                disabled={busy || isLocked}
                onClick={onPause}
                className="min-h-12 flex-1 rounded-full bg-[#c55338] px-6 text-base font-extrabold text-white transition hover:bg-[#d46247] disabled:opacity-50 sm:flex-none sm:px-8"
              >
                ⏸ إيقاف مؤقت
              </button>
            ) : (
              <button
                type="button"
                data-testid="simple-primary-action-btn"
                disabled={busy || isLocked}
                onClick={onStart}
                className="min-h-12 flex-1 rounded-full bg-[#2e8469] px-6 text-base font-extrabold text-white transition hover:bg-[#35967a] disabled:opacity-50 sm:flex-none sm:px-8"
              >
                ▶ ابدأ التركيز دلوقتي
              </button>
            )}

            <button
              type="button"
              data-testid="simple-open-focus-btn"
              onClick={onOpenFocus}
              className="min-h-12 rounded-full border border-[#2f4e44] bg-[#172b24] px-5 text-sm font-bold text-[#cbe0d8] transition hover:border-[#ddbb78]"
            >
              📅 مساحة التركيز والعداد
            </button>
          </div>
        </div>

        <div>{daiSlot}</div>
      </div>

      {/* Anti-escape mission: one tiny physical step instead of opening distractions. */}
      <div className="mt-4 rounded-3xl border border-[#ddbb78]/30 bg-[#0c1714]/80 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#eef3ef]">
            لو دماغك عايز يهرب من المذاكرة…
          </h3>
          <span className="rounded-full border border-[#223c33] px-2.5 py-0.5 text-[11px] font-bold text-[#97aca4]">
            <bdi dir="ltr">{mission.estimatedMin}</bdi> دقايق — وبعدها ارجع
          </span>
        </div>
        <p className="mt-2 text-base font-bold text-[#ddbb78]">{mission.title}</p>
        <ol className="mt-1.5 list-decimal space-y-1 ps-5 text-sm leading-relaxed text-[#cbe0d8]">
          {mission.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="mt-3.5 flex flex-wrap gap-2.5">
          <button
            type="button"
            data-testid="simple-resist-btn"
            disabled={resistBusy || resisted}
            onClick={() => void handleResisted()}
            className="min-h-11 rounded-full bg-[#ddbb78] px-5 text-sm font-extrabold text-[#11201b] transition hover:bg-[#e8cd8d] disabled:opacity-60"
          >
            {resisted ? 'اتسجّلت ✓' : 'عملت الخطوة — قاومت ✓'}
          </button>
          <button
            type="button"
            data-testid="simple-next-mission-btn"
            onClick={handleNextMission}
            className="min-h-11 rounded-full border border-[#2f4e44] bg-[#172b24] px-5 text-sm font-bold text-[#cbe0d8] transition hover:border-[#ddbb78]"
          >
            مهمة تانية
          </button>
        </div>
        {resistFeedback && (
          <p role="status" className="mt-2.5 text-sm font-semibold text-emerald-300">
            {resistFeedback}
          </p>
        )}
      </div>

      {/* Today's big checklist: prayers, top tasks, then remaining habits. */}
      <div className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#eef3ef]">قائمة النهاردة</h3>
          {prayerHabits.length > 0 && (
            <span className="text-xs font-semibold text-[#97aca4]">
              الصلوات: <bdi dir="ltr">{prayersDone}/{prayerHabits.length}</bdi>
            </span>
          )}
        </div>

        {prayerHabits.length > 0 && (
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {prayerHabits.map((habit) => {
              const field = PRAYER_HABIT_KEY_TO_FIELD[habit.key as keyof typeof PRAYER_HABIT_KEY_TO_FIELD];
              const label = field ? PRAYER_FIELD_LABELS[field] ?? habit.title : habit.title;
              return (
                <button
                  key={habit.id}
                  type="button"
                  data-testid={`simple-prayer-${habit.key}`}
                  disabled={isLocked}
                  aria-pressed={habit.completed}
                  onClick={() => onToggleHabit(habit.id, !habit.completed)}
                  className={habitButtonClass(habit.completed)}
                >
                  <span>{label}</span>
                  <span aria-hidden="true">{habit.completed ? '✓' : '○'}</span>
                </button>
              );
            })}
          </div>
        )}

        {topTasks.length > 0 && (
          <div className="mt-2.5 space-y-2">
            {topTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                data-testid={`simple-top-task-${task.id}`}
                disabled={isLocked}
                aria-pressed={task.completed}
                onClick={() => onToggleTask(task.id, !task.completed)}
                className={`${habitButtonClass(task.completed)} w-full text-start`}
              >
                <span>
                  <span className="text-[#ddbb78]">★ </span>
                  {task.title}
                </span>
                <span aria-hidden="true">{task.completed ? '✓' : '○'}</span>
              </button>
            ))}
          </div>
        )}

        {otherHabits.length > 0 && (
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {otherHabits.map((habit) => (
              <button
                key={habit.id}
                type="button"
                data-testid={`simple-habit-${habit.id}`}
                disabled={isLocked}
                aria-pressed={habit.completed}
                onClick={() => onToggleHabit(habit.id, !habit.completed)}
                className={habitButtonClass(habit.completed)}
              >
                <span className="text-start">{habit.title}</span>
                <span aria-hidden="true">{habit.completed ? '✓' : '○'}</span>
              </button>
            ))}
          </div>
        )}

        {prayerHabits.length === 0 && topTasks.length === 0 && otherHabits.length === 0 && (
          <p className="mt-2 text-sm text-[#97aca4]">
            جارٍ تحميل قائمة اليوم… أو افتح تبويب العادات عشان تضيف أول خطوة.
          </p>
        )}

        <p className="mt-3 text-xs leading-relaxed text-[#97aca4]">
          دي الشاشة البسيطة لليوم. التقويم الكامل والعداد الكبير وكل التفاصيل موجودة في «مساحة
          التركيز» فوق — بس الأول خلّص الخطوة اللي هنا.
        </p>
      </div>
    </section>
  );
}
