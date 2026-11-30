import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  appSettings,
  dailyReports,
  getDb,
  neglectLogs,
  prayerDays,
  studySessions,
  type BlockCode,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import { ensurePrayerDay } from './prayer-day-service';
import {
  addDaysToDateKey,
  formatMinutesToHHMM,
  getCairoDateKey,
  getCairoMinutes,
  parseHHMM,
} from './time';

export interface NightlyReportNeglectItem {
  timeLabel: string;
  blockCode: BlockCode;
  minutesMissed: number;
  reason: string;
}

export interface NightlyReportManualAdjustment {
  minutes: number;
  reason: string;
}

export interface NightlyReportData {
  dateKey: string;
  soloXpSeconds: number;
  targetMinutes: number;
  wakeLabel: string;
  sleepLabel: string;
  isExcused: boolean;
  excuseReason: string | null;
  autoPausedAtReport: boolean;
  blockMinutes: {
    block_1: number;
    block_2: number;
    block_3: number;
  };
  extraMinutes?: number;
  neglectLogs: NightlyReportNeglectItem[];
  manualAdjustments: NightlyReportManualAdjustment[];
}

export interface ReportPreviewNeglectRow {
  id: string;
  date: string;
  blockCode: BlockCode;
  detectedAt: string;
  timeLabel: string;
  minutesMissed: number;
  reason: string;
  friendAlerted: boolean;
}

export interface WeeklyReportDaySummary {
  dateKey: string;
  soloXpSeconds: number;
  targetMinutes: number;
  isExcused: boolean;
  neglectCount: number;
}

export interface NightlyReportPreviewPayload {
  dateKey: string;
  data: NightlyReportData;
  percentage: number;
  previewText: string;
  isLocked: boolean;
  reportSent: boolean;
  sentAt: string | null;
  resolvedReportTime: string;
  neglectLogs: ReportPreviewNeglectRow[];
  weeklyDays: WeeklyReportDaySummary[];
}

export interface ReportBuilderOptions {
  db?: Database;
  now?: Date;
  autoPausedAtReport?: boolean;
  fetchImpl?: typeof fetch;
}

/** Error thrown when report preview parameters fail validation. */
export class ReportValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ReportValidationError';
  }
}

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

