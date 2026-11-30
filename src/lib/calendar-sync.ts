import { getCairoDateKey, getCairoSecondsOfDay } from './time';
import type {
  BlockCode,
  CalendarBlockRow,
  CalendarStudySessionItem,
  DailyBlock,
  StopwatchSessionItem,
} from './ui-types';
import { getWeekdayIndex } from './ui-types';

export interface LiveCalendarSession extends CalendarStudySessionItem {
  startMinExact: number;
  endMinExact: number;
  durationSeconds: number;
}

export interface BlockSyncSummary {
  block: CalendarBlockRow;
  plannedSeconds: number;
  studiedSeconds: number;
  remainingSeconds: number;
  overtimeSeconds: number;
  progressPct: number;
  isCompleted: boolean;
  isLiveSynced: boolean;
}

export interface FiveBlockSyncSummary {
  block: DailyBlock;
  plannedSeconds: number;
  studiedSeconds: number;
  progressPct: number;
  isCurrent: boolean;
  remainingWindowSeconds: number;
}

function getExactBoundsForDay(
  dayDateKey: string,
  startedAtIso: string,
  endedAtIso: string | null,
  nowMs: number
): { startMinExact: number; endMinExact: number; durationSeconds: number } {
  const startDate = new Date(startedAtIso);
  const effectiveEndMs = endedAtIso ? Date.parse(endedAtIso) : nowMs;
  const clampedEndMs = Math.max(startDate.getTime(), effectiveEndMs);
  const endDate = new Date(clampedEndMs);

  const startDay = getCairoDateKey(startDate);
  const endDay = getCairoDateKey(endDate);

  const startMinExact =
    startDay < dayDateKey
      ? 0
      : startDay > dayDateKey
        ? 1440
        : getCairoSecondsOfDay(startDate) / 60;

  const rawEndMinExact =
    endDay > dayDateKey
      ? 1440
      : endDay < dayDateKey
        ? 0
        : getCairoSecondsOfDay(endDate) / 60;

  const endMinExact = Math.max(startMinExact, Math.min(1440, rawEndMinExact));
  const durationSeconds = Math.max(0, Math.floor((clampedEndMs - startDate.getTime()) / 1000));

  return { startMinExact, endMinExact, durationSeconds };
}

/**
 * Merges real-time stopwatch session state into a day's study sessions and computes
 * exact fractional Africa/Cairo minute bounds for 1:1 visual timeline proportionality.
 */
export function mergeLiveStopwatchIntoDaySessions(
  dayDateKey: string,
  sessions: ReadonlyArray<CalendarStudySessionItem>,
  activeSession: StopwatchSessionItem | null,
  nowMs: number
): LiveCalendarSession[] {
  const byId = new Map<string, CalendarStudySessionItem>();

  for (const s of sessions) {
    byId.set(s.id, s);
  }

  if (activeSession && activeSession.date === dayDateKey) {
    const existing = byId.get(activeSession.id);
    byId.set(activeSession.id, {
      id: activeSession.id,
      date: activeSession.date,
      subjectId: activeSession.subjectId,
      calendarBlockId: activeSession.calendarBlockId ?? existing?.calendarBlockId ?? null,
      blockCode: activeSession.blockCode,
      startedAt: activeSession.startedAt,
      endedAt: activeSession.endedAt,
      source: activeSession.source,
      manualReason: activeSession.manualReason,
      notes: activeSession.notes,
      startMin: existing?.startMin ?? 0,
      endMin: existing?.endMin ?? 0,
      durationMin: existing?.durationMin ?? 0,
      isActive: activeSession.isActive,
    });
  }

  const out: LiveCalendarSession[] = [];
  for (const item of byId.values()) {
    const { startMinExact, endMinExact, durationSeconds } = getExactBoundsForDay(
      dayDateKey,
      item.startedAt,
      item.endedAt,
      nowMs
    );
    out.push({
      ...item,
      startMin: Math.floor(startMinExact),
      endMin: Math.ceil(endMinExact),
      durationMin: Math.floor(durationSeconds / 60),
      startMinExact,
      endMinExact,
      durationSeconds,
    });
  }

  out.sort((a, b) => a.startMinExact - b.startMinExact || a.endMinExact - b.endMinExact);
  return out;
}

/**
 * Computes exact pixel `topPx` and proportional `exactHeightPx` on the timeline lane
 * without clamping small durations up into oversized blocks.
 */
