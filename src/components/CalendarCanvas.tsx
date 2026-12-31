'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Shield,
  X,
} from 'lucide-react';
import {
  computeBlockSyncSummaries,
  computeFiveBlockSummaries,
  computeIntervalOverlapLayout,
  mergeLiveStopwatchIntoDaySessions,
  sessionMinutesToPixelBounds,
  type BlockSyncSummary,
  type LiveCalendarSession,
} from '@/lib/calendar-sync';
import { formatMinutesToHHMM, getCairoSecondsOfDay } from '@/lib/time';
import {
  formatArabicGregorianDate,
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

export type CalendarMode = 'day' | 'week' | 'month';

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
  onNavigateMonth: (deltaMonths: number) => void;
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

function dayNumber(dateKey: string): number {
  return Number(dateKey.slice(8, 10));
}

function formatMonthYear(dateKey: string): string {
  const [y, m] = dateKey.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      month: 'long',
      year: 'numeric',
    }).format(new Date(Date.UTC(y, m - 1, 15, 12)));
  } catch {
    return dateKey.slice(0, 7);
  }
}

function formatMonthName(dateKey: string): string {
  const [y, m] = dateKey.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      month: 'long',
    }).format(new Date(Date.UTC(y, m - 1, 15, 12)));
  } catch {
    return dateKey.slice(5, 7);
  }
}

function formatWeekTitle(startDate: string, endDate: string): string {
  const startMonth = formatMonthName(startDate);
  const endMonth = formatMonthName(endDate);
  const startYear = startDate.slice(0, 4);
  const endYear = endDate.slice(0, 4);

  if (startDate.slice(0, 7) === endDate.slice(0, 7)) {
    return `${dayNumber(startDate)} – ${dayNumber(endDate)} ${endMonth} ${endYear}`;
  }
  if (startYear === endYear) {
    return `${dayNumber(startDate)} ${startMonth} – ${dayNumber(endDate)} ${endMonth} ${endYear}`;
  }
  return `${dayNumber(startDate)} ${startMonth} ${startYear} – ${dayNumber(endDate)} ${endMonth} ${endYear}`;
}

function getCalendarTitle(
  mode: CalendarMode,
  selectedDateKey: string,
  payload: CalendarRangePayload | null
): string {
  if (mode === 'month') return formatMonthYear(selectedDateKey);
  if (mode === 'week') {
    const start = payload?.startDate ?? selectedDateKey;
    const end = payload?.endDate ?? selectedDateKey;
    return formatWeekTitle(start, end);
  }
  return formatArabicGregorianDate(selectedDateKey);
}

