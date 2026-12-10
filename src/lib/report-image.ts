import { toScoreSeconds } from './counter';
import {
  buildNightlyReportText,
  computeStudyCompletionPercent,
  formatBlockCodeLabel,
} from './report-format';
import { formatMinutesToHHMM } from './time';
import {
  formatArabicGregorianDate,
  formatSecondsToHHMM,
  getWeekdayNameArabic,
  type BlockCode,
  type NightlyReportPreviewPayload,
  type ReportSubjectBreakdownItem,
  type SubjectItem,
} from './ui-types';

export type { ReportSubjectBreakdownItem };

export interface LiveReportPreviewOptions {
  liveDateKey?: string;
  targetMinutes?: number;
  isExcused?: boolean;
  excuseReason?: string | null;
}

export interface ReportBlockBreakdownItem {
  code: 'block_1' | 'block_2' | 'block_3';
  title: string;
  subtitle: string;
  minutes: number;
  sharePct: number;
  color: string;
}

export interface ReportCardMetrics {
  dateKey: string;
  weekdayArabic: string;
  arabicDateLabel: string;
  /** The dashboard counter (gift + overtime bonus), not raw study time. */
  scoreLabel: string;
  /** Real studied time, kept separate so the report never inflates it. */
  xpLabel: string;
  targetLabel: string;
  percentage: number;
  barPercentage: number;
  wakeLabel: string;
  sleepLabel: string;
  isExcused: boolean;
  excuseReason: string | null;
  isLocked: boolean;
  reportSent: boolean;
  autoPausedAtReport: boolean;
  statusText: string;
  blocks: ReportBlockBreakdownItem[];
  extraMinutes: number;
  neglectCount: number;
  neglectSummaryText: string;
  neglectItems: Array<{
    timeLabel: string;
    blockLabel: string;
    minutesMissed: number;
    reason: string;
  }>;
  manualTotalMinutes: number;
  manualSummaryText: string;
  subjects: ReportSubjectBreakdownItem[];
}