export function sessionMinutesToPixelBounds(
  startMinExact: number,
  endMinExact: number,
  gridStartMin: number,
  gridEndMin: number,
  hourHeightPx: number
): { topPx: number; exactHeightPx: number } | null {
  const clampedStart = Math.max(gridStartMin, Math.min(gridEndMin, startMinExact));
  const clampedEnd = Math.max(clampedStart, Math.min(gridEndMin, endMinExact));
  if (endMinExact <= gridStartMin || startMinExact >= gridEndMin) {
    return null;
  }

  const topPx = ((clampedStart - gridStartMin) / 60) * hourHeightPx;
  const exactHeightPx = Math.max(0, ((clampedEnd - clampedStart) / 60) * hourHeightPx);
  return { topPx, exactHeightPx };
}

/**
 * Selects the single highest-priority `study_plan` block covering `minuteOfDay`
 * (preferring exact subjectId match, then narrowest window, then earliest start).
 */
export function selectMatchingStudyPlanBlockId(
  blocksForDate: ReadonlyArray<
    Pick<CalendarBlockRow, 'id' | 'kind' | 'subjectId' | 'startMin' | 'endMin'>
  >,
  minuteOfDay: number,
  subjectId: string | null
): string | null {
  const candidates = blocksForDate.filter(
    (b) =>
      b.kind === 'study_plan' &&
      minuteOfDay >= b.startMin &&
      minuteOfDay < b.endMin &&
      (b.subjectId === null || b.subjectId === subjectId)
  );
  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    const aExact = subjectId !== null && a.subjectId === subjectId ? 0 : 1;
    const bExact = subjectId !== null && b.subjectId === subjectId ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aDur = a.endMin - a.startMin;
    const bDur = b.endMin - b.startMin;
    if (aDur !== bDur) return aDur - bDur;
    return a.startMin - b.startMin;
  });

  return candidates[0].id;
}

/**
 * Aggregates studied seconds for each `study_plan` calendar block on a day:
 * - Sessions directly linked via `calendarBlockId` credit 100% to that block.
 * - Unlinked sessions partition overlapping intervals cleanly so no minute is double-counted.
 */
export function computeBlockSyncSummaries(
  blocks: ReadonlyArray<CalendarBlockRow>,
  liveSessions: ReadonlyArray<LiveCalendarSession>
): Map<string, BlockSyncSummary> {
  const studyPlanBlocks = blocks.filter((b) => b.kind === 'study_plan');
  const studiedByBlockId = new Map<string, number>();
  const liveSyncedBlockIds = new Set<string>();

  for (const b of studyPlanBlocks) {
    studiedByBlockId.set(b.id, 0);
  }

  const planMap = new Map(studyPlanBlocks.map((b) => [b.id, b]));

  for (const session of liveSessions) {
    if (session.calendarBlockId && planMap.has(session.calendarBlockId)) {
      const targetId = session.calendarBlockId;
      studiedByBlockId.set(
        targetId,
        (studiedByBlockId.get(targetId) ?? 0) + session.durationSeconds
      );
      if (session.isActive) {
        liveSyncedBlockIds.add(targetId);
      }
      continue;
    }

    if (session.endMinExact <= session.startMinExact || session.durationSeconds <= 0) {
      continue;
    }

    const matchingBlocks = studyPlanBlocks.filter(
      (b) =>
        b.endMin > session.startMinExact &&
        b.startMin < session.endMinExact &&
        (b.subjectId === null || b.subjectId === session.subjectId)
    );
    if (matchingBlocks.length === 0) {
      continue;
    }

    // Partition [session.startMinExact, session.endMinExact] by overlapping block boundaries
    const points = new Set<number>([session.startMinExact, session.endMinExact]);
    for (const b of matchingBlocks) {
      if (b.startMin > session.startMinExact && b.startMin < session.endMinExact) {
        points.add(b.startMin);
      }
      if (b.endMin > session.startMinExact && b.endMin < session.endMinExact) {
        points.add(b.endMin);
      }
    }

    const sortedPoints = [...points].sort((a, b) => a - b);
    const totalSessionSpanMin = Math.max(1e-6, session.endMinExact - session.startMinExact);

    for (let i = 0; i < sortedPoints.length - 1; i++) {
      const segStart = sortedPoints[i];
      const segEnd = sortedPoints[i + 1];
      const mid = (segStart + segEnd) / 2;

      const covering = matchingBlocks.filter((b) => mid >= b.startMin && mid <= b.endMin);
      if (covering.length === 0) continue;

      covering.sort((a, b) => {
        const aExact = session.subjectId !== null && a.subjectId === session.subjectId ? 0 : 1;
        const bExact = session.subjectId !== null && b.subjectId === session.subjectId ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        const aDur = a.endMin - a.startMin;
        const bDur = b.endMin - b.startMin;
        if (aDur !== bDur) return aDur - bDur;
        return a.startMin - b.startMin;
      });

      const winner = covering[0];
      const sliceSeconds = Math.round(
        ((segEnd - segStart) / totalSessionSpanMin) * session.durationSeconds
      );
      studiedByBlockId.set(winner.id, (studiedByBlockId.get(winner.id) ?? 0) + sliceSeconds);

      if (session.isActive && segEnd >= session.endMinExact - 1e-6) {
        liveSyncedBlockIds.add(winner.id);
      }
    }
  }

  const out = new Map<string, BlockSyncSummary>();
  for (const block of studyPlanBlocks) {
    const plannedSeconds = Math.max(0, (block.endMin - block.startMin) * 60);
    const studiedSeconds = studiedByBlockId.get(block.id) ?? 0;
    const remainingSeconds = Math.max(0, plannedSeconds - studiedSeconds);
    const overtimeSeconds = Math.max(0, studiedSeconds - plannedSeconds);
    const progressPct =
      plannedSeconds > 0 ? Math.min(100, Math.round((studiedSeconds / plannedSeconds) * 100)) : 0;

    out.set(block.id, {
      block,
      plannedSeconds,
      studiedSeconds,
      remainingSeconds,
      overtimeSeconds,
      progressPct,
      isCompleted: plannedSeconds > 0 && studiedSeconds >= plannedSeconds,
      isLiveSynced: liveSyncedBlockIds.has(block.id),
    });
  }

  return out;
}

