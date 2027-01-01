import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeSimpleNextAction, SimpleTodayView } from '../SimpleTodayView';
import type { DailyHabitItem, PrayerDayResult, TopTaskItem } from '@/lib/ui-types';

function cairoMs(hour: number, minute = 0): number {
  // Africa/Cairo is UTC+2 in winter / +3 in summer; build from a UTC instant
  // and let getCairoMinutes derive the Cairo clock time-independent value by
  // using an explicit offset-free approach: 2027-01-15 is winter (UTC+2).
  return Date.UTC(2027, 0, 15, hour - 2, minute);
}

function prayerDay(overrides: Partial<PrayerDayResult> = {}): PrayerDayResult {
  return {
    date: '2027-01-15',
    prayers: { fajr: 330, sunrise: 450, dhuhr: 720, asr: 900, maghrib: 1040, isha: 1160 },
    wakeMin: 360,
    sleepMin: 1380,
    overnightSleepMin: 450,
    needsNapWarning: false,
    blocks: [],
    prayerBuffers: [],
    isExcused: false,
    excuseReason: null,
    excusedAt: null,
    ...overrides,
  };
}

function habit(key: string, completed = false, category: DailyHabitItem['category'] = 'prayer'): DailyHabitItem {
  return {
    id: `id-${key}`,
    key,
    title: key,
    category,
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    isActive: true,
    sortOrder: 0,
    completed,
    countValue: 0,
    inMosque: false,
    completedAt: null,
  };
}

function task(title: string, completed = false): TopTaskItem {
  return { id: `task-${title}`, forDate: '2027-01-15', position: 0, title, completed };
}

describe('computeSimpleNextAction', () => {
  it('prioritizes an overdue unmarked prayer over tasks and study', () => {
    const action = computeSimpleNextAction({
      nowMs: cairoMs(14),
      prayerDay: prayerDay(),
      habits: [habit('prayer_fajr', true), habit('prayer_dhuhr', false)],
      topTasks: [task('مهمة أولى')],
      isRunning: false,
      isLocked: false,
    });
    expect(action.kind).toBe('prayer');
    expect(action.habitId).toBe('id-prayer_dhuhr');
  });

  it('does not nag about a prayer before its time arrives', () => {
    const action = computeSimpleNextAction({
      nowMs: cairoMs(10),
      prayerDay: prayerDay(),
      habits: [habit('prayer_dhuhr', false)],
      topTasks: [],
      isRunning: false,
      isLocked: false,
    });
    expect(action.kind).toBe('study');
  });

  it('points at the first unfinished top task when nothing else is due', () => {
    const action = computeSimpleNextAction({
      nowMs: cairoMs(10),
      prayerDay: prayerDay(),
      habits: [habit('prayer_fajr', true)],
      topTasks: [task('مخلصة'), task('ذاكر الكيمياء', true)],
      isRunning: false,
      isLocked: false,
    });
    // first task completed=false is the Arabic-titled one above? titles: first is open.
    expect(action.kind).toBe('task');
    expect(action.taskTitle).toBeTruthy();
  });

  it('switches to muhasaba in the evening window before sleep', () => {
    const action = computeSimpleNextAction({
      nowMs: cairoMs(22, 30),
      prayerDay: prayerDay(),
      habits: [],
      topTasks: [],
      isRunning: false,
      isLocked: false,
    });
    expect(action.kind).toBe('muhasaba');
  });

  it('reports locked and running states', () => {
    expect(
      computeSimpleNextAction({
        nowMs: cairoMs(20),
        prayerDay: prayerDay(),
        habits: [],
        topTasks: [],
        isRunning: false,
        isLocked: true,
      }).kind
    ).toBe('locked');

    expect(
      computeSimpleNextAction({
        nowMs: cairoMs(10),
        prayerDay: prayerDay(),
        habits: [],
        topTasks: [task('x')],
        isRunning: true,
        isLocked: false,
      }).kind
    ).toBe('running');
  });
});

describe('SimpleTodayView render', () => {
  it('renders the big start button, checklist and resist mission card', () => {
    const html = renderToStaticMarkup(
      <SimpleTodayView
        dateKey="2027-01-15"
        prayerDay={prayerDay()}
        habits={[habit('prayer_fajr', true), habit('prayer_dhuhr', false), habit('quran', false, 'worship')]}
        topTasks={[task('ذاكر الكيمياء')]}
        nowMs={cairoMs(10)}
        isRunning={false}
        isLocked={false}
        busy={false}
        onStart={vi.fn()}
        onPause={vi.fn()}
        onOpenFocus={vi.fn()}
        onOpenMuhasaba={vi.fn()}
        onToggleHabit={vi.fn()}
        onToggleTask={vi.fn()}
      />
    );
    expect(html).toContain('simple-today-view');
    expect(html).toContain('simple-primary-action-btn');
    expect(html).toContain('simple-resist-btn');
    expect(html).toContain('simple-prayer-prayer_fajr');
    expect(html).toContain('ذاكر الكيمياء');
  });
});