/** Formats non-negative integer seconds as zero-padded HH:MM. */
export function formatSecondsToHHMM(seconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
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

/** Resolves the nightly report trigger minute-of-day from app settings and sleep time. */
export function resolveNightlyReportMinutes(
  reportMode: 'before_sleep' | 'fixed',
  reportFixedTime: string,
  sleepMin: number
): number {
  const beforeSleepMinutes = Math.min(1435, Math.max(0, sleepMin - 15));
  if (reportMode === 'fixed') {
    try {
      return parseHHMM(reportFixedTime);
    } catch {
      return beforeSleepMinutes;
    }
  }
  return beforeSleepMinutes;
}

/**
 * Formats the Arabic nightly accountability report sent to the trusted friend.
 * Strictly includes study XP, schedule boundaries, excuse status, neglect logs,
 * and manual XP adjustments — never private worship habits or top tasks.
 */
export function buildNightlyReportText(data: NightlyReportData): string {
  const xpLabel = formatSecondsToHHMM(data.soloXpSeconds);
  const targetLabel = formatMinutesToHHMM(data.targetMinutes);
  const pct = computeStudyCompletionPercent(data.soloXpSeconds, data.targetMinutes);

  const lines: string[] = [
    `📊 تقرير الميزان الليلي — ${data.dateKey}`,
    `⏱️ صافي المذاكرة الفردية (Solo XP): ${xpLabel} / ${targetLabel} (${pct}%)`,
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

function computeSessionSeconds(
  startedAt: Date,
  endedAt: Date | null,
  now: Date
): number {
  const effectiveEnd = endedAt ?? now;
  return Math.max(0, Math.floor((effectiveEnd.getTime() - startedAt.getTime()) / 1000));
}

function validateDateKeyOrThrow(dateKey: string): string {
  try {
    return addDaysToDateKey(dateKey, 0);
  } catch (err) {
    throw new ReportValidationError(
      err instanceof Error ? err.message : `Invalid dateKey "${dateKey}"`
    );
  }
}

function parseStoredReportData(raw: unknown): NightlyReportData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const blocks = obj.blockMinutes as Record<string, unknown> | undefined;
  if (
    typeof obj.dateKey !== 'string' ||
    typeof obj.soloXpSeconds !== 'number' ||
    typeof obj.targetMinutes !== 'number' ||
    typeof obj.wakeLabel !== 'string' ||
    typeof obj.sleepLabel !== 'string' ||
    typeof obj.isExcused !== 'boolean' ||
    typeof obj.autoPausedAtReport !== 'boolean' ||
    !blocks ||
    typeof blocks !== 'object' ||
    typeof blocks.block_1 !== 'number' ||
    typeof blocks.block_2 !== 'number' ||
    typeof blocks.block_3 !== 'number' ||
    !Array.isArray(obj.neglectLogs) ||
    !Array.isArray(obj.manualAdjustments)
  ) {
    return null;
  }

  return {
    dateKey: obj.dateKey,
    soloXpSeconds: obj.soloXpSeconds,
    targetMinutes: obj.targetMinutes,
    wakeLabel: obj.wakeLabel,
    sleepLabel: obj.sleepLabel,
    isExcused: obj.isExcused,
    excuseReason: typeof obj.excuseReason === 'string' ? obj.excuseReason : null,
    autoPausedAtReport: obj.autoPausedAtReport,
    blockMinutes: {
      block_1: blocks.block_1,
      block_2: blocks.block_2,
      block_3: blocks.block_3,
    },
    ...(typeof obj.extraMinutes === 'number' && obj.extraMinutes > 0
      ? { extraMinutes: obj.extraMinutes }
      : {}),
    neglectLogs: obj.neglectLogs as NightlyReportNeglectItem[],
    manualAdjustments: obj.manualAdjustments as NightlyReportManualAdjustment[],
  };
}

/**
 * Aggregates study sessions, block breakdown, schedule boundaries, excuse status,
 * and immutable neglect logs for `dateKey`, returning both structured data and text.
 */
export async function assembleNightlyReportData(
  dateKey: string,
  options: ReportBuilderOptions = {}
): Promise<{
  data: NightlyReportData;
  text: string;
  resolvedReportMin: number;
  existingReport: typeof dailyReports.$inferSelect | null;
  neglectRows: Array<typeof neglectLogs.$inferSelect>;
  dailyXpTargetMin: number;
}> {
  const validDate = validateDateKeyOrThrow(dateKey);
  const now = options.now ?? new Date();
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const [settingsRows, prayerDay, sessionRows, neglectRows, reportRows] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
    ensurePrayerDay(validDate, { db, fetchImpl: options.fetchImpl }),
    db
      .select()
      .from(studySessions)
      .where(eq(studySessions.date, validDate))
      .orderBy(asc(studySessions.startedAt)),
    db
      .select()
      .from(neglectLogs)
      .where(eq(neglectLogs.date, validDate))
      .orderBy(asc(neglectLogs.detectedAt)),
    db
      .select()
      .from(dailyReports)
      .where(eq(dailyReports.date, validDate))
      .limit(1),
  ]);

  const settings = settingsRows[0];
  const targetMinutes = settings?.dailyXpTargetMin ?? 360;
  const resolvedReportMin = resolveNightlyReportMinutes(
    settings?.reportMode ?? 'before_sleep',
    settings?.reportFixedTime ?? '21:00',
    prayerDay.sleepMin
  );

  const existingReport = reportRows[0] ?? null;
  const frozenReportData =
    options.autoPausedAtReport === undefined
      ? parseStoredReportData(existingReport?.payloadJson)
      : null;

  if (frozenReportData) {
    return {
      data: frozenReportData,
      text: buildNightlyReportText(frozenReportData),
      resolvedReportMin,
      existingReport,
      neglectRows,
      dailyXpTargetMin: targetMinutes,
    };
  }

  const storedAutoPaused =
    existingReport?.payloadJson &&
    typeof existingReport.payloadJson === 'object' &&
    typeof existingReport.payloadJson.autoPausedAtReport === 'boolean'
      ? existingReport.payloadJson.autoPausedAtReport
      : false;

  const autoPausedAtReport =
    options.autoPausedAtReport !== undefined
      ? options.autoPausedAtReport
      : storedAutoPaused;

  let soloXpSeconds = 0;
  let extraSeconds = 0;
  const blockSeconds = {
    block_1: 0,
    block_2: 0,
    block_3: 0,
  };
  const manualAdjustments: NightlyReportManualAdjustment[] = [];

  for (const session of sessionRows) {
    const seconds = computeSessionSeconds(session.startedAt, session.endedAt, now);
    soloXpSeconds += seconds;

    if (session.blockCode === 'block_1') {
      blockSeconds.block_1 += seconds;
    } else if (session.blockCode === 'block_2') {
      blockSeconds.block_2 += seconds;
    } else if (session.blockCode === 'block_3') {
      blockSeconds.block_3 += seconds;
    } else {
      extraSeconds += seconds;
    }

    if (session.source === 'manual') {
      manualAdjustments.push({
        minutes: Math.max(0, Math.round(seconds / 60)),
        reason: session.manualReason?.trim() || 'تعديل يدوي',
      });
    }
  }

  const extraMinutes = Math.floor(extraSeconds / 60);

  const formattedNeglectLogs: NightlyReportNeglectItem[] = neglectRows.map((row) => ({
    timeLabel: formatMinutesToHHMM(getCairoMinutes(row.detectedAt)),
    blockCode: row.blockCode,
    minutesMissed: row.minutesMissed,
    reason: row.reason,
  }));

  const data: NightlyReportData = {
    dateKey: validDate,
    soloXpSeconds,
    targetMinutes,
    wakeLabel: formatMinutesToHHMM(prayerDay.wakeMin),
    sleepLabel: formatMinutesToHHMM(prayerDay.sleepMin),
    isExcused: prayerDay.isExcused,
    excuseReason: prayerDay.excuseReason,
    autoPausedAtReport,
    blockMinutes: {
      block_1: Math.floor(blockSeconds.block_1 / 60),
      block_2: Math.floor(blockSeconds.block_2 / 60),
      block_3: Math.floor(blockSeconds.block_3 / 60),
    },
    ...(extraMinutes > 0 ? { extraMinutes } : {}),
    neglectLogs: formattedNeglectLogs,
    manualAdjustments,
  };

  return {
    data,
    text: buildNightlyReportText(data),
    resolvedReportMin,
    existingReport,
    neglectRows,
    dailyXpTargetMin: targetMinutes,
  };
}

