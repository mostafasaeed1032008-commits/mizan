import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  appSettings,
  dailyReports,
  getDb,
  neglectLogs,
  prayerDays,
  studySessions,
  subjects,
  type Database,
} from '@/db';
import { ensureSeeded } from '@/db/seed';
import {
  applyShiftedDayToPrayerDay,
  getLogicalDayEnd,
  getLogicalDayEndFromPrayerDay,
  parseStoredShiftedDay,
  resolveLogicalDay,
} from './logical-day';
import { ensurePrayerDay } from './prayer-day-service';
import {
  buildNightlyReportText,
  computeStudyCompletionPercent,
  formatBlockCodeLabel,
  formatSecondsToHHMM,
  type NightlyReportData,
  type NightlyReportManualAdjustment,
  type NightlyReportNeglectItem,
  type NightlyReportPreviewPayload,
  type ReportPreviewNeglectRow,
  type WeeklyReportDaySummary,
} from './report-format';
import { buildSubjectStudyBreakdown } from './report-image';
import {
  addDaysToDateKey,
  computeBoundedSessionSeconds,
  formatMinutesToHHMM,
  getCairoMinutes,
  parseHHMM,
} from './time';
import type { ReportArchiveItem } from './ui-types';

export {
  buildNightlyReportText,
  computeStudyCompletionPercent,
  formatBlockCodeLabel,
  formatSecondsToHHMM,
  type NightlyReportData,
  type NightlyReportManualAdjustment,
  type NightlyReportNeglectItem,
  type NightlyReportPreviewPayload,
  type ReportPreviewNeglectRow,
  type WeeklyReportDaySummary,
};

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

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const settings = settingsRows[0];
  const storedShifted = parseStoredShiftedDay(settings);
  const shiftedForDate = storedShifted?.dateKey === validDate ? storedShifted : null;
  const todayKey = (
    await resolveLogicalDay(now, {
      db,
      prefetchedSettings: settings,
      fetchImpl: options.fetchImpl,
    })
  ).key;

  const [basePrayerDay, sessionRows, neglectRows, reportRows] = await Promise.all([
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

  const prayerDay = shiftedForDate
    ? applyShiftedDayToPrayerDay(basePrayerDay, shiftedForDate)
    : basePrayerDay;
  // Unclosed sessions are capped at the end of their logical day (next Fajr
  // for canonical days, the shifted window Fajr for «ابدأ من الآن» days).
  const logicalDayEndForTarget = shiftedForDate
    ? shiftedForDate.endsAt
    : getLogicalDayEndFromPrayerDay(validDate, basePrayerDay, settings);

  const targetMinutes = settings?.dailyXpTargetMin ?? 360;
  const resolvedReportMin = shiftedForDate
    ? getCairoMinutes(shiftedForDate.endsAt)
    : resolveNightlyReportMinutes(
        settings?.reportMode ?? 'before_sleep',
        settings?.reportFixedTime ?? '21:00',
        prayerDay.sleepMin
      );

  const existingReport = reportRows.find((r) => r.date === validDate) ?? null;
  const daySessionRows = sessionRows.filter((s) => s.date === validDate);
  const dayNeglectRows = neglectRows.filter((n) => n.date === validDate);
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
      neglectRows: dayNeglectRows,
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

  for (const session of daySessionRows) {
    const seconds = computeBoundedSessionSeconds(
      session.date,
      session.startedAt,
      session.endedAt,
      now,
      todayKey,
      existingReport?.sentAt ?? null,
      logicalDayEndForTarget
    );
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

  const formattedNeglectLogs: NightlyReportNeglectItem[] = dayNeglectRows.map((row) => ({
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
    neglectRows: dayNeglectRows,
    dailyXpTargetMin: targetMinutes,
  };
}

/**
 * Loads the authenticated Nightly Report preview payload for `dateKey` along with
 * 7-day Solo XP, subject breakdown, and neglect summary (strictly omitting private worship data).
 */
export async function getNightlyReportPreview(
  dateKey?: string,
  options: ReportBuilderOptions = {}
): Promise<NightlyReportPreviewPayload> {
  const now = options.now ?? new Date();
  const db = options.db ?? getDb();

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const todayKey = (
    await resolveLogicalDay(now, {
      db,
      prefetchedSettings: settingsRows[0],
      fetchImpl: options.fetchImpl,
    })
  ).key;
  const targetDateKey = dateKey ? validateDateKeyOrThrow(dateKey) : todayKey;

  const assembled = await assembleNightlyReportData(targetDateKey, {
    ...options,
    db,
    now,
  });

  const startWeekKey = addDaysToDateKey(targetDateKey, -6);
  const [weekSessions, weekNeglects, weekPrayerDays, weekReports, subjectRows] = await Promise.all([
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
    db
      .select({ date: dailyReports.date, sentAt: dailyReports.sentAt })
      .from(dailyReports)
      .where(and(gte(dailyReports.date, startWeekKey), lte(dailyReports.date, targetDateKey))),
    db.select().from(subjects).orderBy(asc(subjects.sortOrder), asc(subjects.name)),
  ]);

  const reportSentAtByDate = new Map<string, Date>();
  for (const r of weekReports) {
    if (r.date >= startWeekKey && r.date <= targetDateKey && r.sentAt) {
      reportSentAtByDate.set(r.date, r.sentAt);
    }
  }

  const dayEndCache = new Map<string, Date>();
  const resolveDayEnd = (key: string): Date => {
    let value = dayEndCache.get(key);
    if (!value) {
      value = getLogicalDayEnd(key, settingsRows[0]);
      dayEndCache.set(key, value);
    }
    return value;
  };
  const xpByDate = new Map<string, number>();
  const targetDaySessionInputs: Array<{ subjectId: string | null; durationSeconds: number }> = [];
  for (const session of weekSessions) {
    if (session.date < startWeekKey || session.date > targetDateKey) continue;
    const dayEndAt =
      session.endedAt === null && session.date < todayKey ? resolveDayEnd(session.date) : null;
    const secs = computeBoundedSessionSeconds(
      session.date,
      session.startedAt,
      session.endedAt,
      now,
      todayKey,
      reportSentAtByDate.get(session.date) ?? null,
      dayEndAt
    );
    xpByDate.set(session.date, (xpByDate.get(session.date) ?? 0) + secs);
    if (session.date === targetDateKey) {
      targetDaySessionInputs.push({
        subjectId: session.subjectId,
        durationSeconds: secs,
      });
    }
  }

  const neglectCountByDate = new Map<string, number>();
  for (const n of weekNeglects) {
    if (n.date < startWeekKey || n.date > targetDateKey) continue;
    neglectCountByDate.set(n.date, (neglectCountByDate.get(n.date) ?? 0) + 1);
  }

  const excusedByDate = new Map<string, boolean>();
  for (const p of weekPrayerDays) {
    if (p.date < startWeekKey || p.date > targetDateKey) continue;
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

  const subjectBreakdown = buildSubjectStudyBreakdown(targetDaySessionInputs, subjectRows);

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
    subjectBreakdown,
  };
}

/**
 * Lists recent daily reports and studied days (up to `limitDays`, default 60) sorted
 * newest-first so users can browse past progress and stored report screenshots anytime.
 */
export async function getReportsArchive(
  options: ReportBuilderOptions & { limitDays?: number } = {}
): Promise<ReportArchiveItem[]> {
  const now = options.now ?? new Date();
  const limitDays = Math.max(7, Math.min(180, options.limitDays ?? 60));
  const db = options.db ?? getDb();

  await ensureSeeded(db);

  const settingsRows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  const todayKey = (
    await resolveLogicalDay(now, {
      db,
      prefetchedSettings: settingsRows[0],
      fetchImpl: options.fetchImpl,
    })
  ).key;
  const startKey = addDaysToDateKey(todayKey, -(limitDays - 1));

  const [reportRows, sessionRows, neglectRows, prayerDayRows] = await Promise.all([
    db
      .select()
      .from(dailyReports)
      .where(and(gte(dailyReports.date, startKey), lte(dailyReports.date, todayKey))),
    db
      .select()
      .from(studySessions)
      .where(and(gte(studySessions.date, startKey), lte(studySessions.date, todayKey))),
    db
      .select()
      .from(neglectLogs)
      .where(and(gte(neglectLogs.date, startKey), lte(neglectLogs.date, todayKey))),
    db
      .select({ date: prayerDays.date, isExcused: prayerDays.isExcused })
      .from(prayerDays)
      .where(and(gte(prayerDays.date, startKey), lte(prayerDays.date, todayKey))),
  ]);

  const defaultTargetMinutes = settingsRows[0]?.dailyXpTargetMin ?? 360;
  const reportByDate = new Map<string, typeof dailyReports.$inferSelect>();
  for (const r of reportRows) {
    if (r.date >= startKey && r.date <= todayKey) {
      reportByDate.set(r.date, r);
    }
  }

  const archiveDayEndCache = new Map<string, Date>();
  const resolveArchiveDayEnd = (key: string): Date => {
    let value = archiveDayEndCache.get(key);
    if (!value) {
      value = getLogicalDayEnd(key, settingsRows[0]);
      archiveDayEndCache.set(key, value);
    }
    return value;
  };
  const xpByDate = new Map<string, number>();
  const sessionsCountByDate = new Map<string, number>();
  for (const s of sessionRows) {
    if (s.date < startKey || s.date > todayKey) continue;
    const rep = reportByDate.get(s.date);
    const dayEndAt =
      s.endedAt === null && s.date < todayKey ? resolveArchiveDayEnd(s.date) : null;
    const secs = computeBoundedSessionSeconds(
      s.date,
      s.startedAt,
      s.endedAt,
      now,
      todayKey,
      rep?.sentAt ?? null,
      dayEndAt
    );
    xpByDate.set(s.date, (xpByDate.get(s.date) ?? 0) + secs);
    sessionsCountByDate.set(s.date, (sessionsCountByDate.get(s.date) ?? 0) + 1);
  }

  const neglectCountByDate = new Map<string, number>();
  for (const n of neglectRows) {
    if (n.date < startKey || n.date > todayKey) continue;
    neglectCountByDate.set(n.date, (neglectCountByDate.get(n.date) ?? 0) + 1);
  }

  const excusedByDate = new Map<string, boolean>();
  for (const p of prayerDayRows) {
    if (p.date < startKey || p.date > todayKey) continue;
    excusedByDate.set(p.date, p.isExcused);
  }

  const dateSet = new Set<string>([todayKey]);
  for (const d of reportByDate.keys()) dateSet.add(d);
  for (const d of xpByDate.keys()) dateSet.add(d);
  for (const d of neglectCountByDate.keys()) dateSet.add(d);
  for (const [d, exc] of excusedByDate.entries()) {
    if (exc) dateSet.add(d);
  }

  const items: ReportArchiveItem[] = [];
  for (const key of dateSet) {
    const rep = reportByDate.get(key) ?? null;
    const stored = rep ? parseStoredReportData(rep.payloadJson) : null;
    const soloXpSeconds = stored ? stored.soloXpSeconds : (xpByDate.get(key) ?? 0);
    const targetMinutes = stored ? stored.targetMinutes : defaultTargetMinutes;
    const isExcused = stored ? stored.isExcused : (excusedByDate.get(key) ?? false);
    const neglectCount = stored ? stored.neglectLogs.length : (neglectCountByDate.get(key) ?? 0);

    items.push({
      dateKey: key,
      soloXpSeconds,
      targetMinutes,
      percentage: computeStudyCompletionPercent(soloXpSeconds, targetMinutes),
      sessionsCount: sessionsCountByDate.get(key) ?? 0,
      neglectCount,
      isExcused,
      reportSent: Boolean(rep),
      sentAt: rep?.sentAt ? rep.sentAt.toISOString() : null,
      telegramDelivered: Boolean(rep?.telegramMessageId),
    });
  }

  return items.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}