/** Computes live XP totals and remaining window time across the day's 5 schedule blocks. */
export function computeFiveBlockSummaries(
  fiveBlocks: ReadonlyArray<DailyBlock>,
  liveSessions: ReadonlyArray<LiveCalendarSession>,
  nowMinExact: number,
  isToday: boolean
): FiveBlockSyncSummary[] {
  const byCode = new Map<BlockCode, number>();
  for (const s of liveSessions) {
    byCode.set(s.blockCode, (byCode.get(s.blockCode) ?? 0) + s.durationSeconds);
  }

  return fiveBlocks.map((block) => {
    const plannedSeconds = Math.max(0, (block.endMin - block.startMin) * 60);
    const studiedSeconds = byCode.get(block.code) ?? 0;
    const progressPct =
      plannedSeconds > 0 ? Math.min(100, Math.round((studiedSeconds / plannedSeconds) * 100)) : 0;
    const isCurrent = isToday && nowMinExact >= block.startMin && nowMinExact < block.endMin;
    const remainingWindowSeconds = isCurrent
      ? Math.max(0, Math.floor((block.endMin - nowMinExact) * 60))
      : 0;

    return {
      block,
      plannedSeconds,
      studiedSeconds,
      progressPct,
      isCurrent,
      remainingWindowSeconds,
    };
  });
}

/** Resolves the most relevant `BlockSyncSummary` to display inside the Stopwatch Sidebar. */
export function findPreferredActiveBlockSummary(
  blocks: ReadonlyArray<CalendarBlockRow>,
  summaries: Map<string, BlockSyncSummary>,
  activeSession: StopwatchSessionItem | null,
  selectedSubjectId: string,
  nowMinExact: number
): BlockSyncSummary | null {
  if (activeSession?.calendarBlockId) {
    const direct = summaries.get(activeSession.calendarBlockId);
    if (direct) return direct;
  }

  for (const s of summaries.values()) {
    if (s.isLiveSynced) return s;
  }

  const targetSubject = (activeSession?.subjectId ?? selectedSubjectId) || null;
  const candidateId = selectMatchingStudyPlanBlockId(blocks, nowMinExact, targetSubject);
  if (candidateId) {
    return summaries.get(candidateId) ?? null;
  }

  return null;
}

export interface OverlapLayoutSlot {
  colIndex: number;
  colCount: number;
}

/**
 * Computes Notion/Google-Calendar-style side-by-side column assignments for
 * potentially overlapping `[startMin, endMin]` intervals so blocks never hide behind each other.
 */
