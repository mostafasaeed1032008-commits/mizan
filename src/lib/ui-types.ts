import { addDaysToDateKey, formatMinutesToHHMM } from './time';

export type BlockCode = 'block_1' | 'block_2' | 'block_3' | 'block_4' | 'block_5';
export type PrayerName = 'Fajr' | 'Sunrise' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha';
export type PrayerOffsetsMap = Record<PrayerName, number>;
export type CalendarBlockKind = 'study_plan' | 'lesson' | 'workout' | 'focus' | 'sleep' | 'other';
export type BlockingMode = 'auto' | 'none' | 'remind_only' | 'focus' | 'hard_block';
export type WorkoutType = 'gym' | 'boxing' | 'running' | 'home' | 'mobility' | 'custom';
export type WorkoutIntensity = 'low' | 'medium' | 'high';

export interface WhatsAppFriendContact {
  id: string;
  name: string;
  phone: string;
}

export interface AppSettingsData {
  id: number;
  cityName: string;
  lat: number;
  lng: number;
  prayerMethod: number;
  globalOffsetMin: number;
  prayerOffsetsJson: PrayerOffsetsMap;
  wakeOffsetMin: number;
  sleepTargetMin: number;
  morningGraceMin: number;
  dailyXpTargetMin: number;
  reportMode: 'before_sleep' | 'fixed';
  reportFixedTime: string;
  theme: 'dark' | 'light';
  userTelegramChatId: string | null;
  friendTelegramChatId: string | null;
  pairTokenUser: string | null;
  pairTokenFriend: string | null;
  whatsappFriendsJson?: WhatsAppFriendContact[];
}

export interface SubjectItem {
  id: string;
  key: string | null;
  name: string;
  color: string;
  sortOrder: number;
  isArchived: boolean;
}

export interface DailyBlock {
  code: BlockCode;
  title: string;
  startMin: number;
  endMin: number;
  priority: 'critical' | 'normal' | 'high' | 'rest' | 'sleep';
  accountability: 'strict' | 'subblock_only' | 'none';
}

export interface PrayerBuffer {
  name: 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
  startMin: number;
  endMin: number;
}

export interface PrayerMinutes {
  fajr: number;
  sunrise: number;
  dhuhr: number;
  asr: number;
  maghrib: number;
  isha: number;
}

export interface PrayerDayResult {
  date: string;
  prayers: PrayerMinutes;
  wakeMin: number;
  sleepMin: number;
  overnightSleepMin: number;
  needsNapWarning: boolean;
  blocks: DailyBlock[];
  prayerBuffers: PrayerBuffer[];
  /** True when the day was started manually via «ابدأ من الآن» and ends at Fajr. */
  isShiftedDay?: boolean;
  isExcused: boolean;
  excuseReason: string | null;
  excusedAt: string | null;
}

export interface CalendarBlockRow {
  id: string;
  date: string | null;
  recurrenceDays: number[] | null;
  title: string;
  kind: CalendarBlockKind;
  subjectId: string | null;
  startMin: number;
  endMin: number;
  suppressesMonitoring: boolean;
  notes: string | null;
  createdAt?: string | null;
}

export interface CalendarStudySessionItem {
  id: string;
  date: string;
  subjectId: string | null;
  calendarBlockId?: string | null;
  blockCode: BlockCode;
  startedAt: string;
  endedAt: string | null;
  source: 'stopwatch' | 'manual';
  manualReason: string | null;
  notes: string | null;
  startMin: number;
  endMin: number;
  durationMin: number;
  isActive: boolean;
}

export interface CalendarDayPayload {
  date: string;
  prayerDay: PrayerDayResult;
  blocks: CalendarBlockRow[];
  sessions: CalendarStudySessionItem[];
}

export interface CalendarRangePayload {
  startDate: string;
  endDate: string;
  subjects: SubjectItem[];
  calendarBlocks: CalendarBlockRow[];
  days: CalendarDayPayload[];
  /** The logical day currently in effect (shifted-day aware). */
  effectiveDateKey?: string;
}

export interface StopwatchSessionItem {
  id: string;
  date: string;
  subjectId: string | null;
  calendarBlockId?: string | null;
  subjectName: string | null;
  subjectColor: string | null;
  blockCode: BlockCode;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  source: 'stopwatch' | 'manual';
  manualReason: string | null;
  notes: string | null;
  lastHeartbeatAt: string;
  isActive: boolean;
}

