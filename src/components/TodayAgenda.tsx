'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatMinutesToHHMM, getCairoSecondsOfDay } from '@/lib/time';
import {
  formatSecondsToHHMM,
  formatSecondsToHHMMSS,
  type CalendarBlockKind,
  type CalendarBlockRow,
  type CalendarRangePayload,
  type DailyHabitItem,
  type PrayerDayResult,
  type StopwatchSessionItem,
  type SubjectItem,
} from '@/lib/ui-types';

const KIND_LABELS: Record<CalendarBlockKind, string> = {
  study_plan: 'مذاكرة',
  lesson: 'درس',
  workout: 'رياضة',
  focus: 'تركيز',
  sleep: 'نوم',
  other: 'نشاط',
};

const PRAYER_DEFS = [
  { key: 'fajr', label: 'الفجر', habitKey: 'prayer_fajr' },
  { key: 'dhuhr', label: 'الظهر', habitKey: 'prayer_dhuhr' },
  { key: 'asr', label: 'العصر', habitKey: 'prayer_asr' },
  { key: 'maghrib', label: 'المغرب', habitKey: 'prayer_maghrib' },
  { key: 'isha', label: 'العشاء', habitKey: 'prayer_isha' },
] as const;

export interface TodayAgendaProps {
  todayDateKey: string;
  prayerDay: PrayerDayResult | null;
  habits: DailyHabitItem[] | null;
  calendarData: CalendarRangePayload | null;
  subjects: SubjectItem[];
  loading: boolean;
  isStopwatchLocked: boolean;
  stopwatchBusy: boolean;
  nowMs: number;
  liveXpSeconds: number;
  streakDays: number;
  bestStreakDays: number;
  activeSession: StopwatchSessionItem | null;
  onStartNow?: () => void;
  startNowBusy?: boolean;
  onOpenCreateBlock: (dateKey: string, startMin: number, endMin: number) => void;
  onOpenEditBlock: (block: CalendarBlockRow) => void;
  onQuickStartBlock: (block: CalendarBlockRow) => void;
  onPauseStopwatch: () => void;
}

