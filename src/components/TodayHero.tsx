'use client';

import { getCairoSecondsOfDay, formatMinutesToHHMM } from '@/lib/time';
import {
  getSelectableStopwatchSubjects,
  getWeekdayNameArabic,
  type DailyHabitItem,
  type PrayerDayResult,
  type ReportSubjectBreakdownItem,
  type StopwatchSessionItem,
  type SubjectItem,
} from '@/lib/ui-types';
import { formatVesselHoursMinutes, ScoreRing } from './ScoreRing';

const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

const PRAYER_DEFS = [
  { key: 'fajr', label: 'الفجر', habitKey: 'prayer_fajr' },
  { key: 'dhuhr', label: 'الظهر', habitKey: 'prayer_dhuhr' },
  { key: 'asr', label: 'العصر', habitKey: 'prayer_asr' },
  { key: 'maghrib', label: 'المغرب', habitKey: 'prayer_maghrib' },
  { key: 'isha', label: 'العشاء', habitKey: 'prayer_isha' },
] as const;

function formatArabicDayLabel(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateKey;
  const [, month, day] = parts;
  if (month < 1 || month > 12) return dateKey;
  return `${getWeekdayNameArabic(dateKey)} ${day} ${ARABIC_MONTHS[month - 1]}`;
}

function formatCairoClock(nowMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(nowMs));
  } catch {
    return '--:--';
  }
}

export interface TodayHeroProps {
  dateKey: string;
  prayerDay: PrayerDayResult | null;
  habits: DailyHabitItem[] | null;
  nowMs: number;
  liveXpSeconds: number;
  dailyXpTargetMin: number;
  streakDays?: number;
  bestStreakDays?: number;
  isRunning: boolean;
  isLocked: boolean;
  busy: boolean;
  subjects: SubjectItem[];
  selectedSubjectId: string;
  activeSession: StopwatchSessionItem | null;
  subjectBreakdown: ReportSubjectBreakdownItem[];
  onSelectSubject: (subjectId: string) => void;
  onStart: () => void;
  onPause: () => void;
}

/**
 * «اليوم» — القلب البصري الجديد لميزان:
 * عمود المادة والهدف (يمين)، القوس الكبير (وسط)، وخط زمن الصلوات والمذاكرة (يسار).
 */
