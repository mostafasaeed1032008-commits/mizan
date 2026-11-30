'use client';

import { useEffect, useRef } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Shield,
} from 'lucide-react';
import {
  computeBlockSyncSummaries,
  computeFiveBlockSummaries,
  mergeLiveStopwatchIntoDaySessions,
  sessionMinutesToPixelBounds,
  type BlockSyncSummary,
} from '@/lib/calendar-sync';
import { formatMinutesToHHMM, getCairoSecondsOfDay } from '@/lib/time';
import {
  formatSecondsToHHMM,
  formatSecondsToHHMMSS,
  getWeekdayNameArabic,
  type BlockCode,
  type CalendarBlockRow,
  type CalendarDayPayload,
  type CalendarRangePayload,
  type StopwatchSessionItem,
  type SubjectItem,
} from '@/lib/ui-types';

export type CalendarMode = 'day' | 'week';

export interface CalendarCanvasProps {
  mode: CalendarMode;
  selectedDateKey: string;
  todayDateKey: string;
  calendarData: CalendarRangePayload | null;
  loading: boolean;
  isStopwatchLocked: boolean;
  stopwatchBusy?: boolean;
  nowMs: number;
  activeSession: StopwatchSessionItem | null;
  onChangeMode: (mode: CalendarMode) => void;
  onNavigateDate: (deltaDays: number) => void;
  onGoToday: () => void;
  onSelectDay: (dateKey: string) => void;
  onOpenCreateBlock: (dateKey: string, startMin: number, endMin: number) => void;
  onOpenEditBlock: (block: CalendarBlockRow) => void;
  onQuickStartBlock: (block: CalendarBlockRow) => void;
  onPauseStopwatch: () => void;
}

const DAY_HOUR_HEIGHT_PX = 76;
const WEEK_HOUR_HEIGHT_PX = 64;

const BLOCK_VISUALS: Record<
  BlockCode,
  { tint: string; rail: string; badge: string; shortTag: string }
> = {
  block_1: {
    tint: 'bg-blue-500/[0.04]',
    rail: 'bg-blue-500/75',
    badge: 'tone-blue',
    shortTag: 'بلوك 1 • حرج',
  },
  block_2: {
    tint: 'bg-slate-400/[0.03]',
    rail: 'bg-slate-400/55',
    badge: 'tone-slate',
    shortTag: 'بلوك 2 • مرن',
  },
  block_3: {
    tint: 'bg-teal-500/[0.04]',
    rail: 'bg-teal-500/70',
    badge: 'tone-teal',
    shortTag: 'بلوك 3 • عالٍ',
  },
  block_4: {
    tint: 'bg-amber-500/[0.055]',
    rail: 'bg-amber-500/75',
    badge: 'tone-amber',
    shortTag: 'محمي للراحة والأسرة',
  },
  block_5: {
    tint: 'bg-indigo-500/[0.045]',
    rail: 'bg-indigo-400/65',
    badge: 'tone-indigo',
    shortTag: 'بلوك 5 • نوم',
  },
};

const PRAYER_MARKERS: ReadonlyArray<{
  key: 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
  label: string;
}> = [
  { key: 'fajr', label: '🕌 الفجر' },
  { key: 'dhuhr', label: '🕌 الظهر' },
  { key: 'asr', label: '🕌 العصر' },
  { key: 'maghrib', label: '🕌 المغرب' },
  { key: 'isha', label: '🕌 العشاء' },
];

function minToPx(min: number, gridStartMin: number, hourHeightPx: number): number {
  return ((min - gridStartMin) / 60) * hourHeightPx;
}

