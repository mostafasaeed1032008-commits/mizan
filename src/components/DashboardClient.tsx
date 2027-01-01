'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import {
  computeBlockSyncSummaries,
  computeFiveBlockSummaries,
  computeLiveStopwatchState,
  doesCalendarBlockMatchDate,
  findPreferredActiveBlockSummary,
  mergeLiveStopwatchIntoDaySessions,
  stopwatchSessionsToCalendarSessions,
} from '@/lib/calendar-sync';
import { buildSubjectStudyBreakdown, deriveLiveReportPreview } from '@/lib/report-image';
import { computeStreakSummary } from '@/lib/streak';
import { addDaysToDateKey, addMonthsToDateKey, getCairoDateKey, getCairoSecondsOfDay, parseHHMM } from '@/lib/time';
import {
  ApiClientError,
  apiJson,
  getMonthGridRangeForDateKey,
  getWeekRangeForDateKey,
  type AppSettingsData,
  type CalendarBlockKind,
  type CalendarBlockRow,
  type CalendarDayPayload,
  type CalendarRangePayload,
  type DailyHabitItem,
  type DailyHabitsAndTasksPayload,
  type EarnedStickerItem,
  type MilestonesStatePayload,
  type MonitoringClientStatus,
  type MonitoringTickAction,
  type MonitoringTickPayload,
  type NightlyReportPreviewPayload,
  type PrayerDayResult,
  type PushStatusPayload,
  type ReportArchiveItem,
  type SolveMilestoneRun,
  type StopwatchSessionItem,
  type StopwatchSnapshot,
  type SubjectItem,
  type TopTaskItem,
} from '@/lib/ui-types';
import { isAndroidShell, readAndroidState, syncDayToAndroid } from '@/lib/android-bridge';
import { findPendingPrayer } from '@/lib/prayer-gate';
import { AchievementsView } from './AchievementsView';
import { DayStrip } from './DayStrip';
import { PrayerGate } from './PrayerGate';
import { BlockModal, type BlockModalDraft } from './BlockModal';
import { CalendarCanvas, type CalendarMode } from './CalendarCanvas';
const FocusOverlay = dynamic(() => import('./FocusOverlay').then((m) => m.FocusOverlay), {
  ssr: false,
});
import { HabitsView } from './HabitsView';
import '@/app/muhasaba.css';
import { MuhasabaView } from './muhasaba/MuhasabaView';
import { QuoteCard } from './QuoteCard';
const ReportShareCard = dynamic(
  () => import('./ReportShareCard').then((m) => m.ReportShareCard),
  { ssr: false }
);
import { ReportsAndSettingsView } from './ReportsAndSettingsView';
import { SleepRhythmCard } from './SleepRhythmCard';
import { StickerRewardToast } from './StickerAlbumModal';
const StickerAlbumModal = dynamic(
  () => import('./StickerAlbumModal').then((m) => m.StickerAlbumModal),
  { ssr: false }
);
import { StopwatchSidebar } from './StopwatchSidebar';
import { DaiShieldCard } from './DaiShieldCard';
import { SimpleTodayView } from './SimpleTodayView';
import { TodayAgenda } from './TodayAgenda';
import { TodayHero } from './TodayHero';
import { TopStatusBar, type ActiveTab } from './TopStatusBar';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputBuffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(outputBuffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function pushErrorName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : 'UnknownError';
}

const MONITORING_STATUS_STORAGE_KEY = 'mizan:monitoring-status:v1';

const MOBILE_TABS: ReadonlyArray<{ tab: ActiveTab; label: string; ariaLabel?: string }> = [
  { tab: 'calendar', label: 'اليوم' },
  { tab: 'habits', label: 'العادات', ariaLabel: 'العادات والمهام' },
  { tab: 'journal', label: 'المحاسبة', ariaLabel: 'المحاسبة اليومية والمعايير' },
  { tab: 'achievements', label: 'الإنجازات', ariaLabel: 'الإنجازات والستيكرز' },
  { tab: 'reports', label: 'التقارير', ariaLabel: 'التقارير والإعدادات' },
];

const MOBILE_TAB_ICONS: Record<ActiveTab, React.ReactNode> = {
  calendar: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15" rx="3" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
      <circle cx="12" cy="15" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  ),
  focus: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5M9.5 3h5" />
    </svg>
  ),
  habits: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12.5l2.5 2.5 4.5-5.5" />
    </svg>
  ),
  journal: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 4.5h11.5A2.5 2.5 0 0 1 19 7v12.5H7.5A2.5 2.5 0 0 1 5 17z" />
      <path d="M9 9h6M9 13h6M9 17h3.5" />
    </svg>
  ),
  reports: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="12" width="4" height="8" rx="1" />
      <rect x="10" y="6" width="4" height="14" rx="1" />
      <rect x="16" y="9" width="4" height="11" rx="1" />
    </svg>
  ),
  achievements: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z" />
    </svg>
  ),
};

