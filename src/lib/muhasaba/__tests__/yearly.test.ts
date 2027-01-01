import { describe, expect, it } from 'vitest';
import { buildYearlySummaryFromRows, computePeriodTotalDays } from '../yearly';

describe('muhasaba yearly summary aggregator', () => {
  it('excludes unmentioned/not_applicable from averages, uses full period days for coverage, and separates minimalDays', () => {
    const summary = buildYearlySummaryFromRows({
      periodPrefix: '2026-12',
      standards: [
        { id: 's1', slug: 'worship', title: 'العبادات', isArchived: false },
        { id: 's2', slug: 'study', title: 'المذاكرة والإنجاز', isArchived: false },
      ],
      branches: [
        { id: 'b1', standardId: 's1', slug: 'prayer', title: 'الصلاة', isArchived: false },
        { id: 'b2', standardId: 's2', slug: 'studying', title: 'المذاكرة', isArchived: false },
      ],
      reports: [
        { id: 'r1', date: '2026-12-01', status: 'evaluated' },
        { id: 'r2', date: '2026-12-02', status: 'evaluated' },
        { id: 'r3', date: '2026-12-03', status: 'minimal' },
        { id: 'r4', date: '2026-11-30', status: 'evaluated' }, // outside period
      ],
      scores: [
        { reportId: 'r1', date: '2026-12-01', branchId: 'b1', state: 'scored', score: 8 },
        { reportId: 'r2', date: '2026-12-02', branchId: 'b1', state: 'scored', score: 6 },
        { reportId: 'r2', date: '2026-12-02', branchId: 'b2', state: 'unmentioned', score: null },
        { reportId: 'r3', date: '2026-12-03', branchId: 'b2', state: 'not_applicable', score: null },
      ],
      problems: [
        { id: 'p1', title: 'التشتت', status: 'resolved', openedDate: '2026-12-01', resolvedDate: '2026-12-10' },
        { id: 'p2', title: 'قيد المعالجة', status: 'active', openedDate: '2026-12-05', resolvedDate: null },
        // Opened in Dec but resolved in Jan -> must NOT be counted in Dec.
        { id: 'p3', title: 'مشكلة عابرة', status: 'resolved', openedDate: '2026-12-28', resolvedDate: '2027-01-03' },
      ],
    });

    expect(summary.periodTotalDays).toBe(31);
    expect(summary.trackedDays).toBe(3);
    expect(summary.fullEvaluatedDays).toBe(2);
    expect(summary.minimalDays).toBe(1);
    expect(summary.standards[0].avgScore).toBe(7);
    expect(summary.standards[0].branches[0].coveragePct).toBe(6); // 2 of 31 days in Dec
    expect(summary.standards[0].branches[0].trackedCoveragePct).toBe(67); // 2 of 3 tracked days
    expect(summary.standards[1].avgScore).toBeNull(); // never 0
    expect(summary.resolvedProblems).toHaveLength(1);
    expect(summary.resolvedProblems[0].title).toBe('التشتت');
  });

  it('computes exact calendar days across leap and non-leap years and months', () => {
    expect(computePeriodTotalDays('2024')).toBe(366);
    expect(computePeriodTotalDays('2026')).toBe(365);
    expect(computePeriodTotalDays('2024-02')).toBe(29);
    expect(computePeriodTotalDays('2026-02')).toBe(28);
    expect(computePeriodTotalDays('2026-11')).toBe(30);
    expect(computePeriodTotalDays('2026-12')).toBe(31);
  });
});