/** Truncates long Canvas text labels cleanly with an ellipsis before measurement. */
export function truncateCanvasLabel(label: string, maxChars: number = 22): string {
  const trimmed = label.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/** Formats canonical download filename for the minimal report image. */
export function formatReportImageFilename(dateKey: string): string {
  return `mizan-report-${dateKey}.png`;
}

/**
 * Derives up-to-date client report statistics (open-session Solo XP, block
 * minutes, percentage, formatted preview text, and matching weekly bar) while
 * leaving already-sent historical/locked reports completely untouched.
 */
export function deriveLiveReportPreview(
  base: NightlyReportPreviewPayload | null,
  liveSessions: ReadonlyArray<{ blockCode: BlockCode; durationSeconds: number }>,
  liveXpSeconds: number,
  options?: LiveReportPreviewOptions
): NightlyReportPreviewPayload | null {
  if (!base) return null;
  if (base.reportSent) return base;
  if (options?.liveDateKey && base.dateKey !== options.liveDateKey) return base;

  const targetMinutes =
    options?.targetMinutes !== undefined &&
    Number.isFinite(options.targetMinutes) &&
    options.targetMinutes > 0
      ? options.targetMinutes
      : base.data.targetMinutes;

  const isExcused = options?.isExcused !== undefined ? options.isExcused : base.data.isExcused;
  const excuseReason =
    options?.excuseReason !== undefined ? options.excuseReason : base.data.excuseReason;

  let blockMinutes = base.data.blockMinutes;
  let extraMinutes = base.data.extraMinutes ?? 0;
  if (liveSessions.length > 0) {
    let b1Sec = 0;
    let b2Sec = 0;
    let b3Sec = 0;
    let extraSec = 0;
    for (const session of liveSessions) {
      const sec = Math.max(0, session.durationSeconds);
      if (session.blockCode === 'block_1') b1Sec += sec;
      else if (session.blockCode === 'block_2') b2Sec += sec;
      else if (session.blockCode === 'block_3') b3Sec += sec;
      else extraSec += sec;
    }
    blockMinutes = {
      block_1: Math.floor(b1Sec / 60),
      block_2: Math.floor(b2Sec / 60),
      block_3: Math.floor(b3Sec / 60),
    };
    extraMinutes = Math.floor(extraSec / 60);
  }

  const soloXpSeconds = Math.max(base.data.soloXpSeconds, Math.max(0, Math.floor(liveXpSeconds)));
  const percentage = computeStudyCompletionPercent(soloXpSeconds, targetMinutes);
  const nextData = {
    ...base.data,
    soloXpSeconds,
    targetMinutes,
    isExcused,
    excuseReason,
    blockMinutes,
    extraMinutes,
  };

  return {
    ...base,
    data: nextData,
    percentage,
    previewText: buildNightlyReportText(nextData),
    weeklyDays: base.weeklyDays.map((day) =>
      day.dateKey === base.dateKey
        ? {
            ...day,
            soloXpSeconds,
            targetMinutes,
            isExcused,
          }
        : day
    ),
  };
}

/**
 * Aggregates study session durations by subject (friend-safe, zero private habits)
 * sorted descending by duration and omitting zero-second buckets.
 */
export function buildSubjectStudyBreakdown(
  sessions: ReadonlyArray<{ subjectId: string | null; durationSeconds: number }>,
  subjects: ReadonlyArray<Pick<SubjectItem, 'id' | 'name' | 'color'>>
): ReportSubjectBreakdownItem[] {
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const totals = new Map<string, { subjectId: string | null; name: string; color: string; seconds: number }>();

  let grandTotal = 0;
  for (const session of sessions) {
    const secs = Math.max(0, Math.floor(session.durationSeconds));
    if (secs <= 0) continue;
    grandTotal += secs;

    const key = session.subjectId ?? '__general__';
    const subj = session.subjectId ? subjectMap.get(session.subjectId) : undefined;
    const prev = totals.get(key);
    if (prev) {
      prev.seconds += secs;
    } else {
      totals.set(key, {
        subjectId: session.subjectId,
        name: subj?.name ?? 'مذاكرة عامة',
        color: subj?.color ?? '#10b981',
        seconds: secs,
      });
    }
  }

  if (grandTotal <= 0) {
    return [];
  }

  return [...totals.values()]
    .sort((a, b) => b.seconds - a.seconds)
    .map((item) => ({
      subjectId: item.subjectId,
      name: item.name,
      color: item.color,
      seconds: item.seconds,
      timeLabel: formatSecondsToHHMM(item.seconds),
      sharePct: Math.round((item.seconds / grandTotal) * 100),
    }));
}

/** Computes privacy-safe display metrics for the minimal shareable report card. */
export function computeReportCardMetrics(
  preview: NightlyReportPreviewPayload,
  subjectBreakdown: ReadonlyArray<ReportSubjectBreakdownItem> = []
): ReportCardMetrics {
  const { data } = preview;
  const scoreLabel = formatSecondsToHHMM(toScoreSeconds(data.soloXpSeconds));
  const xpLabel = formatSecondsToHHMM(data.soloXpSeconds);
  const targetLabel = formatMinutesToHHMM(data.targetMinutes);
  const percentage = Math.max(0, preview.percentage);
  const barPercentage = Math.min(100, percentage);

  const b1 = Math.max(0, data.blockMinutes.block_1);
  const b2 = Math.max(0, data.blockMinutes.block_2);
  const b3 = Math.max(0, data.blockMinutes.block_3);
  const blockSum = Math.max(1, b1 + b2 + b3);

  const blocks: ReportBlockBreakdownItem[] = [
    {
      code: 'block_1',
      title: 'البلوك 1',
      subtitle: 'الصباحي',
      minutes: b1,
      sharePct: Math.round((b1 / blockSum) * 100),
      color: '#3b82f6',
    },
    {
      code: 'block_2',
      title: 'البلوك 2',
      subtitle: 'منتصف اليوم',
      minutes: b2,
      sharePct: Math.round((b2 / blockSum) * 100),
      color: '#64748b',
    },
    {
      code: 'block_3',
      title: 'البلوك 3',
      subtitle: 'المسائي',
      minutes: b3,
      sharePct: Math.round((b3 / blockSum) * 100),
      color: '#14b8a6',
    },
  ];

  const neglectCount = data.neglectLogs.length;
  const manualTotalMinutes = data.manualAdjustments.reduce(
    (acc, item) => acc + Math.max(0, item.minutes),
    0
  );

  return {
    dateKey: data.dateKey,
    weekdayArabic: getWeekdayNameArabic(data.dateKey),
    arabicDateLabel: formatArabicGregorianDate(data.dateKey),
    scoreLabel,
    xpLabel,
    targetLabel,
    percentage,
    barPercentage,
    wakeLabel: data.wakeLabel,
    sleepLabel: data.sleepLabel,
    isExcused: data.isExcused,
    excuseReason: data.excuseReason?.trim() || null,
    isLocked: preview.isLocked,
    reportSent: preview.reportSent,
    autoPausedAtReport: data.autoPausedAtReport,
    statusText: data.isExcused ? 'يوم عذر' : 'يوم التزام',
    blocks,
    extraMinutes: Math.max(0, data.extraMinutes ?? 0),
    neglectCount,
    neglectSummaryText:
      neglectCount === 0 ? '✅ صفر حالات إهمال' : `🚨 ${neglectCount} حالات إهمال`,
    neglectItems: data.neglectLogs.map((item) => ({
      timeLabel: item.timeLabel,
      blockLabel: formatBlockCodeLabel(item.blockCode),
      minutesMissed: item.minutesMissed,
      reason: item.reason,
    })),
    manualTotalMinutes,
    manualSummaryText:
      manualTotalMinutes > 0 ? `⚠️ تعديل يدوي +${manualTotalMinutes} د` : '📝 بدون تعديل يدوي',
    subjects: [...subjectBreakdown].slice(0, 6),
  };
}

interface CanvasPalette {
  canvasBg: string;
  cardBg: string;
  cardBorder: string;
  innerCardBg: string;
  innerCardBorder: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accentStart: string;
  accentEnd: string;
  accentTint: string;
  accentBorder: string;
  accentText: string;
  trackBg: string;
  warnTint: string;
  warnBorder: string;
  warnText: string;
  dangerTint: string;
  dangerBorder: string;
  dangerText: string;
}

const DARK_PALETTE: CanvasPalette = {
  canvasBg: '#08110d',
  cardBg: '#0f1c17',
  cardBorder: '#263b32',
  innerCardBg: '#12231c',
  innerCardBorder: '#2b4438',
  textPrimary: '#f6f2e7',
  textSecondary: '#d3dcd6',
  textMuted: '#9aaba2',
  accentStart: '#1f5c46',
  accentEnd: '#7fc8a9',
  accentTint: 'rgba(127, 200, 169, 0.12)',
  accentBorder: 'rgba(127, 200, 169, 0.34)',
  accentText: '#c9ecdc',
  trackBg: 'rgba(246, 242, 231, 0.1)',
  warnTint: 'rgba(226, 180, 92, 0.12)',
  warnBorder: 'rgba(226, 180, 92, 0.34)',
  warnText: '#f3d99d',
  dangerTint: 'rgba(224, 138, 120, 0.12)',
  dangerBorder: 'rgba(224, 138, 120, 0.34)',
  dangerText: '#f3c4b9',
};

const LIGHT_PALETTE: CanvasPalette = {
  canvasBg: '#f7f3e9',
  cardBg: '#fffdf8',
  cardBorder: '#e3dccb',
  innerCardBg: '#f1ebdd',
  innerCardBorder: '#e3dccb',
  textPrimary: '#13241e',
  textSecondary: '#33473f',
  textMuted: '#6b7a72',
  accentStart: '#1f5c46',
  accentEnd: '#2f7d61',
  accentTint: 'rgba(31, 92, 70, 0.09)',
  accentBorder: 'rgba(31, 92, 70, 0.28)',
  accentText: '#144a38',
  trackBg: 'rgba(19, 36, 30, 0.09)',
  warnTint: 'rgba(217, 164, 65, 0.15)',
  warnBorder: 'rgba(176, 122, 34, 0.34)',
  warnText: '#7a5314',
  dangerTint: 'rgba(169, 74, 56, 0.09)',
  dangerBorder: 'rgba(169, 74, 56, 0.28)',
  dangerText: '#7f3325',
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fillStyle?: string | CanvasGradient,
  strokeStyle?: string,
  lineWidth: number = 1
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/**
 * Renders the minimal friend-safe accountability report card directly onto a 2x Retina HTML5 Canvas
 * after awaiting webfont readiness so Arabic ligatures and numbers export crisply as PNG.
 */
export async function renderReportCardToBlob(
  metrics: ReportCardMetrics,
  theme: 'dark' | 'light' = 'dark'
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('Canvas export is only supported in the browser');
  }

  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    await document.fonts.ready;
  }

  const fontStack =
    getComputedStyle(document.body).fontFamily || 'Cairo, Tajawal, system-ui, sans-serif';
  const palette = theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;

  const visibleSubjects = metrics.subjects.slice(0, 6);
  const hasExcuseBanner = metrics.isExcused;
  const shownNeglects = metrics.neglectItems.slice(0, 2);
  const hasExtraMinutes = metrics.extraMinutes > 0;

  const logicalW = 720;
  const outerPad = 24;
  const innerPad = 28;
  const cardW = logicalW - outerPad * 2;
  const contentW = cardW - innerPad * 2;

  const probeCanvas = document.createElement('canvas');
  const probeCtx = probeCanvas.getContext('2d');
  const subjectRows: Array<Array<{ subj: ReportSubjectBreakdownItem; width: number }>> = [];
  if (visibleSubjects.length > 0 && probeCtx) {
    probeCtx.font = `700 12px ${fontStack}`;
    let currentRow: Array<{ subj: ReportSubjectBreakdownItem; width: number }> = [];
    let rowWidth = 0;
    for (const subj of visibleSubjects) {
      const safeName = truncateCanvasLabel(subj.name, 22);
      const label = `${safeName} • ${subj.timeLabel}`;
      const chipW = probeCtx.measureText(label).width + 32;
      const needed = currentRow.length === 0 ? chipW : chipW + 8;
      if (rowWidth + needed > contentW && currentRow.length > 0) {
        subjectRows.push(currentRow);
        currentRow = [{ subj, width: chipW }];
        rowWidth = chipW;
      } else {
        currentRow.push({ subj, width: chipW });
        rowWidth += needed;
      }
    }
    if (currentRow.length > 0) {
      subjectRows.push(currentRow);
    }
  }

  let cursorY = outerPad + innerPad;
  cursorY += 62; // Header
  if (hasExcuseBanner) cursorY += 50;
  cursorY += 176; // Counter + actual study hero box
  if (subjectRows.length > 0) cursorY += subjectRows.length * 40 + 10;
  cursorY += 118; // 3 Blocks grid
  if (hasExtraMinutes) cursorY += 24;
  cursorY += 60; // Integrity / Wake-Sleep row
  if (shownNeglects.length > 0) cursorY += shownNeglects.length * 26 + 6;
  cursorY += 34; // Watermark footer

  const logicalH = cursorY + outerPad;
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = logicalW * scale;
  canvas.height = logicalH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize Canvas 2D context');
  }

  ctx.scale(scale, scale);

  // 1. Backdrop canvas & main floating card
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, logicalW, logicalH);

  drawRoundRect(
    ctx,
    outerPad,
    outerPad,
    cardW,
    logicalH - outerPad * 2,
    26,
    palette.cardBg,
    palette.cardBorder,
    1.5
  );

  // Subtle emerald/amber radial aura top-right (RTL start)
  const glowGrad = ctx.createRadialGradient(
    logicalW - outerPad - 80,
    outerPad + 60,
    10,
    logicalW - outerPad - 80,
    outerPad + 60,
    260
  );
  glowGrad.addColorStop(
    0,
    metrics.isExcused ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.15)'
  );
  glowGrad.addColorStop(1, 'transparent');
  drawRoundRect(ctx, outerPad, outerPad, cardW, logicalH - outerPad * 2, 26, glowGrad);

  let y = outerPad + innerPad;
  const rightX = logicalW - outerPad - innerPad;
  const leftX = outerPad + innerPad;

  // 2. Header (RTL start: emblem + title/date; end: status badge)
  drawRoundRect(ctx, rightX - 44, y, 44, 44, 14, palette.accentTint, palette.accentBorder, 1);
  ctx.font = `800 22px ${fontStack}`;
  ctx.fillStyle = palette.accentText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  ctx.fillText('م', rightX - 22, y + 23);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 20px ${fontStack}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText('ميزان • التقرير اليومي', rightX - 56, y + 20);

  ctx.font = `600 13px ${fontStack}`;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(`${metrics.arabicDateLabel}  •  ${metrics.dateKey}`, rightX - 56, y + 40);

  // Status pill on left
  const badgeLabel = metrics.isExcused
    ? '● يوم عذر'
    : metrics.reportSent
      ? '🔒 معتمد'
      : '● يوم التزام';
  ctx.font = `700 13px ${fontStack}`;
  const badgeTextW = ctx.measureText(badgeLabel).width;
  const badgeW = badgeTextW + 26;
  drawRoundRect(
    ctx,
    leftX,
    y + 7,
    badgeW,
    30,
    15,
    metrics.isExcused ? palette.warnTint : palette.accentTint,
    metrics.isExcused ? palette.warnBorder : palette.accentBorder,
    1
  );
  ctx.fillStyle = metrics.isExcused ? palette.warnText : palette.accentText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeLabel, leftX + badgeW / 2, y + 22);

  y += 62;

  // Optional excuse reason banner
  if (hasExcuseBanner) {
    drawRoundRect(ctx, leftX, y, contentW, 38, 12, palette.warnTint, palette.warnBorder, 1);
    ctx.font = `600 13px ${fontStack}`;
    ctx.fillStyle = palette.warnText;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const reason = metrics.excuseReason ?? 'عذر مسجل';
    ctx.fillText(`سبب العذر: ${reason.slice(0, 65)}`, rightX - 14, y + 19);
    y += 50;
  }

  // 3. Counter + real study time (the report shows both, never conflated)
  drawRoundRect(ctx, leftX, y, contentW, 158, 20, palette.innerCardBg, palette.innerCardBorder, 1);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'rtl';
  ctx.font = `700 14px ${fontStack}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText('عدّاد المذاكرة', rightX - 20, y + 30);

  // Percentage chip on top-left inside Hero card
  const pctLabel = `${metrics.percentage}%`;
  ctx.font = `800 15px ${fontStack}`;
  const pctW = Math.max(58, ctx.measureText(pctLabel).width + 24);
  drawRoundRect(
    ctx,
    leftX + 20,
    y + 16,
    pctW,
    28,
    14,
    metrics.isExcused ? palette.warnTint : palette.accentTint,
    metrics.isExcused ? palette.warnBorder : palette.accentBorder,
    1
  );
  ctx.fillStyle = metrics.isExcused ? palette.warnText : palette.accentText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'ltr';
  ctx.fillText(pctLabel, leftX + 20 + pctW / 2, y + 30);

  // Giant counter number (LTR so HH:MM renders strictly left-to-right cleanly)
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'ltr';
  ctx.font = `800 46px ${fontStack}`;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText(metrics.scoreLabel, rightX - 20, y + 82);

  // Real study time sits underneath, clearly labelled and never inflating the counter.
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.font = `600 13px ${fontStack}`;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(
    `المذاكرة الفعلية: ${metrics.xpLabel} / ${metrics.targetLabel} • ${metrics.percentage}%`,
    rightX - 20,
    y + 108
  );

  // Sleek Hero Progress Bar (real study progress, not the counter)
  const barX = leftX + 20;
  const barY = y + 124;
  const barW = contentW - 40;
  const barH = 12;
  drawRoundRect(ctx, barX, barY, barW, barH, 6, palette.trackBg);
  if (metrics.barPercentage > 0) {
    const fillW = Math.max(12, Math.round((barW * metrics.barPercentage) / 100));
    const grad = ctx.createLinearGradient(barX + barW - fillW, barY, barX + barW, barY);
    grad.addColorStop(0, metrics.isExcused ? '#f59e0b' : palette.accentEnd);
    grad.addColorStop(1, metrics.isExcused ? '#d97706' : palette.accentStart);
    drawRoundRect(ctx, barX + barW - fillW, barY, fillW, barH, 6, grad);
  }

  y += 176;

  // 4. Subject Time Pills (multi-row RTL wrapped, never clips)
  if (subjectRows.length > 0) {
    ctx.direction = 'rtl';
    ctx.font = `700 12px ${fontStack}`;
    for (const row of subjectRows) {
      let chipCursorX = rightX;
      for (const { subj, width: w } of row) {
        const label = `${truncateCanvasLabel(subj.name, 22)} • ${subj.timeLabel}`;
        drawRoundRect(
          ctx,
          chipCursorX - w,
          y,
          w,
          32,
          11,
          palette.innerCardBg,
          palette.innerCardBorder,
          1
        );
        ctx.beginPath();
        ctx.arc(chipCursorX - 13, y + 16, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = subj.color;
        ctx.fill();

        ctx.fillStyle = palette.textSecondary;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, chipCursorX - 24, y + 16);
        chipCursorX -= w + 8;
      }
      y += 40;
    }
    y += 10;
  }

  // 5. 3-Block Distribution Cards
  const gap = 12;
  const colW = (contentW - gap * 2) / 3;
  metrics.blocks.forEach((blk, idx) => {
    const bx = rightX - (idx + 1) * colW - idx * gap;
    drawRoundRect(ctx, bx, y, colW, 102, 16, palette.innerCardBg, palette.innerCardBorder, 1);

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 13px ${fontStack}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(blk.title, bx + colW - 14, y + 26);

    ctx.font = `600 11px ${fontStack}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(blk.subtitle, bx + colW - 14, y + 44);

    ctx.font = `800 22px ${fontStack}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(`${blk.minutes} د`, bx + colW - 14, y + 74);

    // Mini proportional share bar
    drawRoundRect(ctx, bx + 14, y + 84, colW - 28, 5, 3, palette.trackBg);
    if (blk.minutes > 0 && blk.sharePct > 0) {
      const shareW = Math.max(6, Math.round(((colW - 28) * blk.sharePct) / 100));
      drawRoundRect(ctx, bx + colW - 14 - shareW, y + 84, shareW, 5, 3, blk.color);
    }
  });

  y += 118;

  if (hasExtraMinutes) {
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(`+ وقت إضافي خارج البلوكات (1–3): ${metrics.extraMinutes} دقيقة`, rightX - 6, y + 8);
    y += 24;
  }

  // 6. Integrity & Schedule Row
  drawRoundRect(ctx, leftX, y, contentW, 48, 14, palette.innerCardBg, palette.innerCardBorder, 1);
  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.font = `600 13px ${fontStack}`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText(`☀️ استيقاظ ${metrics.wakeLabel}   •   🌙 نوم ${metrics.sleepLabel}`, rightX - 16, y + 24);

  const integrityText =
    metrics.manualTotalMinutes > 0
      ? `${metrics.neglectSummaryText}  •  تعديل +${metrics.manualTotalMinutes}د`
      : metrics.neglectSummaryText;
  ctx.textAlign = 'left';
  ctx.font = `700 13px ${fontStack}`;
  ctx.fillStyle = metrics.neglectCount > 0 ? palette.dangerText : palette.accentText;
  ctx.fillText(integrityText, leftX + 16, y + 24);

  y += 60;

  // Optional condensed neglect rows (max 2)
  if (shownNeglects.length > 0) {
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = palette.dangerText;
    for (const item of shownNeglects) {
      ctx.fillText(
        `• ${item.timeLabel} (${item.blockLabel}) — ${item.minutesMissed} د: ${item.reason.slice(0, 50)}`,
        rightX - 6,
        y + 10
      );
      y += 26;
    }
    y += 6;
  }

  // 7. Quiet Footer Brand
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 11px ${fontStack}`;
  ctx.fillStyle = palette.textMuted;
  ctx.fillText('ميزان  •  mizan-accountability.vercel.app', logicalW / 2, y + 14);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('تعذر توليد ملف الصورة من المتصفح'));
      }
    }, 'image/png');
  });
}

/** Triggers a direct browser download of the generated PNG blob. */
export function downloadPngBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Copies a PNG blob into the user's system clipboard cleanly when supported. */
export async function copyPngBlobToClipboard(blob: Blob): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }

  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shares the report image via native Web Share API (`navigator.share({ files })`) where supported,
 * automatically falling back to Clipboard PNG copy or PNG file download on desktop browsers.
 */
export async function sharePngBlobOrFallback(
  blob: Blob,
  filename: string,
  shareTitle: string,
  shareText: string
): Promise<'shared' | 'copied' | 'downloaded' | 'cancelled'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    const file = new File([blob], filename, { type: 'image/png' });
    const canShareFiles =
      typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;

    if (canShareFiles) {
      try {
        await navigator.share({
          files: [file],
          title: shareTitle,
          text: shareText,
        });
        return 'shared';
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return 'cancelled';
        }
        // Fall through smoothly to clipboard/download fallback on desktop share errors
      }
    }
  }

  const copied = await copyPngBlobToClipboard(blob);
  if (copied) {
    return 'copied';
  }

  downloadPngBlob(blob, filename);
  return 'downloaded';
}