export function computeIntervalOverlapLayout(
  items: ReadonlyArray<{ id: string; startMin: number; endMin: number }>
): Map<string, OverlapLayoutSlot> {
  const result = new Map<string, OverlapLayoutSlot>();
  if (items.length === 0) {
    return result;
  }

  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  // Split into connected overlapping clusters
  const clusters: Array<typeof sorted> = [];
  let currentCluster: typeof sorted = [];
  let clusterMaxEnd = -Infinity;

  for (const item of sorted) {
    if (currentCluster.length === 0) {
      currentCluster.push(item);
      clusterMaxEnd = item.endMin;
    } else if (item.startMin < clusterMaxEnd) {
      currentCluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assignments: Array<{ id: string; colIndex: number }> = [];

    for (const item of cluster) {
      let assignedCol = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (item.startMin >= colEnds[c]) {
          assignedCol = c;
          colEnds[c] = item.endMin;
          break;
        }
      }
      if (assignedCol === -1) {
        assignedCol = colEnds.length;
        colEnds.push(item.endMin);
      }
      assignments.push({ id: item.id, colIndex: assignedCol });
    }

    const colCount = Math.max(1, colEnds.length);
    for (const a of assignments) {
      result.set(a.id, { colIndex: a.colIndex, colCount });
    }
  }

  return result;
}

export interface LiveStopwatchMetrics {
  liveXpSeconds: number;
  liveLapSeconds: number;
  effectiveNowMs: number;
}

/**
 * Single source of truth for live Stopwatch XP & active session seconds shared
 * by StopwatchSidebar, FocusOverlay, TopStatusBar, and CalendarCanvas so
 * sidebar timers and timeline session bars always agree to the exact second.
 */
export function computeLiveStopwatchState(
  snapshot: {
    todayXpSeconds: number;
    activeSession: StopwatchSessionItem | Pick<StopwatchSessionItem, 'startedAt' | 'durationSeconds'> | null;
  } | null,
  nowMs: number,
  serverClockOffsetMs: number = 0
): LiveStopwatchMetrics {
  const effectiveNowMs = nowMs + serverClockOffsetMs;
  if (!snapshot) {
    return { liveXpSeconds: 0, liveLapSeconds: 0, effectiveNowMs };
  }

  if (!snapshot.activeSession) {
    return {
      liveXpSeconds: Math.max(0, snapshot.todayXpSeconds),
      liveLapSeconds: 0,
      effectiveNowMs,
    };
  }

  const startedAtMs = Date.parse(snapshot.activeSession.startedAt);
  const closedBaseSeconds = Math.max(
    0,
    snapshot.todayXpSeconds - snapshot.activeSession.durationSeconds
  );
  const liveLapSeconds = Number.isFinite(startedAtMs)
    ? Math.max(0, Math.floor((effectiveNowMs - startedAtMs) / 1000))
    : Math.max(0, snapshot.activeSession.durationSeconds);

  return {
    liveXpSeconds: closedBaseSeconds + liveLapSeconds,
    liveLapSeconds,
    effectiveNowMs,
  };
}

/** Converts StopwatchSessionItem[] into CalendarStudySessionItem[] for zero-roundtrip local calendar updates. */
export function stopwatchSessionsToCalendarSessions(
  sessions: ReadonlyArray<StopwatchSessionItem>,
  nowMs: number
): CalendarStudySessionItem[] {
  return sessions.map((s) => {
    const { startMinExact, endMinExact, durationSeconds } = getExactBoundsForDay(
      s.date,
      s.startedAt,
      s.endedAt,
      nowMs
    );
    return {
      id: s.id,
      date: s.date,
      subjectId: s.subjectId,
      calendarBlockId: s.calendarBlockId ?? null,
      blockCode: s.blockCode,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      source: s.source,
      manualReason: s.manualReason,
      notes: s.notes,
      startMin: Math.floor(startMinExact),
      endMin: Math.ceil(endMinExact),
      durationMin: Math.round(durationSeconds / 60),
      isActive: s.isActive,
    };
  });
}

/** Client-safe check whether a one-off or recurring CalendarBlock applies to a Cairo dateKey. */
export function doesCalendarBlockMatchDate(
  block: Pick<CalendarBlockRow, 'date' | 'recurrenceDays'>,
  dateKey: string
): boolean {
  if (block.date === dateKey) return true;
  if (block.date === null && Array.isArray(block.recurrenceDays)) {
    const dow = getWeekdayIndex(dateKey);
    return block.recurrenceDays.includes(dow);
  }
  return false;
}