export interface StopwatchSnapshot {
  dateKey: string;
  isLocked: boolean;
  dailyXpTargetMin: number;
  todayXpSeconds: number;
  currentBlockCode: BlockCode | null;
  isBlock4Protected: boolean;
  activeSession: StopwatchSessionItem | null;
  sessions: StopwatchSessionItem[];
  shiftedDayActive?: boolean;
  shiftedDayStartedAt?: string | null;
  shiftedDayEndsAt?: string | null;
}

export interface DailyHabitItem {
  id: string;
  key: string;
  title: string;
  category: 'prayer' | 'worship' | 'wellness' | 'custom';
  targetLabel: string | null;
  tracksCount: boolean;
  tracksMosque: boolean;
  isActive: boolean;
  sortOrder: number;
  completed: boolean;
  countValue: number;
  inMosque: boolean;
  completedAt: string | null;
}

export interface TopTaskItem {
  id: string;
  forDate: string;
  position: number;
  title: string;
  completed: boolean;
}

export interface DailyHabitsAndTasksPayload {
  dateKey: string;
  tomorrowDateKey: string;
  preservedDuaText: string;
  habits: DailyHabitItem[];
  allHabits: DailyHabitItem[];
  todayTasks: TopTaskItem[];
  tomorrowTasks: TopTaskItem[];
}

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

export interface ReportSubjectBreakdownItem {
  subjectId: string | null;
  name: string;
  color: string;
  seconds: number;
  timeLabel: string;
  sharePct: number;
}

export interface ReportArchiveItem {
  dateKey: string;
  soloXpSeconds: number;
  targetMinutes: number;
  percentage: number;
  sessionsCount: number;
  neglectCount: number;
  isExcused: boolean;
  reportSent: boolean;
  sentAt: string | null;
  telegramDelivered: boolean;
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
  subjectBreakdown?: ReportSubjectBreakdownItem[];
}

export interface PushStatusPayload {
  configured: boolean;
  publicKey: string | null;
  configurationIssue: 'missing' | 'invalid' | 'mismatch' | null;
  subscriptionCount: number;
  currentDeviceSubscribed?: boolean | null;
}

export type MonitoringTickAction =
  | 'day_already_reported'
  | 'nightly_report_sent'
  | 'excused_day'
  | 'stopwatch_running'
  | 'runaway_ping_sent'
  | 'ping_cancelled_boundary'
  | 'outside_strict_window'
  | 'awaiting_excuse'
  | 'escalated'
  | 'ping_waiting'
  | 'cooldown'
  | 'ping_sent'
  | 'idle_below_threshold'
  | 'tick_skipped_locked';

export interface MonitoringTickPayload {
  ok: boolean;
  action: MonitoringTickAction;
  dateKey: string;
  blockCode?: BlockCode;
  friendAlerted?: boolean;
  autoPaused?: boolean;
  idleMinutes?: number;
}

export interface MonitoringClientStatus {
  running: boolean;
  lastCheckedAt: string | null;
  lastAction: MonitoringTickAction | null;
  lastError: string | null;
}

export type MonitoringTone = 'success' | 'warning' | 'danger' | 'neutral';

/** Arabic explanation for the latest monitoring tick result. */
export function describeMonitoringAction(
  action: MonitoringTickAction | null | undefined,
  friendAlerted?: boolean
): string {
  switch (action) {
    case 'ping_sent':
      return 'تم إرسال تنبيه متابعة الآن';
    case 'escalated':
      return friendAlerted ? 'تم التصعيد وإبلاغ الصديق' : 'تم تسجيل حالة إهمال وتنبيهك';
    case 'stopwatch_running':
      return 'عداد المذاكرة شغال — كل شيء تحت السيطرة';
    case 'runaway_ping_sent':
      return 'تنبيه: العداد شغال منذ 3 ساعات متواصلة';
    case 'ping_cancelled_boundary':
      return 'انتهى وقت البلوك وأُلغي التنبيه المعلّق';
    case 'outside_strict_window':
      return 'خارج أوقات الالتزام الصارمة حاليًا';
    case 'awaiting_excuse':
      return 'بانتظار سبب العذر منك';
    case 'ping_waiting':
      return 'بانتظار استجابتك لتنبيه المتابعة';
    case 'cooldown':
      return 'فترة تهدئة بعد تصعيد سابق';
    case 'idle_below_threshold':
      return 'داخل وقت الالتزام ولا يوجد تأخير يستدعي تنبيهًا';
    case 'tick_skipped_locked':
      return 'تم تخطي الفحص — هناك فحص آخر قيد التنفيذ حاليًا';
    case 'nightly_report_sent':
      return 'تم إرسال التقرير الليلي';
    case 'day_already_reported':
      return 'تم إغلاق اليوم وإرسال تقريره';
    case 'excused_day':
      return 'يوم عذر — تنبيهات المتابعة متوقفة';
    default:
      return 'لم يتم الفحص بعد';
  }
}

