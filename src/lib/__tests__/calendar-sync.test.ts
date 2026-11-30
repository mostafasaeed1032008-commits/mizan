import { describe, expect, it } from 'vitest';
import type {
  CalendarBlockRow,
  CalendarStudySessionItem,
  DailyBlock,
  StopwatchSessionItem,
} from '../ui-types';
import {
  computeBlockSyncSummaries,
  computeFiveBlockSummaries,
  computeIntervalOverlapLayout,
  computeLiveStopwatchState,
  findPreferredActiveBlockSummary,
  mergeLiveStopwatchIntoDaySessions,
  sessionMinutesToPixelBounds,
  stopwatchSessionsToCalendarSessions,
} from '../calendar-sync';

const DAY_KEY = '2026-11-30';
const PHYS_ID = '11111111-1111-4111-8111-111111111111';
const CHEM_ID = '22222222-2222-4222-8222-222222222222';

const SAMPLE_FIVE_BLOCKS: DailyBlock[] = [
  {
    code: 'block_1',
    title: 'البلوك 1: المذاكرة العميقة',
    startMin: 280,
    endMin: 700,
    priority: 'critical',
    accountability: 'strict',
  },
  {
    code: 'block_2',
    title: 'البلوك 2: المراجعة',
    startMin: 715,
    endMin: 895,
    priority: 'normal',
    accountability: 'subblock_only',
  },
  {
    code: 'block_3',
    title: 'البلوك 3: المساء',
    startMin: 910,
    endMin: 1165,
    priority: 'high',
    accountability: 'strict',
  },
];

