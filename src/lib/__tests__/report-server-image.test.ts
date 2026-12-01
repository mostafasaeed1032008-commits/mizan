import { describe, expect, it } from 'vitest';
import { renderServerReportCardPng } from '../report-server-image';
import type { NightlyReportPreviewPayload } from '../ui-types';

describe('server-side minimal report PNG renderer', () => {
  it('renders a valid PNG buffer with bundled Cairo fonts for Tuesday report data', async () => {
    const sample: NightlyReportPreviewPayload = {
      dateKey: '2026-12-01',
      percentage: 79,
      previewText: 'تقرير الميزان الليلي',
      isLocked: true,
      reportSent: true,
      sentAt: '2026-12-01T21:15:00.000Z',
      resolvedReportTime: '21:01',
      neglectLogs: [],
      weeklyDays: [],
      subjectBreakdown: [
        {
          subjectId: 'phy',
          name: 'فيزياء',
          color: '#3b82f6',
          seconds: 19616,
          timeLabel: '05:26',
          sharePct: 69,
        },
        {
          subjectId: 'eng',
          name: 'لغة إنجليزية',
          color: '#10b981',
          seconds: 8664,
          timeLabel: '02:25',
          sharePct: 31,
        },
      ],
      data: {
        dateKey: '2026-12-01',
        soloXpSeconds: 28280,
        targetMinutes: 600,
        wakeLabel: '04:46',
        sleepLabel: '21:16',
        isExcused: false,
        excuseReason: null,
        autoPausedAtReport: false,
        blockMinutes: { block_1: 0, block_2: 122, block_3: 171 },
        extraMinutes: 177,
        neglectLogs: [],
        manualAdjustments: [],
      },
    };

    const png = await renderServerReportCardPng(sample);
    expect(Buffer.isBuffer(png)).toBe(true);
    expect(png.byteLength).toBeGreaterThan(10_000);
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });
});