/**
 * Loads the authenticated Nightly Report preview payload for `dateKey` along with
 * 7-day Solo XP & neglect summary (strictly omitting all private worship data).
 */
export async function getNightlyReportPreview(
  dateKey?: string,
  options: ReportBuilderOptions = {}
): Promise<NightlyReportPreviewPayload> {
  const now = options.now ?? new Date();
  const todayKey = getCairoDateKey(now);
  const targetDateKey = dateKey ? validateDateKeyOrThrow(dateKey) : todayKey;
  const db = options.db ?? getDb();

  const assembled = await assembleNightlyReportData(targetDateKey, {
    ...options,
    db,
    now,
  });

  const startWeekKey = addDaysToDateKey(targetDateKey, -6);
  const [weekSessions, weekNeglects, weekPrayerDays] = await Promise.all([
    db
      .select()
      .from(studySessions)
      .where(and(gte(studySessions.date, startWeekKey), lte(studySessions.date, targetDateKey))),
    db
      .select()
      .from(neglectLogs)
      .where(and(gte(neglectLogs.date, startWeekKey), lte(neglectLogs.date, targetDateKey))),
    db
      .select({ date: prayerDays.date, isExcused: prayerDays.isExcused })
      .from(prayerDays)
      .where(and(gte(prayerDays.date, startWeekKey), lte(prayerDays.date, targetDateKey))),
  ]);

  const xpByDate = new Map<string, number>();
  for (const session of weekSessions) {
    const secs = computeSessionSeconds(session.startedAt, session.endedAt, now);
    xpByDate.set(session.date, (xpByDate.get(session.date) ?? 0) + secs);
  }

  const neglectCountByDate = new Map<string, number>();
  for (const n of weekNeglects) {
    neglectCountByDate.set(n.date, (neglectCountByDate.get(n.date) ?? 0) + 1);
  }

  const excusedByDate = new Map<string, boolean>();
  for (const p of weekPrayerDays) {
    excusedByDate.set(p.date, p.isExcused);
  }

  const weeklyDays: WeeklyReportDaySummary[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const dayKey = addDaysToDateKey(targetDateKey, offset);
    weeklyDays.push({
      dateKey: dayKey,
      soloXpSeconds: xpByDate.get(dayKey) ?? 0,
      targetMinutes: assembled.dailyXpTargetMin,
      isExcused: excusedByDate.get(dayKey) ?? false,
      neglectCount: neglectCountByDate.get(dayKey) ?? 0,
    });
  }

  const mappedNeglectRows: ReportPreviewNeglectRow[] = assembled.neglectRows.map((row) => ({
    id: row.id,
    date: row.date,
    blockCode: row.blockCode,
    detectedAt: row.detectedAt.toISOString(),
    timeLabel: formatMinutesToHHMM(getCairoMinutes(row.detectedAt)),
    minutesMissed: row.minutesMissed,
    reason: row.reason,
    friendAlerted: row.friendAlerted,
  }));

  return {
    dateKey: targetDateKey,
    data: assembled.data,
    percentage: computeStudyCompletionPercent(
      assembled.data.soloXpSeconds,
      assembled.data.targetMinutes
    ),
    previewText: assembled.text,
    isLocked: targetDateKey < todayKey || Boolean(assembled.existingReport),
    reportSent: Boolean(assembled.existingReport),
    sentAt: assembled.existingReport ? assembled.existingReport.sentAt.toISOString() : null,
    resolvedReportTime: formatMinutesToHHMM(assembled.resolvedReportMin),
    neglectLogs: mappedNeglectRows,
    weeklyDays,
  };
}
