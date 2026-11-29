'use client';

import { ChevronLeft, ChevronRight, Lock, Play, Plus, Repeat, Shield } from 'lucide-react';
import { formatMinutesToHHMM } from '@/lib/time';
import {
  getWeekdayNameArabic,
  formatSecondsToHHMM,
  type BlockCode,
  type CalendarBlockRow,
  type CalendarDayPayload,
  type CalendarRangePayload,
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
  onChangeMode: (mode: CalendarMode) => void;
  onNavigateDate: (deltaDays: number) => void;
  onGoToday: () => void;
  onSelectDay: (dateKey: string) => void;
  onOpenCreateBlock: (dateKey: string, startMin: number, endMin: number) => void;
  onOpenEditBlock: (block: CalendarBlockRow) => void;
  onQuickStartSubject: (subjectId: string | null) => void;
}

const HOUR_HEIGHT_PX = 56;

const BLOCK_STYLES: Record<
  BlockCode,
  { container: string; badge: string; shortTag: string }
> = {
  block_1: {
    container: 'border-blue-500/70 bg-blue-500/10',
    badge: 'bg-blue-500/20 text-blue-200 border-blue-400/50',
    shortTag: 'أولوية قصوى',
  },
  block_2: {
    container: 'border-slate-500/40 bg-slate-500/5',
    badge: 'bg-slate-500/20 text-slate-200 border-slate-400/40',
    shortTag: 'مرن',
  },
  block_3: {
    container: 'border-teal-500/50 bg-teal-500/10',
    badge: 'bg-teal-500/20 text-teal-200 border-teal-400/40',
    shortTag: 'أولوية عالية',
  },
  block_4: {
    container: 'border-amber-500/80 bg-amber-500/14',
    badge: 'bg-amber-500/25 text-amber-200 border-amber-400/60',
    shortTag: 'محمي للراحة والأسرة',
  },
  block_5: {
    container: 'border-indigo-500/40 bg-indigo-500/8',
    badge: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40',
    shortTag: 'نوم',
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

function minToPx(min: number, gridStartMin: number): number {
  return ((min - gridStartMin) / 60) * HOUR_HEIGHT_PX;
}

function DayTimelineColumn({
  day,
  gridStartMin,
  gridEndMin,
  subjectMap,
  compact,
  isToday,
  isStopwatchLocked,
  onOpenCreateBlock,
  onOpenEditBlock,
  onQuickStartSubject,
}: {
  day: CalendarDayPayload;
  gridStartMin: number;
  gridEndMin: number;
  subjectMap: Map<string, SubjectItem>;
  compact: boolean;
  isToday: boolean;
  isStopwatchLocked: boolean;
  onOpenCreateBlock: (dateKey: string, startMin: number, endMin: number) => void;
  onOpenEditBlock: (block: CalendarBlockRow) => void;
  onQuickStartSubject: (subjectId: string | null) => void;
}) {
  const totalHeightPx = ((gridEndMin - gridStartMin) / 60) * HOUR_HEIGHT_PX;
  const hourTicks: number[] = [];
  for (let m = gridStartMin; m < gridEndMin; m += 60) {
    hourTicks.push(m);
  }

  return (
    <div
      data-testid={`calendar-day-lane-${day.date}`}
      className={`relative border-s border-[var(--border-subtle)] ${
        isToday ? 'bg-emerald-500/[0.02]' : ''
      }`}
      style={{ height: `${totalHeightPx}px` }}
    >
      {/* Interactive Hour Slots */}
      {hourTicks.map((hourMin) => (
        <button
          key={hourMin}
          type="button"
          onClick={() => onOpenCreateBlock(day.date, hourMin, Math.min(1440, hourMin + 60))}
          aria-label={`إضافة بلوك الساعة ${formatMinutesToHHMM(hourMin)}`}
          className="absolute inset-x-0 border-b border-[var(--border-subtle)]/60 hover:bg-emerald-500/[0.04] transition-colors text-start cursor-pointer"
          style={{
            top: `${minToPx(hourMin, gridStartMin)}px`,
            height: `${HOUR_HEIGHT_PX}px`,
          }}
        />
      ))}

      {/* Layer 1: Dynamic 5 Blocks Bands */}
      {day.prayerDay.blocks.map((block) => {
        const clampedStart = Math.max(gridStartMin, block.startMin);
        const clampedEnd = Math.min(gridEndMin, block.endMin);
        if (clampedEnd <= clampedStart) return null;

        const topPx = minToPx(clampedStart, gridStartMin);
        const heightPx = Math.max(24, minToPx(clampedEnd, gridStartMin) - topPx);
        const style = BLOCK_STYLES[block.code];

        return (
          <div
            key={block.code}
            data-testid={`dynamic-block-${block.code}`}
            className={`pointer-events-none absolute inset-x-1 rounded-xl border px-2 py-1 ${style.container}`}
            style={{ top: `${topPx}px`, height: `${heightPx}px` }}
          >
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
              <span className="font-bold truncate">
                {compact ? style.shortTag : block.title}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${style.badge}`}
              >
                {block.code === 'block_4' ? 'محمي للراحة والأسرة' : style.shortTag}
              </span>
            </div>
            {!compact && heightPx >= 46 && (
              <div className="text-[10px] text-[var(--text-muted)] tabular-nums mt-0.5">
                {formatMinutesToHHMM(block.startMin)} – {formatMinutesToHHMM(block.endMin)}
              </div>
            )}
          </div>
        );
      })}

      {/* Layer 2: 5 Prayer Marker Lines & 15-min Buffer */}
      {PRAYER_MARKERS.map((marker) => {
        const pMin = day.prayerDay.prayers[marker.key];
        if (pMin < gridStartMin || pMin >= gridEndMin) return null;
        const topPx = minToPx(pMin, gridStartMin);
        const bufferHeightPx = Math.max(8, minToPx(Math.min(gridEndMin, pMin + 15), gridStartMin) - topPx);

        return (
          <div
            key={marker.key}
            className="pointer-events-none absolute inset-x-0 z-10"
            style={{ top: `${topPx}px`, height: `${bufferHeightPx}px` }}
          >
            <div className="border-t-2 border-dashed border-emerald-400/70 w-full relative">
              <span className="absolute -top-2.5 end-2 px-1.5 py-0.2 rounded bg-[var(--bg-surface)] border border-emerald-500/40 text-[10px] font-bold text-emerald-300 tabular-nums">
                {marker.label} {formatMinutesToHHMM(pMin)}
              </span>
            </div>
            <div className="h-full bg-emerald-500/[0.06]" />
          </div>
        );
      })}

      {/* Layer 3A: Planned Study Sub-blocks & Lessons (Start 52% lane) */}
      {day.blocks.map((item) => {
        const clampedStart = Math.max(gridStartMin, item.startMin);
        const clampedEnd = Math.min(gridEndMin, item.endMin);
        if (clampedEnd <= clampedStart) return null;
        const topPx = minToPx(clampedStart, gridStartMin);
        const heightPx = Math.max(28, minToPx(clampedEnd, gridStartMin) - topPx);
        const subject = item.subjectId ? subjectMap.get(item.subjectId) : null;
        const isLesson = item.kind === 'lesson';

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
            className={`absolute z-20 rounded-xl border p-1.5 text-xs shadow-sm cursor-pointer transition hover:brightness-110 overflow-hidden ${
              isLesson
                ? 'border-purple-400/80 bg-purple-600/25 text-purple-100'
                : 'bg-[var(--bg-surface)]/92 text-[var(--text-primary)]'
            }`}
            style={{
              top: `${topPx}px`,
              height: `${heightPx}px`,
              insetInlineStart: '6px',
              width: '50%',
              borderColor: isLesson ? undefined : subject?.color || '#3b82f6',
              borderInlineStartWidth: '4px',
            }}
          >
            <div className="flex items-start justify-between gap-1">
              <div className="min-w-0">
                <div className="font-bold truncate">{item.title}</div>
                <div className="text-[10px] opacity-85 tabular-nums flex items-center gap-1 flex-wrap">
                  <span>
                    {formatMinutesToHHMM(item.startMin)}–{formatMinutesToHHMM(item.endMin)}
                  </span>
                  {subject && (
                    <span
                      className="px-1 rounded text-[9px] font-semibold"
                      style={{ backgroundColor: `${subject.color}28`, color: subject.color }}
                    >
                      {subject.name}
                    </span>
                  )}
                  {item.recurrenceDays && item.recurrenceDays.length > 0 && (
                    <Repeat className="h-3 w-3 inline text-purple-300" />
                  )}
                </div>
              </div>

              {item.kind === 'study_plan' && !compact && !isStopwatchLocked && (
                <button
                  type="button"
                  title="ابدأ العداد لهذه المادة"
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickStartSubject(item.subjectId);
                  }}
                  className="shrink-0 h-6 w-6 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center cursor-pointer"
                >
                  <Play className="h-3 w-3 fill-current" />
                </button>
              )}
            </div>

            {isLesson && (
              <div className="mt-0.5 inline-flex items-center gap-1 rounded bg-purple-500/30 px-1.5 py-0.5 text-[9px] font-bold text-purple-100">
                <Shield className="h-2.5 w-2.5" />
                <span>توقف المراقبة</span>
              </div>
            )}
          </div>
        );
      })}

      {/* Layer 3B: Actual Study Sessions (End 44% lane, vivid emerald) */}
      {day.sessions.map((session) => {
        const effectiveEndMin = Math.max(session.startMin + 1, session.endMin);
        const clampedStart = Math.max(gridStartMin, session.startMin);
        const clampedEnd = Math.min(gridEndMin, effectiveEndMin);
        if (clampedEnd <= clampedStart) return null;

        const topPx = minToPx(clampedStart, gridStartMin);
        const heightPx = Math.max(22, minToPx(clampedEnd, gridStartMin) - topPx);
        const subject = session.subjectId ? subjectMap.get(session.subjectId) : null;

        return (
          <div
            key={session.id}
            data-testid={`actual-session-${session.id}`}
            className={`absolute z-20 rounded-xl border border-emerald-400/80 bg-emerald-500/25 px-2 py-1 text-[11px] text-emerald-100 overflow-hidden ${
              session.isActive ? 'ring-2 ring-emerald-400 animate-pulse' : ''
            }`}
            style={{
              top: `${topPx}px`,
              height: `${heightPx}px`,
              insetInlineEnd: '6px',
              width: '43%',
            }}
          >
            <div className="font-bold truncate flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
              <span className="truncate">{subject?.name ?? 'مذاكرة فردية'}</span>
            </div>
            <div className="text-[10px] tabular-nums opacity-90 flex items-center gap-1">
              <span>{session.durationMin} د</span>
              {session.source === 'manual' && (
                <span className="px-1 rounded bg-amber-500/30 text-amber-200 text-[9px]">
                  تعديل يدوي
                </span>
              )}
              {session.isActive && (
                <span className="px-1 rounded bg-emerald-600/60 text-white text-[9px]">
                  جاري
                </span>
              )}
            </div>
          </div>
        );
      })}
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
  onChangeMode,
  onNavigateDate,
  onGoToday,
  onSelectDay,
  onOpenCreateBlock,
  onOpenEditBlock,
  onQuickStartSubject,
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
  const gridEndMin = 1440; // 24:00 (renders 04:00 .. 23:59)

  const hours: number[] = [];
  for (let m = gridStartMin; m < gridEndMin; m += 60) {
    hours.push(m);
  }

  return (
    <section
      aria-label="التقويم التفاعلي"
      className="rounded-2xl mizan-card overflow-hidden flex flex-col"
    >
      {/* Calendar Header Controls */}
      <div className="p-3.5 sm:p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="عرض التقويم"
            className="inline-flex rounded-xl bg-[var(--bg-surface-elevated)] p-1 border border-[var(--border-subtle)]"
          >
            <button
              type="button"
              onClick={() => onChangeMode('day')}
              className={`px-3 py-1 rounded-lg text-xs sm:text-sm font-bold transition cursor-pointer ${
                mode === 'day'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              يوم
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('week')}
              className={`px-3 py-1 rounded-lg text-xs sm:text-sm font-bold transition cursor-pointer ${
                mode === 'week'
                  ? 'bg-emerald-600 text-white'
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
              className="p-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onGoToday}
              className="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold cursor-pointer"
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => onNavigateDate(mode === 'week' ? 7 : 1)}
              aria-label="الفترة التالية"
              className="p-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>

          <span className="text-xs sm:text-sm font-bold text-[var(--text-secondary)] tabular-nums">
            {mode === 'day'
              ? `${getWeekdayNameArabic(selectedDateKey)} ${selectedDateKey}`
              : calendarData
                ? `${calendarData.startDate} → ${calendarData.endDate}`
                : selectedDateKey}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onOpenCreateBlock(selectedDateKey, 9 * 60, 10 * 60)}
          className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>+ إضافة بلوك / درس</span>
        </button>
      </div>

      {/* Legend Strip */}
      <div className="px-4 py-2 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-surface-elevated)]/60 flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
          البلوك 1 (حرج)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
          البلوك 4 (محمي للراحة والأسرة)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-purple-500" />
          درس (توقف المراقبة)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
          مذاكرة فعلية (XP)
        </span>
        {isStopwatchLocked && (
          <span className="inline-flex items-center gap-1 text-amber-300 font-semibold ms-auto">
            <Lock className="h-3 w-3" />
            ملاحظة: اليوم مقفول لتعديلات XP
          </span>
        )}
      </div>

      {/* Scrollable Hour Grid */}
      {loading && visibleDays.length === 0 ? (
        <div className="p-10 text-center text-sm text-[var(--text-muted)]">
          جارٍ تحميل التقويم ومواقيت المحمودية...
        </div>
      ) : (
        <div className="overflow-auto max-h-[70vh] mizan-scroll">
          <div className={mode === 'week' ? 'min-w-[820px]' : 'w-full'}>
            {/* Sticky Day Columns Header */}
            <div
              className="grid sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]"
              style={{
                gridTemplateColumns: `64px repeat(${Math.max(1, visibleDays.length)}, minmax(0, 1fr))`,
              }}
            >
              <div className="p-2 text-[11px] font-semibold text-[var(--text-muted)] text-center">
                الساعة
              </div>
              {visibleDays.map((day) => {
                const dayXpSeconds = day.sessions.reduce(
                  (acc, s) => acc + Math.max(0, s.durationMin * 60),
                  0
                );
                const isToday = day.date === todayDateKey;
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => {
                      onSelectDay(day.date);
                      if (mode === 'week') onChangeMode('day');
                    }}
                    className={`p-2 border-s border-[var(--border-subtle)] text-center transition cursor-pointer hover:bg-[var(--bg-surface-hover)] ${
                      isToday ? 'bg-emerald-500/10' : ''
                    }`}
                  >
                    <div className="text-xs font-bold flex items-center justify-center gap-1.5">
                      <span>{getWeekdayNameArabic(day.date)}</span>
                      {isToday && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                          اليوم
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {day.date} • XP {formatSecondsToHHMM(dayXpSeconds)}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Grid Body */}
            <div
              className="grid"
              style={{
                gridTemplateColumns: `64px repeat(${Math.max(1, visibleDays.length)}, minmax(0, 1fr))`,
              }}
            >
              {/* Time Gutter */}
              <div className="bg-[var(--bg-surface-elevated)]/40">
                {hours.map((m) => (
                  <div
                    key={m}
                    className="border-b border-[var(--border-subtle)]/60 px-1.5 pt-1 text-[11px] font-semibold text-[var(--text-muted)] tabular-nums text-center"
                    style={{ height: `${HOUR_HEIGHT_PX}px` }}
                  >
                    {formatMinutesToHHMM(m)}
                  </div>
                ))}
              </div>

              {/* Day Lanes */}
              {visibleDays.map((day) => (
                <DayTimelineColumn
                  key={day.date}
                  day={day}
                  gridStartMin={gridStartMin}
                  gridEndMin={gridEndMin}
                  subjectMap={subjectMap}
                  compact={mode === 'week'}
                  isToday={day.date === todayDateKey}
                  isStopwatchLocked={isStopwatchLocked}
                  onOpenCreateBlock={onOpenCreateBlock}
                  onOpenEditBlock={onOpenEditBlock}
                  onQuickStartSubject={onQuickStartSubject}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