const StaticHourGrid = memo(function StaticHourGrid({
  dateKey,
  hourTicks,
  gridStartMin,
  hourHeightPx,
  compact,
  onOpenCreateBlock,
}: {
  dateKey: string;
  hourTicks: ReadonlyArray<number>;
  gridStartMin: number;
  hourHeightPx: number;
  compact: boolean;
  onOpenCreateBlock: (dateKey: string, startMin: number, endMin: number) => void;
}) {
  return (
    <>
      {hourTicks.map((hourMin) => {
        const topPx = minToPx(hourMin, gridStartMin, hourHeightPx);
        const halfPx = hourHeightPx / 2;
        return (
          <div
            key={hourMin}
            className="absolute inset-x-0"
            style={{
              top: `${topPx}px`,
              height: `${hourHeightPx}px`,
              borderBottom: '1px solid var(--cal-grid-hour)',
            }}
          >
            {/* Top half-hour click target (:00) */}
            <button
              type="button"
              onClick={() => onOpenCreateBlock(dateKey, hourMin, Math.min(1440, hourMin + 60))}
              aria-label={`إضافة بلوك الساعة ${formatMinutesToHHMM(hourMin)}`}
              className="group absolute inset-x-0 top-0 text-start cursor-pointer transition-colors hover:bg-emerald-500/[0.045]"
              style={{ height: `${halfPx}px` }}
            >
              {!compact && (
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute top-1 end-2 text-[10px] font-semibold text-emerald-500 bg-[var(--bg-surface)]/95 px-2 py-0.5 rounded-full border border-emerald-500/30 shadow-xs">
                  + {formatMinutesToHHMM(hourMin)}
                </span>
              )}
            </button>

            {/* Bottom half-hour click target (:30) */}
            <button
              type="button"
              onClick={() =>
                onOpenCreateBlock(dateKey, hourMin + 30, Math.min(1440, hourMin + 90))
              }
              aria-label={`إضافة بلوك الساعة ${formatMinutesToHHMM(hourMin + 30)}`}
              className="group absolute inset-x-0 bottom-0 text-start cursor-pointer transition-colors hover:bg-emerald-500/[0.045]"
              style={{
                height: `${halfPx}px`,
                borderTop: '1px dashed var(--cal-grid-half)',
              }}
            >
              {!compact && (
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute top-1 end-2 text-[10px] font-semibold text-emerald-500 bg-[var(--bg-surface)]/95 px-2 py-0.5 rounded-full border border-emerald-500/30 shadow-xs">
                  + {formatMinutesToHHMM(hourMin + 30)}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </>
  );
});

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
  onInspectSession,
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
  onInspectSession: (session: LiveCalendarSession) => void;
}) {
  const liveSessions = useMemo(
    () => mergeLiveStopwatchIntoDaySessions(day.date, day.sessions, activeSession, nowMs),
    [day.date, day.sessions, activeSession, nowMs]
  );

  const blockSummaries: Map<string, BlockSyncSummary> = useMemo(
    () => computeBlockSyncSummaries(day.blocks, liveSessions),
    [day.blocks, liveSessions]
  );

  const plannedOverlapLayout = useMemo(
    () =>
      computeIntervalOverlapLayout(
        day.blocks.map((b) => ({
          id: b.id,
          startMin: Math.max(gridStartMin, b.startMin),
          endMin: Math.min(gridEndMin, b.endMin),
        }))
      ),
    [day.blocks, gridStartMin, gridEndMin]
  );

  const isSessionCoveredByPlan = (session: LiveCalendarSession): boolean => {
    if (
      session.calendarBlockId &&
      day.blocks.some((b) => b.id === session.calendarBlockId && b.kind === 'study_plan')
    ) {
      return true;
    }
    return day.blocks.some(
      (b) =>
        b.kind === 'study_plan' &&
        b.endMin > session.startMinExact &&
        b.startMin < session.endMinExact &&
        (b.subjectId === null || b.subjectId === session.subjectId)
    );
  };

  const coveredSessions = liveSessions.filter(isSessionCoveredByPlan);
  const standaloneOverlapLayout = useMemo(() => {
    const standalone = liveSessions.filter((s) => !isSessionCoveredByPlan(s));
    return computeIntervalOverlapLayout(
      standalone.map((s) => ({
        id: s.id,
        startMin: s.startMinExact,
        endMin: Math.max(s.startMinExact + 1, s.endMinExact),
      }))
    );
    // isSessionCoveredByPlan depends on day.blocks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSessions, day.blocks]);

  const showNowLine = isToday && nowMinExact >= gridStartMin && nowMinExact <= gridEndMin;
  const nowTopPx = showNowLine ? minToPx(nowMinExact, gridStartMin, hourHeightPx) : 0;

  return (
    <div
      data-testid={`calendar-day-lane-${day.date}`}
      className={`group/lane relative border-s border-[var(--border-subtle)]/80 ${
        isToday ? 'bg-emerald-500/[0.015]' : ''
      }`}
      style={{ height: `${totalHeightPx}px` }}
    >
      {/* Interactive Half-Hour Grid Slots (Memoized) */}
      <StaticHourGrid
        dateKey={day.date}
        hourTicks={hourTicks}
        gridStartMin={gridStartMin}
        hourHeightPx={hourHeightPx}
        compact={compact}
        onOpenCreateBlock={onOpenCreateBlock}
      />

      {/* Pre-wake night sleep band (00:00..wakeMin) for complete 24h context */}
      {day.prayerDay.wakeMin > gridStartMin && (
        <div
          className="pointer-events-none absolute inset-x-0 bg-indigo-500/[0.04]"
          style={{
            top: '0px',
            height: `${Math.max(12, minToPx(day.prayerDay.wakeMin, gridStartMin, hourHeightPx))}px`,
          }}
        >
          <div className="absolute inset-y-1 start-0 w-[3px] rounded-full bg-indigo-400/45" />
          {!compact && day.prayerDay.wakeMin >= 60 && (
            <span className="absolute top-2 end-2.5 px-2 py-0.5 rounded-full border tone-indigo text-[10px] font-semibold opacity-75">
              نوم واستشفاء (قبل الفجر)
            </span>
          )}
        </div>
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
              <span
                className={`absolute -top-2.5 start-3 px-2 py-0.2 rounded-full bg-[var(--bg-surface)]/95 border border-[var(--tone-emerald-border)] text-[10px] font-bold text-[var(--tone-emerald-text)] tabular-nums shadow-xs transition-opacity ${
                  compact
                    ? 'opacity-0 group-hover/lane:opacity-100'
                    : ''
                }`}
              >
                {marker.label} {formatMinutesToHHMM(pMin)}
              </span>
            </div>
            <div className="h-full bg-emerald-500/[0.04]" />
          </div>
        );
      })}

      {/* Layer 3A: Planned Study Sub-blocks & Lessons with Notion-style Overlap Columns */}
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

        const slot = plannedOverlapLayout.get(item.id) ?? { colIndex: 0, colCount: 1 };
        const lanePadPx = compact ? 4 : 12;
        const laneWidthExpr = `calc(100% - ${lanePadPx * 2}px)`;
        const colWidthExpr =
          slot.colCount === 1
            ? laneWidthExpr
            : `calc((${laneWidthExpr} / ${slot.colCount}) - 3px)`;
        const colStartExpr =
          slot.colIndex === 0
            ? `${lanePadPx}px`
            : `calc(${lanePadPx}px + ${slot.colIndex} * (${laneWidthExpr} / ${slot.colCount}))`;
        const isDenseCard = heightPx < 48;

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
            className={`group absolute z-20 rounded-xl border text-xs cursor-pointer transition-all duration-150 overflow-hidden backdrop-blur-md ${
              isDenseCard ? 'px-2 py-1' : 'px-2.5 py-2'
            } ${
              isLesson
                ? 'tone-purple shadow-xs hover:brightness-105'
                : isSyncedNow
                  ? 'ring-2 ring-emerald-400/80 shadow-[0_6px_24px_rgba(16,185,129,0.18)] text-[var(--text-primary)]'
                  : 'shadow-xs hover:shadow-md text-[var(--text-primary)]'
            }`}
            style={{
              top: `${topPx}px`,
              height: `${heightPx}px`,
              insetInlineStart: colStartExpr,
              width: colWidthExpr,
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

            <div className="relative z-10 flex items-start justify-between gap-1.5 h-full">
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

                  {!compact && !isDenseCard && (
                    <div className="text-[10px] opacity-85 tabular-nums flex items-center gap-1.5 flex-wrap">
                      <span>
                        {formatMinutesToHHMM(item.startMin)}–{formatMinutesToHHMM(item.endMin)}
                      </span>
                      {subject && slot.colCount === 1 && (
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
                  )}
                </div>

                {/* Live Block Sync Meter inside Study Plan Card */}
                {!isLesson && sync && heightPx >= 58 && (
                  <div className="pt-1 space-y-1">
                    <div className="flex items-center justify-between text-[10px] tabular-nums">
                      <span className="font-semibold text-[var(--text-secondary)] flex items-center gap-1 truncate">
                        {sync.isCompleted && (
                          <CheckCircle2 className="h-3 w-3 text-[var(--tone-emerald-strong)] shrink-0" />
                        )}
                        {formatSecondsToHHMM(sync.studiedSeconds)} /{' '}
                        {formatSecondsToHHMM(sync.plannedSeconds)}
                      </span>
                      <span
                        className={`font-extrabold shrink-0 ${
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

                {isLesson && heightPx >= 48 && (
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
                  className={`shrink-0 ${
                    isDenseCard ? 'h-6 w-6 rounded-lg' : 'h-7 w-7 rounded-xl'
                  } text-white flex items-center justify-center transition cursor-pointer shadow-xs disabled:opacity-45 ${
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

      {/* Layer 3A.5: Actual study time for sessions that map onto a planned block */}
      {coveredSessions.map((session) => {
        const bounds = sessionMinutesToPixelBounds(
          session.startMinExact,
          session.endMinExact,
          gridStartMin,
          gridEndMin,
          hourHeightPx
        );
        if (!bounds) return null;
        const subject = session.subjectId ? subjectMap.get(session.subjectId) : null;
        const accentColor = session.isActive
          ? '#10b981'
          : subject?.color || '#10b981';
        return (
          <div
            key={`band-${session.id}`}
            aria-hidden="true"
            className="pointer-events-none absolute z-10 rounded-md"
            style={{
              top: `${bounds.topPx}px`,
              height: `${Math.max(3, bounds.exactHeightPx)}px`,
              insetInlineStart: compact ? '4px' : '12px',
              insetInlineEnd: compact ? '4px' : '12px',
              backgroundColor: session.isActive ? 'rgba(16,185,129,0.18)' : `${accentColor}14`,
              borderInlineStart: `2px solid ${session.isActive ? '#34d399' : `${accentColor}88`}`,
            }}
          />
        );
      })}

      {/* Layer 3B: Standalone actual study sessions (not linked to a planned block) */}
      {liveSessions
        .filter((session) => !isSessionCoveredByPlan(session))
        .map((session) => {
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

        const slot = standaloneOverlapLayout.get(session.id) ?? { colIndex: 0, colCount: 1 };
        const actPadPx = compact ? 4 : 12;
        const actLaneWidthExpr = `calc(100% - ${actPadPx * 2}px)`;
        const actWidthExpr =
          slot.colCount === 1
            ? actLaneWidthExpr
            : `calc((${actLaneWidthExpr} / ${slot.colCount}) - 2px)`;
        const actStartExpr =
          slot.colIndex === 0
            ? `${actPadPx}px`
            : `calc(${actPadPx}px + ${slot.colIndex} * (${actLaneWidthExpr} / ${slot.colCount}))`;

        return (
          <button
            key={session.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onInspectSession(session);
            }}
            data-testid={`actual-session-${session.id}`}
            title={`${subject?.name ?? 'مذاكرة فردية'} — ${formatSecondsToHHMMSS(
              session.durationSeconds
            )} (اضغط للتفاصيل)`}
            className={`group/session absolute z-20 rounded-xl border text-start cursor-pointer transition-[height,box-shadow] duration-300 hover:z-40 hover:brightness-110 ${
              session.isActive
                ? 'ring-2 ring-emerald-400/90 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                : 'shadow-xs'
            }`}
            style={{
              top: `${bounds.topPx}px`,
              height: `${barHeightPx}px`,
              insetInlineStart: actStartExpr,
              width: actWidthExpr,
              backgroundColor: session.isActive ? 'rgba(16, 185, 129, 0.24)' : `${accentColor}22`,
              borderColor: session.isActive ? 'rgba(52, 211, 153, 0.8)' : `${accentColor}88`,
            }}
          >
            {isShortBar ? (
              /* Precision mini pill anchored on top without inflating the true duration bar height */
              <div
                className={`pointer-events-none absolute ${
                  bounds.topPx < 12 ? 'top-0.5' : '-top-2.5'
                } start-1.5 z-30 inline-flex items-center gap-1 rounded-full border border-emerald-500/60 bg-[var(--bg-surface)]/95 px-2 py-0.5 text-[10px] font-bold shadow-sm whitespace-nowrap tabular-nums transition-opacity ${
                  compact
                    ? 'opacity-0 group-hover/session:opacity-100 group-focus-visible/session:opacity-100'
                    : ''
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    session.isActive ? 'bg-emerald-400 animate-ping' : 'bg-emerald-500'
                  }`}
                />
                <span className="truncate max-w-[72px]">{subject?.name ?? 'مذاكرة'}</span>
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
          </button>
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

export const CalendarCanvas = memo(function CalendarCanvas({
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
  onNavigateMonth,
  onGoToday,
  onSelectDay,
  onOpenCreateBlock,
  onOpenEditBlock,
  onQuickStartBlock,
  onPauseStopwatch,
}: CalendarCanvasProps) {
  const [inspectedSession, setInspectedSession] = useState<LiveCalendarSession | null>(null);

  const days = useMemo(() => calendarData?.days ?? [], [calendarData]);
  const subjects = useMemo(() => calendarData?.subjects ?? [], [calendarData]);
  const subjectMap = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects]
  );

  const visibleDays: CalendarDayPayload[] = useMemo(
    () =>
      mode === 'day'
        ? days.filter((d) => d.date === selectedDateKey).slice(0, 1)
        : days,
    [mode, days, selectedDateKey]
  );

  // Complete 24-hour grid (00:00..24:00) so pre-Fajr sleep/worship and late-night sessions never disappear
  const gridStartMin = 0;
  const gridEndMin = 1440;
  const hourHeightPx = mode === 'week' ? WEEK_HOUR_HEIGHT_PX : DAY_HOUR_HEIGHT_PX;

  const hours = useMemo(() => {
    const arr: number[] = [];
    for (let m = gridStartMin; m < gridEndMin; m += 60) {
      arr.push(m);
    }
    return arr;
  }, [gridStartMin, gridEndMin]);

  const nowSecondOfDay = getCairoSecondsOfDay(new Date(nowMs));
  const nowMinExact = nowSecondOfDay / 60;
  const nowTimeLabel = formatMinutesToHHMM(Math.floor(nowMinExact));

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const didInitialAutoScrollRef = useRef(false);

  const selectedDayObj =
    visibleDays.find((d) => d.date === selectedDateKey) ?? visibleDays[0] ?? null;

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || didInitialAutoScrollRef.current || !selectedDayObj) {
      return;
    }
    const isSelectedToday = selectedDayObj.date === todayDateKey;
    const targetMin = isSelectedToday
      ? Math.max(0, Math.floor(nowMinExact) - 90)
      : Math.max(0, selectedDayObj.prayerDay.wakeMin - 30);
    el.scrollTop = Math.max(0, minToPx(targetMin, gridStartMin, hourHeightPx));
    didInitialAutoScrollRef.current = true;
  }, [selectedDayObj, todayDateKey, gridStartMin, hourHeightPx, nowMinExact]);

  useEffect(() => {
    if (!inspectedSession) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setInspectedSession(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedSession]);

  const fiveBlockHeaderSummaries = useMemo(
    () =>
      selectedDayObj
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
        : [],
    [selectedDayObj, activeSession, nowMs, nowMinExact, todayDateKey]
  );

  const calendarTitle = getCalendarTitle(mode, selectedDateKey, calendarData);

  function renderMonthView() {
    const monthKey = selectedDateKey.slice(0, 7);
    const cells = visibleDays;
    const weekdayHeaders = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

    return (
      <div className="overflow-auto max-h-[72vh] mizan-scroll" style={{ backgroundColor: 'var(--cal-surface)' }}>
        <div className="min-w-[760px]">
          <div className="grid grid-cols-7 sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
            {weekdayHeaders.map((label) => (
              <div
                key={label}
                className="px-2 py-2 text-center text-[11px] font-bold text-[var(--text-muted)]"
              >
                {label}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {cells.map((day) => {
              const inMonth = day.date.slice(0, 7) === monthKey;
              const isToday = day.date === todayDateKey;
              const isSelected = day.date === selectedDateKey;
              const liveList = mergeLiveStopwatchIntoDaySessions(
                day.date,
                day.sessions,
                activeSession,
                nowMs
              );
              const hasStudy = liveList.some((s) => s.durationSeconds > 0);
              const sortedBlocks = [...day.blocks].sort((a, b) => a.startMin - b.startMin);
              const visibleBlocks = sortedBlocks.slice(0, 3);
              const hiddenCount = Math.max(0, sortedBlocks.length - visibleBlocks.length);

              return (
                <div
                  key={day.date}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectDay(day.date)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectDay(day.date);
                    }
                  }}
                  className={`min-h-[112px] border-b border-s border-[var(--border-subtle)] p-1.5 text-start transition cursor-pointer ${
                    inMonth ? '' : 'opacity-45 bg-[var(--bg-surface-elevated)]/40'
                  } ${isSelected ? 'ring-1 ring-emerald-500/60' : ''} hover:bg-[var(--bg-surface-hover)]`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectDay(day.date);
                        onChangeMode('day');
                      }}
                      className={`h-6 w-6 flex items-center justify-center rounded-full text-xs font-bold tabular-nums transition cursor-pointer ${
                        isToday
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : inMonth
                            ? 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                      aria-label={`فتح ${day.date}`}
                    >
                      {dayNumber(day.date)}
                    </button>
                    {hasStudy && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                    )}
                  </div>

                  <div className="mt-1 space-y-1">
                    {visibleBlocks.map((block) => {
                      const subject = block.subjectId ? subjectMap.get(block.subjectId) : null;
                      const accent = block.kind === 'lesson'
                        ? '#a855f7'
                        : subject?.color || '#3b82f6';
                      return (
                        <button
                          key={block.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenEditBlock(block);
                          }}
                          className={`w-full rounded-md px-1.5 py-1 text-[10px] leading-tight text-start truncate cursor-pointer border ${
                            block.kind === 'lesson' ? 'tone-purple' : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
                          }`}
                          style={
                            block.kind === 'lesson'
                              ? undefined
                              : { borderInlineStartWidth: '3px', borderInlineStartColor: accent }
                          }
                          title={`${formatMinutesToHHMM(block.startMin)} ${block.title}`}
                        >
                          <span className="tabular-nums text-[var(--text-muted)]">
                            {formatMinutesToHHMM(block.startMin)}{' '}
                          </span>
                          <span className="font-semibold">{block.title}</span>
                        </button>
                      );
                    })}
                    {hiddenCount > 0 && (
                      <div className="text-[10px] font-semibold text-[var(--text-muted)] px-1">
                        +{hiddenCount} أخرى
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="التقويم التفاعلي"
      className="relative z-0 isolate rounded-3xl mizan-card overflow-hidden flex flex-col"
    >
      {/* Google Calendar-style Header */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 sm:px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  if (mode === 'month') onNavigateMonth(-1);
                  else onNavigateDate(mode === 'week' ? -7 : -1);
                }}
                aria-label="الفترة السابقة"
                className="p-1.5 hover:bg-[var(--bg-surface-hover)] cursor-pointer transition"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (mode === 'month') onNavigateMonth(1);
                  else onNavigateDate(mode === 'week' ? 7 : 1);
                }}
                aria-label="الفترة التالية"
                className="p-1.5 hover:bg-[var(--bg-surface-hover)] cursor-pointer transition border-s border-[var(--border-subtle)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            </div>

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
              className="px-3 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-bold cursor-pointer transition shrink-0"
            >
              اليوم
            </button>

            <h2 className="text-sm sm:text-lg font-extrabold text-[var(--text-primary)] truncate">
              {calendarTitle}
            </h2>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div
              role="group"
              aria-label="عرض التقويم"
              className="inline-flex rounded-xl bg-[var(--bg-surface-elevated)] p-1 border border-[var(--border-subtle)]"
            >
              {(['day', 'week', 'month'] as CalendarMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeMode(m)}
                  className={`px-3 py-1 rounded-lg text-xs sm:text-sm font-bold transition cursor-pointer ${
                    mode === m
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                  }`}
                >
                  {m === 'day' ? 'يوم' : m === 'week' ? 'أسبوع' : 'شهر'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onOpenCreateBlock(selectedDateKey, 9 * 60, 10 * 60)}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
              aria-label="إضافة بلوك أو درس"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">إضافة بلوك / درس</span>
              <span className="sm:hidden">إضافة</span>
            </button>
          </div>
        </div>
      </div>

      {/* 5-Block Live Summary Pills (Day View) */}
      {mode === 'day' && fiveBlockHeaderSummaries.length > 0 && (
        <div
          aria-label="خريطة البلوكات اليومية"
          className="px-3.5 sm:px-4 py-2.5 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface-elevated)]/65 flex flex-wrap sm:flex-nowrap items-center gap-2 sm:overflow-x-auto mizan-scroll"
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
      ) : mode === 'month' ? (
        renderMonthView()
      ) : (
        <div
          ref={scrollContainerRef}
          className="overflow-auto max-h-[72vh] mizan-scroll"
          style={{ backgroundColor: 'var(--cal-surface)' }}
        >
          <div className={mode === 'week' ? 'min-w-[640px]' : 'w-full'}>
            {/* Sticky Day Columns Header */}
            <div
              className="grid sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md"
              style={{
                gridTemplateColumns: `56px repeat(${Math.max(1, visibleDays.length)}, minmax(0, 1fr))`,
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
                    title={mode === 'week' ? `اضغط لعرض يوم ${getWeekdayNameArabic(day.date)}` : undefined}
                    onClick={() => {
                      onSelectDay(day.date);
                      if (mode === 'week') onChangeMode('day');
                    }}
                    className={`px-2 py-2 border-s border-[var(--border-subtle)] text-center transition cursor-pointer hover:bg-[var(--bg-surface-hover)] ${
                      isToday ? 'bg-emerald-500/[0.05]' : ''
                    }`}
                  >
                    <div className="flex flex-col items-center gap-0.5">
                      <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                        {getWeekdayNameArabic(day.date)}
                      </span>
                      <span
                        className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold tabular-nums transition ${
                          isToday
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                        }`}
                      >
                        {dayNumber(day.date)}
                      </span>
                      {dayXpSeconds > 0 && (
                        <span
                          title="إجمالي المذاكرة الفعلي المسجل"
                          className="text-[10px] font-bold text-[var(--tone-emerald-strong)] tabular-nums"
                        >
                          {formatSecondsToHHMM(dayXpSeconds)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Grid Body */}
            <div
              className="grid"
              style={{
                gridTemplateColumns: `56px repeat(${Math.max(1, visibleDays.length)}, minmax(0, 1fr))`,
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
                  onInspectSession={setInspectedSession}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Session Inspector Modal (Toggl-style detail drawer on clicking any 1:1 session bar) */}
      {inspectedSession && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تفاصيل جلسة المذاكرة"
          data-testid="session-inspector-modal"
          onClick={() => setInspectedSession(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl mizan-card p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[var(--tone-emerald-strong)]" />
                <h3 className="text-sm font-extrabold">تفاصيل الجلسة الفعلية</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedSession(null)}
                aria-label="إغلاق تفاصيل الجلسة"
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const subj = inspectedSession.subjectId
                ? subjectMap.get(inspectedSession.subjectId)
                : null;
              return (
                <div className="space-y-2.5 text-xs">
                  <div className="rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] p-3 flex items-center justify-between">
                    <span className="font-bold text-sm">{subj?.name ?? 'مذاكرة فردية'}</span>
                    <span className="text-base font-extrabold tabular-nums text-[var(--tone-emerald-strong)]">
                      {formatSecondsToHHMMSS(inspectedSession.durationSeconds)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[var(--text-secondary)]">
                    <div className="rounded-xl bg-[var(--bg-surface-elevated)]/60 p-2.5">
                      <div className="text-[10px] text-[var(--text-muted)]">الوقت</div>
                      <div className="font-bold tabular-nums mt-0.5">
                        {formatMinutesToHHMM(Math.floor(inspectedSession.startMinExact))} –{' '}
                        {inspectedSession.isActive
                          ? 'الآن'
                          : formatMinutesToHHMM(Math.ceil(inspectedSession.endMinExact))}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[var(--bg-surface-elevated)]/60 p-2.5">
                      <div className="text-[10px] text-[var(--text-muted)]">المصدر</div>
                      <div className="font-bold mt-0.5">
                        {inspectedSession.source === 'manual' ? 'تعديل يدوي' : 'ساعة المذاكرة'}
                      </div>
                    </div>
                  </div>
                  {inspectedSession.manualReason && (
                    <div className="rounded-xl border tone-amber px-3 py-2">
                      <strong>السبب:</strong> {inspectedSession.manualReason}
                    </div>
                  )}
                  {inspectedSession.notes && (
                    <div className="rounded-xl bg-[var(--bg-surface-elevated)]/60 px-3 py-2 text-[var(--text-secondary)]">
                      <strong>ملاحظة:</strong> {inspectedSession.notes}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </section>
  );
});