function readStoredMonitoringStatus(): MonitoringClientStatus {
  const empty: MonitoringClientStatus = {
    running: false,
    lastCheckedAt: null,
    lastAction: null,
    lastError: null,
  };
  if (typeof window === 'undefined') return empty;

  try {
    const raw = window.localStorage.getItem(MONITORING_STATUS_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<MonitoringClientStatus>;
    return {
      running: false,
      lastCheckedAt:
        typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : null,
      lastAction:
        typeof parsed.lastAction === 'string' ? (parsed.lastAction as MonitoringTickAction) : null,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return empty;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function includeCurrentDevicePushState(
  status: PushStatusPayload
): Promise<PushStatusPayload> {
  if (typeof window === 'undefined') {
    return { ...status, currentDeviceSubscribed: null };
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ...status, currentDeviceSubscribed: false };
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration('/sw.js');
    const subscription = await registration?.pushManager.getSubscription();
    return { ...status, currentDeviceSubscribed: Boolean(subscription) };
  } catch (error) {
    console.warn('Unable to inspect this browser push subscription:', error);
    return { ...status, currentDeviceSubscribed: null };
  }
}

function matchesPushApplicationServerKey(
  subscription: PushSubscription,
  expectedKey: Uint8Array<ArrayBuffer>
): boolean {
  const existingKey = subscription.options.applicationServerKey;
  if (!existingKey) return false;

  const existingBytes = new Uint8Array(existingKey);
  return (
    existingBytes.length === expectedKey.length &&
    existingBytes.every((value, index) => value === expectedKey[index])
  );
}

/**
 * Subscribes this browser to Web Push, retrying transient `AbortError` failures
 * (the push service occasionally rejects the first attempt on flaky networks).
 */
async function subscribeWithRetry(
  registration: ServiceWorkerRegistration,
  applicationServerKey: Uint8Array<ArrayBuffer>
): Promise<PushSubscription> {
  const maxAttempts = 3;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    } catch (error) {
      lastError = error;
      if (pushErrorName(error) !== 'AbortError' || attempt === maxAttempts) {
        break;
      }

      await sleep(attempt * 900);
      try {
        const existing = await registration.pushManager.getSubscription();
        if (existing) return existing;
      } catch {
        // Ignore inspection errors and retry the subscription itself.
      }
    }
  }

  throw lastError ?? new Error('Push subscription failed');
}

function describePushSubscriptionError(error: unknown): string {
  const errorName = pushErrorName(error);
  switch (errorName) {
    case 'NotAllowedError':
      return 'المتصفح رفض إنشاء الاشتراك. اسمح بإشعارات الموقع من إعدادات المتصفح ثم أعد المحاولة.';
    case 'NotSupportedError':
      return 'خدمة الإشعارات غير مدعومة في هذا المتصفح أو الجهاز. جرّب Chrome أو Edge على الكمبيوتر.';
    case 'InvalidStateError':
      return 'خدمة الموقع لم تجهز بعد. أعد تحميل الصفحة ثم حاول مرة أخرى.';
    case 'AbortError':
      return 'خدمة الإشعارات لم تستجب بعد 3 محاولات. تأكد من اتصال الإنترنت، وعطّل VPN أو مانع الإعلانات مؤقتًا، ثم أعد المحاولة. لو استمر الخطأ جرّب Chrome أو Edge. وممكن تعتمد على تيليجرام كقناة أساسية للمتابعة.';
    default:
      return 'تعذر تسجيل الجهاز لدى خدمة الإشعارات. جرّب متصفحًا آخر أو أعد المحاولة لاحقًا.';
  }
}

export function DashboardClient() {
  const router = useRouter();
  const [todayDateKey, setTodayDateKey] = useState<string>(() => getCairoDateKey());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => getCairoDateKey());
  const [activeTab, setActiveTab] = useState<ActiveTab>('calendar');
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('week');

  const [settings, setSettings] = useState<AppSettingsData | null>(null);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [calendarData, setCalendarData] = useState<CalendarRangePayload | null>(null);
  const [todayCalendarDay, setTodayCalendarDay] = useState<CalendarDayPayload | null>(null);
  const [todayPrayerDay, setTodayPrayerDay] = useState<PrayerDayResult | null>(null);
  const [stopwatch, setStopwatch] = useState<StopwatchSnapshot | null>(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const [habitsData, setHabitsData] = useState<DailyHabitsAndTasksPayload | null>(null);
  const [reportPreview, setReportPreview] = useState<NightlyReportPreviewPayload | null>(null);
  const [reportDateKey, setReportDateKey] = useState<string>(() => getCairoDateKey());
  const [historicalReportPreview, setHistoricalReportPreview] =
    useState<NightlyReportPreviewPayload | null>(null);
  const [reportArchive, setReportArchive] = useState<ReportArchiveItem[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [modalDateKey, setModalDateKey] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatusPayload | null>(null);
  const [monitoringStatus, setMonitoringStatus] = useState<MonitoringClientStatus>(
    readStoredMonitoringStatus
  );

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [habitsLoading, setHabitsLoading] = useState(true);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [stopwatchBusy, setStopwatchBusy] = useState(false);
  const [startNowBusy, setStartNowBusy] = useState(false);
  const [stopwatchError, setStopwatchError] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [blockDraft, setBlockDraft] = useState<BlockModalDraft | null>(null);
  const [focusOverlayOpen, setFocusOverlayOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  const [milestonesState, setMilestonesState] = useState<MilestonesStatePayload | null>(null);
  const [milestonesBusy, setMilestonesBusy] = useState(false);
  const [recentStickerToast, setRecentStickerToast] = useState<EarnedStickerItem | null>(null);
  const [stickerAlbumOpen, setStickerAlbumOpen] = useState(false);
  const [resolvedProblemsCount, setResolvedProblemsCount] = useState<number>(0);
  const [muhasabaVisited, setMuhasabaVisited] = useState<boolean>(false);
  const stickerToastTimerRef = useRef<number | null>(null);

  const hasInitialSubjectChoiceRef = useRef(false);
  const autoCheckStampRef = useRef<string>('');
  const prevActiveSessionIdRef = useRef<string | null | undefined>(undefined);
  const selectedSubjectIdRef = useRef<string>('');
  const subjectsRef = useRef<SubjectItem[]>([]);
  const stopwatchRef = useRef<StopwatchSnapshot | null>(null);
  const calendarDataRef = useRef<CalendarRangePayload | null>(null);
  const todayCalendarDayRef = useRef<CalendarDayPayload | null>(null);
  const habitsDataRef = useRef<DailyHabitsAndTasksPayload | null>(null);
  const serverClockOffsetRef = useRef<number>(0);
  const stopwatchActionInFlightRef = useRef(false);
  const monitoringTickInFlightRef = useRef(false);

  const updateSelectedSubjectId = useCallback((nextId: string, markInitial: boolean = true) => {
    selectedSubjectIdRef.current = nextId;
    setSelectedSubjectId(nextId);
    if (markInitial) {
      hasInitialSubjectChoiceRef.current = true;
    }
  }, []);

  const handleSelectSubject = useCallback(
    (subjectId: string) => {
      updateSelectedSubjectId(subjectId, true);
    },
    [updateSelectedSubjectId]
  );

  const handleApiError = useCallback(
    (error: unknown, fallbackMessage: string) => {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace('/login');
        return;
      }
      setGlobalError(error instanceof Error ? error.message : fallbackMessage);
    },
    [router]
  );

  const syncCalendarSessionsFromSnapshot = useCallback((nextSnapshot: StopwatchSnapshot) => {
    const effectiveNow = Date.now() + serverClockOffsetRef.current;
    const mappedSessions = stopwatchSessionsToCalendarSessions(nextSnapshot.sessions, effectiveNow);

    setCalendarData((prev) => {
      if (!prev) return prev;
      const hasDay = prev.days.some((d) => d.date === nextSnapshot.dateKey);
      if (!hasDay) return prev;
      const updated: CalendarRangePayload = {
        ...prev,
        days: prev.days.map((d) =>
          d.date === nextSnapshot.dateKey ? { ...d, sessions: mappedSessions } : d
        ),
      };
      calendarDataRef.current = updated;
      return updated;
    });

    setTodayCalendarDay((prev) => {
      if (!prev || prev.date !== nextSnapshot.dateKey) return prev;
      const updated = { ...prev, sessions: mappedSessions };
      todayCalendarDayRef.current = updated;
      return updated;
    });
  }, []);

  const applyStopwatchSnapshot = useCallback(
    (nextSnapshot: StopwatchSnapshot, isOptimistic: boolean = false) => {
      if (!isOptimistic && nextSnapshot.activeSession) {
        const expectedServerNowMs =
          Date.parse(nextSnapshot.activeSession.startedAt) +
          nextSnapshot.activeSession.durationSeconds * 1000;
        const estimatedSkew = expectedServerNowMs - Date.now();
        const nextSkew = Math.abs(estimatedSkew) > 2000 ? estimatedSkew : 0;
        serverClockOffsetRef.current = nextSkew;
        setServerClockOffsetMs(nextSkew);
      }

      stopwatchRef.current = nextSnapshot;
      setStopwatch(nextSnapshot);
      setNowMs(Date.now());
      syncCalendarSessionsFromSnapshot(nextSnapshot);

      if (!isOptimistic && nextSnapshot.dateKey !== todayDateKey) {
        const prevTodayKey = todayDateKey;
        setTodayDateKey(nextSnapshot.dateKey);
        setSelectedDateKey((prev) => (prev === prevTodayKey ? nextSnapshot.dateKey : prev));
        setReportDateKey((prev) => (prev === prevTodayKey ? nextSnapshot.dateKey : prev));
      }

      const nextActiveSessionId = nextSnapshot.activeSession?.id ?? null;
      const activeSessionChanged = prevActiveSessionIdRef.current !== nextActiveSessionId;
      prevActiveSessionIdRef.current = nextActiveSessionId;

      if (
        !isOptimistic &&
        nextSnapshot.activeSession &&
        (!hasInitialSubjectChoiceRef.current || activeSessionChanged)
      ) {
        updateSelectedSubjectId(nextSnapshot.activeSession.subjectId ?? '', true);
        return;
      }

      if (!nextSnapshot.activeSession && selectedSubjectIdRef.current) {
        const currentSubj = subjectsRef.current.find(
          (s) => s.id === selectedSubjectIdRef.current
        );
        if (currentSubj?.isArchived) {
          const firstActive = subjectsRef.current.find((s) => !s.isArchived);
          updateSelectedSubjectId(firstActive?.id ?? '', true);
        }
      }
    },
    [syncCalendarSessionsFromSnapshot, updateSelectedSubjectId, todayDateKey]
  );

  const fetchCalendarRange = useCallback(
    async (dateKey: string, mode: CalendarMode, todayKey: string) => {
      try {
        setCalendarLoading(true);
        const range =
          mode === 'month'
            ? getMonthGridRangeForDateKey(dateKey)
            : mode === 'week'
              ? getWeekRangeForDateKey(dateKey)
              : { start: dateKey, end: dateKey };
        const payload = await apiJson<CalendarRangePayload>(
          `/api/calendar?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`
        );
        calendarDataRef.current = payload;
        setCalendarData(payload);
        subjectsRef.current = payload.subjects;
        setSubjects(payload.subjects);
        const firstActive = payload.subjects.find((s) => !s.isArchived);
        if (!hasInitialSubjectChoiceRef.current && firstActive) {
          updateSelectedSubjectId(firstActive.id, true);
        } else if (!prevActiveSessionIdRef.current && selectedSubjectIdRef.current) {
          const currentSubj = payload.subjects.find(
            (s) => s.id === selectedSubjectIdRef.current
          );
          if (currentSubj?.isArchived) {
            updateSelectedSubjectId(firstActive?.id ?? '', true);
          }
        }
        const matchedToday = payload.days.find((d) => d.date === todayKey);
        if (matchedToday) {
          todayCalendarDayRef.current = matchedToday;
          setTodayCalendarDay(matchedToday);
          setTodayPrayerDay(matchedToday.prayerDay);
        } else if (!todayCalendarDayRef.current || todayCalendarDayRef.current.date !== todayKey) {
          const todayPayload = await apiJson<CalendarRangePayload>(
            `/api/calendar?start=${encodeURIComponent(todayKey)}&end=${encodeURIComponent(todayKey)}`
          );
          const todayEntry = todayPayload.days[0] ?? null;
          if (todayEntry) {
            todayCalendarDayRef.current = todayEntry;
            setTodayCalendarDay(todayEntry);
            setTodayPrayerDay(todayEntry.prayerDay);
          }
        }
      } catch (error) {
        handleApiError(error, 'تعذر تحميل بيانات التقويم');
      } finally {
        setCalendarLoading(false);
      }
    },
    [handleApiError, updateSelectedSubjectId]
  );

  const fetchStopwatch = useCallback(
    async (useHeartbeat: boolean = false) => {
      try {
        const next = useHeartbeat
          ? await apiJson<StopwatchSnapshot>('/api/stopwatch/heartbeat', { method: 'POST' })
          : await apiJson<StopwatchSnapshot>('/api/stopwatch');
        applyStopwatchSnapshot(next);
      } catch (error) {
        handleApiError(error, 'تعذر مزامنة ساعة المذاكرة');
      }
    },
    [applyStopwatchSnapshot, handleApiError]
  );

  const fetchHabits = useCallback(
    async (dateKey: string) => {
      try {
        const payload = await apiJson<DailyHabitsAndTasksPayload>(
          `/api/habits?date=${encodeURIComponent(dateKey)}`
        );
        habitsDataRef.current = payload;
        setHabitsData(payload);
      } catch (error) {
        handleApiError(error, 'تعذر تحميل العادات اليومية');
      } finally {
        setHabitsLoading(false);
      }
    },
    [handleApiError]
  );

  const fetchReportPreviewOnly = useCallback(
    async (dateKey: string) => {
      try {
        const preview = await apiJson<NightlyReportPreviewPayload>(
          `/api/reports/preview?date=${encodeURIComponent(dateKey)}`
        );
        setReportPreview(preview);
      } catch (error) {
        handleApiError(error, 'تعذر تحديث معاينة التقرير');
      } finally {
        setReportsLoading(false);
      }
    },
    [handleApiError]
  );

  const fetchHistoricalReportPreview = useCallback(
    async (dateKey: string) => {
      try {
        const preview = await apiJson<NightlyReportPreviewPayload>(
          `/api/reports/preview?date=${encodeURIComponent(dateKey)}`
        );
        setHistoricalReportPreview(preview);
      } catch (error) {
        handleApiError(error, 'تعذر تحميل تقرير اليوم المحدد');
      }
    },
    [handleApiError]
  );

  const fetchReportArchive = useCallback(async () => {
    setArchiveLoading(true);
    try {
      const payload = await apiJson<{ items: ReportArchiveItem[] }>('/api/reports/archive?days=60');
      setReportArchive(payload.items ?? []);
    } catch (error) {
      handleApiError(error, 'تعذر تحميل أرشيف التقارير');
    } finally {
      setArchiveLoading(false);
    }
  }, [handleApiError]);

  const fetchSettingsAndPush = useCallback(async () => {
    try {
      const [cfg, push] = await Promise.all([
        apiJson<AppSettingsData>('/api/settings'),
        apiJson<PushStatusPayload>('/api/push/subscribe'),
      ]);
      setSettings(cfg);
      setPushStatus(await includeCurrentDevicePushState(push));
    } catch (error) {
      handleApiError(error, 'تعذر تحميل الإعدادات');
    }
  }, [handleApiError]);

  const fetchMilestones = useCallback(async () => {
    try {
      const payload = await apiJson<MilestonesStatePayload>('/api/milestones');
      setMilestonesState(payload);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace('/login');
      }
    }
  }, [router]);

  const fetchReportsAndSettings = useCallback(
    async (dateKey: string) => {
      await Promise.all([
        fetchReportPreviewOnly(dateKey),
        fetchReportArchive(),
        fetchSettingsAndPush(),
      ]);
    },
    [fetchReportPreviewOnly, fetchReportArchive, fetchSettingsAndPush]
  );

  // Sync theme attribute on <html>
  const activeTheme = settings?.theme ?? 'dark';
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', activeTheme);
    document.documentElement.classList.toggle('light', activeTheme === 'light');
  }, [activeTheme]);

  // Initial non-calendar data load
  useEffect(() => {
    const t = window.setTimeout(() => {
      void Promise.all([
        fetchStopwatch(false),
        fetchHabits(todayDateKey),
        fetchReportsAndSettings(todayDateKey),
        fetchMilestones(),
      ]);
    }, 0);
    return () => window.clearTimeout(t);
  }, [todayDateKey, fetchStopwatch, fetchHabits, fetchReportsAndSettings, fetchMilestones]);

  // Lazy-load resolved sub-problems count only when Achievements opens (keeps Home boot fast).
  useEffect(() => {
    if (activeTab !== 'achievements' || muhasabaVisited) return;
    let cancelled = false;
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      void fetch('/api/muhasaba/problems?archived=archived', { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok || cancelled) return;
          const data = (await res.json().catch(() => null)) as { resolvedCount?: number } | null;
          if (!cancelled && typeof data?.resolvedCount === 'number') {
            setResolvedProblemsCount(data.resolvedCount);
          }
        })
        .catch(() => {
          // Ignore 401/offline silently; MuhasabaView refreshes on open.
        });
    }, 0);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(t);
    };
  }, [activeTab, muhasabaVisited]);

  useEffect(() => {
    return () => {
      if (stickerToastTimerRef.current !== null) {
        window.clearTimeout(stickerToastTimerRef.current);
      }
    };
  }, []);

  // Background check for missed-yesterday catch-up & overdue nightly Telegram report delivery
  useEffect(() => {
    if (!reportPreview || reportPreview.dateKey !== todayDateKey) return;
    let isPastCutoff = false;
    try {
      const nowMinutes = getCairoSecondsOfDay(new Date(Date.now() + serverClockOffsetRef.current)) / 60;
      isPastCutoff = nowMinutes >= parseHHMM(reportPreview.resolvedReportTime);
    } catch {
      isPastCutoff = false;
    }

    const phase = isPastCutoff && !reportPreview.reportSent ? 'due' : 'boot';
    const stamp = `${todayDateKey}:${phase}`;
    if (autoCheckStampRef.current === stamp) return;
    autoCheckStampRef.current = stamp;

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await apiJson<{
            caughtUpYesterday?: boolean;
            sentToday?: boolean;
          }>('/api/reports/send-telegram', {
            method: 'POST',
            body: JSON.stringify({ mode: 'auto_check' }),
          });
          if (res?.caughtUpYesterday || res?.sentToday) {
            await Promise.all([fetchReportPreviewOnly(todayDateKey), fetchReportArchive()]);
          }
        } catch {
          // Silent background guard: ignore transient network or mock failures
        }
      })();
    }, 800);

    return () => window.clearTimeout(timer);
  }, [reportPreview, todayDateKey, fetchReportPreviewOnly, fetchReportArchive]);

  // Load calendar range on mount and whenever selected date or day/week/month mode changes
  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey);
    }, 0);
    return () => window.clearTimeout(t);
  }, [selectedDateKey, calendarMode, todayDateKey, fetchCalendarRange]);

  // Google Calendar defaults: week view on desktop, day view on narrow screens.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(max-width: 639px)').matches) return;
    const t = window.setTimeout(() => setCalendarMode('day'), 0);
    return () => window.clearTimeout(t);
  }, []);

  // Smart live timer: 1s tick ONLY when stopwatch is actively running; quiet 15s tick when idle
  const isStopwatchRunning = Boolean(stopwatch?.activeSession);
  const lastCairoDateRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastCairoDateRef.current === null) {
      lastCairoDateRef.current = getCairoDateKey();
    }
    const tickIntervalMs = isStopwatchRunning ? 1000 : 15_000;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const now = Date.now();
      setNowMs(now);
      const currentCairoKey = getCairoDateKey(new Date(now));
      if (currentCairoKey !== lastCairoDateRef.current) {
        lastCairoDateRef.current = currentCairoKey;
        // Cairo midnight crossed: ask the server for the unified logical day
        // (a Fajr-to-Fajr day / shifted «ابدأ من الآن» window keeps the
        // previous key until its Fajr boundary). Never poll every tick.
        void fetchStopwatch(false);
      }
    }, tickIntervalMs);
    return () => window.clearInterval(id);
  }, [isStopwatchRunning, fetchStopwatch]);

  // 30-second background sync + visibilitychange resync (heartbeat only when visible & running)
  useEffect(() => {
    const shouldSendHeartbeat = () =>
      isStopwatchRunning &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible';

    const syncNow = () => {
      void fetchStopwatch(shouldSendHeartbeat());
    };

    const intervalId = window.setInterval(syncNow, 30_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchStopwatch(shouldSendHeartbeat());
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isStopwatchRunning, fetchStopwatch]);

  const { liveXpSeconds, liveLapSeconds, effectiveNowMs } = computeLiveStopwatchState(
    stopwatch,
    nowMs,
    serverClockOffsetMs
  );

  // Single source of truth for study streak across Today, Agenda, DayStrip, and Achievements.
  const streakSummary = computeStreakSummary(reportArchive, liveXpSeconds, todayDateKey);

  const authedApiJson = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      try {
        return await apiJson<T>(url, init);
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) {
          router.replace('/login');
        }
        throw error;
      }
    },
    [router]
  );

  const persistMonitoringStatus = useCallback((status: MonitoringClientStatus) => {
    setMonitoringStatus(status);
    try {
      window.localStorage.setItem(MONITORING_STATUS_STORAGE_KEY, JSON.stringify(status));
    } catch {
      // Storage can be unavailable in private browsing; the in-memory state still works.
    }
  }, []);

  /**
   * Runs the authenticated monitoring tick. The dashboard calls this every five
   * minutes (and whenever it regains focus) so accountability works even without
   * an external cron scheduler.
   */
  const runMonitoringTick = useCallback(
    async (options: { silent?: boolean } = {}): Promise<MonitoringTickPayload | null> => {
      if (monitoringTickInFlightRef.current) return null;
      monitoringTickInFlightRef.current = true;
      setMonitoringStatus((prev) => ({ ...prev, running: true }));

      try {
        let payload: MonitoringTickPayload | null = null;
        const requestTick = async () => {
          payload = await apiJson<MonitoringTickPayload>('/api/monitoring/tick', {
            method: 'POST',
          });
          return payload;
        };

        if ('locks' in navigator) {
          await navigator.locks.request(
            'mizan-monitoring-tick',
            { ifAvailable: true },
            async (lock) => {
              if (lock) await requestTick();
            }
          );
        } else {
          await requestTick();
        }

        const executed = payload as MonitoringTickPayload | null;
        if (executed) {
          persistMonitoringStatus({
            running: false,
            lastCheckedAt: new Date().toISOString(),
            lastAction: executed.action,
            lastError: null,
          });
        } else {
          setMonitoringStatus((prev) => ({ ...prev, running: false }));
        }
        return executed;
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) {
          router.replace('/login');
          setMonitoringStatus((prev) => ({ ...prev, running: false }));
          return null;
        }

        const message =
          error instanceof Error ? error.message : 'تعذر تشغيل فحص المتابعة';
        persistMonitoringStatus({
          running: false,
          lastCheckedAt: new Date().toISOString(),
          lastAction: null,
          lastError: message,
        });
        if (!options.silent) setGlobalError(message);
        return null;
      } finally {
        monitoringTickInFlightRef.current = false;
      }
    },
    [persistMonitoringStatus, router]
  );

  useEffect(() => {
    const kickoffId = window.setTimeout(() => {
      void runMonitoringTick({ silent: true });
    }, 0);
    const intervalId = window.setInterval(() => {
      void runMonitoringTick({ silent: true });
    }, 5 * 60_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runMonitoringTick({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(kickoffId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [runMonitoringTick]);

  async function runDirectMutation(
    fn: () => Promise<void>,
    fallbackMessage: string
  ): Promise<void> {
    setGlobalError(null);
    try {
      await fn();
    } catch (error) {
      handleApiError(error, fallbackMessage);
    }
  }

  const handleToggleTheme = useCallback(async () => {
    const previousTheme = activeTheme;
    const nextTheme: 'dark' | 'light' = activeTheme === 'dark' ? 'light' : 'dark';
    setSettings((prev) => (prev ? { ...prev, theme: nextTheme } : prev));
    setGlobalError(null);
    try {
      const updated = await authedApiJson<AppSettingsData>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: nextTheme }),
      });
      setSettings(updated);
    } catch (error) {
      setSettings((prev) => (prev ? { ...prev, theme: previousTheme } : prev));
      handleApiError(error, 'تعذر حفظ المظهر');
    }
  }, [activeTheme, authedApiJson, handleApiError]);

  const handleLogout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    router.replace('/login');
  }, [router]);

  const handleSubmitExcuse = useCallback(
    async (payload: { isExcused: boolean; reason?: string }) => {
      setGlobalError(null);
      const saved = await authedApiJson<{
        dateKey: string;
        isExcused: boolean;
        excuseReason: string | null;
        excusedAt: string | null;
      }>('/api/day/excuse', {
        method: 'POST',
        body: JSON.stringify({
          dateKey: todayDateKey,
          isExcused: payload.isExcused,
          reason: payload.reason,
        }),
      });

      const patchDay = (pd: PrayerDayResult): PrayerDayResult =>
        pd.date === saved.dateKey
          ? {
              ...pd,
              isExcused: saved.isExcused,
              excuseReason: saved.excuseReason,
              excusedAt: saved.excusedAt,
            }
          : pd;

      setTodayPrayerDay((prev) => (prev ? patchDay(prev) : prev));
      setTodayCalendarDay((prev) => {
        if (!prev) return prev;
        const next = { ...prev, prayerDay: patchDay(prev.prayerDay) };
        todayCalendarDayRef.current = next;
        return next;
      });
      setCalendarData((prev) => {
        if (!prev) return prev;
        const next: CalendarRangePayload = {
          ...prev,
          days: prev.days.map((d) =>
            d.date === saved.dateKey ? { ...d, prayerDay: patchDay(d.prayerDay) } : d
          ),
        };
        calendarDataRef.current = next;
        return next;
      });
      void fetchReportPreviewOnly(todayDateKey);
    },
    [authedApiJson, fetchReportPreviewOnly, todayDateKey]
  );

  const handleStartNow = useCallback(async () => {
    if (startNowBusy) return;
    setStartNowBusy(true);
    setGlobalError(null);
    try {
      const started = await authedApiJson<{ dateKey: string; endsAt: string }>(
        '/api/day/start-now',
        { method: 'POST' }
      );
      const targetKey = started.dateKey || todayDateKey;
      if (targetKey !== todayDateKey) {
        setTodayDateKey(targetKey);
        setSelectedDateKey((prev) => (prev === todayDateKey ? targetKey : prev));
        setReportDateKey((prev) => (prev === todayDateKey ? targetKey : prev));
      }
      await Promise.all([
        fetchStopwatch(false),
        fetchCalendarRange(
          selectedDateKey === todayDateKey ? targetKey : selectedDateKey,
          calendarMode,
          targetKey
        ),
        fetchReportPreviewOnly(targetKey),
      ]);
    } catch (error) {
      handleApiError(error, 'تعذر فتح اليوم من الآن');
    } finally {
      setStartNowBusy(false);
    }
  }, [
    authedApiJson,
    calendarMode,
    fetchCalendarRange,
    fetchReportPreviewOnly,
    fetchStopwatch,
    handleApiError,
    selectedDateKey,
    startNowBusy,
    todayDateKey,
  ]);

  const buildOptimisticStopwatchSnapshot = useCallback(
    (
      prev: StopwatchSnapshot | null,
      endpoint: string,
      body?: Record<string, unknown>
    ): StopwatchSnapshot | null => {
      if (!prev || prev.isLocked) return null;
      const effectiveNow = Date.now() + serverClockOffsetRef.current;
      const nowIso = new Date(effectiveNow).toISOString();

      if (endpoint === '/api/stopwatch/start') {
        if (prev.activeSession) return null;
        const subjId = (body?.subjectId as string | null | undefined) ?? null;
        const subj = subjId ? subjectsRef.current.find((s) => s.id === subjId) ?? null : null;
        const explicitBlockId =
          typeof body?.calendarBlockId === 'string' ? body.calendarBlockId : null;
        const newSession: StopwatchSessionItem = {
          id: `optimistic-${effectiveNow}`,
          date: prev.dateKey,
          subjectId: subjId,
          calendarBlockId: explicitBlockId,
          subjectName: subj?.name ?? null,
          subjectColor: subj?.color ?? null,
          blockCode: prev.currentBlockCode ?? 'block_1',
          startedAt: nowIso,
          endedAt: null,
          durationSeconds: 0,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: nowIso,
          isActive: true,
        };
        return {
          ...prev,
          activeSession: newSession,
          sessions: [...prev.sessions, newSession],
        };
      }

      if (endpoint === '/api/stopwatch/pause') {
        const active = prev.activeSession;
        if (!active) return null;
        const elapsedSec = Math.max(
          0,
          Math.floor((effectiveNow - Date.parse(active.startedAt)) / 1000)
        );
        const closedBase = Math.max(0, prev.todayXpSeconds - active.durationSeconds);
        const updatedSessions = prev.sessions.map((s) =>
          s.id === active.id
            ? {
                ...s,
                endedAt: nowIso,
                lastHeartbeatAt: nowIso,
                durationSeconds: elapsedSec,
                isActive: false,
              }
            : s
        );
        return {
          ...prev,
          todayXpSeconds: closedBase + elapsedSec,
          activeSession: null,
          sessions: updatedSessions,
        };
      }

      if (endpoint === '/api/stopwatch/lap') {
        const active = prev.activeSession;
        if (!active) return null;
        const elapsedSec = Math.max(
          0,
          Math.floor((effectiveNow - Date.parse(active.startedAt)) / 1000)
        );
        const closedBase = Math.max(0, prev.todayXpSeconds - active.durationSeconds);
        const nextSubjId =
          body?.subjectId !== undefined ? (body.subjectId as string | null) : active.subjectId;
        const nextSubj = nextSubjId
          ? subjectsRef.current.find((s) => s.id === nextSubjId) ?? null
          : null;
        const nextBlockId =
          body?.calendarBlockId !== undefined
            ? (body.calendarBlockId as string | null)
            : nextSubjId === active.subjectId
              ? (active.calendarBlockId ?? null)
              : null;
        const closedActive: StopwatchSessionItem = {
          ...active,
          endedAt: nowIso,
          lastHeartbeatAt: nowIso,
          durationSeconds: elapsedSec,
          isActive: false,
        };
        const nextActive: StopwatchSessionItem = {
          id: `optimistic-lap-${effectiveNow}`,
          date: prev.dateKey,
          subjectId: nextSubjId,
          calendarBlockId: nextBlockId,
          subjectName: nextSubj?.name ?? null,
          subjectColor: nextSubj?.color ?? null,
          blockCode: prev.currentBlockCode ?? active.blockCode,
          startedAt: nowIso,
          endedAt: null,
          durationSeconds: 0,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: nowIso,
          isActive: true,
        };
        return {
          ...prev,
          todayXpSeconds: closedBase + elapsedSec,
          activeSession: nextActive,
          sessions: [...prev.sessions.map((s) => (s.id === active.id ? closedActive : s)), nextActive],
        };
      }

      return null;
    },
    []
  );

  const runStopwatchAction = useCallback(
    async (
      endpoint: string,
      body?: Record<string, unknown>,
      rethrowOnError: boolean = false
    ): Promise<void> => {
      if (stopwatchActionInFlightRef.current) {
        return;
      }
      stopwatchActionInFlightRef.current = true;
      setStopwatchError(null);
      setGlobalError(null);
      setStopwatchBusy(true);

      const rollbackStopwatch = stopwatchRef.current;
      const rollbackCalendar = calendarDataRef.current;
      const rollbackTodayCalDay = todayCalendarDayRef.current;

      const optimistic = buildOptimisticStopwatchSnapshot(rollbackStopwatch, endpoint, body);
      if (optimistic) {
        applyStopwatchSnapshot(optimistic, true);
      }

      try {
        const next = await authedApiJson<StopwatchSnapshot>(endpoint, {
          method: 'POST',
          body: body ? JSON.stringify(body) : JSON.stringify({}),
        });
        applyStopwatchSnapshot(next, false);
        void fetchReportPreviewOnly(todayDateKey);
      } catch (error) {
        if (optimistic) {
          stopwatchRef.current = rollbackStopwatch;
          setStopwatch(rollbackStopwatch);
          calendarDataRef.current = rollbackCalendar;
          setCalendarData(rollbackCalendar);
          todayCalendarDayRef.current = rollbackTodayCalDay;
          setTodayCalendarDay(rollbackTodayCalDay);
        }
        if (error instanceof ApiClientError && error.status === 401) {
          return;
        }
        const message = error instanceof Error ? error.message : 'تعذر تنفيذ عملية العداد';
        setStopwatchError(message);
        if (!rethrowOnError) {
          setGlobalError(message);
        } else {
          throw error;
        }
      } finally {
        stopwatchActionInFlightRef.current = false;
        setStopwatchBusy(false);
      }
    },
    [
      applyStopwatchSnapshot,
      authedApiJson,
      buildOptimisticStopwatchSnapshot,
      fetchReportPreviewOnly,
      todayDateKey,
    ]
  );

  const handleStartStopwatch = useCallback(
    async (override?: { subjectId?: string | null; calendarBlockId?: string | null }) => {
      const subj =
        override?.subjectId !== undefined ? override.subjectId : selectedSubjectId || null;
      if (override?.subjectId !== undefined) {
        updateSelectedSubjectId(override.subjectId ?? '', true);
      }

      const payload: Record<string, unknown> = { subjectId: subj };
      if (override?.calendarBlockId !== undefined) {
        payload.calendarBlockId = override.calendarBlockId;
      }

      if (stopwatchRef.current?.activeSession && override?.calendarBlockId !== undefined) {
        await runStopwatchAction('/api/stopwatch/lap', payload);
        return;
      }

      await runStopwatchAction('/api/stopwatch/start', payload);
    },
    [runStopwatchAction, selectedSubjectId, updateSelectedSubjectId]
  );

  const handlePauseStopwatch = useCallback(async () => {
    await runStopwatchAction('/api/stopwatch/pause');
  }, [runStopwatchAction]);

  const handleLapStopwatch = useCallback(async () => {
    await runStopwatchAction('/api/stopwatch/lap', {
      subjectId: selectedSubjectId || null,
    });
  }, [runStopwatchAction, selectedSubjectId]);

  const handleManualAdjustment = useCallback(
    async (payload: {
      dateKey: string;
      subjectId: string | null;
      startMin: number;
      endMin: number;
      reason: string;
      notes: string | null;
    }) => {
      await runStopwatchAction('/api/stopwatch/manual', payload, true);
    },
    [runStopwatchAction]
  );

  const handleCompleteMilestone = useCallback(
    async (stage: 1 | 2 | 3 | 4) => {
      if (milestonesBusy) return;
      const subjectId = stopwatchRef.current?.activeSession
        ? stopwatchRef.current.activeSession.subjectId
        : selectedSubjectIdRef.current || null;

      setMilestonesBusy(true);
      setGlobalError(null);
      try {
        const res = await authedApiJson<{
          state: MilestonesStatePayload;
          run: SolveMilestoneRun;
          unlockedSticker: EarnedStickerItem;
        }>('/api/milestones/complete', {
          method: 'POST',
          body: JSON.stringify({ subjectId, stage }),
        });
        setMilestonesState(res.state);
        setRecentStickerToast(res.unlockedSticker);
        if (stickerToastTimerRef.current !== null) {
          window.clearTimeout(stickerToastTimerRef.current);
        }
        stickerToastTimerRef.current = window.setTimeout(() => {
          setRecentStickerToast(null);
        }, 7500);
      } catch (error) {
        handleApiError(error, 'تعذر تسجيل المرحلة والمكافأة');
      } finally {
        setMilestonesBusy(false);
      }
    },
    [authedApiJson, handleApiError, milestonesBusy]
  );

  const handleResetMilestones = useCallback(async () => {
    if (milestonesBusy) return;
    const subjectId = stopwatchRef.current?.activeSession
      ? stopwatchRef.current.activeSession.subjectId
      : selectedSubjectIdRef.current || null;

    setMilestonesBusy(true);
    setGlobalError(null);
    try {
      const res = await authedApiJson<{ state: MilestonesStatePayload }>('/api/milestones/reset', {
        method: 'POST',
        body: JSON.stringify({ subjectId }),
      });
      setMilestonesState(res.state);
    } catch (error) {
      handleApiError(error, 'تعذر بدء جولة حل جديدة');
    } finally {
      setMilestonesBusy(false);
    }
  }, [authedApiJson, handleApiError, milestonesBusy]);

  const applySavedBlockLocally = useCallback((savedBlock: CalendarBlockRow, isEdit: boolean) => {
    const patchDayBlocks = (day: CalendarDayPayload): CalendarDayPayload => {
      const filtered = day.blocks.filter((b) => b.id !== savedBlock.id);
      if (doesCalendarBlockMatchDate(savedBlock, day.date)) {
        filtered.push(savedBlock);
        filtered.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
      }
      return { ...day, blocks: filtered };
    };

    setCalendarData((prev) => {
      if (!prev) return prev;
      const nextBlocks = isEdit
        ? prev.calendarBlocks.map((b) => (b.id === savedBlock.id ? savedBlock : b))
        : [...prev.calendarBlocks, savedBlock];
      const next: CalendarRangePayload = {
        ...prev,
        calendarBlocks: nextBlocks,
        days: prev.days.map(patchDayBlocks),
      };
      calendarDataRef.current = next;
      return next;
    });

    setTodayCalendarDay((prev) => {
      if (!prev) return prev;
      const next = patchDayBlocks(prev);
      todayCalendarDayRef.current = next;
      return next;
    });
  }, []);

  async function handleSaveBlock(payload: {
    id?: string;
    title: string;
    kind: CalendarBlockKind;
    subjectId: string | null;
    date: string | null;
    recurrenceDays: number[] | null;
    startMin: number;
    endMin: number;
    notes: string | null;
  }) {
    setGlobalError(null);
    const reqBody = JSON.stringify({
      title: payload.title,
      kind: payload.kind,
      subjectId: payload.subjectId,
      date: payload.date,
      recurrenceDays: payload.recurrenceDays,
      startMin: payload.startMin,
      endMin: payload.endMin,
      notes: payload.notes,
    });
    const savedBlock = payload.id
      ? await authedApiJson<CalendarBlockRow>(`/api/calendar/${payload.id}`, {
          method: 'PATCH',
          body: reqBody,
        })
      : await authedApiJson<CalendarBlockRow>('/api/calendar', {
          method: 'POST',
          body: reqBody,
        });

    if (savedBlock && typeof savedBlock.id === 'string') {
      applySavedBlockLocally(savedBlock, Boolean(payload.id));
    } else {
      await fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey);
    }
  }

  async function handleDeleteBlock(id: string) {
    setGlobalError(null);
    await authedApiJson(`/api/calendar/${id}`, { method: 'DELETE' });
    setCalendarData((prev) => {
      if (!prev) return prev;
      const next: CalendarRangePayload = {
        ...prev,
        calendarBlocks: prev.calendarBlocks.filter((b) => b.id !== id),
        days: prev.days.map((d) => ({
          ...d,
          blocks: d.blocks.filter((b) => b.id !== id),
        })),
      };
      calendarDataRef.current = next;
      return next;
    });
    setTodayCalendarDay((prev) => {
      if (!prev) return prev;
      const next = { ...prev, blocks: prev.blocks.filter((b) => b.id !== id) };
      todayCalendarDayRef.current = next;
      return next;
    });
  }

  async function handleToggleHabit(input: {
    dateKey: string;
    habitId: string;
    completed: boolean;
    countValue?: number | null;
    inMosque?: boolean;
  }) {
    const prevHabits = habitsDataRef.current;

    if (prevHabits) {
      const patchHabit = (h: DailyHabitItem): DailyHabitItem => {
        if (h.id !== input.habitId) return h;
        const nextCount = h.tracksCount
          ? input.completed
            ? Math.max(1, Math.floor(input.countValue ?? (h.countValue || 1)))
            : 0
          : 0;
        const nextMosque =
          h.tracksMosque && input.completed
            ? input.inMosque !== undefined
              ? Boolean(input.inMosque)
              : h.inMosque
            : false;
        return {
          ...h,
          completed: input.completed,
          countValue: nextCount,
          inMosque: nextMosque,
          completedAt: input.completed ? h.completedAt ?? new Date().toISOString() : null,
        };
      };

      const optimisticHabits: DailyHabitsAndTasksPayload = {
        ...prevHabits,
        habits: prevHabits.habits.map(patchHabit),
        allHabits: prevHabits.allHabits.map(patchHabit),
      };
      habitsDataRef.current = optimisticHabits;
      setHabitsData(optimisticHabits);
    }

    await runDirectMutation(async () => {
      try {
        const saved = await authedApiJson<Partial<DailyHabitItem>>('/api/habits/log', {
          method: 'POST',
          body: JSON.stringify(input),
        });
        if (saved && saved.id) {
          setHabitsData((curr) => {
            if (!curr) return curr;
            const mergeItem = (h: DailyHabitItem): DailyHabitItem =>
              h.id === saved.id ? { ...h, ...saved } : h;
            const synced: DailyHabitsAndTasksPayload = {
              ...curr,
              habits: curr.habits.map(mergeItem),
              allHabits: curr.allHabits.map(mergeItem),
            };
            habitsDataRef.current = synced;
            return synced;
          });
        } else {
          await fetchHabits(todayDateKey);
        }
      } catch (error) {
        // Per-item rollback so failing one habit never clobbers another successful toggle (F-07).
        const prevItem =
          prevHabits?.allHabits.find((h) => h.id === input.habitId) ??
          prevHabits?.habits.find((h) => h.id === input.habitId);
        if (prevItem) {
          setHabitsData((curr) => {
            if (!curr) return curr;
            const rollback = (h: DailyHabitItem): DailyHabitItem =>
              h.id === prevItem.id ? prevItem : h;
            const restored: DailyHabitsAndTasksPayload = {
              ...curr,
              habits: curr.habits.map(rollback),
              allHabits: curr.allHabits.map(rollback),
            };
            habitsDataRef.current = restored;
            return restored;
          });
        }
        throw error;
      }
    }, 'تعذر تحديث حالة العادة');
  }

  async function handleCreateCustomHabit(input: {
    title: string;
    targetLabel?: string | null;
    tracksCount?: boolean;
  }) {
    setGlobalError(null);
    await authedApiJson('/api/habits/custom', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await fetchHabits(todayDateKey);
  }

  async function handleUpdateHabit(
    habitId: string,
    patch: { title?: string; isActive?: boolean }
  ) {
    await runDirectMutation(async () => {
      await authedApiJson(`/api/habits/${habitId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await fetchHabits(todayDateKey);
    }, 'تعذر تحديث العادة');
  }

  async function handleToggleTodayTask(taskId: string, completed: boolean) {
    const prevHabits = habitsDataRef.current;
    if (prevHabits) {
      const optimisticTasks: DailyHabitsAndTasksPayload = {
        ...prevHabits,
        todayTasks: prevHabits.todayTasks.map((t) =>
          t.id === taskId ? { ...t, completed } : t
        ),
      };
      habitsDataRef.current = optimisticTasks;
      setHabitsData(optimisticTasks);
    }

    await runDirectMutation(async () => {
      try {
        const updated = await authedApiJson<TopTaskItem>(`/api/tasks/top3/${taskId}`, {
          method: 'PATCH',
          body: JSON.stringify({ completed }),
        });
        if (updated && updated.id) {
          setHabitsData((curr) => {
            if (!curr) return curr;
            const synced: DailyHabitsAndTasksPayload = {
              ...curr,
              todayTasks: curr.todayTasks.map((t) => (t.id === updated.id ? updated : t)),
            };
            habitsDataRef.current = synced;
            return synced;
          });
        }
      } catch (error) {
        // Per-task rollback so failing one toggle never clobbers unrelated task updates (F-07).
        const prevTask = prevHabits?.todayTasks.find((t) => t.id === taskId);
        if (prevTask) {
          setHabitsData((curr) => {
            if (!curr) return curr;
            const restored: DailyHabitsAndTasksPayload = {
              ...curr,
              todayTasks: curr.todayTasks.map((t) => (t.id === prevTask.id ? prevTask : t)),
            };
            habitsDataRef.current = restored;
            return restored;
          });
        }
        throw error;
      }
    }, 'تعذر تحديث حالة المهمة');
  }

  async function handleSaveTomorrowTasks(forDate: string, titles: string[]) {
    setGlobalError(null);
    await authedApiJson('/api/tasks/top3', {
      method: 'POST',
      body: JSON.stringify({ forDate, titles }),
    });
    await fetchHabits(todayDateKey);
  }

  async function handleSaveSettings(patch: Record<string, unknown>): Promise<AppSettingsData> {
    setGlobalError(null);
    const updated = await authedApiJson<AppSettingsData>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    setSettings(updated);
    await Promise.all([
      fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey),
      fetchStopwatch(false),
      fetchReportsAndSettings(todayDateKey),
    ]);
    return updated;
  }

  async function handleCreateSubject(input: { name: string; color: string }) {
    setGlobalError(null);
    await authedApiJson('/api/subjects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await Promise.all([
      fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey),
      fetchStopwatch(false),
    ]);
  }

  async function handleUpdateSubject(patch: {
    id: string;
    name?: string;
    color?: string;
    isArchived?: boolean;
  }) {
    await runDirectMutation(async () => {
      await authedApiJson('/api/subjects', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await Promise.all([
        fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey),
        fetchStopwatch(false),
      ]);
    }, 'تعذر تحديث المادة');
  }

  async function handleEnableWebPush() {
    if (
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      throw new Error('متصفحك الحالي لا يدعم إشعارات Web Push');
    }
    if (!('Notification' in window)) {
      throw new Error('متصفحك الحالي لا يدعم إشعارات المتصفح');
    }
    if (!window.isSecureContext) {
      throw new Error('إشعارات المتصفح تحتاج إلى فتح الموقع عبر اتصال HTTPS آمن');
    }
    if (!pushStatus?.configured || !pushStatus.publicKey) {
      const message =
        pushStatus?.configurationIssue === 'mismatch'
          ? 'مفتاحا VAPID العام والخاص غير متطابقين على الخادم'
          : pushStatus?.configurationIssue === 'invalid'
            ? 'صيغة مفاتيح VAPID على الخادم غير صالحة'
            : 'مفاتيح VAPID غير مهيأة على الخادم';
      throw new Error(message);
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error(
        permission === 'denied'
          ? 'الإشعارات محظورة لهذا الموقع؛ اسمح بها من إعدادات المتصفح ثم أعد المحاولة'
          : 'لم يتم منح إذن الإشعارات'
      );
    }

    try {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    } catch (error) {
      throw new Error(`تعذر تجهيز خدمة الإشعارات (${pushErrorName(error)})`);
    }
    const registration = await navigator.serviceWorker.ready;

    let subscription = await registration.pushManager.getSubscription();
    const applicationServerKey = urlBase64ToUint8Array(pushStatus.publicKey);
    if (applicationServerKey.byteLength !== 65 || applicationServerKey[0] !== 4) {
      throw new Error('مفتاح VAPID العام غير صالح على الخادم');
    }

    if (subscription && !matchesPushApplicationServerKey(subscription, applicationServerKey)) {
      await authedApiJson('/api/push/subscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      await subscription.unsubscribe();
      subscription = null;
    }

    if (!subscription) {
      try {
        subscription = await subscribeWithRetry(registration, applicationServerKey);
      } catch (error) {
        const errorName = pushErrorName(error);
        console.error('Push subscription failed:', error);
        throw new Error(`تعذر تسجيل الجهاز (${errorName}): ${describePushSubscriptionError(error)}`);
      }
    }

    try {
      await authedApiJson('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify(subscription.toJSON()),
      });
    } catch (error) {
      try {
        await subscription.unsubscribe();
      } catch {
        throw new Error(
          'لم يُحفظ الاشتراك على الخادم وتعذر تنظيفه تلقائيًا؛ ألغِ اشتراك الموقع من إعدادات المتصفح قبل المحاولة مجددًا'
        );
      }
      throw error;
    }
    const updatedPush = await authedApiJson<PushStatusPayload>('/api/push/subscribe');
    setPushStatus(await includeCurrentDevicePushState(updatedPush));
  }

  async function handleDisableWebPush() {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await authedApiJson('/api/push/subscribe', {
          method: 'DELETE',
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
    }
    const updatedPush = await authedApiJson<PushStatusPayload>('/api/push/subscribe');
    setPushStatus(await includeCurrentDevicePushState(updatedPush));
  }

  async function handleSendTestWebPush() {
    return authedApiJson<{ ok: boolean; sent: number; failed: number; removedExpired: number }>(
      '/api/push/test',
      { method: 'POST' }
    );
  }

  const handleCloseFocusOverlay = useCallback(() => {
    setFocusOverlayOpen(false);
  }, []);

  function openFocusMode() {
    setFocusOverlayOpen(true);
    if (typeof document !== 'undefined' && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }

  useEffect(() => {
    if (!reportModalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setReportModalOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reportModalOpen]);

  const handleChangeReportDate = useCallback(
    (nextDate: string) => {
      const clamped = nextDate > todayDateKey ? todayDateKey : nextDate;
      setReportDateKey(clamped);
      if (clamped === todayDateKey) {
        void fetchReportPreviewOnly(todayDateKey);
      } else {
        void fetchHistoricalReportPreview(clamped);
      }
    },
    [todayDateKey, fetchReportPreviewOnly, fetchHistoricalReportPreview]
  );

  const handleChangeTab = useCallback(
    (tab: ActiveTab) => {
      setActiveTab(tab);
      if (tab === 'journal') {
        setMuhasabaVisited(true);
      }
      if (tab === 'reports') {
        void fetchReportPreviewOnly(todayDateKey);
        void fetchReportArchive();
        if (reportDateKey !== todayDateKey) {
          void fetchHistoricalReportPreview(reportDateKey);
        }
      }
    },
    [fetchReportPreviewOnly, fetchReportArchive, fetchHistoricalReportPreview, todayDateKey, reportDateKey]
  );

  const handleOpenReportScreenshot = useCallback(() => {
    setModalDateKey(todayDateKey);
    setReportModalOpen(true);
    void fetchReportPreviewOnly(todayDateKey);
  }, [fetchReportPreviewOnly, todayDateKey]);

  const handleOpenReportScreenshotForDate = useCallback(
    (dateKey: string) => {
      setModalDateKey(dateKey);
      setReportModalOpen(true);
      if (dateKey === todayDateKey) {
        void fetchReportPreviewOnly(todayDateKey);
      } else {
        void fetchHistoricalReportPreview(dateKey);
      }
    },
    [fetchReportPreviewOnly, fetchHistoricalReportPreview, todayDateKey]
  );

  const handleAfterTelegramSend = useCallback(async () => {
    await Promise.all([
      fetchReportPreviewOnly(todayDateKey),
      fetchReportArchive(),
      ...(reportDateKey !== todayDateKey ? [fetchHistoricalReportPreview(reportDateKey)] : []),
    ]);
  }, [fetchReportPreviewOnly, fetchReportArchive, fetchHistoricalReportPreview, todayDateKey, reportDateKey]);
  const handleNavigateDate = useCallback(
    (delta: number) => setSelectedDateKey((prev) => addDaysToDateKey(prev, delta)),
    []
  );
  const handleNavigateMonth = useCallback(
    (delta: number) => setSelectedDateKey((prev) => addMonthsToDateKey(prev, delta)),
    []
  );
  const handleGoToday = useCallback(() => setSelectedDateKey(todayDateKey), [todayDateKey]);
  const handleOpenCreateBlock = useCallback((date: string, startMin: number, endMin: number) => {
    setBlockDraft({
      editingBlock: null,
      defaultDate: date,
      defaultStartMin: startMin,
      defaultEndMin: endMin,
    });
  }, []);
  const handleOpenEditBlock = useCallback(
    (block: CalendarBlockRow) => {
      setBlockDraft({
        editingBlock: block,
        defaultDate: block.date ?? selectedDateKey,
        defaultStartMin: block.startMin,
        defaultEndMin: block.endMin,
      });
    },
    [selectedDateKey]
  );
  const handleQuickStartBlock = useCallback(
    (block: CalendarBlockRow) => {
      void handleStartStopwatch({
        subjectId: block.subjectId,
        calendarBlockId: block.id,
      });
    },
    [handleStartStopwatch]
  );
  const handlePauseFromCalendar = useCallback(() => {
    void handlePauseStopwatch();
  }, [handlePauseStopwatch]);

  const isLocked = Boolean(stopwatch?.isLocked || reportPreview?.isLocked);

  const todayCalDay = useMemo(
    () =>
      todayCalendarDay ??
      calendarData?.days.find((d) => d.date === todayDateKey) ??
      null,
    [todayCalendarDay, calendarData, todayDateKey]
  );
  const nowMinExact = getCairoSecondsOfDay(new Date(effectiveNowMs)) / 60;
  const liveTodaySessions = useMemo(
    () =>
      todayCalDay
        ? mergeLiveStopwatchIntoDaySessions(
            todayDateKey,
            todayCalDay.sessions,
            stopwatch?.activeSession ?? null,
            effectiveNowMs
          )
        : [],
    [todayCalDay, todayDateKey, stopwatch?.activeSession, effectiveNowMs]
  );
  const liveSessionsForBreakdown = useMemo(
    () =>
      todayCalDay
        ? liveTodaySessions
        : (stopwatch?.dateKey === todayDateKey ? stopwatch.sessions : []).map((s) => ({
            subjectId: s.subjectId,
            blockCode: s.blockCode,
            durationSeconds: s.isActive ? liveLapSeconds : s.durationSeconds,
          })),
    [todayCalDay, liveTodaySessions, stopwatch, todayDateKey, liveLapSeconds]
  );
  const subjectBreakdown = useMemo(
    () => buildSubjectStudyBreakdown(liveSessionsForBreakdown, subjects),
    [liveSessionsForBreakdown, subjects]
  );
  const liveReportPreview = useMemo(
    () =>
      deriveLiveReportPreview(reportPreview, liveSessionsForBreakdown, liveXpSeconds, {
        liveDateKey: todayDateKey,
        targetMinutes: stopwatch?.dailyXpTargetMin ?? settings?.dailyXpTargetMin,
        isExcused: todayPrayerDay?.isExcused,
        excuseReason: todayPrayerDay?.excuseReason,
      }),
    [
      reportPreview,
      liveSessionsForBreakdown,
      liveXpSeconds,
      todayDateKey,
      stopwatch?.dailyXpTargetMin,
      settings?.dailyXpTargetMin,
      todayPrayerDay?.isExcused,
      todayPrayerDay?.excuseReason,
    ]
  );
  const todayBlockSummaries = useMemo(
    () =>
      todayCalDay
        ? computeBlockSyncSummaries(todayCalDay.blocks, liveTodaySessions)
        : new Map(),
    [todayCalDay, liveTodaySessions]
  );
  const activeSyncedBlock = useMemo(
    () =>
      todayCalDay
        ? findPreferredActiveBlockSummary(
            todayCalDay.blocks,
            todayBlockSummaries,
            stopwatch?.activeSession ?? null,
            selectedSubjectId,
            nowMinExact
          )
        : null,
    [todayCalDay, todayBlockSummaries, stopwatch?.activeSession, selectedSubjectId, nowMinExact]
  );
  const currentFiveBlock = useMemo(
    () =>
      todayCalDay
        ? computeFiveBlockSummaries(
            todayCalDay.prayerDay.blocks,
            liveTodaySessions,
            nowMinExact,
            true
          ).find((f) => f.isCurrent) ?? null
        : null,
    [todayCalDay, liveTodaySessions, nowMinExact]
  );

  const monitoringHealth = useMemo(() => {
    const channelReady =
      Boolean(settings?.userTelegramChatId) || (pushStatus?.subscriptionCount ?? 0) > 0;
    const friendPaired = Boolean(settings?.friendTelegramChatId);
    const lastCheckedMs = monitoringStatus.lastCheckedAt
      ? Date.parse(monitoringStatus.lastCheckedAt)
      : NaN;
    const recentlyChecked =
      Number.isFinite(lastCheckedMs) && nowMs - lastCheckedMs < 12 * 60_000;

    if (monitoringStatus.lastError) {
      return {
        tone: 'danger' as const,
        label: 'خطأ في المتابعة',
        detail: monitoringStatus.lastError,
      };
    }
    if (!channelReady) {
      return {
        tone: 'warning' as const,
        label: 'فعّل قناة تنبيه',
        detail: 'اربط تيليجرام أو فعّل إشعارات المتصفح حتى تصلك تنبيهات المتابعة.',
      };
    }
    if (!friendPaired) {
      return {
        tone: 'warning' as const,
        label: 'الصديق غير مربوط',
        detail: 'تنبيهاتك الشخصية تعمل، لكن التصعيد لن يصل لصديقك قبل ربط حسابه.',
      };
    }
    if (recentlyChecked) {
      return {
        tone: 'success' as const,
        label: 'المتابعة شغالة',
        detail: 'آخر فحص تم منذ أقل من 12 دقيقة.',
      };
    }
    return {
      tone: 'neutral' as const,
      label: 'المتابعة جاهزة',
      detail: 'سيبدأ الفحص تلقائيًا الآن ثم كل 5 دقائق طالما اللوحة مفتوحة.',
    };
  }, [settings, pushStatus, monitoringStatus, nowMs]);

  const todayHabits = habitsData?.dateKey === todayDateKey ? habitsData.habits : null;
  const pendingPrayer =
    todayHabits && todayPrayerDay && !todayPrayerDay.isExcused && !isLocked
      ? findPendingPrayer(todayPrayerDay.prayers, todayHabits, nowMinExact)
      : null;

  const toggleTodayHabit = (habitId: string, completed: boolean) =>
    handleToggleHabit({ dateKey: todayDateKey, habitId, completed });

  // Keep the Android shell (alarm + prayer lock) in step with the web data.
  const androidSyncKey =
    todayHabits && todayPrayerDay
      ? JSON.stringify({
          date: todayDateKey,
          prayers: todayPrayerDay.prayers,
          sunrise: todayPrayerDay.prayers.sunrise,
          wakeMin: todayPrayerDay.wakeMin,
          excused: todayPrayerDay.isExcused,
          done: todayHabits.filter((h) => h.category === 'prayer' && h.completed).map((h) => h.key),
          // Lets the Android shell fetch the exact same official times (location,
          // calculation method and offsets) as this web app.
          prayerConfig: settings
            ? {
                lat: settings.lat,
                lng: settings.lng,
                method: settings.prayerMethod,
                cityName: settings.cityName,
                globalOffsetMin: settings.globalOffsetMin,
                offsets: settings.prayerOffsetsJson,
              }
            : undefined,
        })
      : null;

  // Re-read the native bridge when the WebView regains focus, so a prayer confirmed
  // in the APK shows up here without waiting for a full reload.
  const [nativeSyncTick, setNativeSyncTick] = useState(0);
  useEffect(() => {
    if (!isAndroidShell()) return;
    const bump = () => setNativeSyncTick((n) => n + 1);
    const onVisible = () => {
      if (!document.hidden) bump();
    };
    window.addEventListener('focus', bump);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', bump);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!androidSyncKey) return;
    // Prayers confirmed on the native lock screen get logged here first.
    const native = readAndroidState();
    if (native && native.date === todayDateKey) {
      const missing = (habitsDataRef.current?.habits ?? []).filter(
        (h) => !h.completed && native.prayed.includes(h.key)
      );
      for (const habit of missing) void toggleTodayHabit(habit.id, true);
    }
    syncDayToAndroid(androidSyncKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [androidSyncKey, nativeSyncTick]);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopStatusBar
        todayDateKey={todayDateKey}
        cityName={settings?.cityName ?? 'المحمودية، البحيرة، مصر'}
        prayerDay={todayPrayerDay}
        liveXpSeconds={liveXpSeconds}
        dailyXpTargetMin={stopwatch?.dailyXpTargetMin ?? settings?.dailyXpTargetMin ?? 360}
        nowMs={effectiveNowMs}
        isLocked={isLocked}
        theme={activeTheme}
        activeTab={activeTab}
        reportPreviewText={liveReportPreview?.previewText ?? null}
        monitoringTone={monitoringHealth.tone}
        monitoringLabel={monitoringHealth.label}
        monitoringDetail={monitoringHealth.detail}
        onChangeTab={handleChangeTab}
        onOpenMonitoring={() => handleChangeTab('reports')}
        onOpenReportScreenshot={handleOpenReportScreenshot}
        onStartNow={handleStartNow}
        startNowBusy={startNowBusy}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
        onSubmitExcuse={handleSubmitExcuse}
      />

      {/* Mobile Compact Sticky Stopwatch Bar (only on secondary habits tab) */}
      {activeTab === 'habits' && (
        <StopwatchSidebar
          variant="mobile-bar"
          snapshot={stopwatch}
          subjects={subjects}
          habitsData={habitsData}
          liveXpSeconds={liveXpSeconds}
          liveLapSeconds={liveLapSeconds}
          selectedSubjectId={selectedSubjectId}
          busy={stopwatchBusy}
          errorMsg={stopwatchError}
          onSelectSubject={handleSelectSubject}
          onStart={() => handleStartStopwatch()}
          onPause={handlePauseStopwatch}
          onLap={handleLapStopwatch}
          onSubmitManualAdjustment={handleManualAdjustment}
          onOpenFocusOverlay={openFocusMode}
          onQuickToggleHabit={(habitId, nextCompleted, countValue) =>
            handleToggleHabit({
              dateKey: todayDateKey,
              habitId,
              completed: nextCompleted,
              countValue,
            })
          }
          onOpenHabitsTab={() => setActiveTab('habits')}
        />
      )}

      {globalError && (
        <div className="max-w-[1600px] w-full mx-auto px-3 sm:px-5 pt-3">
          <div
            role="alert"
            data-testid="global-error-banner"
            className="rounded-xl border tone-red px-4 py-2.5 text-sm flex items-center justify-between gap-2"
          >
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="text-xs font-bold underline cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mz-main flex-1">
        {activeTab === 'calendar' && (
          <div className="mz-today-sheet">
            <SimpleTodayView
              dateKey={todayDateKey}
              prayerDay={todayPrayerDay}
              habits={todayHabits}
              topTasks={habitsData?.dateKey === todayDateKey ? habitsData.todayTasks : []}
              nowMs={effectiveNowMs}
              isRunning={isStopwatchRunning}
              isLocked={isLocked}
              busy={stopwatchBusy}
              onStart={() => void handleStartStopwatch()}
              onPause={() => void handlePauseStopwatch()}
              onOpenFocus={() => handleChangeTab('focus')}
              onOpenMuhasaba={() => handleChangeTab('journal')}
              onToggleHabit={(habitId, completed) => toggleTodayHabit(habitId, completed)}
              onToggleTask={(taskId, completed) => void handleToggleTodayTask(taskId, completed)}
              daiSlot={<DaiShieldCard dateKey={todayDateKey} />}
            />

            <TodayHero
              dateKey={todayDateKey}
              prayerDay={todayPrayerDay}
              habits={todayHabits}
              nowMs={effectiveNowMs}
              liveXpSeconds={liveXpSeconds}
              dailyXpTargetMin={stopwatch?.dailyXpTargetMin ?? settings?.dailyXpTargetMin ?? 360}
              streakDays={streakSummary.currentStreak}
              bestStreakDays={streakSummary.bestStreak}
              isRunning={isStopwatchRunning}
              isLocked={isLocked}
              busy={stopwatchBusy}
              subjects={subjects}
              selectedSubjectId={selectedSubjectId}
              activeSession={stopwatch?.activeSession ?? null}
              subjectBreakdown={subjectBreakdown}
              onSelectSubject={handleSelectSubject}
              onStart={() => void handleStartStopwatch()}
              onPause={() => void handlePauseStopwatch()}
            />

            <TodayAgenda
              todayDateKey={todayDateKey}
              prayerDay={todayPrayerDay}
              habits={todayHabits}
              calendarData={calendarData}
              subjects={subjects}
              loading={calendarLoading}
              isStopwatchLocked={isLocked}
              stopwatchBusy={stopwatchBusy}
              nowMs={effectiveNowMs}
              liveXpSeconds={liveXpSeconds}
              streakDays={streakSummary.currentStreak}
              bestStreakDays={streakSummary.bestStreak}
              activeSession={stopwatch?.activeSession ?? null}
              onStartNow={handleStartNow}
              startNowBusy={startNowBusy}
              onOpenCreateBlock={handleOpenCreateBlock}
              onOpenEditBlock={handleOpenEditBlock}
              onQuickStartBlock={handleQuickStartBlock}
              onPauseStopwatch={handlePauseFromCalendar}
            />

            <SleepRhythmCard
              fajrMin={todayPrayerDay?.prayers.fajr ?? null}
              wakeOffsetMin={settings?.wakeOffsetMin ?? 20}
              sleepTargetMin={settings?.sleepTargetMin ?? 450}
              nowMs={effectiveNowMs}
              onSaveSettings={handleSaveSettings}
            />

            <div className="flex justify-center pt-1 pb-2">
              <button
                type="button"
                data-testid="open-focus-tab-btn"
                onClick={() => handleChangeTab('focus')}
                className="mz-pill-btn text-xs sm:text-sm font-bold"
              >
                📅 فتح التقويم الكامل ومساحة التركيز والعداد
              </button>
            </div>
          </div>
        )}

        {activeTab === 'focus' && (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="back-to-today-btn"
                onClick={() => handleChangeTab('calendar')}
                className="mz-pill-btn text-xs font-bold"
              >
                → رجوع لملخص اليوم
              </button>
            </div>
            <div className="mb-2">
              <QuoteCard />
            </div>

            {todayHabits && (
              <DayStrip
                habits={todayHabits}
                studySeconds={liveXpSeconds}
                streakDays={streakSummary.currentStreak}
                onToggle={(habitId, completed) => toggleTodayHabit(habitId, completed)}
              />
            )}
          </>
        )}

        {/* Focus Tab: Full Stopwatch + Calendar layout */}
        {activeTab === 'focus' && (
          <>
            <div className="hidden lg:grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-4 items-start">
              <CalendarCanvas
                mode={calendarMode}
                selectedDateKey={selectedDateKey}
                todayDateKey={todayDateKey}
                calendarData={calendarData}
                loading={calendarLoading}
                isStopwatchLocked={isLocked}
                stopwatchBusy={stopwatchBusy}
                nowMs={effectiveNowMs}
                activeSession={stopwatch?.activeSession ?? null}
                onChangeMode={setCalendarMode}
                onNavigateDate={handleNavigateDate}
                onNavigateMonth={handleNavigateMonth}
                onGoToday={handleGoToday}
                onSelectDay={setSelectedDateKey}
                onOpenCreateBlock={handleOpenCreateBlock}
                onOpenEditBlock={handleOpenEditBlock}
                onQuickStartBlock={handleQuickStartBlock}
                onPauseStopwatch={handlePauseFromCalendar}
              />

              <div className="hidden lg:block lg:order-first lg:z-20 lg:sticky lg:top-[122px] lg:max-h-[calc(100vh-8.25rem)] lg:overflow-y-auto mizan-scroll">
                <StopwatchSidebar
                  variant="sidebar"
                  snapshot={stopwatch}
                  subjects={subjects}
                  habitsData={habitsData}
                  liveXpSeconds={liveXpSeconds}
                  liveLapSeconds={liveLapSeconds}
                  selectedSubjectId={selectedSubjectId}
                  activeSyncedBlock={activeSyncedBlock}
                  currentFiveBlock={currentFiveBlock}
                  busy={stopwatchBusy}
                  errorMsg={stopwatchError}
                  todayPrayerDay={todayPrayerDay}
                  nowMs={effectiveNowMs}
                  milestonesState={milestonesState}
                  milestonesBusy={milestonesBusy}
                  onCompleteMilestone={handleCompleteMilestone}
                  onResetMilestones={handleResetMilestones}
                  onOpenStickerAlbum={() => setStickerAlbumOpen(true)}
                  onSelectSubject={handleSelectSubject}
                  onStart={() => handleStartStopwatch()}
                  onPause={handlePauseStopwatch}
                  onLap={handleLapStopwatch}
                  onSubmitManualAdjustment={handleManualAdjustment}
                  onOpenFocusOverlay={openFocusMode}
                  onQuickToggleHabit={(habitId, nextCompleted, countValue) =>
                    handleToggleHabit({
                      dateKey: todayDateKey,
                      habitId,
                      completed: nextCompleted,
                      countValue,
                    })
                  }
                  onOpenHabitsTab={() => handleChangeTab('habits')}
                />
              </div>
            </div>

            {activeTab === 'focus' && (
              <div className="lg:hidden space-y-4">
                <StopwatchSidebar
                  variant="mobile-focus"
                  snapshot={stopwatch}
                  subjects={subjects}
                  habitsData={habitsData}
                  liveXpSeconds={liveXpSeconds}
                  liveLapSeconds={liveLapSeconds}
                  selectedSubjectId={selectedSubjectId}
                  activeSyncedBlock={activeSyncedBlock}
                  currentFiveBlock={currentFiveBlock}
                  busy={stopwatchBusy}
                  errorMsg={stopwatchError}
                  todayPrayerDay={todayPrayerDay}
                  nowMs={effectiveNowMs}
                  milestonesState={milestonesState}
                  milestonesBusy={milestonesBusy}
                  onCompleteMilestone={handleCompleteMilestone}
                  onResetMilestones={handleResetMilestones}
                  onOpenStickerAlbum={() => setStickerAlbumOpen(true)}
                  onSelectSubject={handleSelectSubject}
                  onStart={() => handleStartStopwatch()}
                  onPause={handlePauseStopwatch}
                  onLap={handleLapStopwatch}
                  onSubmitManualAdjustment={handleManualAdjustment}
                  onOpenFocusOverlay={openFocusMode}
                  onQuickToggleHabit={(habitId, nextCompleted, countValue) =>
                    handleToggleHabit({
                      dateKey: todayDateKey,
                      habitId,
                      completed: nextCompleted,
                      countValue,
                    })
                  }
                  onOpenHabitsTab={() => handleChangeTab('habits')}
                />
              </div>
            )}
          </>
        )}

        {activeTab === 'habits' && (
          <HabitsView
            habitsData={habitsData}
            loading={habitsLoading}
            todayPrayerDay={todayPrayerDay}
            todayDateKey={todayDateKey}
            nowMs={effectiveNowMs}
            onToggleHabit={handleToggleHabit}
            onCreateCustomHabit={handleCreateCustomHabit}
            onToggleHabitArchive={(id, isActive) => handleUpdateHabit(id, { isActive })}
            onToggleTodayTask={handleToggleTodayTask}
            onSaveTomorrowTasks={handleSaveTomorrowTasks}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsAndSettingsView
            reportPreview={reportDateKey === todayDateKey ? liveReportPreview : historicalReportPreview}
            subjectBreakdown={
              reportDateKey === todayDateKey
                ? subjectBreakdown
                : (historicalReportPreview?.subjectBreakdown ?? [])
            }
            todayDateKey={todayDateKey}
            reportDateKey={reportDateKey}
            reportArchive={reportArchive}
            archiveLoading={archiveLoading}
            settings={settings}
            subjects={subjects}
            allHabits={habitsData?.allHabits ?? []}
            pushStatus={pushStatus}
            monitoringStatus={monitoringStatus}
            loading={reportsLoading}
            onChangeReportDate={handleChangeReportDate}
            onRefreshArchive={fetchReportArchive}
            onRunMonitoringTick={() => runMonitoringTick()}
            onSendTestWebPush={handleSendTestWebPush}
            onSentToTelegram={handleAfterTelegramSend}
            onOpenReportScreenshotForDate={handleOpenReportScreenshotForDate}
            onSaveSettings={handleSaveSettings}
            onCreateSubject={handleCreateSubject}
            onUpdateSubject={handleUpdateSubject}
            onUpdateHabit={handleUpdateHabit}
            onEnableWebPush={handleEnableWebPush}
            onDisableWebPush={handleDisableWebPush}
          />
        )}

        {(activeTab === 'journal' || muhasabaVisited) && (
          <div hidden={activeTab !== 'journal'}>
            <MuhasabaView
              todayDateKey={todayDateKey}
              onResolvedCountChange={setResolvedProblemsCount}
            />
          </div>
        )}

        {activeTab === 'achievements' && (
          <AchievementsView
            reportArchive={reportArchive}
            milestonesState={milestonesState}
            liveXpSeconds={liveXpSeconds}
            todayDateKey={todayDateKey}
            streakDays={streakSummary.currentStreak}
            bestStreakDays={streakSummary.bestStreak}
            resolvedProblemsCount={resolvedProblemsCount}
            onOpenAlbum={() => setStickerAlbumOpen(true)}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Tabs */}
      <nav aria-label="التنقل السفلي للهاتف" className="mz-dock">
        {MOBILE_TABS.map((item) => (
          <button
            key={item.tab}
            type="button"
            onClick={() => handleChangeTab(item.tab)}
            aria-label={item.ariaLabel}
            aria-current={activeTab === item.tab ? 'page' : undefined}
            className={activeTab === item.tab ? 'is-active' : ''}
          >
            {MOBILE_TAB_ICONS[item.tab]}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Block Create / Edit Modal */}
      {blockDraft && (
        <BlockModal
          draft={blockDraft}
          subjects={subjects}
          onClose={() => setBlockDraft(null)}
          onSave={handleSaveBlock}
          onDelete={handleDeleteBlock}
        />
      )}

      {/* Minimal Report Screenshot Modal */}
      {reportModalOpen && liveReportPreview && (() => {
        const yesterdayDateKey = addDaysToDateKey(todayDateKey, -1);
        const activeModalDate = modalDateKey ?? todayDateKey;
        const activeModalPreview =
          activeModalDate === todayDateKey
            ? liveReportPreview
            : historicalReportPreview?.dateKey === activeModalDate
              ? historicalReportPreview
              : null;
        const activeModalSubjects =
          activeModalDate === todayDateKey
            ? subjectBreakdown
            : (activeModalPreview?.subjectBreakdown ?? []);

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="اسكرين التقرير اليومي"
            data-testid="report-screenshot-modal"
            onClick={() => setReportModalOpen(false)}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-4 pb-8 backdrop-blur-sm overflow-y-auto"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-3xl mizan-card p-5 sm:p-6 space-y-4 my-auto"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base sm:text-lg font-extrabold">
                  مشاركة التقرير كاسكرين مينيمال
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleOpenReportScreenshotForDate(todayDateKey)}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer transition ${
                      activeModalDate === todayDateKey
                        ? 'bg-emerald-600 text-white'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]'
                    }`}
                  >
                    اليوم ({todayDateKey.slice(5)})
                  </button>
                  <button
                    type="button"
                    data-testid="modal-jump-yesterday-btn"
                    onClick={() => handleOpenReportScreenshotForDate(yesterdayDateKey)}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer transition ${
                      activeModalDate === yesterdayDateKey
                        ? 'bg-blue-600 text-white'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]'
                    }`}
                  >
                    أمس ({yesterdayDateKey.slice(5)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportModalOpen(false)}
                    aria-label="إغلاق نافذة الاسكرين"
                    className="p-1.5 rounded-xl hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {activeModalPreview ? (
                <ReportShareCard
                  reportPreview={activeModalPreview}
                  subjectBreakdown={activeModalSubjects}
                  defaultTheme={activeTheme}
                  onSentToTelegram={handleAfterTelegramSend}
                />
              ) : (
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-8 text-center text-sm text-[var(--text-muted)]">
                  جارٍ تحميل اسكرين وتقرير {activeModalDate}...
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {pendingPrayer && (
        <PrayerGate
          key={`${todayDateKey}-${pendingPrayer.habit.key}`}
          prayer={pendingPrayer}
          nowMs={effectiveNowMs}
          running={isStopwatchRunning}
          onPauseStopwatch={handlePauseStopwatch}
          onPrayed={() => toggleTodayHabit(pendingPrayer.habit.id, true)}
        />
      )}

      {/* Fullscreen Focus Overlay */}
      <FocusOverlay
        open={focusOverlayOpen}
        liveXpSeconds={liveXpSeconds}
        liveLapSeconds={liveLapSeconds}
        dailyXpTargetMin={stopwatch?.dailyXpTargetMin ?? settings?.dailyXpTargetMin ?? 360}
        isRunning={isStopwatchRunning}
        isLocked={isLocked}
        isBlock4Protected={Boolean(stopwatch?.isBlock4Protected)}
        busy={stopwatchBusy}
        subjects={subjects}
        activeSession={stopwatch?.activeSession ?? null}
        activeSyncedBlock={activeSyncedBlock}
        selectedSubjectId={selectedSubjectId}
        milestonesState={milestonesState}
        milestonesBusy={milestonesBusy}
        onCompleteMilestone={handleCompleteMilestone}
        onResetMilestones={handleResetMilestones}
        onOpenStickerAlbum={() => setStickerAlbumOpen(true)}
        onSelectSubject={handleSelectSubject}
        onStart={() => void handleStartStopwatch()}
        onPause={() => void handlePauseStopwatch()}
        onLap={() => void handleLapStopwatch()}
        onClose={handleCloseFocusOverlay}
      />

      {/* Sticker Reward Celebration Toast */}
      {recentStickerToast && (
        <StickerRewardToast
          reward={recentStickerToast}
          onDismiss={() => setRecentStickerToast(null)}
          onOpenAlbum={() => setStickerAlbumOpen(true)}
        />
      )}

      {/* Organized Meme Sticker Album Modal */}
      {stickerAlbumOpen && (
        <StickerAlbumModal
          open={stickerAlbumOpen}
          milestonesState={milestonesState}
          subjects={subjects}
          defaultSubjectId=""
          onClose={() => setStickerAlbumOpen(false)}
        />
      )}
    </div>
  );
}