function fmtDurationMinutes(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m} د`;
  if (m === 0) return `${h} س`;
  return `${h} س ${m} د`;
}

function formatCairoClockWithSeconds(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(ms));
  } catch {
    return '--:--:--';
  }
}

/**
 * Unwraps a clock minute (0..1439) into the logical day range `[startMin, endMin]`.
 * Example: for a shifted day `15:00 -> 05:15` (`900..1755`), `01:40` (`100`) becomes `1540`.
 */
function unwrapMinForWindow(rawMin: number, startMin: number, endMin: number): number {
  if (endMin > 1440 && rawMin < startMin && rawMin + 1440 <= endMin + 30) {
    return rawMin + 1440;
  }
  return rawMin;
}

type TimelineNode =
  | {
      kind: 'day-start';
      id: string;
      sortMin: number;
      timeMin: number;
      label: string;
    }
  | {
      kind: 'day-end';
      id: string;
      sortMin: number;
      timeMin: number;
      label: string;
      sublabel: string;
    }
  | {
      kind: 'prayer';
      id: string;
      sortMin: number;
      label: string;
      timeMin: number;
      completed: boolean;
      isPast: boolean;
    }
  | {
      kind: 'block';
      id: string;
      sortMin: number;
      block: CalendarBlockRow;
      subjectName: string | null;
      isCurrent: boolean;
      isPast: boolean;
      isActive: boolean;
      remainingMin: number;
      startsInMin: number;
    }
  | {
      kind: 'session';
      id: string;
      sortMin: number;
      subjectName: string;
      startMin: number;
      endMin: number;
      durationSec: number;
    }
  | {
      kind: 'now';
      id: string;
      sortMin: number;
      clockLabel: string;
      pctElapsed: number;
    };

/**
 * «تايم لاين اليوم» — خط زمني تفاعلي حيّ يعرف بداية يومك الفعلية
 * (من وقت الاستيقاظ الحقيقي أو «ابدأ يومي الآن» عند التأخير أو السهر لبعد نص الليل)
 * ويدمج الصلوات + الفترات + جلسات المذاكرة + لحظة «دلوقتي» بالثواني.
 */
export function TodayAgenda({
  todayDateKey,
  prayerDay,
  habits,
  calendarData,
  subjects,
  loading,
  isStopwatchLocked,
  stopwatchBusy,
  nowMs,
  liveXpSeconds,
  streakDays,
  bestStreakDays,
  activeSession,
  onStartNow,
  startNowBusy = false,
  onOpenCreateBlock,
  onOpenEditBlock,
  onQuickStartBlock,
  onPauseStopwatch,
}: TodayAgendaProps) {
  // Isolated 1-second local clock (paused while tab is hidden) so live seconds tick smoothly.
  const [clockTickMs, setClockTickMs] = useState<number>(nowMs);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setClockTickMs(Date.now());
      }
    }, 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setClockTickMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  const liveClockMs = Math.max(clockTickMs, nowMs);

  const dayPayload = useMemo(() => {
    const days = calendarData?.days ?? [];
    return days.find((d) => d.date === todayDateKey) ?? days[0] ?? null;
  }, [calendarData, todayDateKey]);

  const effectivePrayerDay = prayerDay ?? dayPayload?.prayerDay ?? null;
  const isShiftedDay = Boolean(effectivePrayerDay?.isShiftedDay);

  const subjectById = useMemo(() => {
    const map = new Map<string, SubjectItem>();
    for (const s of subjects) map.set(s.id, s);
    return map;
  }, [subjects]);

  const sortedBlocks = useMemo(() => {
    const list = dayPayload?.blocks ?? [];
    return [...list].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  }, [dayPayload]);

  const nowSecOfDay = getCairoSecondsOfDay(new Date(liveClockMs));
  const rawNowMin = nowSecOfDay / 60;
  const liveClockStr = formatCairoClockWithSeconds(liveClockMs);

  // Honest Fajr-to-Fajr 24h day window:
  // Every logical day starts at Fajr (0%) and ends at the next Fajr (100%).
  // Even if the user starts at Asr/Maghrib/Isha via «ابدأ من الآن», dayPct honestly
  // reflects how much of the Fajr-to-Fajr day has already elapsed.
  const { dayStartMin, dayEndMin, actualStartMin, actualStartLabel } = useMemo(() => {
    const fajr = effectivePrayerDay?.prayers?.fajr ?? 5 * 60;
    const start = Math.floor(fajr);
    const end = start + 1440;

    let actualStart: number | null = null;
    let actualLabel = '';

    if (isShiftedDay && effectivePrayerDay && Number.isFinite(effectivePrayerDay.wakeMin)) {
      actualStart = unwrapMinForWindow(effectivePrayerDay.wakeMin, start, end);
      actualLabel = 'بدأت فعليًا (ابدأ من الآن)';
    } else {
      let earliest = Infinity;
      for (const s of dayPayload?.sessions ?? []) {
        const sm = unwrapMinForWindow(s.startMin, start, end);
        if (sm < earliest) earliest = sm;
      }
      if (Number.isFinite(earliest)) {
        actualStart = earliest;
        actualLabel = 'أول جلسة فعلية اليوم';
      }
    }

    return {
      dayStartMin: start,
      dayEndMin: end,
      actualStartMin: actualStart,
      actualStartLabel: actualLabel,
    };
  }, [effectivePrayerDay, isShiftedDay, dayPayload]);

  const nowMin = unwrapMinForWindow(rawNowMin, dayStartMin, dayEndMin);
  const dayPct = Math.max(
    0,
    Math.min(100, Math.round(((nowMin - dayStartMin) / Math.max(60, dayEndMin - dayStartMin)) * 100))
  );

  const activeBlockNow = useMemo(
    () =>
      sortedBlocks.find((b) => {
        const bs = unwrapMinForWindow(b.startMin, dayStartMin, dayEndMin);
        const be = b.endMin < b.startMin ? b.endMin + 1440 : unwrapMinForWindow(b.endMin, dayStartMin, dayEndMin);
        return nowMin >= bs && nowMin < be;
      }) ?? null,
    [sortedBlocks, nowMin, dayStartMin, dayEndMin]
  );

  const nextBlock = useMemo(
    () =>
      sortedBlocks.find((b) => unwrapMinForWindow(b.startMin, dayStartMin, dayEndMin) > nowMin) ??
      null,
    [sortedBlocks, nowMin, dayStartMin, dayEndMin]
  );

  const habitsByKey = useMemo(
    () => new Map((habits ?? []).map((h) => [h.key, h])),
    [habits]
  );

  const nextPrayer = useMemo(() => {
    if (!effectivePrayerDay) return null;
    const candidates = PRAYER_DEFS.map((def) => {
      const raw = effectivePrayerDay.prayers[def.key];
      const sortMin = unwrapMinForWindow(raw, dayStartMin, dayEndMin);
      return { label: def.label, raw, sortMin };
    })
      .filter((p) => p.sortMin > nowMin)
      .sort((a, b) => a.sortMin - b.sortMin);
    if (!candidates.length) return null;
    return {
      label: candidates[0].label,
      min: candidates[0].raw,
      inMin: Math.ceil(candidates[0].sortMin - nowMin),
    };
  }, [effectivePrayerDay, nowMin, dayStartMin, dayEndMin]);

  const activeSessionElapsedSec = useMemo(() => {
    if (!activeSession) return 0;
    const startMs = Date.parse(activeSession.startedAt);
    if (!Number.isFinite(startMs)) return 0;
    return Math.max(0, Math.floor((liveClockMs - startMs) / 1000));
  }, [activeSession, liveClockMs]);

  const timelineNodes = useMemo<TimelineNode[]>(() => {
    const fajrCompleted = Boolean(habitsByKey.get('prayer_fajr')?.completed);
    const items: TimelineNode[] = [
      {
        kind: 'day-start',
        id: 'day-start-marker',
        sortMin: dayStartMin,
        timeMin: dayStartMin,
        label: fajrCompleted ? 'بداية اليوم · صلاة الفجر ✓' : 'بداية اليوم · صلاة الفجر',
      },
    ];

    if (actualStartMin !== null && actualStartMin > dayStartMin + 10) {
      items.push({
        kind: 'day-start',
        id: 'actual-start-marker',
        sortMin: actualStartMin,
        timeMin: actualStartMin,
        label: `${actualStartLabel} · بعد ${Math.round(((actualStartMin - dayStartMin) / 1440) * 100)}% من اليوم`,
      });
    }

    if (effectivePrayerDay) {
      for (const def of PRAYER_DEFS) {
        if (def.key === 'fajr') continue; // Already represented by day-start and day-end Fajr nodes.
        const rawMin = effectivePrayerDay.prayers[def.key];
        const unwrapped = unwrapMinForWindow(rawMin, dayStartMin, dayEndMin);
        items.push({
          kind: 'prayer',
          id: `pr-${def.key}`,
          sortMin: unwrapped,
          label: def.label,
          timeMin: rawMin,
          completed: Boolean(habitsByKey.get(def.habitKey)?.completed),
          isPast: nowMin >= unwrapped,
        });
      }
    }

    for (const b of sortedBlocks) {
      const bs = unwrapMinForWindow(b.startMin, dayStartMin, dayEndMin);
      const be = b.endMin < b.startMin ? b.endMin + 1440 : unwrapMinForWindow(b.endMin, dayStartMin, dayEndMin);
      const isCurrent = nowMin >= bs && nowMin < be;
      const isPast = nowMin >= be;
      const isActive = activeSession?.calendarBlockId === b.id;
      items.push({
        kind: 'block',
        id: `blk-${b.id}`,
        sortMin: bs,
        block: b,
        subjectName: b.subjectId ? subjectById.get(b.subjectId)?.name ?? null : null,
        isCurrent,
        isPast,
        isActive,
        remainingMin: Math.max(0, Math.ceil(be - nowMin)),
        startsInMin: Math.max(0, Math.ceil(bs - nowMin)),
      });
    }

    for (const s of dayPayload?.sessions ?? []) {
      const ss = unwrapMinForWindow(s.startMin, dayStartMin, dayEndMin);
      const subj = s.subjectId ? subjectById.get(s.subjectId)?.name : null;
      items.push({
        kind: 'session',
        id: `ses-${s.id}`,
        sortMin: ss,
        subjectName: subj ?? 'مذاكرة حرة',
        startMin: s.startMin,
        endMin: s.endMin,
        durationSec: Math.max(0, Math.round((s.durationMin ?? 0) * 60)),
      });
    }

    items.push({
      kind: 'day-end',
      id: 'day-end-marker',
      sortMin: dayEndMin,
      timeMin: dayEndMin,
      label: 'نهاية اليوم (فجر اليوم الجديد)',
      sublabel: 'بعد الفجر بيبدأ يوم جديد تلقائيًا',
    });

    items.push({
      kind: 'now',
      id: 'now-live-marker',
      sortMin: nowMin,
      clockLabel: liveClockStr,
      pctElapsed: dayPct,
    });

    const kindRank = (k: TimelineNode['kind']) =>
      k === 'day-start' ? 0 : k === 'prayer' ? 1 : k === 'block' ? 2 : k === 'session' ? 3 : k === 'now' ? 4 : 5;

    return items.sort((a, b) => a.sortMin - b.sortMin || kindRank(a.kind) - kindRank(b.kind));
  }, [
    effectivePrayerDay,
    actualStartMin,
    actualStartLabel,
    habitsByKey,
    sortedBlocks,
    dayPayload,
    subjectById,
    activeSession,
    nowMin,
    dayStartMin,
    dayEndMin,
    liveClockStr,
    dayPct,
  ]);

  function handleAddQuickBlock() {
    const roundedStart = Math.min(22 * 60, Math.ceil(rawNowMin / 30) * 30);
    const roundedEnd = Math.min(24 * 60, roundedStart + 60);
    onOpenCreateBlock(todayDateKey, roundedStart, roundedEnd);
  }

  return (
    <section className="mz-agenda" aria-label="تايم لاين اليوم">
      {/* Header with live clock, real day-start awareness, & visible streak */}
      <div className="mz-agenda-head">
        <div>
          <h2 className="mz-agenda-title">تايم لاين اليوم</h2>
          <p className="mz-agenda-sub">
            دلوقتي الساعة <strong dir="ltr" className="mz-tl-liveclock">{liveClockStr}</strong>
            {' • '}اليوم من الفجر <strong dir="ltr">{formatMinutesToHHMM(dayStartMin)}</strong> للفجر
            {' • '}مضى <strong>{dayPct}%</strong> من اليوم
            {actualStartMin !== null && actualStartMin > dayStartMin + 10 ? (
              <>
                {' • '}بدأت فعليًا <strong dir="ltr">{formatMinutesToHHMM(actualStartMin)}</strong>
              </>
            ) : null}
          </p>
        </div>

        <div className="mz-agenda-actions">
          <span
            className={`mz-streak-pill ${streakDays > 0 ? 'is-active' : ''}`}
            title={bestStreakDays > 0 ? `أطول سلسلة: ${bestStreakDays} يوم` : undefined}
          >
            {streakDays > 0 ? `🔥 ${streakDays} يوم` : '🔥 0 يوم'}
          </span>
          {isShiftedDay ? (
            <span className="mz-tl-study-chip" dir="ltr" title="أي مذاكرة بعد الفجر بتتحسب على اليوم الجديد تلقائيًا">
              مفتوح للفجر {formatMinutesToHHMM(dayEndMin)}
            </span>
          ) : effectivePrayerDay && rawNowMin < effectivePrayerDay.prayers.fajr ? (
            <span className="mz-tl-study-chip" title="بعد الفجر تقدر تفتح يوم مرن جديد لحد فجر اليوم اللي بعده">
              قبل الفجر
            </span>
          ) : onStartNow && !isStopwatchLocked ? (
            <button
              type="button"
              className="mz-pill-btn"
              disabled={startNowBusy}
              onClick={onStartNow}
              title="يفتح اليوم من الآن وحتى فجر اليوم الجديد — وبعد الفجر يتقفل ويتحسب أي شغل جديد على اليوم الجديد"
            >
              {startNowBusy ? 'جارٍ الفتح...' : 'ابدأ من الآن (لحد الفجر)'}
            </button>
          ) : null}
          <button
            type="button"
            className="mz-primary-pill"
            disabled={isStopwatchLocked}
            onClick={handleAddQuickBlock}
          >
            + إضافة فترة
          </button>
        </div>
      </div>

      {/* Live interactive status banner */}
      {activeSession ? (
        <div className="mz-tl-banner is-running">
          <div className="mz-tl-banner-text">
            <span className="mz-tl-pulse" aria-hidden="true" />
            <span>
              شغّال الآن: <strong>{activeSession.subjectName ?? 'مذاكرة'}</strong>
              {' · '}
              <span dir="ltr" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatSecondsToHHMMSS(activeSessionElapsedSec)}
              </span>
            </span>
          </div>
          <button
            type="button"
            className="mz-ag-cta is-running"
            disabled={isStopwatchLocked || stopwatchBusy}
            onClick={onPauseStopwatch}
          >
            ⏸ إيقاف
          </button>
        </div>
      ) : activeBlockNow ? (
        <div className="mz-tl-banner is-active">
          <div className="mz-tl-banner-text">
            <span className="mz-tl-pulse is-gold" aria-hidden="true" />
            <span>
              وقتك الآن: <strong>{activeBlockNow.title}</strong> — باقي{' '}
              <strong>
                {fmtDurationMinutes(
                  (activeBlockNow.endMin < activeBlockNow.startMin
                    ? activeBlockNow.endMin + 1440
                    : unwrapMinForWindow(activeBlockNow.endMin, dayStartMin, dayEndMin)) - nowMin
                )}
              </strong>
            </span>
          </div>
          {(activeBlockNow.kind === 'study_plan' || activeBlockNow.kind === 'lesson') && (
            <button
              type="button"
              className="mz-ag-cta"
              disabled={isStopwatchLocked || stopwatchBusy}
              onClick={() => onQuickStartBlock(activeBlockNow)}
            >
              ▶ ابدأ
            </button>
          )}
        </div>
      ) : (
        <div className="mz-tl-banner">
          <div className="mz-tl-banner-text">
            {nextBlock ? (
              <span>
                الفترة الجاية: <strong>{nextBlock.title}</strong> الساعة{' '}
                <strong dir="ltr">{formatMinutesToHHMM(nextBlock.startMin)}</strong> (بعد{' '}
                {fmtDurationMinutes(
                  unwrapMinForWindow(nextBlock.startMin, dayStartMin, dayEndMin) - nowMin
                )}
                )
              </span>
            ) : nextPrayer ? (
              <span>
                الصلاة الجاية: <strong>{nextPrayer.label}</strong> الساعة{' '}
                <strong dir="ltr">{formatMinutesToHHMM(nextPrayer.min)}</strong> (بعد{' '}
                {fmtDurationMinutes(nextPrayer.inMin)})
              </span>
            ) : effectivePrayerDay && rawNowMin < effectivePrayerDay.prayers.fajr ? (
              <span>وقت قبل الفجر — اليوم الفجري الحالي مستمر حتى أذان الفجر القادم.</span>
            ) : (
              <span>يومك قرب يخلص — وقت مناسب تدوّن يومك أو تجهز لبكرة.</span>
            )}
          </div>
          <span className="mz-tl-study-chip" dir="ltr">
            منجز {formatSecondsToHHMM(Math.max(0, Math.floor(liveXpSeconds)))}
          </span>
        </div>
      )}

      {/* Clean day progress bar driven by actual start -> sleep/next-Fajr */}
      <div className="mz-tl-progress" aria-label={`مضى ${dayPct} بالمئة من يومك`}>
        <span dir="ltr">{formatMinutesToHHMM(dayStartMin)}</span>
        <div className="mz-tl-progress-track">
          <div className="mz-tl-progress-fill" style={{ width: `${dayPct}%` }} />
        </div>
        <span dir="ltr">{formatMinutesToHHMM(dayEndMin)}</span>
      </div>

      {/* Unified vertical interactive timeline (inspired by mz-rail) */}
      {loading && timelineNodes.length <= 2 ? (
        <p className="mz-agenda-empty">جاري تحميل تايم لاين يومك...</p>
      ) : (
        <ol className="mz-tl" aria-label="الخط الزمني الكامل لليوم">
          {timelineNodes.map((node) => {
            if (node.kind === 'day-start') {
              return (
                <li key={node.id} className="mz-tl-row is-done">
                  <span className="mz-tl-dot" aria-hidden="true" />
                  <div className="mz-tl-line">
                    <span className="mz-tl-label">
                      <strong>{node.label}</strong>
                    </span>
                    <span className="mz-tl-time" dir="ltr">
                      {formatMinutesToHHMM(node.timeMin)}
                    </span>
                  </div>
                </li>
              );
            }

            if (node.kind === 'day-end') {
              return (
                <li key={node.id} className={`mz-tl-row ${nowMin < node.sortMin ? 'is-future' : 'is-done'}`}>
                  <span className="mz-tl-dot" aria-hidden="true" />
                  <div className="mz-tl-line">
                    <span className="mz-tl-label">
                      <strong>{node.label}</strong>
                      <small className="mz-tl-sub"> • {node.sublabel}</small>
                    </span>
                    <span className="mz-tl-time" dir="ltr">
                      {formatMinutesToHHMM(node.timeMin)}
                    </span>
                  </div>
                </li>
              );
            }

            if (node.kind === 'now') {
              return (
                <li key={node.id} className="mz-tl-row is-now">
                  <span className="mz-tl-dot" aria-hidden="true" />
                  <div className="mz-tl-card is-now">
                    <span className="mz-tl-now-label">دلوقتي · {node.pctElapsed}% من يومك</span>
                    <strong className="mz-tl-time is-now" dir="ltr">
                      {node.clockLabel}
                    </strong>
                  </div>
                </li>
              );
            }

            if (node.kind === 'prayer') {
              return (
                <li
                  key={node.id}
                  className={`mz-tl-row is-prayer ${node.completed ? 'is-done' : ''} ${
                    !node.isPast && !node.completed ? 'is-future' : ''
                  }`}
                >
                  <span className="mz-tl-dot" aria-hidden="true" />
                  <div className="mz-tl-line">
                    <span className="mz-tl-label">
                      صلاة {node.label}
                      {node.completed ? <span className="mz-tl-check"> ✓</span> : null}
                    </span>
                    <span className="mz-tl-time" dir="ltr">
                      {formatMinutesToHHMM(node.timeMin)}
                    </span>
                  </div>
                </li>
              );
            }

            if (node.kind === 'session') {
              return (
                <li key={node.id} className="mz-tl-row is-session is-done">
                  <span className="mz-tl-dot" aria-hidden="true" />
                  <div className="mz-tl-line">
                    <span className="mz-tl-label">
                      منجز: {node.subjectName} ✓
                      <small className="mz-tl-sub">
                        {' '}• {formatSecondsToHHMM(node.durationSec)}
                      </small>
                    </span>
                    <span className="mz-tl-time" dir="ltr">
                      {formatMinutesToHHMM(node.startMin)}–{formatMinutesToHHMM(node.endMin)}
                    </span>
                  </div>
                </li>
              );
            }

            const { block, subjectName, isCurrent, isPast, isActive, remainingMin, startsInMin } = node;
            const blockDur =
              block.endMin < block.startMin
                ? block.endMin + 1440 - block.startMin
                : block.endMin - block.startMin;
            const canStart = block.kind === 'study_plan' || block.kind === 'lesson';
            return (
              <li
                key={node.id}
                className={`mz-tl-row is-block ${isCurrent || isActive ? 'is-current' : ''} ${
                  isPast && !isActive ? 'is-past' : ''
                } ${!isPast && !isCurrent ? 'is-future' : ''}`}
              >
                <span className="mz-tl-dot" aria-hidden="true" />
                <div className="mz-tl-card">
                  <button
                    type="button"
                    className="mz-tl-card-main"
                    onClick={() => onOpenEditBlock(block)}
                  >
                    <div className="mz-tl-card-title">{block.title}</div>
                    <div className="mz-tl-card-meta">
                      <span className="mz-ag-badge mz-ag-badge--emerald">
                        {KIND_LABELS[block.kind] ?? block.kind}
                      </span>
                      {subjectName && <span>{subjectName}</span>}
                      <span>{fmtDurationMinutes(blockDur)}</span>
                      {isCurrent && !isActive && (
                        <span className="mz-ag-now">الآن · باقي {fmtDurationMinutes(remainingMin)}</span>
                      )}
                      {!isPast && !isCurrent && startsInMin <= 180 && (
                        <span>بعد {fmtDurationMinutes(startsInMin)}</span>
                      )}
                    </div>
                  </button>

                  <div className="mz-tl-card-side">
                    <span className="mz-tl-time" dir="ltr">
                      {formatMinutesToHHMM(block.startMin)}–{formatMinutesToHHMM(block.endMin)}
                    </span>
                    {canStart && (
                      <button
                        type="button"
                        className={`mz-ag-cta mz-ag-cta--sm ${isActive ? 'is-running' : ''}`}
                        disabled={isStopwatchLocked || stopwatchBusy}
                        onClick={() => (isActive ? onPauseStopwatch() : onQuickStartBlock(block))}
                      >
                        {isActive ? '⏸' : '▶ ابدأ'}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