function DayTimelineColumnInner({
  day,
  gridStartMin,
  gridEndMin,
  hourHeightPx,
  totalHeightPx,
  hourTicks,
  subjectMap,
  compact,
  isToday,
  nowMinExact,
  activeSession,
  isStopwatchLocked,
  stopwatchBusy,
  onOpenCreateBlock,
  onOpenEditBlock,
  onQuickStartBlock,
  onPauseStopwatch,
  nowMs,
}: {
  day: CalendarDayPayload;
  gridStartMin: number;
  gridEndMin: number;
  hourHeightPx: number;
  totalHeightPx: number;
  hourTicks: number[];
  subjectMap: Map<string, SubjectItem>;
  compact: boolean;
  isToday: boolean;
  nowMinExact: number;
  nowMs: number;
  activeSession: StopwatchSessionItem | null;
  isStopwatchLocked: boolean;
  stopwatchBusy: boolean;
  onOpenCreateBlock: (dateKey: string, startMin: number, endMin: number) => void;
  onOpenEditBlock: (block: CalendarBlockRow) => void;
  onQuickStartBlock: (block: CalendarBlockRow) => void;
  onPauseStopwatch: () => void;
}) {
  const liveSessions = mergeLiveStopwatchIntoDaySessions(
    day.date,
    day.sessions,
    activeSession,
    nowMs
  );
  const blockSummaries: Map<string, BlockSyncSummary> = computeBlockSyncSummaries(
    day.blocks,
    liveSessions
  );

  const showNowLine = isToday && nowMinExact >= gridStartMin && nowMinExact <= gridEndMin;
  const nowTopPx = showNowLine ? minToPx(nowMinExact, gridStartMin, hourHeightPx) : 0;

  return (
    <div
      data-testid={`calendar-day-lane-${day.date}`}
      className={`relative border-s border-[var(--border-subtle)]/80 ${
        isToday ? 'bg-emerald-500/[0.015]' : ''
      }`}
      style={{ height: `${totalHeightPx}px` }}
    >
      {/* Interactive Hour & Half-Hour Grid Slots */}
      {hourTicks.map((hourMin) => {
        const topPx = minToPx(hourMin, gridStartMin, hourHeightPx);
        return (
          <button
            key={hourMin}
            type="button"
            onClick={() => onOpenCreateBlock(day.date, hourMin, Math.min(1440, hourMin + 60))}
            aria-label={`إضافة بلوك الساعة ${formatMinutesToHHMM(hourMin)}`}
            className="group absolute inset-x-0 text-start cursor-pointer transition-colors hover:bg-emerald-500/[0.04]"
            style={{
              top: `${topPx}px`,
              height: `${hourHeightPx}px`,
              borderBottom: '1px solid var(--cal-grid-hour)',
            }}
          >
            {/* Subtle 30-minute guideline */}
            <div
              className="pointer-events-none absolute inset-x-0"
              style={{
                top: `${hourHeightPx / 2}px`,
                borderTop: '1px dashed var(--cal-grid-half)',
              }}
            />
            {!compact && (
              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute top-1.5 end-2 text-[10px] font-semibold text-emerald-500 bg-[var(--bg-surface)]/90 px-2 py-0.5 rounded-full border border-emerald-500/30">
                + إضافة {formatMinutesToHHMM(hourMin)}
              </span>
            )}
          </button>
        );
      })}

      {/* Center Track Divider in Day View (Planned | Actual XP) */}
      {!compact && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 border-e border-dashed border-[var(--border-subtle)]/50"
          style={{ insetInlineStart: '58%' }}
        />
      )}

      {/* Layer 1: Quiet Atmospheric 5-Block Bands + Edge Rail */}
      {day.prayerDay.blocks.map((block) => {
        const clampedStart = Math.max(gridStartMin, block.startMin);
        const clampedEnd = Math.min(gridEndMin, block.endMin);
        if (clampedEnd <= clampedStart) return null;

        const topPx = minToPx(clampedStart, gridStartMin, hourHeightPx);
        const heightPx = Math.max(16, minToPx(clampedEnd, gridStartMin, hourHeightPx) - topPx);
        const visual = BLOCK_VISUALS[block.code];

        return (
          <div
            key={block.code}
            data-testid={`dynamic-block-${block.code}`}
            className={`pointer-events-none absolute inset-x-0 ${visual.tint}`}
            style={{ top: `${topPx}px`, height: `${heightPx}px` }}
          >
            {/* Subtle accent rail along start edge */}
            <div className={`absolute inset-y-1 start-0 w-[3px] rounded-full ${visual.rail}`} />
            {!compact && heightPx >= 34 && (
              <span
                className={`absolute top-1.5 end-2.5 px-2 py-0.5 rounded-full border text-[10px] font-semibold backdrop-blur-sm opacity-85 ${visual.badge}`}
              >
                {block.code === 'block_4' ? '🛡️ محمي للراحة والأسرة' : visual.shortTag}
              </span>
            )}
          </div>
        );
      })}

      {/* Layer 2: Crisp 5 Prayer Divider Lines & Subtle Buffer Cushion */}
      {PRAYER_MARKERS.map((marker) => {
        const pMin = day.prayerDay.prayers[marker.key];
        if (pMin < gridStartMin || pMin >= gridEndMin) return null;
        const topPx = minToPx(pMin, gridStartMin, hourHeightPx);
        const bufferHeightPx = Math.max(
          6,
          minToPx(Math.min(gridEndMin, pMin + 15), gridStartMin, hourHeightPx) - topPx
        );

        return (
          <div
            key={marker.key}
            className="pointer-events-none absolute inset-x-0 z-10"
            style={{ top: `${topPx}px`, height: `${bufferHeightPx}px` }}
          >
            <div className="border-t border-dashed border-emerald-500/55 w-full relative">
              <span className="absolute -top-2.5 start-3 px-2 py-0.2 rounded-full bg-[var(--bg-surface)]/95 border border-[var(--tone-emerald-border)] text-[10px] font-bold text-[var(--tone-emerald-text)] tabular-nums shadow-xs">
                {marker.label} {formatMinutesToHHMM(pMin)}
              </span>
            </div>
            <div className="h-full bg-emerald-500/[0.04]" />
          </div>
        );
      })}

      {/* Layer 3A: Planned Study Sub-blocks & Lessons (Start Lane) */}
      {day.blocks.map((item) => {
        const clampedStart = Math.max(gridStartMin, item.startMin);
        const clampedEnd = Math.min(gridEndMin, item.endMin);
        if (clampedEnd <= clampedStart) return null;
        const topPx = minToPx(clampedStart, gridStartMin, hourHeightPx);
        const heightPx = Math.max(30, minToPx(clampedEnd, gridStartMin, hourHeightPx) - topPx);
        const subject = item.subjectId ? subjectMap.get(item.subjectId) : null;
        const isLesson = item.kind === 'lesson';
        const sync = item.kind === 'study_plan' ? blockSummaries.get(item.id) : undefined;
        const accentColor = subject?.color || '#3b82f6';
        const isSyncedNow = Boolean(sync?.isLiveSynced);

        return (
          <div
            key={`${day.date}-${item.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenEditBlock(item);
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenEditBlock(item);
              }
            }}
            data-testid={`calendar-block-${item.id}`}
            className={`group absolute z-20 rounded-2xl border px-2.5 py-2 text-xs cursor-pointer transition-all duration-150 overflow-hidden backdrop-blur-md ${
              isLesson
                ? 'tone-purple shadow-xs hover:brightness-105'
                : isSyncedNow
                  ? 'ring-2 ring-emerald-400/80 shadow-[0_6px_24px_rgba(16,185,129,0.18)] text-[var(--text-primary)]'
                  : 'shadow-xs hover:shadow-md text-[var(--text-primary)]'
            }`}
            style={{
              top: `${topPx}px`,
              height: `${heightPx}px`,
              insetInlineStart: compact ? '6px' : '10px',
              width: compact ? '52%' : 'calc(58% - 18px)',
              backgroundColor: isLesson ? undefined : 'var(--cal-card-glass)',
              borderColor: isLesson
                ? undefined
                : isSyncedNow
                  ? 'rgba(16, 185, 129, 0.7)'
                  : `${accentColor}55`,
              borderInlineStartWidth: '4px',
              borderInlineStartColor: isLesson ? undefined : accentColor,
            }}
          >
            {/* Synchronized Studied Fill Backdrop for Study Plan Blocks */}
            {!isLesson && sync && sync.progressPct > 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 start-0 transition-all duration-500"
                style={{
                  width: `${sync.progressPct}%`,
                  background: `linear-gradient(90deg, ${accentColor}14, ${accentColor}28)`,
                }}
              />
            )}

            <div className="relative z-10 flex items-start justify-between gap-2 h-full">
              <div className="min-w-0 flex-1 flex flex-col justify-between h-full">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-bold truncate text-[12px] leading-tight">
                      {item.title}
                    </span>
                    {isSyncedNow && !compact && (
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.2 text-[9px] font-bold text-[var(--tone-emerald-strong)]">
                        <Radio className="h-2.5 w-2.5 animate-pulse" />
                        متزامن
                      </span>
                    )}
                  </div>

                  <div className="text-[10px] opacity-85 tabular-nums flex items-center gap-1.5 flex-wrap">
                    <span>
                      {formatMinutesToHHMM(item.startMin)}–{formatMinutesToHHMM(item.endMin)}
                    </span>
                    {subject && (
                      <span
                        className="px-1.5 py-0.2 rounded-md text-[9px] font-bold"
                        style={{ backgroundColor: `${accentColor}22`, color: accentColor }}
                      >
                        {subject.name}
                      </span>
                    )}
                    {item.recurrenceDays && item.recurrenceDays.length > 0 && (
                      <Repeat className="h-3 w-3 inline text-[var(--tone-purple-strong)]" />
                    )}
                  </div>
                </div>

                {/* Live Block Sync Meter inside Study Plan Card */}
                {!isLesson && sync && heightPx >= 54 && (
                  <div className="pt-1 space-y-1">
                    <div className="flex items-center justify-between text-[10px] tabular-nums">
                      <span className="font-semibold text-[var(--text-secondary)] flex items-center gap-1">
                        {sync.isCompleted && (
                          <CheckCircle2 className="h-3 w-3 text-[var(--tone-emerald-strong)]" />
                        )}
                        {formatSecondsToHHMM(sync.studiedSeconds)} /{' '}
                        {formatSecondsToHHMM(sync.plannedSeconds)}
                      </span>
                      <span
                        className={`font-extrabold ${
                          sync.isCompleted
                            ? 'text-[var(--tone-emerald-strong)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {sync.progressPct}%
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-black/15 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${sync.progressPct}%`,
                          backgroundColor: sync.isCompleted ? '#10b981' : accentColor,
                        }}
                      />
                    </div>
                  </div>
                )}

                {isLesson && (
                  <div className="mt-0.5 inline-flex items-center gap-1 self-start rounded-full border tone-purple px-2 py-0.2 text-[9px] font-bold">
                    <Shield className="h-2.5 w-2.5" />
                    <span>توقف المراقبة</span>
                  </div>
                )}
              </div>

              {item.kind === 'study_plan' && isToday && !compact && !isStopwatchLocked && (
                <button
                  type="button"
                  disabled={stopwatchBusy}
                  title={isSyncedNow ? 'إيقاف العداد مؤقتاً' : 'ابدأ العداد متزامناً مع هذا البلوك'}
                  data-testid={`calendar-block-play-${item.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isSyncedNow) {
                      onPauseStopwatch();
                    } else {
                      onQuickStartBlock(item);
                    }
                  }}
                  className={`shrink-0 h-7 w-7 rounded-xl text-white flex items-center justify-center transition cursor-pointer shadow-xs disabled:opacity-45 ${
                    isSyncedNow
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  {isSyncedNow ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {/* Layer 3B: Actual Studied Sessions — Exact 1:1 Proportional Timeline Track */}
      {liveSessions.map((session) => {
        const bounds = sessionMinutesToPixelBounds(
          session.startMinExact,
          session.endMinExact,
          gridStartMin,
          gridEndMin,
          hourHeightPx
        );
        if (!bounds) return null;

        const barHeightPx = Math.max(4, bounds.exactHeightPx);
        const isShortBar = barHeightPx < 36;
        const subject = session.subjectId ? subjectMap.get(session.subjectId) : null;
        const accentColor = subject?.color || '#10b981';

        return (
          <div
            key={session.id}
            data-testid={`actual-session-${session.id}`}
            title={`${subject?.name ?? 'مذاكرة فردية'} — ${formatSecondsToHHMMSS(
              session.durationSeconds
            )}`}
            className={`absolute z-20 rounded-xl border transition-[height] duration-500 ${
              session.isActive
                ? 'ring-2 ring-emerald-400/90 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                : 'shadow-xs'
            }`}
            style={{
              top: `${bounds.topPx}px`,
              height: `${barHeightPx}px`,
              insetInlineEnd: compact ? '5px' : '10px',
              width: compact ? '41%' : 'calc(42% - 18px)',
              backgroundColor: session.isActive ? 'rgba(16, 185, 129, 0.24)' : `${accentColor}22`,
              borderColor: session.isActive ? 'rgba(52, 211, 153, 0.8)' : `${accentColor}88`,
            }}
          >
            {isShortBar ? (
              /* Precision mini pill anchored on top without inflating the true duration bar height */
              <div className="pointer-events-none absolute -top-2.5 start-1.5 z-30 inline-flex items-center gap-1 rounded-full border border-emerald-500/60 bg-[var(--bg-surface)]/95 px-2 py-0.5 text-[10px] font-bold shadow-sm whitespace-nowrap tabular-nums">
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    session.isActive ? 'bg-emerald-400 animate-ping' : 'bg-emerald-500'
                  }`}
                />
                <span className="truncate max-w-[90px]">{subject?.name ?? 'مذاكرة'}</span>
                <span className="text-[var(--tone-emerald-strong)]">
                  {session.isActive
                    ? formatSecondsToHHMMSS(session.durationSeconds)
                    : `${Math.max(1, session.durationMin)} د`}
                </span>
              </div>
            ) : (
              <div className="px-2.5 py-1.5 h-full flex flex-col justify-between overflow-hidden text-[11px]">
                <div className="font-bold truncate flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      session.isActive ? 'bg-emerald-400 animate-pulse' : ''
                    }`}
                    style={!session.isActive ? { backgroundColor: accentColor } : undefined}
                  />
                  <span className="truncate">{subject?.name ?? 'مذاكرة فردية'}</span>
                </div>
                <div className="text-[10px] tabular-nums opacity-95 flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold text-[var(--tone-emerald-strong)]">
                    {session.isActive
                      ? formatSecondsToHHMMSS(session.durationSeconds)
                      : `${session.durationMin} د`}
                  </span>
                  {session.source === 'manual' && (
                    <span className="px-1.5 py-0.2 rounded-md border tone-amber text-[9px] font-semibold">
                      يدوي
                    </span>
                  )}
                  {session.isActive && (
                    <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white text-[9px] font-bold">
                      جاري الآن
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* Layer 4: Live "الآن" Current Time Indicator */}
      {showNowLine && (
        <div
          data-testid="calendar-now-line"
          className="pointer-events-none absolute inset-x-0 z-30 flex items-center"
          style={{ top: `${nowTopPx}px` }}
        >
          <span
            className="h-2.5 w-2.5 -ms-1.5 rounded-full shrink-0"
            style={{
              backgroundColor: 'var(--cal-now-color)',
              boxShadow: '0 0 10px var(--cal-now-glow)',
            }}
          />
          <div
            className="flex-1 h-[2px]"
            style={{
              backgroundColor: 'var(--cal-now-color)',
              boxShadow: '0 0 8px var(--cal-now-glow)',
            }}
          />
        </div>
      )}
    </div>
  );
}

export function CalendarCanvas({
  mode,
  selectedDateKey,
  todayDateKey,
  calendarData,
  loading,
  isStopwatchLocked,
  stopwatchBusy = false,
  nowMs,
  activeSession,
  onChangeMode,
  onNavigateDate,
  onGoToday,
  onSelectDay,
  onOpenCreateBlock,
  onOpenEditBlock,
  onQuickStartBlock,
  onPauseStopwatch,
}: CalendarCanvasProps) {
  const days = calendarData?.days ?? [];
  const subjects = calendarData?.subjects ?? [];
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));

  const visibleDays: CalendarDayPayload[] =
    mode === 'day'
      ? days.filter((d) => d.date === selectedDateKey).slice(0, 1)
      : days;

  let minWakeHourMin = 240; // 04:00 default
  for (const d of visibleDays) {
    const wakeHourStart = Math.floor(d.prayerDay.wakeMin / 60) * 60;
    if (wakeHourStart < minWakeHourMin) {
      minWakeHourMin = Math.max(0, wakeHourStart);
    }
  }
  const gridStartMin = minWakeHourMin;
  const gridEndMin = 1440;
  const hourHeightPx = mode === 'week' ? WEEK_HOUR_HEIGHT_PX : DAY_HOUR_HEIGHT_PX;

  const hours: number[] = [];
  for (let m = gridStartMin; m < gridEndMin; m += 60) {
    hours.push(m);
  }

  const nowSecondOfDay = getCairoSecondsOfDay(new Date(nowMs));
  const nowMinExact = nowSecondOfDay / 60;
  const nowTimeLabel = formatMinutesToHHMM(Math.floor(nowMinExact));

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const didInitialAutoScrollRef = useRef(false);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || didInitialAutoScrollRef.current || visibleDays.length === 0) {
      return;
    }
    const targetMin = Math.max(gridStartMin, Math.floor(nowMinExact) - 90);
    el.scrollTop = Math.max(0, minToPx(targetMin, gridStartMin, hourHeightPx));
    didInitialAutoScrollRef.current = true;
  }, [visibleDays.length, gridStartMin, hourHeightPx, nowMinExact]);

  const selectedDayObj =
    visibleDays.find((d) => d.date === selectedDateKey) ?? visibleDays[0] ?? null;

  const fiveBlockHeaderSummaries = selectedDayObj
    ? computeFiveBlockSummaries(
        selectedDayObj.prayerDay.blocks,
        mergeLiveStopwatchIntoDaySessions(
          selectedDayObj.date,
          selectedDayObj.sessions,
          activeSession,
          nowMs
        ),
        nowMinExact,
        selectedDayObj.date === todayDateKey
      )
    : [];

  return (
    <section
      aria-label="التقويم التفاعلي"
      className="relative z-0 isolate rounded-3xl mizan-card overflow-hidden flex flex-col"
    >
      {/* Sleek Calendar Header */}
      <div className="p-3.5 sm:p-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="عرض التقويم"
            className="inline-flex rounded-xl bg-[var(--bg-surface-elevated)] p-1 border border-[var(--border-subtle)]"
          >
            <button
              type="button"
              onClick={() => onChangeMode('day')}
              className={`px-3.5 py-1 rounded-lg text-xs sm:text-sm font-bold transition cursor-pointer ${
                mode === 'day'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              يوم
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('week')}
              className={`px-3.5 py-1 rounded-lg text-xs sm:text-sm font-bold transition cursor-pointer ${
                mode === 'week'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              أسبوع
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onNavigateDate(mode === 'week' ? -7 : -1)}
              aria-label="الفترة السابقة"
              className="p-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] cursor-pointer transition"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                onGoToday();
                const el = scrollContainerRef.current;
                if (el) {
                  const targetMin = Math.max(gridStartMin, Math.floor(nowMinExact) - 90);
                  el.scrollTo({
                    top: Math.max(0, minToPx(targetMin, gridStartMin, hourHeightPx)),
                    behavior: 'smooth',
                  });
                }
              }}
              className="px-3 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-bold cursor-pointer transition"
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => onNavigateDate(mode === 'week' ? 7 : 1)}
              aria-label="الفترة التالية"
              className="p-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] cursor-pointer transition"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>

          <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] tabular-nums">
            {mode === 'day'
              ? `${getWeekdayNameArabic(selectedDateKey)} • ${selectedDateKey}`
              : calendarData
                ? `${calendarData.startDate} → ${calendarData.endDate}`
                : selectedDateKey}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onOpenCreateBlock(selectedDateKey, 9 * 60, 10 * 60)}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
        >
          <Plus className="h-4 w-4" />
          <span>+ إضافة بلوك / درس</span>
        </button>
      </div>

      {/* 5-Block Live Summary Pills (Day View) */}
      {mode === 'day' && fiveBlockHeaderSummaries.length > 0 && (
        <div
          aria-label="خريطة البلوكات اليومية"
          className="px-3.5 sm:px-4 py-2.5 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface-elevated)]/65 flex items-center gap-2 overflow-x-auto mizan-scroll"
        >
          {fiveBlockHeaderSummaries.map((item) => {
            const visual = BLOCK_VISUALS[item.block.code];
            return (
              <div
                key={item.block.code}
                className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-[11px] flex items-center gap-2 transition ${
                  item.isCurrent
                    ? `${visual.badge} ring-1 ring-emerald-400/70 font-bold`
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 text-[var(--text-secondary)]'
                }`}
              >
                <span className="font-bold">
                  {item.block.code === 'block_4' ? '🛡️ راحة' : visual.shortTag.split('•')[0].trim()}
                </span>
                <span className="tabular-nums text-[10px] opacity-80">
                  {formatMinutesToHHMM(item.block.startMin)}–{formatMinutesToHHMM(item.block.endMin)}
                </span>
                {item.studiedSeconds > 0 && (
                  <span className="px-1.5 py-0.2 rounded-md bg-emerald-500/20 text-[var(--tone-emerald-strong)] font-extrabold tabular-nums">
                    {formatSecondsToHHMM(item.studiedSeconds)}
                  </span>
                )}
              </div>
            );
          })}
          {isStopwatchLocked && (
            <span className="shrink-0 inline-flex items-center gap-1 text-[var(--tone-amber-strong)] text-xs font-semibold ms-auto">
              <Lock className="h-3.5 w-3.5" />
              مقفول بعد التقرير
            </span>
          )}
        </div>
      )}

      {/* Compact Legend Strip (Week View) */}
      {mode === 'week' && (
        <div className="px-4 py-2 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-surface-elevated)]/60 flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
            البلوك 1 (حرج)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
            البلوك 4 (محمي للراحة)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-purple-500" />
            درس
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            مذاكرة فعلية 1:1
          </span>
          {isStopwatchLocked && (
            <span className="inline-flex items-center gap-1 text-[var(--tone-amber-strong)] font-semibold ms-auto">
              <Lock className="h-3 w-3" />
              اليوم مقفول للتعديلات
            </span>
          )}
        </div>
      )}

      {/* Scrollable Hour Grid */}
      {loading && visibleDays.length === 0 ? (
        <div className="p-12 text-center text-sm text-[var(--text-muted)]">
          جارٍ تحميل التقويم ومواقيت المحمودية...
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="overflow-auto max-h-[72vh] mizan-scroll"
          style={{ backgroundColor: 'var(--cal-surface)' }}
        >
          <div className={mode === 'week' ? 'min-w-[840px]' : 'w-full'}>
            {/* Sticky Day Columns Header */}
            <div
              className="grid sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md"
              style={{
                gridTemplateColumns: `68px repeat(${Math.max(1, visibleDays.length)}, minmax(0, 1fr))`,
              }}
            >
              <div className="p-2.5 text-[11px] font-semibold text-[var(--text-muted)] text-center flex items-center justify-center">
                الوقت
              </div>
              {visibleDays.map((day) => {
                const liveList = mergeLiveStopwatchIntoDaySessions(
                  day.date,
                  day.sessions,
                  activeSession,
                  nowMs
                );
                const dayXpSeconds = liveList.reduce((acc, s) => acc + s.durationSeconds, 0);
                const isToday = day.date === todayDateKey;
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => {
                      onSelectDay(day.date);
                      if (mode === 'week') onChangeMode('day');
                    }}
                    className={`px-3 py-2 border-s border-[var(--border-subtle)] text-center transition cursor-pointer hover:bg-[var(--bg-surface-hover)] ${
                      isToday ? 'bg-emerald-500/[0.06]' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-extrabold flex items-center gap-1.5">
                        <span>{getWeekdayNameArabic(day.date)}</span>
                        <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                          {day.date}
                        </span>
                        {isToday && (
                          <span className="px-2 py-0.2 rounded-full border tone-emerald text-[10px] font-bold">
                            اليوم
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-extrabold text-[var(--tone-emerald-strong)] tabular-nums">
                        XP {formatSecondsToHHMM(dayXpSeconds)}
                      </span>
                    </div>

                    {mode === 'day' && (
                      <div className="mt-1 grid grid-cols-[58%_42%] text-[10px] font-semibold text-[var(--text-muted)] text-start pt-1 border-t border-[var(--border-subtle)]/50">
                        <span>المخطط والدروس</span>
                        <span>التنفيذ الفعلي (متزامن 1:1)</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Grid Body */}
            <div
              className="grid"
              style={{
                gridTemplateColumns: `68px repeat(${Math.max(1, visibleDays.length)}, minmax(0, 1fr))`,
              }}
            >
              {/* Time Gutter with Live Now Pill */}
              <div
                className="relative select-none"
                style={{ backgroundColor: 'var(--cal-gutter)' }}
              >
                {hours.map((m) => (
                  <div
                    key={m}
                    className="px-2 pt-1.5 text-[11px] font-semibold text-[var(--text-muted)] tabular-nums text-center"
                    style={{
                      height: `${hourHeightPx}px`,
                      borderBottom: '1px solid var(--cal-grid-hour)',
                    }}
                  >
                    {formatMinutesToHHMM(m)}
                  </div>
                ))}
                {visibleDays.some((d) => d.date === todayDateKey) &&
                  nowMinExact >= gridStartMin &&
                  nowMinExact <= gridEndMin && (
                    <div
                      className="pointer-events-none absolute inset-x-1 -translate-y-1/2 z-30 flex justify-center"
                      style={{ top: `${minToPx(nowMinExact, gridStartMin, hourHeightPx)}px` }}
                    >
                      <span
                        className="px-1.5 py-0.2 rounded-full text-[10px] font-extrabold text-white tabular-nums shadow-sm"
                        style={{ backgroundColor: 'var(--cal-now-color)' }}
                      >
                        {nowTimeLabel}
                      </span>
                    </div>
                  )}
              </div>

              {/* Day Lanes */}
              {visibleDays.map((day) => (
                <DayTimelineColumnInner
                  key={day.date}
                  day={day}
                  gridStartMin={gridStartMin}
                  gridEndMin={gridEndMin}
                  hourHeightPx={hourHeightPx}
                  totalHeightPx={((gridEndMin - gridStartMin) / 60) * hourHeightPx}
                  hourTicks={hours}
                  subjectMap={subjectMap}
                  compact={mode === 'week'}
                  isToday={day.date === todayDateKey}
                  nowMinExact={nowMinExact}
                  nowMs={nowMs}
                  activeSession={activeSession}
                  isStopwatchLocked={isStopwatchLocked}
                  stopwatchBusy={stopwatchBusy}
                  onOpenCreateBlock={onOpenCreateBlock}
                  onOpenEditBlock={onOpenEditBlock}
                  onQuickStartBlock={onQuickStartBlock}
                  onPauseStopwatch={onPauseStopwatch}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
