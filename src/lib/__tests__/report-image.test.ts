import { describe, expect, it } from 'vitest';
import type { NightlyReportPreviewPayload, SubjectItem } from '../ui-types';
import {
  buildSubjectStudyBreakdown,
  computeReportCardMetrics,
  formatReportImageFilename,
  truncateCanvasLabel,
} from '../report-image';

const SAMPLE_SUBJECTS: SubjectItem[] = [
  { id: 's-chem', key: 'chemistry', name: 'كيمياء', color: '#10b981', sortOrder: 1, isArchived: false },
  { id: 's-phys', key: 'physics', name: 'فيزياء', color: '#3b82f6', sortOrder: 2, isArchived: false },
];

const SAMPLE_PREVIEW: NightlyReportPreviewPayload = {
  dateKey: '2026-11-30',
  percentage: 75,
  previewText: '📊 تقرير الميزان الليلي — 2026-11-30\n...',
  isLocked: false,
  reportSent: false,
  sentAt: null,
  resolvedReportTime: '22:00',
  neglectLogs: [],
  weeklyDays: [],
  data: {
    dateKey: '2026-11-30',
    soloXpSeconds: 16200, // 04:30
    targetMinutes: 360,   // 06:00
    wakeLabel: '04:45',
    sleepLabel: '22:15',
    isExcused: false,
    excuseReason: null,
    autoPausedAtReport: false,
    blockMinutes: {
      block_1: 150,
      block_2: 30,
      block_3: 90,
    },
    neglectLogs: [],
    manualAdjustments: [{ minutes: 20, reason: 'انقطاع كهرباء' }],
  },
};

describe('report-image minimal card metrics & subject aggregation', () => {
  it('aggregates study sessions by subject descending and omits zero-second entries', () => {
    const breakdown = buildSubjectStudyBreakdown(
      [
        { subjectId: 's-chem', durationSeconds: 3600 },
        { subjectId: 's-phys', durationSeconds: 7200 },
        { subjectId: 's-chem', durationSeconds: 1800 },
        { subjectId: null, durationSeconds: 0 },
      ],
      SAMPLE_SUBJECTS
    );

    expect(breakdown).toHaveLength(2);
    expect(breakdown[0]).toMatchObject({
      subjectId: 's-phys',
      name: 'فيزياء',
      seconds: 7200,
      timeLabel: '02:00',
      sharePct: 57,
    });
    expect(breakdown[1]).toMatchObject({
      subjectId: 's-chem',
      name: 'كيمياء',
      seconds: 5400,
      timeLabel: '01:30',
      sharePct: 43,
    });
  });

  it('computes clean metrics, block shares, and privacy-safe labels without worship strings', () => {
    const subjectsBreakdown = buildSubjectStudyBreakdown(
      [{ subjectId: 's-chem', durationSeconds: 16200 }],
      SAMPLE_SUBJECTS
    );
    const metrics = computeReportCardMetrics(SAMPLE_PREVIEW, subjectsBreakdown);

    expect(metrics.xpLabel).toBe('04:30');
    expect(metrics.targetLabel).toBe('06:00');
    expect(metrics.percentage).toBe(75);
    expect(metrics.barPercentage).toBe(75);
    expect(metrics.statusText).toBe('يوم التزام');
    expect(metrics.neglectSummaryText).toBe('✅ صفر حالات إهمال');
    expect(metrics.manualTotalMinutes).toBe(20);
    expect(metrics.blocks).toHaveLength(3);
    expect(metrics.blocks[0].minutes).toBe(150);
    expect(metrics.blocks[0].sharePct).toBe(56);
    expect(formatReportImageFilename('2026-11-30')).toBe('mizan-report-2026-11-30.png');

    const serialized = JSON.stringify(metrics);
    expect(serialized).not.toMatch(/الفجر|الظهر|العصر|المغرب|العشاء|أذكار|قرآن|الوتر|قيام|المسجد|دعاء/);
  });

  it('handles excused day banner and caps barPercentage at 100 while preserving actual percentage', () => {
    const overachieved: NightlyReportPreviewPayload = {
      ...SAMPLE_PREVIEW,
      percentage: 125,
      isLocked: true,
      reportSent: true,
      data: {
        ...SAMPLE_PREVIEW.data,
        soloXpSeconds: 27000,
        isExcused: true,
        excuseReason: 'إرهاق وسفر',
        neglectLogs: [
          {
            timeLabel: '16:10',
            blockCode: 'block_3',
            minutesMissed: 15,
            reason: 'تجاهل التنبيه',
          },
        ],
      },
    };

    const metrics = computeReportCardMetrics(overachieved);
    expect(metrics.percentage).toBe(125);
    expect(metrics.barPercentage).toBe(100);
    expect(metrics.isExcused).toBe(true);
    expect(metrics.statusText).toBe('يوم عذر');
    expect(metrics.excuseReason).toBe('إرهاق وسفر');
    expect(metrics.neglectCount).toBe(1);
    expect(metrics.neglectItems[0].blockLabel).toBe('البلوك 3');
  });

  it('tracks extra-block minutes outside Blocks 1-3 and truncates overly long subject labels for Canvas chips', () => {
    const withExtra: NightlyReportPreviewPayload = {
      ...SAMPLE_PREVIEW,
      data: {
        ...SAMPLE_PREVIEW.data,
        soloXpSeconds: 19800, // 330m total vs 270m in Blocks 1-3 => 60m extra
        extraMinutes: 60,
      },
    };
    const metrics = computeReportCardMetrics(withExtra);
    expect(metrics.extraMinutes).toBe(60);
    expect(truncateCanvasLabel('مراجعة الكيمياء العضوية التفصيلية والباب الرابع كاملاً', 24)).toBe(
      'مراجعة الكيمياء العضوية…'
    );
    expect(truncateCanvasLabel('كيمياء', 24)).toBe('كيمياء');
  });
});
