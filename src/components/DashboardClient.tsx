'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BarChart3, CalendarDays, CheckSquare, Timer, X } from 'lucide-react';
import {
  computeBlockSyncSummaries,
  computeFiveBlockSummaries,
  findPreferredActiveBlockSummary,
  mergeLiveStopwatchIntoDaySessions,
} from '@/lib/calendar-sync';
import { buildSubjectStudyBreakdown } from '@/lib/report-image';
import { addDaysToDateKey, getCairoDateKey, getCairoSecondsOfDay } from '@/lib/time';
import {
  ApiClientError,
  apiJson,
  getWeekRangeForDateKey,
  type AppSettingsData,
  type CalendarBlockKind,
  type CalendarRangePayload,
  type DailyHabitsAndTasksPayload,
  type NightlyReportPreviewPayload,
  type PrayerDayResult,
  type PushStatusPayload,
  type StopwatchSnapshot,
  type SubjectItem,
} from '@/lib/ui-types';
import { BlockModal, type BlockModalDraft } from './BlockModal';
import { CalendarCanvas, type CalendarMode } from './CalendarCanvas';
import { FocusOverlay } from './FocusOverlay';
import { HabitsView } from './HabitsView';
import { ReportShareCard } from './ReportShareCard';
import { ReportsAndSettingsView } from './ReportsAndSettingsView';
import { StopwatchSidebar } from './StopwatchSidebar';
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

