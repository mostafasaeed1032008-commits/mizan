import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type CSSProperties, type ReactElement } from 'react';
import { ImageResponse } from 'next/og';
import {
  computeReportCardMetrics,
  truncateCanvasLabel,
  type ReportCardMetrics,
} from './report-image';
import type {
  NightlyReportPreviewPayload,
  ReportSubjectBreakdownItem,
} from './ui-types';

let cachedFonts: { regular: Buffer; bold: Buffer } | null = null;

function loadCairoFonts(): { regular: Buffer; bold: Buffer } {
  if (cachedFonts) return cachedFonts;
  const fontsDir = join(process.cwd(), 'src', 'assets', 'fonts');
  cachedFonts = {
    regular: readFileSync(join(fontsDir, 'Cairo-Regular.ttf')),
    bold: readFileSync(join(fontsDir, 'Cairo-Bold.ttf')),
  };
  return cachedFonts;
}

/**
 * Renders an Arabic RTL phrase in Satori using `flexDirection: 'row-reverse'`
 * token ordering so words read right-to-left accurately without UAX#9 reversals.
 */
function rtlTextRow(
  phrase: string,
  style: CSSProperties = {},
  gapPx: number = 6
): ReactElement {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  return createElement(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'row-reverse',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        gap: `${gapPx}px`,
        direction: 'ltr',
        ...style,
      },
    },
    words.map((word, index) =>
      createElement('span', { key: `${index}-${word}` }, word)
    )
  );
}

/**
 * Generates a minimal dark-mode PNG screenshot buffer for Telegram delivery
 * and `/api/reports/image` archival downloads (zero private worship data).
 */
