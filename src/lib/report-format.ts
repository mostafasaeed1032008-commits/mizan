import { GIFT_SECONDS, toScoreSeconds } from './counter';
import { formatMinutesToHHMM } from './time';
import {
  formatSecondsToHHMM,
  type BlockCode,
  type NightlyReportData,
  type NightlyReportManualAdjustment,
  type NightlyReportNeglectItem,
  type NightlyReportPreviewPayload,
  type ReportPreviewNeglectRow,
  type WeeklyReportDaySummary,
} from './ui-types';

export {
  formatSecondsToHHMM,
  type BlockCode,
  type NightlyReportData,
  type NightlyReportManualAdjustment,
  type NightlyReportNeglectItem,
  type NightlyReportPreviewPayload,
  type ReportPreviewNeglectRow,
  type WeeklyReportDaySummary,
};

/** Returns a friend-safe Arabic label for a 5-Block code without mentioning worship terms. */
export function formatBlockCodeLabel(blockCode: BlockCode): string {
  switch (blockCode) {
    case 'block_1':
      return 'البلوك 1';
    case 'block_2':
      return 'البلوك 2';
    case 'block_3':
      return 'البلوك 3';
    case 'block_4':
      return 'البلوك 4';
    case 'block_5':
      return 'البلوك 5';
  }
}

/** Computes the completion percentage of solo study seconds against target minutes. */
export function computeStudyCompletionPercent(
  soloXpSeconds: number,
  targetMinutes: number
): number {
  if (!Number.isFinite(targetMinutes) || targetMinutes <= 0) {
    return 0;
  }
  const studiedMinutes = Math.max(0, soloXpSeconds) / 60;
  return Math.round((studiedMinutes / targetMinutes) * 100);
}

/**
 * Formats the Arabic nightly accountability report sent to the trusted friend.
 * Strictly includes study XP, schedule boundaries, excuse status, neglect logs,
 * and manual XP adjustments — never private worship habits or top tasks.
 */
export function buildNightlyReportText(data: NightlyReportData): string {
  const xpLabel = formatSecondsToHHMM(data.soloXpSeconds);
  const scoreLabel = formatSecondsToHHMM(toScoreSeconds(data.soloXpSeconds));
  const targetLabel = formatMinutesToHHMM(data.targetMinutes);
  const pct = computeStudyCompletionPercent(data.soloXpSeconds, data.targetMinutes);

  const lines: string[] = [
    `📊 تقرير الميزان الليلي — ${data.dateKey}`,
    `🎯 العدّاد: ${scoreLabel}`,
    `⏱️ المذاكرة الفعلية: ${xpLabel} / ${targetLabel} (${pct}%)`,
    `🎁 العدّاد يبدأ من ${formatSecondsToHHMM(GIFT_SECONDS)}، وكل ساعة بعد 10 ساعات فعلية تُضاعف.`,
    `🗓️ مواعيد اليوم: الاستيقاظ ${data.wakeLabel} | النوم ${data.sleepLabel}`,
  ];

  if (data.isExcused) {
    const reasonText = data.excuseReason?.trim() || 'غير محدد';
    lines.push(`🤒 اليوم: يوم عذر — السبب: ${reasonText}`);
  } else {
    lines.push('✅ حالة اليوم: يوم التزام عادي');
  }

  if (data.autoPausedAtReport) {
    lines.push('⏸ تم إيقاف العداد تلقائياً عند موعد التقرير الليلي');
  }

  lines.push('');
  lines.push('📚 توزيع البلوكات:');
  lines.push(`• البلوك 1 (الصباحي): ${data.blockMinutes.block_1} دقيقة`);
  lines.push(`• البلوك 2 (منتصف اليوم): ${data.blockMinutes.block_2} دقيقة`);
  lines.push(`• البلوك 3 (المسائي): ${data.blockMinutes.block_3} دقيقة`);
  if (typeof data.extraMinutes === 'number' && data.extraMinutes > 0) {
    lines.push(`• وقت إضافي (خارج البلوكات 1–3): ${data.extraMinutes} دقيقة`);
  }

  lines.push('');
  if (data.neglectLogs.length === 0) {
    lines.push('✅ صفر حالات إهمال');
  } else {
    lines.push(`🚨 سجل حالات الإهمال (${data.neglectLogs.length}):`);
    for (const item of data.neglectLogs) {
      lines.push(
        `- ${item.timeLabel} | ${formatBlockCodeLabel(item.blockCode)} | ${item.minutesMissed} دقيقة | ${item.reason}`
      );
    }
  }

  lines.push('');
  if (data.manualAdjustments.length > 0) {
    lines.push('⚠️ تعديل يدوي:');
    for (const adj of data.manualAdjustments) {
      lines.push(`- ${adj.minutes} دقيقة — ${adj.reason}`);
    }
  } else {
    lines.push('📝 التعديلات اليدوية: لا يوجد');
  }

  return lines.join('\n');
}