/** Visual tone for the latest monitoring tick result. */
export function monitoringActionTone(
  action: MonitoringTickAction | null | undefined
): MonitoringTone {
  switch (action) {
    case 'stopwatch_running':
    case 'idle_below_threshold':
      return 'success';
    case 'ping_sent':
    case 'runaway_ping_sent':
    case 'awaiting_excuse':
    case 'ping_waiting':
    case 'cooldown':
      return 'warning';
    case 'escalated':
      return 'danger';
    default:
      return 'neutral';
  }
}

export class ApiClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
  }
}

/** Performs a JSON fetch and throws ApiClientError with server message on non-OK status. */
export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  const text = await res.text();
  let data: unknown = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `HTTP ${res.status}`;
    throw new ApiClientError(errMsg, res.status);
  }

  return data as T;
}

/** Formats integer seconds as tabular zero-padded HH:MM:SS. */
export function formatSecondsToHHMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Formats integer seconds as zero-padded HH:MM. */
export function formatSecondsToHHMM(totalSeconds: number): string {
  const safeMins = Math.max(0, Math.floor(totalSeconds / 60));
  const hours = Math.floor(safeMins / 60);
  const mins = safeMins % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/** Formats minutes (including >=1440 next-day wrapping) safely as HH:MM. */
export function formatMinLabel(min: number): string {
  return formatMinutesToHHMM(min);
}

/** Converts a YYYY-MM-DD dateKey into a UTC noon Date for stable Arabic calendar formatting. */
export function dateKeyToUtcNoon(dateKey: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

/** Formats a YYYY-MM-DD dateKey as an Arabic Gregorian date string in Cairo time. */
export function formatArabicGregorianDate(dateKey: string): string {
  const date = dateKeyToUtcNoon(dateKey);
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return dateKey;
  }
}

/** Formats a YYYY-MM-DD dateKey as an Arabic Hijri date string using ar-EG-u-ca-islamic. */
export function formatArabicHijriDate(dateKey: string): string {
  const date = dateKeyToUtcNoon(dateKey);
  const locales = ['ar-EG-u-ca-islamic', 'ar-SA-u-ca-islamic'];
  for (const locale of locales) {
    try {
      return new Intl.DateTimeFormat(locale, {
        timeZone: 'Africa/Cairo',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(date);
    } catch {
      continue;
    }
  }
  return '';
}

/**
 * Weekday names indexed by JS `getUTCDay()` / stored `recurrenceDays` values
 * (0 = Sunday … 6 = Saturday). For display use `WEEKDAY_ORDER_SATURDAY_FIRST`.
 */
export const ARABIC_WEEKDAYS = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
] as const;

/**
 * Unified Egyptian-week display order (Saturday → Friday), matching the
 * calendar grid and `getWeekRangeForDateKey`. Values are stored weekday indices.
 */
export const WEEKDAY_ORDER_SATURDAY_FIRST = [6, 0, 1, 2, 3, 4, 5] as const;

export function getWeekdayIndex(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function getWeekdayNameArabic(dateKey: string): string {
  return ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)] ?? '';
}

/** Returns Saturday..Friday 7-day range containing `dateKey`. */
export function getWeekRangeForDateKey(dateKey: string): { start: string; end: string } {
  const dow = getWeekdayIndex(dateKey); // 0=Sun..6=Sat
  const daysSinceSaturday = (dow + 1) % 7;
  const start = addDaysToDateKey(dateKey, -daysSinceSaturday);
  const end = addDaysToDateKey(start, 6);
  return { start, end };
}

/** Returns the Saturday..Friday grid range covering the month containing `dateKey`. */
export function getMonthGridRangeForDateKey(dateKey: string): { start: string; end: string } {
  const [year, month] = dateKey.split('-').map(Number);
  const firstOfMonth = `${year}-${String(month).padStart(2, '0')}-01`;
  const firstDow = getWeekdayIndex(firstOfMonth);
  const daysSinceSaturday = (firstDow + 1) % 7;
  const start = addDaysToDateKey(firstOfMonth, -daysSinceSaturday);

  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastOfMonth = `${year}-${String(month).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;
  const lastDow = getWeekdayIndex(lastOfMonth);
  const daysToFriday = (5 - lastDow + 7) % 7;
  const end = addDaysToDateKey(lastOfMonth, daysToFriday);

  return { start, end };
}

export const BLOCK_ARABIC_NAMES: Record<BlockCode, string> = {
  block_1: 'البلوك 1 — الصباحي (أولوية قصوى)',
  block_2: 'البلوك 2 — الظهر والقيلولة',
  block_3: 'البلوك 3 — العصر والمساء',
  block_4: 'البلوك 4 — محمي للراحة والأسرة',
  block_5: 'البلوك 5 — النوم والاستشفاء',
};

/**
 * Keeps active subjects plus the running stopwatch session's subject if archived
 * mid-session so the selector never drops an active running subject.
 */
export function getSelectableStopwatchSubjects(
  subjects: ReadonlyArray<SubjectItem>,
  activeSession: StopwatchSessionItem | null | undefined
): SubjectItem[] {
  const activeSubjects = subjects.filter((s) => !s.isArchived);
  const activeSubjectId = activeSession?.subjectId ?? null;
  if (!activeSubjectId || activeSubjects.some((s) => s.id === activeSubjectId)) {
    return activeSubjects;
  }

  const archivedSubject = subjects.find((s) => s.id === activeSubjectId);
  if (archivedSubject) {
    return [...activeSubjects, archivedSubject];
  }

  return [
    ...activeSubjects,
    {
      id: activeSubjectId,
      key: null,
      name: activeSession?.subjectName ?? 'مادة مؤرشفة',
      color: activeSession?.subjectColor ?? '#10b981',
      sortOrder: 9999,
      isArchived: true,
    },
  ];
}

export const PRAYER_HABIT_KEY_TO_FIELD = {
  prayer_fajr: 'fajr',
  prayer_dhuhr: 'dhuhr',
  prayer_asr: 'asr',
  prayer_maghrib: 'maghrib',
  prayer_isha: 'isha',
} as const;

export function getPrayerAdhanMinForHabitKey(
  habitKey: string,
  prayers:
    | { fajr: number; dhuhr: number; asr: number; maghrib: number; isha: number }
    | null
    | undefined
): number | null {
  if (!prayers) return null;
  if (!(habitKey in PRAYER_HABIT_KEY_TO_FIELD)) return null;
  const field = PRAYER_HABIT_KEY_TO_FIELD[habitKey as keyof typeof PRAYER_HABIT_KEY_TO_FIELD];
  return prayers[field] ?? null;
}

/**
 * Checks whether a prayer habit is locked because its date is in the future or
 * its Cairo Adhan time has not arrived yet today.
 */
export function getPrayerHabitLockState(
  habitKey: string,
  dateKey: string,
  todayKey: string,
  prayers:
    | { fajr: number; dhuhr: number; asr: number; maghrib: number; isha: number }
    | null
    | undefined,
  nowMinCairo: number
): { isLocked: boolean; adhanMin: number | null; reason: string | null } {
  const adhanMin = getPrayerAdhanMinForHabitKey(habitKey, prayers);
  if (dateKey > todayKey) {
    return {
      isLocked: true,
      adhanMin,
      reason: 'لا يمكن تسجيل صلوات ليوم لم يأتِ بعد',
    };
  }
  if (dateKey === todayKey && adhanMin !== null && nowMinCairo < adhanMin) {
    return {
      isLocked: true,
      adhanMin,
      reason: `يفتح عند أذان ${formatMinutesToHHMM(adhanMin)}`,
    };
  }
  return { isLocked: false, adhanMin, reason: null };
}

export interface SolveMilestoneRun {
  id: string;
  date: string;
  subjectId: string | null;
  stage1Done: boolean;
  stage2Done: boolean;
  stage3Done: boolean;
  bonusDone: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface EarnedStickerItem {
  id: string;
  runId: string | null;
  subjectId: string | null;
  subjectName: string;
  subjectColor: string;
  stickerKey: string;
  stage: 1 | 2 | 3 | 4;
  rarity: 'common' | 'trending' | 'legendary';
  date: string;
  unlockedAt: string;
}

export interface MilestonesStatePayload {
  activeRuns: SolveMilestoneRun[];
  earnedStickers: EarnedStickerItem[];
  catalogTotal: number;
  uniqueUnlockedCount: number;
}

export interface SleepLogItem {
  id: string;
  date: string;
  bedtimeAt: string;
  wakeAt: string;
  durationMin: number;
  qualityRating: number | null;
  notes: string | null;
}

export interface WorkoutSessionItem {
  id: string;
  date: string;
  workoutType: 'gym' | 'boxing' | 'running' | 'home' | 'mobility' | 'custom';
  title: string;
  durationMin: number;
  intensity: 'low' | 'medium' | 'high';
  calendarBlockId: string | null;
  notes: string | null;
  createdAt: string;
}