export function TodayHero({
  dateKey,
  prayerDay,
  habits,
  nowMs,
  liveXpSeconds,
  dailyXpTargetMin,
  streakDays = 0,
  bestStreakDays = 0,
  isRunning,
  isLocked,
  busy,
  subjects,
  selectedSubjectId,
  activeSession,
  subjectBreakdown,
  onSelectSubject,
  onStart,
  onPause,
}: TodayHeroProps) {
  const selectableSubjects = getSelectableStopwatchSubjects(subjects, activeSession);
  const activeSubjectName =
    activeSession?.subjectName ??
    (activeSession?.subjectId
      ? selectableSubjects.find((s) => s.id === activeSession.subjectId)?.name
      : undefined) ??
    null;
  const selectedSubjectName =
    activeSubjectName ??
    selectableSubjects.find((s) => s.id === selectedSubjectId)?.name ??
    null;

  const nowMinExact = getCairoSecondsOfDay(new Date(nowMs)) / 60;
  const clockLabel = formatCairoClock(nowMs);

  const habitsByKey = new Map((habits ?? []).map((h) => [h.key, h]));

  const prayerRows = prayerDay
    ? PRAYER_DEFS.map((def) => ({
        ...def,
        min: prayerDay.prayers[def.key],
        completed: Boolean(habitsByKey.get(def.habitKey)?.completed),
      }))
    : [];

  const fajrMin = prayerRows.length ? prayerRows[0].min : null;
  const nowSortMin =
    fajrMin !== null && nowMinExact < fajrMin ? nowMinExact + 1440 : nowMinExact;

  const nextPrayer = prayerRows.length
    ? prayerRows.find((p) => p.min > nowSortMin) ?? null
    : null;
  const isAfterIsha = prayerRows.length > 0 && nextPrayer === null;

  let lastPassedKey: string | null = null;
  for (const row of prayerRows) {
    if (row.min <= nowSortMin) {
      lastPassedKey = row.key;
    }
  }

  type HeroRailEntry =
    | {
        kind: 'prayer';
        id: string;
        sortMin: number;
        label: string;
        min: number;
        completed: boolean;
        isFuture: boolean;
        isNext: boolean;
        isCompact: boolean;
      }
    | {
        kind: 'now';
        id: string;
        sortMin: number;
      };

  const railEntries: HeroRailEntry[] = prayerRows.map((row) => {
    const isFuture = row.min > nowSortMin && !row.completed;
    const isNext = nextPrayer?.key === row.key;
    return {
      kind: 'prayer',
      id: `pr-${row.key}`,
      sortMin: row.min,
      label: row.label,
      min: row.min,
      completed: row.completed,
      isFuture,
      isNext,
      isCompact: isNext || row.key === lastPassedKey,
    };
  });

  railEntries.push({
    kind: 'now',
    id: 'now',
    sortMin: nowSortMin,
  });

  if (isAfterIsha && prayerRows[0]) {
    railEntries.push({
      kind: 'prayer',
      id: 'pr-next-fajr',
      sortMin: prayerRows[0].min + 1440,
      label: prayerRows[0].label,
      min: prayerRows[0].min,
      completed: false,
      isFuture: true,
      isNext: true,
      isCompact: true,
    });
  }

  railEntries.sort(
    (a, b) => a.sortMin - b.sortMin || (a.kind === 'prayer' ? -1 : 1) - (b.kind === 'prayer' ? -1 : 1)
  );

  const targetSeconds = Math.max(60, dailyXpTargetMin * 60);
  const remainingSeconds = Math.max(0, targetSeconds - Math.floor(liveXpSeconds));
  const targetReached = remainingSeconds <= 0;
  const remainingLabel = targetReached
    ? 'هدف النهارده خلص ✓'
    : `باقي ${formatVesselHoursMinutes(remainingSeconds)} على هدف النهارده`;

  const topSubject = subjectBreakdown.find((s) => s.seconds > 0) ?? null;
  const studySubjectName = topSubject?.name ?? selectedSubjectName ?? 'مذاكرة';
  const studyMinutes = Math.floor(
    (topSubject?.seconds ?? Math.max(0, liveXpSeconds)) / 60
  );

  const ctaAria = isRunning
    ? 'وقف المذاكرة مؤقتًا'
    : selectedSubjectName
      ? `ابدأ مذاكرة ${selectedSubjectName}`
      : 'ابدأ المذاكرة';
  const ctaDesktopLabel = isRunning ? 'وقف مؤقتًا' : 'ابدأ المذاكرة';
  const ctaMobileLabel = isRunning
    ? 'وقف مؤقتًا'
    : selectedSubjectName
      ? `ابدأ مذاكرة ${selectedSubjectName}`
      : 'ابدأ المذاكرة';

  return (
    <section className="mz-today" aria-label="اليوم">
      <div className="mz-today-grid">
        {/* Right column — date, streak, subject, goal and the single green action */}
        <div className="mz-today-intro">
          <div className="mz-today-topline">
            <p className="mz-today-date">{formatArabicDayLabel(dateKey)}</p>
            <span
              className={`mz-streak-pill ${streakDays > 0 ? 'is-active' : ''}`}
              title={bestStreakDays > 0 ? `أطول سلسلة: ${bestStreakDays} يوم` : 'ابدأ سلسلتك بأول دقيقة اليوم'}
            >
              {streakDays > 0 ? `🔥 ${streakDays} يوم ورا بعض` : 'ابدأ سلسلتك النهارده'}
            </span>
          </div>
          <h1 className="mz-today-subject">{selectedSubjectName ?? 'مذاكرتك'}</h1>
          <p className="mz-today-goal">{remainingLabel}</p>

          <button
            type="button"
            data-testid="today-hero-cta"
            disabled={isLocked || busy}
            onClick={isRunning ? onPause : onStart}
            aria-label={ctaAria}
            className="mz-cta mz-cta--hero"
          >
            <span className="mz-cta-desktop">{ctaDesktopLabel}</span>
            <span className="mz-cta-mobile">{ctaMobileLabel}</span>
          </button>

          <div className="mz-today-meta">
            <label className="mz-meta-field" htmlFor="today-hero-subject-select">
              <span>المادة</span>
              <select
                id="today-hero-subject-select"
                className="mz-subject-select"
                value={selectedSubjectId}
                disabled={isLocked || busy}
                onChange={(event) => onSelectSubject(event.target.value)}
              >
                <option value="">غير محددة</option>
                {selectableSubjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.isArchived ? `${subject.name} (مؤرشفة)` : subject.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Center — the arch vessel */}
        <div className="mz-today-vessel-wrap">
          <ScoreRing
            realSeconds={liveXpSeconds}
            running={isRunning}
            targetMinutes={dailyXpTargetMin}
            testId="today-vessel-display"
            className="mz-vessel--hero"
          />
        </div>

        {/* Left column — chronological Fajr-to-Fajr prayer timeline */}
        <div className="mz-today-rail">
          <ol className="mz-rail" data-testid="prayer-pills-strip">
            {railEntries.map((entry) => {
              if (entry.kind === 'now') {
                return (
                  <li key={entry.id} className="mz-rail-row is-now is-compact">
                    <span className="mz-rail-dot" aria-hidden="true" />
                    <span className="mz-rail-label">دلوقتي</span>
                    <span className="mz-rail-time" dir="ltr">
                      {clockLabel}
                    </span>
                  </li>
                );
              }
              return (
                <li
                  key={entry.id}
                  className={`mz-rail-row ${entry.isFuture ? 'is-future' : ''} ${
                    entry.isNext ? 'is-next' : ''
                  } ${entry.isCompact ? 'is-compact' : ''}`}
                >
                  <span className="mz-rail-dot" aria-hidden="true" />
                  <span className="mz-rail-label">{entry.label}</span>
                  <span className="mz-rail-time">
                    <span dir="ltr">{formatMinutesToHHMM(entry.min)}</span>
                    {entry.completed ? (
                      <span className="mz-rail-check" aria-label="تمت">
                        ✓
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}

            {studyMinutes > 0 ? (
              <li className="mz-rail-row is-study is-compact">
                <span className="mz-rail-dot" aria-hidden="true" />
                <span className="mz-rail-label">{studySubjectName}</span>
                <span className="mz-rail-time">
                  <bdi>{studyMinutes} دقيقة</bdi>
                </span>
              </li>
            ) : null}
          </ol>
        </div>
      </div>
    </section>
  );
}