export function DashboardClient() {
  const router = useRouter();
  const [todayDateKey, setTodayDateKey] = useState<string>(() => getCairoDateKey());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => getCairoDateKey());
  const [activeTab, setActiveTab] = useState<ActiveTab>('calendar');
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('day');

  const [settings, setSettings] = useState<AppSettingsData | null>(null);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [calendarData, setCalendarData] = useState<CalendarRangePayload | null>(null);
  const [todayPrayerDay, setTodayPrayerDay] = useState<PrayerDayResult | null>(null);
  const [stopwatch, setStopwatch] = useState<StopwatchSnapshot | null>(null);
  const [snapshotSyncedAtMs, setSnapshotSyncedAtMs] = useState<number>(() => Date.now());
  const [habitsData, setHabitsData] = useState<DailyHabitsAndTasksPayload | null>(null);
  const [reportPreview, setReportPreview] = useState<NightlyReportPreviewPayload | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatusPayload | null>(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [habitsLoading, setHabitsLoading] = useState(true);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [stopwatchBusy, setStopwatchBusy] = useState(false);
  const [stopwatchError, setStopwatchError] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [blockDraft, setBlockDraft] = useState<BlockModalDraft | null>(null);
  const [focusOverlayOpen, setFocusOverlayOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  const hasInitialSubjectChoiceRef = useRef(false);
  const prevActiveSessionIdRef = useRef<string | null | undefined>(undefined);
  const selectedSubjectIdRef = useRef<string>('');
  const subjectsRef = useRef<SubjectItem[]>([]);
  const stopwatchActionInFlightRef = useRef(false);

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

  const applyStopwatchSnapshot = useCallback(
    (nextSnapshot: StopwatchSnapshot) => {
      setStopwatch(nextSnapshot);
      setSnapshotSyncedAtMs(Date.now());

      const nextActiveSessionId = nextSnapshot.activeSession?.id ?? null;
      const activeSessionChanged = prevActiveSessionIdRef.current !== nextActiveSessionId;
      prevActiveSessionIdRef.current = nextActiveSessionId;

      if (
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
    [updateSelectedSubjectId]
  );

  const fetchCalendarRange = useCallback(
    async (dateKey: string, mode: CalendarMode, todayKey: string) => {
      try {
        const range =
          mode === 'week'
            ? getWeekRangeForDateKey(dateKey)
            : { start: dateKey, end: dateKey };
        const payload = await apiJson<CalendarRangePayload>(
          `/api/calendar?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`
        );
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
          setTodayPrayerDay(matchedToday.prayerDay);
        } else {
          const fallbackToday = await apiJson<PrayerDayResult>(
            `/api/schedule/day?date=${encodeURIComponent(todayKey)}`
          );
          setTodayPrayerDay(fallbackToday);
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
        setHabitsData(payload);
      } catch (error) {
        handleApiError(error, 'تعذر تحميل العادات اليومية');
      } finally {
        setHabitsLoading(false);
      }
    },
    [handleApiError]
  );

  const fetchReportsAndSettings = useCallback(
    async (dateKey: string) => {
      try {
        const [preview, cfg, push] = await Promise.all([
          apiJson<NightlyReportPreviewPayload>(
            `/api/reports/preview?date=${encodeURIComponent(dateKey)}`
          ),
          apiJson<AppSettingsData>('/api/settings'),
          apiJson<PushStatusPayload>('/api/push/subscribe'),
        ]);
        setReportPreview(preview);
        setSettings(cfg);
        setPushStatus(push);
      } catch (error) {
        handleApiError(error, 'تعذر تحميل التقارير والإعدادات');
      } finally {
        setReportsLoading(false);
      }
    },
    [handleApiError]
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
      ]);
    }, 0);
    return () => window.clearTimeout(t);
  }, [todayDateKey, fetchStopwatch, fetchHabits, fetchReportsAndSettings]);

  // Load calendar range on mount and whenever selected date or day/week mode changes
  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey);
    }, 0);
    return () => window.clearTimeout(t);
  }, [selectedDateKey, calendarMode, todayDateKey, fetchCalendarRange]);

  // 1-second live timer & Cairo midnight check
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      const currentCairoKey = getCairoDateKey(new Date(now));
      if (currentCairoKey !== todayDateKey) {
        setTodayDateKey(currentCairoKey);
        setSelectedDateKey(currentCairoKey);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [todayDateKey]);

  // 30-second background sync + visibilitychange resync (heartbeat only when visible & running)
  const isStopwatchRunning = Boolean(stopwatch?.activeSession);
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

  const liveXpSeconds = stopwatch
    ? stopwatch.todayXpSeconds +
      (stopwatch.activeSession
        ? Math.max(0, Math.floor((nowMs - snapshotSyncedAtMs) / 1000))
        : 0)
    : 0;

  const liveLapSeconds = stopwatch?.activeSession
    ? stopwatch.activeSession.durationSeconds +
      Math.max(0, Math.floor((nowMs - snapshotSyncedAtMs) / 1000))
    : 0;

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

  // Actions
  async function handleToggleTheme() {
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
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    router.replace('/login');
  }

  async function handleSubmitExcuse(payload: { isExcused: boolean; reason?: string }) {
    setGlobalError(null);
    await authedApiJson('/api/day/excuse', {
      method: 'POST',
      body: JSON.stringify({
        dateKey: todayDateKey,
        isExcused: payload.isExcused,
        reason: payload.reason,
      }),
    });
    await Promise.all([
      fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey),
      fetchReportsAndSettings(todayDateKey),
    ]);
  }

  async function runStopwatchAction(
    endpoint: string,
    body?: Record<string, unknown>,
    rethrowOnError: boolean = false
  ): Promise<void> {
    if (stopwatchActionInFlightRef.current) {
      return;
    }
    stopwatchActionInFlightRef.current = true;
    setStopwatchError(null);
    setGlobalError(null);
    setStopwatchBusy(true);
    try {
      const next = await authedApiJson<StopwatchSnapshot>(endpoint, {
        method: 'POST',
        body: body ? JSON.stringify(body) : JSON.stringify({}),
      });
      applyStopwatchSnapshot(next);
      await Promise.all([
        fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey),
        fetchReportsAndSettings(todayDateKey),
      ]);
    } catch (error) {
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
  }

  async function handleStartStopwatch(override?: {
    subjectId?: string | null;
    calendarBlockId?: string | null;
  }) {
    const subj = override?.subjectId !== undefined ? override.subjectId : selectedSubjectId || null;
    if (override?.subjectId !== undefined) {
      updateSelectedSubjectId(override.subjectId ?? '', true);
    }

    const payload: Record<string, unknown> = { subjectId: subj };
    if (override?.calendarBlockId !== undefined) {
      payload.calendarBlockId = override.calendarBlockId;
    }

    if (stopwatch?.activeSession && override?.calendarBlockId !== undefined) {
      await runStopwatchAction('/api/stopwatch/lap', payload);
      return;
    }

    await runStopwatchAction('/api/stopwatch/start', payload);
  }

  async function handlePauseStopwatch() {
    await runStopwatchAction('/api/stopwatch/pause');
  }

  async function handleLapStopwatch() {
    await runStopwatchAction('/api/stopwatch/lap', {
      subjectId: selectedSubjectId || null,
    });
  }

  async function handleManualAdjustment(payload: {
    dateKey: string;
    subjectId: string | null;
    startMin: number;
    endMin: number;
    reason: string;
    notes: string | null;
  }) {
    await runStopwatchAction('/api/stopwatch/manual', payload, true);
  }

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
    if (payload.id) {
      await authedApiJson(`/api/calendar/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: payload.title,
          kind: payload.kind,
          subjectId: payload.subjectId,
          date: payload.date,
          recurrenceDays: payload.recurrenceDays,
          startMin: payload.startMin,
          endMin: payload.endMin,
          notes: payload.notes,
        }),
      });
    } else {
      await authedApiJson('/api/calendar', {
        method: 'POST',
        body: JSON.stringify({
          title: payload.title,
          kind: payload.kind,
          subjectId: payload.subjectId,
          date: payload.date,
          recurrenceDays: payload.recurrenceDays,
          startMin: payload.startMin,
          endMin: payload.endMin,
          notes: payload.notes,
        }),
      });
    }
    await fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey);
  }

  async function handleDeleteBlock(id: string) {
    setGlobalError(null);
    await authedApiJson(`/api/calendar/${id}`, { method: 'DELETE' });
    await fetchCalendarRange(selectedDateKey, calendarMode, todayDateKey);
  }

  async function handleToggleHabit(input: {
    dateKey: string;
    habitId: string;
    completed: boolean;
    countValue?: number | null;
    inMosque?: boolean;
  }) {
    await runDirectMutation(async () => {
      await authedApiJson('/api/habits/log', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      await fetchHabits(todayDateKey);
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
    await runDirectMutation(async () => {
      await authedApiJson(`/api/tasks/top3/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed }),
      });
      await fetchHabits(todayDateKey);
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
    if (!pushStatus?.configured || !pushStatus.publicKey) {
      throw new Error('مفاتيح VAPID غير مهيأة على الخادم');
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('يرجى السماح بالإشعارات من إعدادات المتصفح');
    }

    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pushStatus.publicKey),
      });
    }

    await authedApiJson('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(subscription.toJSON()),
    });
    const updatedPush = await authedApiJson<PushStatusPayload>('/api/push/subscribe');
    setPushStatus(updatedPush);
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
    setPushStatus(updatedPush);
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

  const isLocked = Boolean(stopwatch?.isLocked || reportPreview?.isLocked);

  const todayCalDay = calendarData?.days.find((d) => d.date === todayDateKey) ?? null;
  const nowMinExact = getCairoSecondsOfDay(new Date(nowMs)) / 60;
  const liveTodaySessions = todayCalDay
    ? mergeLiveStopwatchIntoDaySessions(
        todayDateKey,
        todayCalDay.sessions,
        stopwatch?.activeSession ?? null,
        nowMs
      )
    : [];
  const subjectBreakdown = buildSubjectStudyBreakdown(
    todayCalDay
      ? liveTodaySessions
      : (stopwatch?.dateKey === todayDateKey ? stopwatch.sessions : []).map((s) => ({
          subjectId: s.subjectId,
          durationSeconds: s.isActive ? liveLapSeconds : s.durationSeconds,
        })),
    subjects
  );
  const todayBlockSummaries = todayCalDay
    ? computeBlockSyncSummaries(todayCalDay.blocks, liveTodaySessions)
    : new Map();
  const activeSyncedBlock = todayCalDay
    ? findPreferredActiveBlockSummary(
        todayCalDay.blocks,
        todayBlockSummaries,
        stopwatch?.activeSession ?? null,
        selectedSubjectId,
        nowMinExact
      )
    : null;
  const currentFiveBlock = todayCalDay
    ? computeFiveBlockSummaries(
        todayCalDay.prayerDay.blocks,
        liveTodaySessions,
        nowMinExact,
        true
      ).find((f) => f.isCurrent) ?? null
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopStatusBar
        todayDateKey={todayDateKey}
        cityName={settings?.cityName ?? 'المحمودية، البحيرة، مصر'}
        prayerDay={todayPrayerDay}
        liveXpSeconds={liveXpSeconds}
        dailyXpTargetMin={stopwatch?.dailyXpTargetMin ?? settings?.dailyXpTargetMin ?? 360}
        nowMs={nowMs}
        isLocked={isLocked}
        theme={activeTheme}
        activeTab={activeTab}
        reportPreviewText={reportPreview?.previewText ?? null}
        onChangeTab={setActiveTab}
        onOpenReportScreenshot={() => setReportModalOpen(true)}
        onToggleTheme={() => void handleToggleTheme()}
        onLogout={() => void handleLogout()}
        onSubmitExcuse={handleSubmitExcuse}
      />

      {/* Mobile Compact Sticky Stopwatch Bar */}
      {activeTab !== 'focus' && (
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
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-3 sm:px-5 py-4 pb-24 md:pb-8">
        {/* Desktop Calendar-First (75% Calendar + 25% Sticky Sidebar) */}
        {(activeTab === 'calendar' || activeTab === 'focus') && (
          <>
            <div
              className={`${
                activeTab === 'focus' ? 'hidden md:grid' : 'grid'
              } grid-cols-1 md:grid-cols-[minmax(0,3fr)_minmax(300px,1fr)] gap-5 items-start`}
            >
              <CalendarCanvas
                mode={calendarMode}
                selectedDateKey={selectedDateKey}
                todayDateKey={todayDateKey}
                calendarData={calendarData}
                loading={calendarLoading}
                isStopwatchLocked={isLocked}
                stopwatchBusy={stopwatchBusy}
                nowMs={nowMs}
                activeSession={stopwatch?.activeSession ?? null}
                onChangeMode={setCalendarMode}
                onNavigateDate={(delta) =>
                  setSelectedDateKey((prev) => addDaysToDateKey(prev, delta))
                }
                onGoToday={() => setSelectedDateKey(todayDateKey)}
                onSelectDay={setSelectedDateKey}
                onOpenCreateBlock={(date, startMin, endMin) =>
                  setBlockDraft({
                    editingBlock: null,
                    defaultDate: date,
                    defaultStartMin: startMin,
                    defaultEndMin: endMin,
                  })
                }
                onOpenEditBlock={(block) =>
                  setBlockDraft({
                    editingBlock: block,
                    defaultDate: block.date ?? selectedDateKey,
                    defaultStartMin: block.startMin,
                    defaultEndMin: block.endMin,
                  })
                }
                onQuickStartBlock={(block) =>
                  void handleStartStopwatch({
                    subjectId: block.subjectId,
                    calendarBlockId: block.id,
                  })
                }
                onPauseStopwatch={() => void handlePauseStopwatch()}
              />

              <div className="hidden md:block md:sticky md:top-28">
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
              </div>
            </div>

            {activeTab === 'focus' && (
              <div className="md:hidden">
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
              </div>
            )}
          </>
        )}

        {activeTab === 'habits' && (
          <HabitsView
            habitsData={habitsData}
            loading={habitsLoading}
            onToggleHabit={handleToggleHabit}
            onCreateCustomHabit={handleCreateCustomHabit}
            onToggleHabitArchive={(id, isActive) => handleUpdateHabit(id, { isActive })}
            onToggleTodayTask={handleToggleTodayTask}
            onSaveTomorrowTasks={handleSaveTomorrowTasks}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsAndSettingsView
            reportPreview={reportPreview}
            subjectBreakdown={subjectBreakdown}
            settings={settings}
            subjects={subjects}
            allHabits={habitsData?.allHabits ?? []}
            pushStatus={pushStatus}
            loading={reportsLoading}
            onSaveSettings={handleSaveSettings}
            onCreateSubject={handleCreateSubject}
            onUpdateSubject={handleUpdateSubject}
            onUpdateHabit={handleUpdateHabit}
            onEnableWebPush={handleEnableWebPush}
            onDisableWebPush={handleDisableWebPush}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Tabs */}
      <nav
        aria-label="التنقل السفلي للهاتف"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur grid grid-cols-4"
      >
        <button
          type="button"
          onClick={() => setActiveTab('calendar')}
          className={`py-2.5 flex flex-col items-center gap-0.5 text-[11px] font-bold cursor-pointer ${
            activeTab === 'calendar' ? 'text-[var(--tone-emerald-strong)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <CalendarDays className="h-4 w-4" />
          <span>📅 الكالندر</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('focus')}
          className={`py-2.5 flex flex-col items-center gap-0.5 text-[11px] font-bold cursor-pointer ${
            activeTab === 'focus' ? 'text-[var(--tone-emerald-strong)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <Timer className="h-4 w-4" />
          <span>⏱️ التركيز</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('habits')}
          className={`py-2.5 flex flex-col items-center gap-0.5 text-[11px] font-bold cursor-pointer ${
            activeTab === 'habits' ? 'text-[var(--tone-emerald-strong)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <CheckSquare className="h-4 w-4" />
          <span>✅ العادات</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('reports')}
          className={`py-2.5 flex flex-col items-center gap-0.5 text-[11px] font-bold cursor-pointer ${
            activeTab === 'reports' ? 'text-[var(--tone-emerald-strong)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          <span>📊 التقارير</span>
        </button>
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
      {reportModalOpen && reportPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="اسكرين التقرير اليومي"
          data-testid="report-screenshot-modal"
          onClick={() => setReportModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-3xl mizan-card p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-extrabold">
                مشاركة التقرير اليومي كصورة (اسكرين مينيمال)
              </h2>
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                aria-label="إغلاق نافذة الاسكرين"
                className="p-1.5 rounded-xl hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ReportShareCard
              reportPreview={reportPreview}
              subjectBreakdown={subjectBreakdown}
              defaultTheme={activeTheme}
            />
          </div>
        </div>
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
        onSelectSubject={handleSelectSubject}
        onStart={() => void handleStartStopwatch()}
        onPause={() => void handlePauseStopwatch()}
        onLap={() => void handleLapStopwatch()}
        onClose={handleCloseFocusOverlay}
      />
    </div>
  );
}