export async function renderServerReportCardPng(
  preview: NightlyReportPreviewPayload,
  subjectBreakdown?: ReadonlyArray<ReportSubjectBreakdownItem>
): Promise<Buffer> {
  const metrics: ReportCardMetrics = computeReportCardMetrics(
    preview,
    subjectBreakdown ?? preview.subjectBreakdown ?? []
  );
  const { regular, bold } = loadCairoFonts();

  const accentHex = metrics.isExcused ? '#f59e0b' : '#7fc8a9';
  const accentTextHex = metrics.isExcused ? '#fcd34d' : '#c9ecdc';
  const accentBorderHex = metrics.isExcused
    ? 'rgba(245,158,11,0.45)'
    : 'rgba(127,200,169,0.45)';
  const accentBgHex = metrics.isExcused
    ? 'rgba(245,158,11,0.14)'
    : 'rgba(127,200,169,0.14)';

  const hasSubjects = metrics.subjects.length > 0;
  const hasExcuse = metrics.isExcused;
  const hasExtra = metrics.extraMinutes > 0;
  const neglectLines = metrics.neglectItems.slice(0, 2);
  const height =
    604 +
    (hasExcuse ? 56 : 0) +
    (hasSubjects ? 54 : 0) +
    (hasExtra ? 34 : 0) +
    neglectLines.length * 32;

  const blocksRtl = [...metrics.blocks];

  const tree = createElement(
    'div',
    {
      style: {
        width: '100%',
        height: '100%',
        display: 'flex',
        backgroundColor: '#08110d',
        padding: '32px',
        fontFamily: 'Cairo',
        color: '#f6f2e7',
        direction: 'ltr',
      },
    },
    createElement(
      'div',
      {
        style: {
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#0f1c17',
          border: '1px solid #263b32',
          borderRadius: '28px',
          padding: '34px 38px',
        },
      },
      // 1. Header row (RTL: logo+title on right, badges on left)
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'row-reverse',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '16px',
          },
        },
        // Right side: Logo + Title
        createElement(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'row-reverse',
              alignItems: 'center',
              gap: '14px',
            },
          },
          createElement(
            'div',
            {
              style: {
                width: '52px',
                height: '52px',
                borderRadius: '16px',
                backgroundColor: 'rgba(127,200,169,0.15)',
                border: '1.5px solid rgba(127,200,169,0.45)',
                color: '#7fc8a9',
                fontSize: '26px',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              },
            },
            'م'
          ),
          createElement(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
              },
            },
            rtlTextRow('ميزان • التقرير اليومي', {
              fontSize: '24px',
              fontWeight: 700,
              color: '#f6f2e7',
            }),
            createElement(
              'div',
              {
                style: {
                  display: 'flex',
                  flexDirection: 'row-reverse',
                  alignItems: 'center',
                  gap: '8px',
                  marginTop: '2px',
                  fontSize: '15px',
                  color: '#9aaba2',
                },
              },
              rtlTextRow(metrics.arabicDateLabel, { fontSize: '15px', color: '#9aaba2' }, 5),
              createElement('span', null, '•'),
              createElement('span', null, metrics.dateKey)
            )
          )
        ),
        // Left side: Status + Locked pills
        createElement(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: '8px',
            },
          },
          createElement(
            'div',
            {
              style: {
                display: 'flex',
                padding: '7px 16px',
                borderRadius: '999px',
                backgroundColor: accentBgHex,
                border: `1.5px solid ${accentBorderHex}`,
                color: accentTextHex,
                fontSize: '15px',
                fontWeight: 700,
              },
            },
            rtlTextRow(metrics.isExcused ? 'يوم عذر' : 'يوم التزام', {
              fontSize: '15px',
              fontWeight: 700,
              color: accentTextHex,
            })
          ),
          metrics.reportSent
            ? createElement(
                'div',
                {
                  style: {
                    display: 'flex',
                    padding: '7px 14px',
                    borderRadius: '999px',
                    backgroundColor: '#172a23',
                    border: '1px solid #2b4438',
                    color: '#d3dcd6',
                    fontSize: '14px',
                    fontWeight: 700,
                  },
                },
                rtlTextRow('معتمد', { fontSize: '14px', fontWeight: 700, color: '#d3dcd6' })
              )
            : null
        )
      ),

      // Optional excuse banner
      hasExcuse
        ? createElement(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'row-reverse',
                padding: '10px 16px',
                borderRadius: '16px',
                backgroundColor: 'rgba(245,158,11,0.12)',
                border: '1px solid rgba(245,158,11,0.35)',
                color: '#fde68a',
                fontSize: '15px',
                fontWeight: 700,
              },
            },
            rtlTextRow(
              `سبب العذر — ${truncateCanvasLabel(metrics.excuseReason ?? 'عذر مسجل', 48)}`,
              { fontSize: '15px', fontWeight: 700, color: '#fde68a' }
            )
          )
        : null,

      // 2. Hero Solo XP Focus Card
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            backgroundColor: '#12231c',
            border: '1px solid #2b4438',
            borderRadius: '22px',
            padding: '22px 26px',
            gap: '14px',
          },
        },
        createElement(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'row-reverse',
              justifyContent: 'space-between',
              alignItems: 'center',
            },
          },
            rtlTextRow('عدّاد المذاكرة', {
              fontSize: '17px',
              fontWeight: 700,
              color: '#d3dcd6',
            }),
          createElement(
            'span',
            {
              style: {
                padding: '4px 14px',
                borderRadius: '999px',
                backgroundColor: accentBgHex,
                border: `1.5px solid ${accentBorderHex}`,
                color: accentTextHex,
                fontSize: '17px',
                fontWeight: 700,
              },
            },
            `${metrics.percentage}%`
          )
        ),
        createElement(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'baseline',
              gap: '12px',
            },
          },
          createElement(
            'span',
            { style: { fontSize: '56px', fontWeight: 700, color: '#f6f2e7', lineHeight: 1.05 } },
            metrics.scoreLabel
          )
        ),
        rtlTextRow(
          `المذاكرة الفعلية: ${metrics.xpLabel} / ${metrics.targetLabel} • ${metrics.percentage}%`,
          { fontSize: '16px', fontWeight: 600, color: '#9aaba2' }
        ),
        createElement(
          'div',
          {
            style: {
              width: '100%',
              height: '14px',
              borderRadius: '999px',
              backgroundColor: 'rgba(255,255,255,0.1)',
              display: 'flex',
              overflow: 'hidden',
            },
          },
          createElement('div', {
            style: {
              width: `${metrics.barPercentage}%`,
              height: '100%',
              borderRadius: '999px',
              backgroundColor: accentHex,
            },
          })
        )
      ),

      // 3. Studied Subjects Chips (optional)
      hasSubjects
        ? createElement(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'row-reverse',
                flexWrap: 'wrap',
                gap: '10px',
              },
            },
            metrics.subjects.slice(0, 6).map((subj) =>
              createElement(
                'div',
                {
                  key: subj.subjectId ?? subj.name,
                  style: {
                    display: 'flex',
                    flexDirection: 'row-reverse',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '7px 14px',
                    borderRadius: '14px',
                    backgroundColor: '#12231c',
                    border: '1px solid #2b4438',
                    fontSize: '15px',
                    fontWeight: 700,
                  },
                },
                createElement('div', {
                  style: {
                    width: '10px',
                    height: '10px',
                    borderRadius: '999px',
                    backgroundColor: subj.color,
                  },
                }),
                rtlTextRow(
                  truncateCanvasLabel(subj.name, 20),
                  { fontSize: '15px', fontWeight: 700, color: '#e7efe9' },
                  5
                ),
                createElement(
                  'span',
                  { style: { color: '#9aaba2', fontSize: '14px', fontWeight: 700 } },
                  subj.timeLabel
                )
              )
            )
          )
        : null,

      // 4. Three Blocks Grid (RTL right->left: block_1, block_2, block_3)
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'row-reverse',
            gap: '14px',
          },
        },
        blocksRtl.map((blk) =>
          createElement(
            'div',
            {
              key: blk.code,
              style: {
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                backgroundColor: '#12231c',
                border: '1px solid #2b4438',
                borderRadius: '18px',
                padding: '16px 18px',
                gap: '8px',
              },
            },
            rtlTextRow(blk.title, { fontSize: '16px', fontWeight: 700, color: '#e7efe9' }),
            rtlTextRow(blk.subtitle, { fontSize: '13px', fontWeight: 400, color: '#9aaba2' }),
            createElement(
              'div',
              {
                style: {
                  display: 'flex',
                  flexDirection: 'row-reverse',
                  alignItems: 'baseline',
                  gap: '6px',
                },
              },
              createElement(
                'span',
                { style: { fontSize: '26px', fontWeight: 700, color: '#f6f2e7' } },
                String(blk.minutes)
              ),
              createElement(
                'span',
                { style: { fontSize: '14px', fontWeight: 400, color: '#9aaba2' } },
                'دقيقة'
              )
            ),
            createElement(
              'div',
              {
                style: {
                  width: '100%',
                  height: '7px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(255,255,255,0.1)',
                  display: 'flex',
                },
              },
              createElement('div', {
                style: {
                  width: `${blk.minutes > 0 ? Math.max(8, blk.sharePct) : 0}%`,
                  height: '100%',
                  borderRadius: '999px',
                  backgroundColor: blk.color,
                },
              })
            )
          )
        )
      ),

      hasExtra
        ? createElement(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'row-reverse',
                alignItems: 'center',
                gap: '6px',
              },
            },
            rtlTextRow('وقت إضافي خارج البلوكات', {
              fontSize: '14px',
              fontWeight: 700,
              color: '#9aaba2',
            }, 4),
            createElement(
              'span',
              { style: { fontSize: '14px', fontWeight: 700, color: '#c9ecdc' } },
              `+${metrics.extraMinutes}`
            ),
            rtlTextRow('دقيقة', {
              fontSize: '14px',
              fontWeight: 700,
              color: '#9aaba2',
            }, 4)
          )
        : null,

      // 5. Schedule & Integrity Footer
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'row-reverse',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '14px 18px',
            borderRadius: '18px',
            backgroundColor: '#12231c',
            border: '1px solid #2b4438',
          },
        },
        createElement(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'row-reverse',
              alignItems: 'center',
              gap: '8px',
              fontSize: '14px',
              color: '#d3dcd6',
              fontWeight: 700,
            },
          },
          rtlTextRow('استيقاظ', { fontSize: '14px', fontWeight: 700, color: '#d3dcd6' }),
          createElement('span', null, metrics.wakeLabel),
          createElement('span', null, '•'),
          rtlTextRow('نوم', { fontSize: '14px', fontWeight: 700, color: '#d3dcd6' }),
          createElement('span', null, metrics.sleepLabel)
        ),
        rtlTextRow(
          metrics.neglectCount === 0
            ? 'صفر حالات إهمال'
            : `${metrics.neglectCount} حالات إهمال`,
          {
            fontSize: '14px',
            fontWeight: 700,
            color: metrics.neglectCount > 0 ? '#f3c4b9' : '#c9ecdc',
          }
        )
      ),

      // Condensed Neglect Lines if any
      neglectLines.length > 0
        ? createElement(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '4px',
              },
            },
            neglectLines.map((item) =>
              rtlTextRow(
                `${item.timeLabel} (${item.blockLabel}) — ${item.minutesMissed} د: ${truncateCanvasLabel(item.reason, 36)}`,
                { fontSize: '13px', fontWeight: 400, color: '#f3c4b9' },
                5
              )
            )
          )
        : null,

      // Quiet footer watermark
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'center',
            fontSize: '13px',
            color: '#6b7a72',
          },
        },
        'mizan-accountability.vercel.app'
      )
    )
  );

  const response = new ImageResponse(tree, {
    width: 960,
    height,
    fonts: [
      { name: 'Cairo', data: regular, style: 'normal', weight: 400 },
      { name: 'Cairo', data: bold, style: 'normal', weight: 700 },
    ],
  });

  return Buffer.from(await response.arrayBuffer());
}