describe('calendar-sync real-time 1:1 geometry & block synchronization', () => {
  it('computes exact second-level fractional bounds and injects live active session', () => {
    // Active session started at 09:00:00 Cairo (07:00:00Z)
    // Live now is 09:22:30 Cairo (07:22:30Z) -> 22.5 minutes = 1350 seconds
    const nowMs = Date.parse('2026-11-30T07:22:30.000Z');
    const activeSession: StopwatchSessionItem = {
      id: 'sess-live',
      date: DAY_KEY,
      subjectId: PHYS_ID,
      calendarBlockId: 'blk-phys',
      subjectName: 'فيزياء',
      subjectColor: '#3b82f6',
      blockCode: 'block_1',
      startedAt: '2026-11-30T07:00:00.000Z',
      endedAt: null,
      durationSeconds: 600,
      source: 'stopwatch',
      manualReason: null,
      notes: null,
      lastHeartbeatAt: '2026-11-30T07:10:00.000Z',
      isActive: true,
    };

    const merged = mergeLiveStopwatchIntoDaySessions(DAY_KEY, [], activeSession, nowMs);
    expect(merged).toHaveLength(1);
    expect(merged[0].startMinExact).toBe(540);
    expect(merged[0].endMinExact).toBe(562.5);
    expect(merged[0].durationSeconds).toBe(1350);

    // At 76px/hour, 22.5 minutes MUST occupy exact 28.5px (3/8 of 76px) — never clamped up
    const bounds = sessionMinutesToPixelBounds(merged[0].startMinExact, merged[0].endMinExact, 480, 1440, 76);
    expect(bounds).not.toBeNull();
    expect(bounds!.topPx).toBe(76);
    expect(bounds!.exactHeightPx).toBeCloseTo((22.5 / 60) * 76, 4);
  });

  it('clamps past-midnight live sessions to 1440 Cairo minutes cleanly', () => {
    const pastMidnightNowMs = Date.parse('2026-11-30T22:15:00.000Z'); // 00:15 next day Cairo
    const sessions: CalendarStudySessionItem[] = [
      {
        id: 's-late',
        date: DAY_KEY,
        subjectId: PHYS_ID,
        calendarBlockId: null,
        blockCode: 'block_4',
        startedAt: '2026-11-30T21:30:00.000Z', // 23:30 Cairo
        endedAt: null,
        source: 'stopwatch',
        manualReason: null,
        notes: null,
        startMin: 1410,
        endMin: 1440,
        durationMin: 30,
        isActive: true,
      },
    ];

    const merged = mergeLiveStopwatchIntoDaySessions(DAY_KEY, sessions, null, pastMidnightNowMs);
    expect(merged[0].startMinExact).toBe(1410);
    expect(merged[0].endMinExact).toBe(1440);
    const bounds = sessionMinutesToPixelBounds(merged[0].startMinExact, merged[0].endMinExact, 480, 1440, 76);
    expect(bounds!.exactHeightPx).toBeCloseTo(38, 4);
  });

  it('credits linked calendarBlockId 100% without double-counting overlapping planned blocks', () => {
    const blocks: CalendarBlockRow[] = [
      {
        id: 'blk-phys',
        date: DAY_KEY,
        recurrenceDays: null,
        title: 'مذاكرة فيزياء',
        kind: 'study_plan',
        subjectId: PHYS_ID,
        startMin: 540, // 09:00
        endMin: 660,   // 11:00 (120m = 7200s)
        suppressesMonitoring: false,
        notes: null,
      },
      {
        id: 'blk-generic',
        date: DAY_KEY,
        recurrenceDays: null,
        title: 'مراجعة عامة متداخلة',
        kind: 'study_plan',
        subjectId: null,
        startMin: 570, // 09:30
        endMin: 630,   // 10:30 (60m = 3600s)
        suppressesMonitoring: false,
        notes: null,
      },
      {
        id: 'blk-lesson',
        date: DAY_KEY,
        recurrenceDays: null,
        title: 'درس كيمياء',
        kind: 'lesson',
        subjectId: CHEM_ID,
        startMin: 600,
        endMin: 690,
        suppressesMonitoring: true,
        notes: null,
      },
    ];

    // Session 1: directly linked to blk-phys even though started 20m late (09:20..10:05 = 45m = 2700s)
    // Session 2: unlinked session overlapping blk-phys & blk-generic (10:15..10:45 = 30m = 1800s), subject PHYS_ID
    const nowMs = Date.parse('2026-11-30T08:45:00.000Z'); // 10:45 Cairo
    const sessions: CalendarStudySessionItem[] = [
      {
        id: 's1',
        date: DAY_KEY,
        subjectId: PHYS_ID,
        calendarBlockId: 'blk-phys',
        blockCode: 'block_1',
        startedAt: '2026-11-30T07:20:00.000Z', // 09:20 Cairo
        endedAt: '2026-11-30T08:05:00.000Z',   // 10:05 Cairo
        source: 'stopwatch',
        manualReason: null,
        notes: null,
        startMin: 560,
        endMin: 605,
        durationMin: 45,
        isActive: false,
      },
      {
        id: 's2',
        date: DAY_KEY,
        subjectId: PHYS_ID,
        calendarBlockId: null,
        blockCode: 'block_1',
        startedAt: '2026-11-30T08:15:00.000Z', // 10:15 Cairo
        endedAt: null,                          // live until 10:45 Cairo (30m)
        source: 'stopwatch',
        manualReason: null,
        notes: null,
        startMin: 615,
        endMin: 645,
        durationMin: 30,
        isActive: true,
      },
    ];

    const live = mergeLiveStopwatchIntoDaySessions(DAY_KEY, sessions, null, nowMs);
    const summaries = computeBlockSyncSummaries(blocks, live);

    // Lesson block is never credited with study XP
    expect(summaries.has('blk-lesson')).toBe(false);

    // blk-phys gets s1 (2700s) + full s2 (1800s via subject-match precedence) = 4500s (75m of 120m)
    const physSummary = summaries.get('blk-phys')!;
    expect(physSummary.studiedSeconds).toBe(4500);
    expect(physSummary.plannedSeconds).toBe(7200);
    expect(physSummary.progressPct).toBe(63);
    expect(physSummary.remainingSeconds).toBe(2700);
    expect(physSummary.isLiveSynced).toBe(true);

    // blk-generic must NOT double-count s1 or s2 since both were allocated cleanly elsewhere
    const genericSummary = summaries.get('blk-generic')!;
    expect(genericSummary.studiedSeconds).toBe(0);
    expect(genericSummary.isLiveSynced).toBe(false);

    const fiveSummaries = computeFiveBlockSummaries(SAMPLE_FIVE_BLOCKS, live, 645, true);
    expect(fiveSummaries[0].studiedSeconds).toBe(4500);
    expect(fiveSummaries[0].isCurrent).toBe(true);
    expect(fiveSummaries[0].remainingWindowSeconds).toBe((700 - 645) * 60);

    const target = findPreferredActiveBlockSummary(blocks, summaries, null, PHYS_ID, 645);
    expect(target?.block.id).toBe('blk-phys');
  });

  it('marks only the currently active block (not earlier ended blocks) as isLiveSynced across multi-block sessions', () => {
    const blocks: CalendarBlockRow[] = [
      {
        id: 'blk-morning',
        date: DAY_KEY,
        recurrenceDays: null,
        title: 'حصة صباحية أولى',
        kind: 'study_plan',
        subjectId: PHYS_ID,
        startMin: 540, // 09:00
        endMin: 600,   // 10:00
        suppressesMonitoring: false,
        notes: null,
      },
      {
        id: 'blk-midday',
        date: DAY_KEY,
        recurrenceDays: null,
        title: 'حصة ثانية ممتدة',
        kind: 'study_plan',
        subjectId: PHYS_ID,
        startMin: 600, // 10:00
        endMin: 660,   // 11:00
        suppressesMonitoring: false,
        notes: null,
      },
    ];

    // Unlinked session spanning 09:30..10:30 Cairo
    const nowMs = Date.parse('2026-11-30T08:30:00.000Z'); // 10:30 Cairo
    const sessions: CalendarStudySessionItem[] = [
      {
        id: 's-span',
        date: DAY_KEY,
        subjectId: PHYS_ID,
        calendarBlockId: null,
        blockCode: 'block_1',
        startedAt: '2026-11-30T07:30:00.000Z', // 09:30 Cairo
        endedAt: null,
        source: 'stopwatch',
        manualReason: null,
        notes: null,
        startMin: 570,
        endMin: 630,
        durationMin: 60,
        isActive: true,
      },
    ];

    const live = mergeLiveStopwatchIntoDaySessions(DAY_KEY, sessions, null, nowMs);
    const summaries = computeBlockSyncSummaries(blocks, live);

    // Morning block already ended at 10:00 -> must NOT be marked isLiveSynced
    expect(summaries.get('blk-morning')!.studiedSeconds).toBe(1800);
    expect(summaries.get('blk-morning')!.isLiveSynced).toBe(false);

    // Midday block is currently touching `now` (10:30) -> MUST be isLiveSynced
    expect(summaries.get('blk-midday')!.studiedSeconds).toBe(1800);
    expect(summaries.get('blk-midday')!.isLiveSynced).toBe(true);

    // Preferred active target resolves to blk-midday, not the expired blk-morning
    const activeTarget = findPreferredActiveBlockSummary(blocks, summaries, null, PHYS_ID, 630);
    expect(activeTarget?.block.id).toBe('blk-midday');
  });

  it('computes Notion-style column overlap layout so overlapping blocks never cover each other', () => {
    const layout = computeIntervalOverlapLayout([
      { id: 'a', startMin: 540, endMin: 660 }, // 09:00..11:00
      { id: 'b', startMin: 570, endMin: 630 }, // 09:30..10:30 (overlaps a)
      { id: 'c', startMin: 630, endMin: 690 }, // 10:30..11:30 (overlaps a, reuses b's column!)
      { id: 'd', startMin: 720, endMin: 780 }, // 12:00..13:00 (standalone cluster)
    ]);

    expect(layout.get('a')).toEqual({ colIndex: 0, colCount: 2 });
    expect(layout.get('b')).toEqual({ colIndex: 1, colCount: 2 });
    expect(layout.get('c')).toEqual({ colIndex: 1, colCount: 2 });
    expect(layout.get('d')).toEqual({ colIndex: 0, colCount: 1 });
  });

  it('computes single-source live XP & lap seconds synced seamlessly between Sidebar and Calendar', () => {
    const t0 = Date.parse('2026-11-30T07:00:00.000Z');
    const liveSnap = computeLiveStopwatchState(
      {
        todayXpSeconds: 1800, // 1200 closed + 600 open at server snapshot
        activeSession: {
          id: 'open-1',
          date: DAY_KEY,
          subjectId: PHYS_ID,
          calendarBlockId: null,
          blockCode: 'block_1',
          startedAt: '2026-11-30T06:50:00.000Z',
          endedAt: null,
          durationSeconds: 600,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: '2026-11-30T07:00:00.000Z',
          isActive: true,
        },
      },
      // Client clock matches server + 45s elapsed
      t0 + 45_000,
      0
    );

    expect(liveSnap.liveLapSeconds).toBe(645);
    expect(liveSnap.liveXpSeconds).toBe(1845);
    expect(liveSnap.effectiveNowMs).toBe(t0 + 45_000);

    // Even if client clock is skewed behind server by 120s, skew compensation keeps liveLap consistent
    const skewedSnap = computeLiveStopwatchState(
      {
        todayXpSeconds: 1800,
        activeSession: {
          id: 'open-1',
          date: DAY_KEY,
          subjectId: PHYS_ID,
          calendarBlockId: null,
          blockCode: 'block_1',
          startedAt: '2026-11-30T06:50:00.000Z',
          endedAt: null,
          durationSeconds: 600,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: '2026-11-30T07:00:00.000Z',
          isActive: true,
        },
      },
      t0 - 120_000, // client wall clock 2m behind
      120_000       // serverClockOffsetMs = +120s
    );
    expect(skewedSnap.liveLapSeconds).toBe(600);
    expect(skewedSnap.liveXpSeconds).toBe(1800);

    const mapped = stopwatchSessionsToCalendarSessions(
      [
        {
          id: 'open-1',
          date: DAY_KEY,
          subjectId: PHYS_ID,
          calendarBlockId: null,
          subjectName: 'فيزياء',
          subjectColor: '#3b82f6',
          blockCode: 'block_1',
          startedAt: '2026-11-30T06:50:00.000Z', // 08:50 Cairo (530)
          endedAt: null,
          durationSeconds: 600,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: '2026-11-30T07:00:00.000Z',
          isActive: true,
        },
      ],
      t0
    );
    expect(mapped[0]).toMatchObject({
      id: 'open-1',
      startMin: 530,
      endMin: 540,
      durationMin: 10,
      isActive: true,
    });
  });
});
