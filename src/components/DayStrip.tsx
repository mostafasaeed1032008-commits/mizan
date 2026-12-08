'use client';

import { useEffect, useState } from 'react';
import { openAndroidSettings, readAndroidState, type AndroidState } from '@/lib/android-bridge';
import { XpChip } from './XpChip';
import { formatSecondsToHHMM, type DailyHabitItem } from '@/lib/ui-types';

const MEAL_ICONS: Record<string, string> = { meal_breakfast: '🍳', meal_lunch: '🍲', meal_dinner: '🥪' };

/** Where today went: study, prayers, meals and (inside the Android app) social media. */
export function DayStrip({
  habits,
  studySeconds,
  onToggle,
}: {
  habits: DailyHabitItem[];
  studySeconds: number;
  onToggle: (habitId: string, completed: boolean) => Promise<void>;
}) {
  const [phone, setPhone] = useState<AndroidState | null>(null);

  useEffect(() => {
    const read = () => setPhone(readAndroidState());
    const first = window.setTimeout(read, 0);
    const every = window.setInterval(read, 20_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);

  const prayers = habits.filter((h) => h.category === 'prayer');
  const meals = habits.filter((h) => h.key.startsWith('meal_'));
  const chip =
    'shrink-0 flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-bold';

  return (
    <div data-testid="day-strip" className="mizan-scroll mb-3 flex gap-2 overflow-x-auto pb-1">
      <XpChip
        refreshKey={`${habits.filter((h) => h.completed).length}-${Math.floor(studySeconds / 300)}`}
      />
      <div className={chip}>
        📚 مذاكرة <span className="tabular-nums">{formatSecondsToHHMM(studySeconds)}</span>
      </div>
      <div className={chip}>
        🕌 صلاة{' '}
        <span className="tabular-nums">
          {prayers.filter((h) => h.completed).length}/{prayers.length}
        </span>
      </div>
      {meals.length > 0 && (
        <div className={`${chip} !py-1`}>
          <span>الوجبات</span>
          {meals.map((meal) => (
            <button
              key={meal.id}
              type="button"
              aria-label={meal.title}
              aria-pressed={meal.completed}
              title={meal.title}
              onClick={() => void onToggle(meal.id, !meal.completed)}
              className={`h-8 w-8 rounded-full cursor-pointer ${meal.completed ? 'nav-active' : 'bg-[var(--bg-surface-elevated)] grayscale'}`}
            >
              {MEAL_ICONS[meal.key] ?? '🍽️'}
            </button>
          ))}
        </div>
      )}
      {phone && (
        <button type="button" onClick={openAndroidSettings} className={`${chip} cursor-pointer`}>
          📱 سوشيال{' '}
          <span className="tabular-nums">
            {Math.floor(phone.socialUsedSec / 60)}/{Math.round(phone.socialLimitSec / 60)} د
          </span>
          ⚙️
        </button>
      )}
    </div>
  );
}
