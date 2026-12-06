'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertOctagon,
  Archive,
  BarChart3,
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Copy,
  Download,
  Image as ImageIcon,
  KeyRound,
  LoaderCircle,
  Lock,
  MessageCircle,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserRoundCheck,
  UserRoundX,
} from 'lucide-react';
import type { ReportSubjectBreakdownItem } from '@/lib/report-image';
import { addDaysToDateKey, formatMinutesToHHMM } from '@/lib/time';
import { buildWhatsAppShareUrl, normalizeWhatsAppPhone } from '@/lib/whatsapp';
import {
  BLOCK_ARABIC_NAMES,
  apiJson,
  formatSecondsToHHMM,
  getWeekdayNameArabic,
  type AppSettingsData,
  type DailyHabitItem,
  type MonitoringClientStatus,
  type NightlyReportPreviewPayload,
  type PrayerName,
  type PrayerOffsetsMap,
  type PushStatusPayload,
  type ReportArchiveItem,
  type SubjectItem,
  type WhatsAppFriendContact,
  describeMonitoringAction,
  monitoringActionTone,
} from '@/lib/ui-types';
import { ReportShareCard } from './ReportShareCard';

interface ReadinessApiPayload {
  readiness: {
    databaseConfigured: boolean;
    passcodeConfigured: boolean;
    authSecretConfigured: boolean;
    cronSecretConfigured: boolean;
    telegramBotConfigured: boolean;
    telegramWebhookSecretConfigured: boolean;
    vapidConfigured: boolean;
    vapidIssue: 'missing' | 'invalid' | 'mismatch' | null;
    sharedAppUrl: string;
    recommendedWebhookUrl: string;
    recommendedCronUrl: string;
  };
  webhookInfo: {
    ok: boolean;
    configured: boolean;
    urlHost: string | null;
    urlPath: string | null;
    hasCustomCertificate: boolean;
    pendingUpdateCount: number;
    lastErrorMessage: string | null;
  };
}

export interface ReportsAndSettingsViewProps {
  reportPreview: NightlyReportPreviewPayload | null;
  subjectBreakdown?: ReportSubjectBreakdownItem[];
  todayDateKey?: string;
  reportDateKey?: string;
  reportArchive?: ReportArchiveItem[];
  archiveLoading?: boolean;
  settings: AppSettingsData | null;
  subjects: SubjectItem[];
  allHabits: DailyHabitItem[];
  pushStatus: PushStatusPayload | null;
  monitoringStatus: MonitoringClientStatus;
  loading: boolean;
  onChangeReportDate?: (dateKey: string) => void;
  onRefreshArchive?: () => Promise<void> | void;
  onRunMonitoringTick: () => Promise<unknown>;
  onSendTestWebPush: () => Promise<{
    ok: boolean;
    sent: number;
    failed: number;
    removedExpired: number;
  }>;
  onSentToTelegram?: () => Promise<void> | void;
  onOpenReportScreenshotForDate?: (dateKey: string) => void;
  onSaveSettings: (patch: Record<string, unknown>) => Promise<AppSettingsData>;
  onCreateSubject: (input: { name: string; color: string }) => Promise<void>;
  onUpdateSubject: (patch: {
    id: string;
    name?: string;
    color?: string;
    isArchived?: boolean;
  }) => Promise<void>;
  onUpdateHabit: (id: string, patch: { title?: string; isActive?: boolean }) => Promise<void>;
  onEnableWebPush: () => Promise<void>;
  onDisableWebPush: () => Promise<void>;
}

function formatMonitoringTime(iso: string | null): string {
  if (!iso) return 'لم يتم بعد';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'غير معروف';

  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

function monitoringToneClass(tone: ReturnType<typeof monitoringActionTone>): string {
  switch (tone) {
    case 'success':
      return 'tone-emerald';
    case 'warning':
      return 'tone-amber';
    case 'danger':
      return 'tone-red';
    default:
      return 'border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]';
  }
}

const PRAYER_OFFSET_LABELS: ReadonlyArray<{ key: PrayerName; label: string }> = [
  { key: 'Fajr', label: 'الفجر' },
  { key: 'Sunrise', label: 'الشروق' },
  { key: 'Dhuhr', label: 'الظهر' },
  { key: 'Asr', label: 'العصر' },
  { key: 'Maghrib', label: 'المغرب' },
  { key: 'Isha', label: 'العشاء' },
];

const DEFAULT_OFFSETS: PrayerOffsetsMap = {
  Fajr: 0,
  Sunrise: 0,
  Dhuhr: 0,
  Asr: 0,
  Maghrib: 0,
  Isha: 0,
};

interface SettingsDraft {
  cityName?: string;
  lat?: string;
  lng?: string;
  prayerMethod?: string;
  globalOffsetMin?: string;
  prayerOffsets?: PrayerOffsetsMap;
  wakeOffsetMin?: string;
  sleepTargetMin?: string;
  morningGraceMin?: string;
  dailyXpTargetMin?: string;
  maxDailyMeals?: string;
  idlePingMinutes?: string;
  friendAlertAllBlocks?: boolean;
  monitorBlock2Always?: boolean;
  reportMode?: 'before_sleep' | 'fixed';
  reportFixedTime?: string;
  theme?: 'dark' | 'light';
}

function SettingsEditorForm({
  settings,
  onSaveSettings,
}: {
  settings: AppSettingsData | null;
  onSaveSettings: (patch: Record<string, unknown>) => Promise<AppSettingsData>;
}) {
  const [draft, setDraft] = useState<SettingsDraft>({});
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [settingsErr, setSettingsErr] = useState<string | null>(null);

  const cityName = draft.cityName ?? (settings?.cityName ?? 'المحمودية، البحيرة، مصر');
  const lat = draft.lat ?? String(settings?.lat ?? 31.1839);
  const lng = draft.lng ?? String(settings?.lng ?? 30.5242);
  const prayerMethod = draft.prayerMethod ?? String(settings?.prayerMethod ?? 5);
  const globalOffsetMin = draft.globalOffsetMin ?? String(settings?.globalOffsetMin ?? 0);
  const prayerOffsets = draft.prayerOffsets ?? (settings?.prayerOffsetsJson ?? DEFAULT_OFFSETS);
  const wakeOffsetMin = draft.wakeOffsetMin ?? String(settings?.wakeOffsetMin ?? 20);
  const sleepTargetMin = draft.sleepTargetMin ?? String(settings?.sleepTargetMin ?? 450);
  const morningGraceMin = draft.morningGraceMin ?? String(settings?.morningGraceMin ?? 50);
  const dailyXpTargetMin = draft.dailyXpTargetMin ?? String(settings?.dailyXpTargetMin ?? 360);
  const maxDailyMeals = draft.maxDailyMeals ?? String(settings?.maxDailyMeals ?? 3);
  const idlePingMinutes = draft.idlePingMinutes ?? String(settings?.idlePingMinutes ?? 5);
  const friendAlertAllBlocks =
    draft.friendAlertAllBlocks ?? (settings?.friendAlertAllBlocks ?? true);
  const monitorBlock2Always =
    draft.monitorBlock2Always ?? (settings?.monitorBlock2Always ?? true);
  const reportMode = draft.reportMode ?? (settings?.reportMode ?? 'before_sleep');
  const reportFixedTime = draft.reportFixedTime ?? (settings?.reportFixedTime ?? '21:00');
  const theme = draft.theme ?? (settings?.theme ?? 'dark');

  async function handleSaveSettingsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSettingsMsg(null);
    setSettingsErr(null);

    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      setSettingsErr('يرجى إدخال إحداثيات صحيحة للمدينة');
      return;
    }

    setSettingsBusy(true);
    try {
      await onSaveSettings({
        cityName: cityName.trim(),
        lat: parsedLat,
        lng: parsedLng,
        prayerMethod: Math.trunc(Number(prayerMethod)),
        globalOffsetMin: Math.trunc(Number(globalOffsetMin)),
        prayerOffsetsJson: prayerOffsets,
        wakeOffsetMin: Math.trunc(Number(wakeOffsetMin)),
        sleepTargetMin: Math.trunc(Number(sleepTargetMin)),
        morningGraceMin: Math.trunc(Number(morningGraceMin)),
        dailyXpTargetMin: Math.trunc(Number(dailyXpTargetMin)),
        maxDailyMeals: Math.trunc(Number(maxDailyMeals)),
        idlePingMinutes: Math.trunc(Number(idlePingMinutes)),
        friendAlertAllBlocks,
        monitorBlock2Always,
        reportMode,
        reportFixedTime,
        theme,
      });
      setDraft({});
      setSettingsMsg('تم حفظ الإعدادات وإعادة حساب جدول الصلوات والمراقبة بنجاح');
    } catch (error) {
      setSettingsErr(error instanceof Error ? error.message : 'تعذر حفظ الإعدادات');
    } finally {
      setSettingsBusy(false);
    }
  }

  return (
    <form onSubmit={handleSaveSettingsSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="space-y-1">
          <label htmlFor="cfg-city" className="block text-xs font-semibold">
            المدينة
          </label>
          <input
            id="cfg-city"
            type="text"
            value={cityName}
            onChange={(e) => setDraft((prev) => ({ ...prev, cityName: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-lat" className="block text-xs font-semibold">
            خط العرض (Lat)
          </label>
          <input
            id="cfg-lat"
            type="number"
            step="0.0001"
            value={lat}
            onChange={(e) => setDraft((prev) => ({ ...prev, lat: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-lng" className="block text-xs font-semibold">
            خط الطول (Lng)
          </label>
          <input
            id="cfg-lng"
            type="number"
            step="0.0001"
            value={lng}
            onChange={(e) => setDraft((prev) => ({ ...prev, lng: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-method" className="block text-xs font-semibold">
            طريقة حساب المواقيت
          </label>
          <select
            id="cfg-method"
            value={prayerMethod}
            onChange={(e) => setDraft((prev) => ({ ...prev, prayerMethod: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
          >
            <option value="5">الهيئة المصرية العامة للمساحة (5)</option>
            <option value="4">أم القرى (4)</option>
            <option value="3">رابطة العالم الإسلامي (3)</option>
            <option value="2">الجمعية الإسلامية بأمريكا الشمالية (2)</option>
            <option value="1">جامعة العلوم الإسلامية بكراتشي (1)</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="space-y-1">
          <label htmlFor="cfg-xp" className="block text-xs font-semibold">
            هدف المذاكرة (دقيقة)
          </label>
          <input
            id="cfg-xp"
            type="number"
            min={30}
            max={960}
            value={dailyXpTargetMin}
            onChange={(e) => setDraft((prev) => ({ ...prev, dailyXpTargetMin: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-wake" className="block text-xs font-semibold">
            الاستيقاظ قبل الفجر (د)
          </label>
          <input
            id="cfg-wake"
            type="number"
            min={0}
            max={180}
            value={wakeOffsetMin}
            onChange={(e) => setDraft((prev) => ({ ...prev, wakeOffsetMin: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-sleep" className="block text-xs font-semibold">
            هدف النوم (دقيقة)
          </label>
          <input
            id="cfg-sleep"
            type="number"
            min={180}
            max={720}
            value={sleepTargetMin}
            onChange={(e) => setDraft((prev) => ({ ...prev, sleepTargetMin: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-grace" className="block text-xs font-semibold">
            سماحية عبادة الصباح (د)
          </label>
          <input
            id="cfg-grace"
            type="number"
            min={0}
            max={180}
            value={morningGraceMin}
            onChange={(e) => setDraft((prev) => ({ ...prev, morningGraceMin: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-report-mode" className="block text-xs font-semibold">
            موعد التقرير الليلي
          </label>
          <select
            id="cfg-report-mode"
            value={reportMode}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                reportMode: e.target.value as 'before_sleep' | 'fixed',
              }))
            }
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
          >
            <option value="before_sleep">قبل النوم بـ 15 دقيقة</option>
            <option value="fixed">وقت ثابت يومياً</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="cfg-report-time" className="block text-xs font-semibold">
            الوقت الثابت (HH:MM)
          </label>
          <input
            id="cfg-report-time"
            type="time"
            disabled={reportMode !== 'fixed'}
            value={reportFixedTime}
            onChange={(e) => setDraft((prev) => ({ ...prev, reportFixedTime: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums disabled:opacity-45"
          />
        </div>
      </div>

      {/* Prayer Offsets & Theme */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
        <div className="space-y-1">
          <label htmlFor="cfg-global-offset" className="block text-[11px] font-semibold">
            إزاحة عامة (د)
          </label>
          <input
            id="cfg-global-offset"
            type="number"
            min={-180}
            max={180}
            value={globalOffsetMin}
            onChange={(e) => setDraft((prev) => ({ ...prev, globalOffsetMin: e.target.value }))}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs tabular-nums"
          />
        </div>

        {PRAYER_OFFSET_LABELS.map(({ key, label }) => (
          <div key={key} className="space-y-1">
            <label htmlFor={`cfg-offset-${key}`} className="block text-[11px] font-semibold">
              {label} (د)
            </label>
            <input
              id={`cfg-offset-${key}`}
              type="number"
              min={-180}
              max={180}
              value={prayerOffsets[key]}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  prayerOffsets: {
                    ...(prev.prayerOffsets ?? prayerOffsets),
                    [key]: Math.trunc(Number(e.target.value) || 0),
                  },
                }))
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs tabular-nums"
            />
          </div>
        ))}

        <div className="space-y-1">
          <label htmlFor="cfg-theme" className="block text-[11px] font-semibold">
            المظهر
          </label>
          <select
            id="cfg-theme"
            value={theme}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, theme: e.target.value as 'dark' | 'light' }))
            }
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs"
          >
            <option value="dark">داكن (افتراضي)</option>
            <option value="light">فاتح</option>
          </select>
        </div>
      </div>

      {/* Smart Accountability & Friend Alert Controls */}
      <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
        <div className="text-xs font-extrabold text-[var(--text-primary)]">
          إعدادات التنبيهات والمحاسبة الذكية
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label htmlFor="cfg-idle-ping" className="block text-xs font-semibold">
              التنبيه بعد توقف المذاكرة (دقيقة)
            </label>
            <input
              id="cfg-idle-ping"
              type="number"
              min={1}
              max={60}
              value={idlePingMinutes}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, idlePingMinutes: e.target.value }))
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="cfg-max-meals" className="block text-xs font-semibold">
              حد الوجبات المسموح يومياً
            </label>
            <input
              id="cfg-max-meals"
              type="number"
              min={1}
              max={6}
              value={maxDailyMeals}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, maxDailyMeals: e.target.value }))
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
            />
          </div>

          <label className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/65 px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer">
            <span className="font-semibold">تنبيه الصديق في كل البلوكات (1–3)</span>
            <input
              type="checkbox"
              checked={friendAlertAllBlocks}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  friendAlertAllBlocks: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          <label className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/65 px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer">
            <span className="font-semibold">مراقبة دائمة في البلوك 2 (الظهر)</span>
            <input
              type="checkbox"
              checked={monitorBlock2Always}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  monitorBlock2Always: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-emerald-600"
            />
          </label>
        </div>
      </div>

      {settingsErr && (
        <div role="alert" className="rounded-xl border tone-red px-3 py-2 text-xs">
          {settingsErr}
        </div>
      )}
      {settingsMsg && (
        <div
          role="status"
          data-testid="settings-saved-banner"
          className="rounded-xl border tone-emerald px-3 py-2 text-xs font-semibold"
        >
          {settingsMsg}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={settingsBusy}
          className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
        >
          {settingsBusy ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
        </button>
      </div>
    </form>
  );
}

export function ReportsAndSettingsView({
  reportPreview,
  subjectBreakdown = [],
  todayDateKey,
  reportDateKey,
  reportArchive = [],
  archiveLoading = false,
  settings,
  subjects,
  allHabits,
  pushStatus,
  monitoringStatus,
  loading,
  onChangeReportDate,
  onRefreshArchive,
  onRunMonitoringTick,
  onSendTestWebPush,
  onSentToTelegram,
  onOpenReportScreenshotForDate,
  onSaveSettings,
  onCreateSubject,
  onUpdateSubject,
  onUpdateHabit,
  onEnableWebPush,
  onDisableWebPush,
}: ReportsAndSettingsViewProps) {
  // Pair token / Copy feedback
  const [pairBusy, setPairBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pairErr, setPairErr] = useState<string | null>(null);

  // Web push feedback
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [testPushBusy, setTestPushBusy] = useState(false);
  const [testPushMsg, setTestPushMsg] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [monitoringBusy, setMonitoringBusy] = useState(false);

  // Subject creator state
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectColor, setNewSubjectColor] = useState('#10b981');
  const [subjectBusy, setSubjectBusy] = useState(false);
  const [subjectErr, setSubjectErr] = useState<string | null>(null);

  // WhatsApp friends quick-send state
  const [waName, setWaName] = useState('');
  const [waPhone, setWaPhone] = useState('');
  const [waBusy, setWaBusy] = useState(false);
  const [waErr, setWaErr] = useState<string | null>(null);

  // Publish & Telegram webhook readiness state (non-secret booleans + host status only)
  const [readinessData, setReadinessData] = useState<ReadinessApiPayload | null>(null);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookFeedback, setWebhookFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadReadiness = useCallback(async () => {
    try {
      const payload = await apiJson<ReadinessApiPayload>('/api/telegram/register-webhook');
      setReadinessData(payload);
    } catch {
      // Non-blocking diagnostic check (ignore when offline or inside pure UI unit tests)
    }
  }, []);

  useEffect(() => {
    let active = true;
    void apiJson<ReadinessApiPayload>('/api/telegram/register-webhook')
      .then((payload) => {
        if (active) setReadinessData(payload);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleRegisterWebhook(targetMode: 'shared' | 'current') {
    setWebhookBusy(true);
    setWebhookFeedback(null);
    try {
      const res = await apiJson<
        ReadinessApiPayload & {
          ok: boolean;
          commandsRegistered?: boolean;
          targetWebhookUrl?: string;
        }
      >('/api/telegram/register-webhook', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ targetMode }),
      });
      setReadinessData({ readiness: res.readiness, webhookInfo: res.webhookInfo });
      setWebhookFeedback({
        kind: 'success',
        text: res.commandsRegistered
          ? 'تم تسجيل رابط Webhook وتحديث قائمة أوامر البوت في تيليجرام بنجاح.'
          : 'تم تسجيل رابط Webhook في تيليجرام بنجاح.',
      });
    } catch (error) {
      setWebhookFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : 'تعذر تسجيل Webhook تيليجرام',
      });
    } finally {
      setWebhookBusy(false);
    }
  }

  const whatsappFriends = settings?.whatsappFriendsJson ?? [];

  async function handleAddWhatsAppFriend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWaErr(null);

    const trimmedName = waName.trim();
    if (!trimmedName) {
      setWaErr('اكتب اسم الصديق أولاً');
      return;
    }

    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeWhatsAppPhone(waPhone);
    } catch (error) {
      setWaErr(error instanceof Error ? error.message : 'رقم الواتساب غير صالح');
      return;
    }

    if (whatsappFriends.some((f) => f.phone === normalizedPhone)) {
      setWaErr('هذا الرقم مضاف بالفعل');
      return;
    }

    const nextContact: WhatsAppFriendContact = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `wa-${Date.now()}`,
      name: trimmedName,
      phone: normalizedPhone,
    };

    setWaBusy(true);
    try {
      await onSaveSettings({ whatsappFriendsJson: [...whatsappFriends, nextContact] });
      setWaName('');
      setWaPhone('');
    } catch (error) {
      setWaErr(error instanceof Error ? error.message : 'تعذر حفظ رقم الصديق');
    } finally {
      setWaBusy(false);
    }
  }

  async function handleRemoveWhatsAppFriend(id: string) {
    setWaErr(null);
    setWaBusy(true);
    try {
      await onSaveSettings({
        whatsappFriendsJson: whatsappFriends.filter((f) => f.id !== id),
      });
    } catch (error) {
      setWaErr(error instanceof Error ? error.message : 'تعذر حذف جهة الاتصال');
    } finally {
      setWaBusy(false);
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard might be restricted in insecure context; ignore gracefully
    }
  }

  async function handleGenerateToken(target: 'user' | 'friend' | 'both') {
    setPairBusy(true);
    setPairErr(null);
    try {
      await onSaveSettings({ regeneratePairToken: target });
    } catch (error) {
      setPairErr(error instanceof Error ? error.message : 'تعذر توليد كود الربط');
    } finally {
      setPairBusy(false);
    }
  }

  async function handleCreateSubjectSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubjectErr(null);
    if (newSubjectName.trim().length === 0) {
      setSubjectErr('يرجى إدخال اسم المادة');
      return;
    }
    setSubjectBusy(true);
    try {
      await onCreateSubject({ name: newSubjectName.trim(), color: newSubjectColor });
      setNewSubjectName('');
    } catch (error) {
      setSubjectErr(error instanceof Error ? error.message : 'تعذر إضافة المادة');
    } finally {
      setSubjectBusy(false);
    }
  }

  async function handleEnablePushClick() {
    setPushMsg(null);
    setPushBusy(true);
    try {
      await onEnableWebPush();
      setPushMsg({ kind: 'success', text: 'تم تفعيل إشعارات المتصفح لهذا الجهاز' });
    } catch (error) {
      setPushMsg({
        kind: 'error',
        text: error instanceof Error ? error.message : 'تعذر تفعيل الإشعارات',
      });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisablePushClick() {
    setPushMsg(null);
    setPushBusy(true);
    try {
      await onDisableWebPush();
      setPushMsg({ kind: 'success', text: 'تم إلغاء اشتراك إشعارات هذا الجهاز' });
    } catch (error) {
      setPushMsg({
        kind: 'error',
        text: error instanceof Error ? error.message : 'تعذر إلغاء الإشعارات',
      });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPushClick() {
    setTestPushMsg(null);
    setTestPushBusy(true);
    try {
      const result = await onSendTestWebPush();
      if (result.sent > 0) {
        setTestPushMsg({
          kind: 'success',
          text:
            result.failed > 0
              ? `تم الإرسال إلى ${result.sent} جهاز، وتعذر الوصول إلى ${result.failed} جهاز.`
              : `تم إرسال الإشعار التجريبي إلى ${result.sent} جهاز.`,
        });
      } else {
        setTestPushMsg({
          kind: 'error',
          text: 'لم يُرسل الإشعار لأي جهاز. أعد تفعيل تنبيهات هذا الجهاز أولًا.',
        });
      }
    } catch (error) {
      setTestPushMsg({
        kind: 'error',
        text: error instanceof Error ? error.message : 'تعذر إرسال الإشعار التجريبي',
      });
    } finally {
      setTestPushBusy(false);
    }
  }

  async function handleMonitoringCheckClick() {
    setMonitoringBusy(true);
    try {
      await onRunMonitoringTick();
    } finally {
      setMonitoringBusy(false);
    }
  }

  if (loading && !reportPreview && !settings) {
    return (
      <section className="rounded-2xl mizan-card p-8 text-center text-sm text-[var(--text-muted)]">
        جارٍ تحميل التقارير والإعدادات...
      </section>
    );
  }

  const effectiveTodayKey = todayDateKey || reportPreview?.dateKey || '';
  const activeReportDate = reportDateKey || reportPreview?.dateKey || effectiveTodayKey;
  const isViewingHistory = Boolean(effectiveTodayKey && activeReportDate !== effectiveTodayKey);
  const yesterdayKey = effectiveTodayKey ? addDaysToDateKey(effectiveTodayKey, -1) : '';
  const weeklyDays = reportPreview?.weeklyDays ?? [];
  const maxWeeklySeconds = Math.max(
    3600,
    ...weeklyDays.map((d) => Math.max(d.soloXpSeconds, d.targetMinutes * 60))
  );
  const userPaired = Boolean(settings?.userTelegramChatId);
  const friendPaired = Boolean(settings?.friendTelegramChatId);
  const pushDeviceCount = pushStatus?.subscriptionCount ?? 0;
  const channelReady = userPaired || pushDeviceCount > 0;
  const monitoringTone = monitoringStatus.lastError
    ? 'danger'
    : monitoringActionTone(monitoringStatus.lastAction);
  const monitoringLabel = monitoringStatus.lastError
    ? 'تعذر إكمال الفحص'
    : describeMonitoringAction(monitoringStatus.lastAction);

  return (
    <div className="space-y-6">
      {/* 0. Accountability & Monitoring Control Center */}
      <section className="rounded-2xl mizan-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--tone-emerald-strong)]" />
              <span>مركز المتابعة والمحاسبة</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed max-w-2xl">
              إذا توقفت عن المذاكرة دون اختيار نشاط واضح (وجبة من حد {settings?.maxDailyMeals ?? 3} يومياً، صلاة، درس، أو مساعدة الأهل)، يرسل الميزان تنبيهاً لك بعد {settings?.idlePingMinutes ?? 5} دقائق ثم يُبلغك ويُبلغ صديقك على تيليجرام عند استمرار الغفلة في أي بلوك نشط.
            </p>
          </div>
          <button
            type="button"
            data-testid="monitoring-check-now-btn"
            disabled={monitoringBusy || monitoringStatus.running}
            onClick={() => void handleMonitoringCheckClick()}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {monitoringBusy || monitoringStatus.running ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <span>{monitoringBusy || monitoringStatus.running ? 'جارٍ الفحص...' : 'فحص الآن'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className={`rounded-xl p-4 space-y-2 ${monitoringToneClass(monitoringTone)}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">نتيجة آخر فحص</span>
              <span className="text-[11px] opacity-80 tabular-nums flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {formatMonitoringTime(monitoringStatus.lastCheckedAt)}
              </span>
            </div>
            <p className="text-sm font-bold flex items-center gap-1.5">
              {monitoringTone === 'success' ? (
                <CircleCheck className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0" />
              )}
              <span>{monitoringLabel}</span>
            </p>
            {monitoringStatus.lastError ? (
              <p className="text-xs leading-relaxed">{monitoringStatus.lastError}</p>
            ) : (
              <p className="text-[11px] leading-relaxed opacity-85">
                {monitoringStatus.lastCheckedAt
                  ? 'الفحص القادم سيتم تلقائيًا خلال 5 دقائق. يمكنك الضغط على «فحص الآن» في أي وقت.'
                  : 'اضغط «فحص الآن» لتشغيل أول فحص فوري.'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-4 space-y-2.5">
            <p className="text-xs font-extrabold">قنوات الوصول والتصعيد</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              <span
                className={`rounded-lg px-2.5 py-2 flex items-center gap-1.5 font-semibold ${
                  userPaired ? 'tone-emerald' : 'tone-amber'
                }`}
              >
                {userPaired ? (
                  <UserRoundCheck className="h-3.5 w-3.5" />
                ) : (
                  <UserRoundX className="h-3.5 w-3.5" />
                )}
                <span>حسابك على تيليجرام: {userPaired ? 'مربوط' : 'غير مربوط'}</span>
              </span>

              <span
                className={`rounded-lg px-2.5 py-2 flex items-center gap-1.5 font-semibold ${
                  friendPaired ? 'tone-emerald' : 'tone-amber'
                }`}
              >
                {friendPaired ? (
                  <UserRoundCheck className="h-3.5 w-3.5" />
                ) : (
                  <UserRoundX className="h-3.5 w-3.5" />
                )}
                <span>صديق التصعيد: {friendPaired ? 'مربوط' : 'غير مربوط'}</span>
              </span>

              <span
                className={`rounded-lg px-2.5 py-2 flex items-center gap-1.5 font-semibold ${
                  pushDeviceCount > 0 ? 'tone-emerald' : 'tone-amber'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>أجهزة الإشعارات: {pushDeviceCount}</span>
              </span>

              <span
                className={`rounded-lg px-2.5 py-2 flex items-center gap-1.5 font-semibold ${
                  pushStatus?.currentDeviceSubscribed === true
                    ? 'tone-emerald'
                    : pushStatus?.currentDeviceSubscribed === false
                      ? 'tone-amber'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                }`}
              >
                <Bell className="h-3.5 w-3.5" />
                <span>
                  هذا الجهاز:{' '}
                  {pushStatus?.currentDeviceSubscribed === true
                    ? 'مفعّل'
                    : pushStatus?.currentDeviceSubscribed === false
                      ? 'غير مفعّل'
                      : 'غير معروف'}
                </span>
              </span>
            </div>

            {!channelReady && (
              <p className="rounded-lg border tone-red px-3 py-2 text-[11px] leading-relaxed">
                لا توجد قناة تنبيه جاهزة. اربط تيليجرام أو فعّل تنبيهات هذا الجهاز من
                بطاقة «تنبيهات هذا الجهاز» بالأسفل، وإلا لن تصلك أي متابعة.
              </p>
            )}
            {channelReady && !friendPaired && (
              <p className="rounded-lg border tone-amber px-3 py-2 text-[11px] leading-relaxed">
                تنبيهاتك الشخصية تعمل، لكن التصعيد لن يصل لصديقك قبل ربط حسابه من بطاقة تيليجرام بالأسفل.
              </p>
            )}
          </div>
        </div>

        {/* 24/7 Background Cron Guide + Bot Commands */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold text-[var(--text-primary)]">
                تشغيل التنبيهات 24/7 حتى لو المتصفح مقفول
              </p>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    'cron-url',
                    readinessData?.readiness.recommendedCronUrl ||
                      (typeof window !== 'undefined'
                        ? `${window.location.origin}/api/cron/monitor`
                        : '/api/cron/monitor')
                  )
                }
                className="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === 'cron-url' ? (
                  <Check className="h-3 w-3 text-[var(--tone-emerald-strong)]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedKey === 'cron-url' ? 'تم النسخ' : 'نسخ الرابط'}</span>
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              أنشئ على <span className="font-mono font-semibold" dir="ltr">cron-job.org</span>{' '}
              مهمة بعنوان <span className="font-semibold text-[var(--text-primary)]">ميزان - متابعة كل 5 دقائق</span>،
              واختر GET وجدولة كل 5 دقائق على الرابط الثابت:
            </p>
            <div
              className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-1.5 font-mono text-[11px] overflow-x-auto tabular-nums"
              dir="ltr"
            >
              GET{' '}
              {readinessData?.readiness.recommendedCronUrl ||
                (typeof window !== 'undefined'
                  ? `${window.location.origin}/api/cron/monitor`
                  : '/api/cron/monitor')}
              <br />
              Header: Authorization: Bearer &lt;CRON_SECRET&gt; (من Vercel → Settings → Environment Variables)
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 p-3.5 space-y-2 text-xs">
            <p className="font-bold text-[var(--text-primary)]">أوامر سريعة في بوت تيليجرام</p>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span><code className="font-mono text-[var(--tone-emerald-strong)]" dir="ltr">/study</code> بدء المذاكرة</span>
              <span><code className="font-mono text-[var(--tone-emerald-strong)]" dir="ltr">/subject</code> اختيار المادة</span>
              <span><code className="font-mono text-[var(--tone-amber-strong)]" dir="ltr">/meal</code> تسجيل وجبة (3/يوم)</span>
              <span><code className="font-mono text-[var(--tone-teal-strong)]" dir="ltr">/family</code> مساعدة الأهل</span>
              <span><code className="font-mono text-[var(--tone-blue-strong)]" dir="ltr">/prayer</code> وقت صلاة</span>
              <span><code className="font-mono text-[var(--text-primary)]" dir="ltr">/status</code> أين ذهب يومي</span>
            </div>
          </div>
        </div>

        {/* Secrets & Publish Readiness Checklist */}
        {readinessData && (
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[var(--text-primary)]">
                جاهزية متغيرات التشغيل (Secrets)
              </span>
              <button
                type="button"
                onClick={() => void loadReadiness()}
                className="text-[11px] font-semibold text-[var(--tone-blue-strong)] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                <span>تحديث الحالة</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-1.5 text-[11px]">
              {[
                { label: 'Neon DB', ok: readinessData.readiness.databaseConfigured },
                { label: 'Passcode', ok: readinessData.readiness.passcodeConfigured },
                { label: 'Auth Secret', ok: readinessData.readiness.authSecretConfigured },
                { label: 'Cron Secret', ok: readinessData.readiness.cronSecretConfigured },
                {
                  label: 'Telegram Bot',
                  ok:
                    readinessData.readiness.telegramBotConfigured &&
                    readinessData.readiness.telegramWebhookSecretConfigured,
                },
                { label: 'Web Push', ok: readinessData.readiness.vapidConfigured },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 py-1 border-b border-[var(--border-subtle)]/60"
                >
                  <span className="text-[var(--text-muted)] truncate">{item.label}</span>
                  <span
                    className={`font-bold whitespace-nowrap shrink-0 ${
                      item.ok
                        ? 'text-[var(--tone-emerald-strong)]'
                        : 'text-[var(--tone-amber-strong)]'
                    }`}
                  >
                    {item.ok ? 'جاهز ✓' : 'ناقص'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 1. Weekly Solo XP Analytics + Day Navigator */}
      <section className="rounded-2xl mizan-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[var(--tone-emerald-strong)]" />
              <span>ملخص المذاكرة الفردية الأسبوعي (7 أيام)</span>
            </h2>
            {reportPreview && (
              <span className="text-xs text-[var(--text-muted)] tabular-nums">
                نسبة إنجاز {isViewingHistory ? `${getWeekdayNameArabic(activeReportDate)} ${activeReportDate}` : 'اليوم'}: {reportPreview.percentage}%
              </span>
            )}
          </div>

          {onChangeReportDate && activeReportDate && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => onChangeReportDate(addDaysToDateKey(activeReportDate, -1))}
                aria-label="تقرير اليوم السابق"
                className="px-2 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] flex items-center gap-1 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
                <span>السابق</span>
              </button>

              {yesterdayKey && activeReportDate !== yesterdayKey && (
                <button
                  type="button"
                  data-testid="report-jump-yesterday-btn"
                  onClick={() => onChangeReportDate(yesterdayKey)}
                  className="px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] font-semibold cursor-pointer"
                >
                  أمس ({getWeekdayNameArabic(yesterdayKey)})
                </button>
              )}

              <button
                type="button"
                disabled={!isViewingHistory}
                onClick={() => onChangeReportDate(addDaysToDateKey(activeReportDate, 1))}
                aria-label="تقرير اليوم التالي"
                className="px-2 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              >
                <span>التالي</span>
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              {isViewingHistory && effectiveTodayKey && (
                <button
                  type="button"
                  data-testid="report-back-today-btn"
                  onClick={() => onChangeReportDate(effectiveTodayKey)}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>تقرير اليوم</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-7 gap-2 items-end h-44 pt-4">
          {weeklyDays.map((day) => {
            const heightPct = Math.max(
              6,
              Math.round((day.soloXpSeconds / maxWeeklySeconds) * 100)
            );
            const targetPct = Math.min(
              100,
              Math.round(((day.targetMinutes * 60) / maxWeeklySeconds) * 100)
            );
            const isSelectedDay = day.dateKey === activeReportDate;

            return (
              <button
                type="button"
                key={day.dateKey}
                onClick={() => onChangeReportDate?.(day.dateKey)}
                data-testid={`weekly-bar-${day.dateKey}`}
                title={`عرض تقرير واسكرين ${getWeekdayNameArabic(day.dateKey)} (${day.dateKey})`}
                className={`flex flex-col items-center justify-end h-full gap-1.5 rounded-xl px-1 py-1 transition cursor-pointer ${
                  isSelectedDay
                    ? 'bg-emerald-500/10 ring-1 ring-emerald-500/60'
                    : 'hover:bg-[var(--bg-surface-hover)]/60'
                }`}
              >
                <div className="text-[11px] font-bold tabular-nums text-[var(--tone-emerald-strong)]">
                  {formatSecondsToHHMM(day.soloXpSeconds)}
                </div>
                <div className="relative w-full max-w-[44px] h-28 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] flex items-end overflow-hidden">
                  {/* Target marker line */}
                  <div
                    className="absolute inset-x-0 border-t border-dashed border-amber-500/60 pointer-events-none"
                    style={{ bottom: `${targetPct}%` }}
                  />
                  <div
                    className={`w-full transition-all duration-300 ${
                      day.isExcused ? 'bg-amber-500/75' : 'bg-emerald-500/80'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
                <div className="text-[11px] font-semibold text-center leading-tight">
                  <div>{getWeekdayNameArabic(day.dateKey)}</div>
                  <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                    {day.dateKey.slice(5)}
                  </div>
                </div>
                {day.neglectCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded border tone-red text-[10px] font-bold tabular-nums">
                    {day.neglectCount} إهمال
                  </span>
                )}
                {day.isExcused && (
                  <span className="px-1.5 py-0.2 rounded border tone-amber text-[10px] font-bold">
                    عذر
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Historical Context Banner when viewing archived day */}
      {isViewingHistory && (
        <div
          data-testid="historical-report-banner"
          className="rounded-2xl border tone-blue px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-semibold"
        >
          <span>
            📅 تستعرض الآن الأرشيف المحفوظ ليوم{' '}
            <strong>{getWeekdayNameArabic(activeReportDate)}</strong> ({activeReportDate}) — يمكنك تحميل الاسكرين أو إرساله لتليجرام أو العودة لتقرير اليوم بضغطة.
          </span>
          {onChangeReportDate && effectiveTodayKey && (
            <button
              type="button"
              onClick={() => onChangeReportDate(effectiveTodayKey)}
              className="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              العودة لتقرير اليوم ({effectiveTodayKey})
            </button>
          )}
        </div>
      )}

      {/* 2. Live Nightly Report Preview + Immutable Neglect Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Nightly Report Preview */}
        <section className="rounded-2xl mizan-card p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Send className="h-5 w-5 text-[var(--tone-blue-strong)]" />
              <span>
                {isViewingHistory
                  ? `تقرير ${getWeekdayNameArabic(activeReportDate)} (${activeReportDate})`
                  : 'معاينة التقرير الليلي للصديق'}
              </span>
            </h2>
            {reportPreview && (
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                  reportPreview.reportSent ? 'tone-emerald' : 'tone-blue'
                }`}
              >
                {reportPreview.reportSent
                  ? '🔒 تم الإرسال والقفل'
                  : isViewingHistory
                    ? '📁 مؤرشف (جاهز للإرسال)'
                    : `مجدول الساعة ${reportPreview.resolvedReportTime}`}
              </span>
            )}
          </div>

          <div className="rounded-xl border tone-emerald px-3 py-2 text-xs flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--tone-emerald-strong)]" />
            <span>التقرير يقتصر على ساعات المذاكرة، البلوكات، العذر، وحالات الإهمال — بدون أي عبادات خاصة.</span>
          </div>

          {reportPreview && (
            <ReportShareCard
              reportPreview={reportPreview}
              subjectBreakdown={subjectBreakdown}
              defaultTheme={settings?.theme ?? 'dark'}
              onSentToTelegram={onSentToTelegram}
            />
          )}

          <pre
            data-testid="nightly-report-preview"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5 text-xs leading-relaxed whitespace-pre-wrap font-sans overflow-x-auto max-h-44 overflow-y-auto mizan-scroll"
          >
            {reportPreview?.previewText ?? 'لا تتوفر بيانات تقرير بعد.'}
          </pre>

          {reportPreview && (
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                  {reportPreview.isLocked ? 'حالة اليوم: مقفول' : 'حالة اليوم: مفتوح حتى موعد التقرير'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText('report', reportPreview.previewText)}
                    className="px-3 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'report' ? (
                      <Check className="h-3.5 w-3.5 text-[var(--tone-emerald-strong)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === 'report' ? 'تم النسخ' : 'نسخ نص التقرير'}</span>
                  </button>

                  <a
                    href={buildWhatsAppShareUrl(reportPreview.previewText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="whatsapp-share-picker-btn"
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>إرسال واتساب (اختر صحابك)</span>
                  </a>
                </div>
              </div>

              {whatsappFriends.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-subtle)]/70">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                    إرسال مباشر بضغطة:
                  </span>
                  {whatsappFriends.map((friend) => (
                    <a
                      key={friend.id}
                      href={buildWhatsAppShareUrl(reportPreview.previewText, friend.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`whatsapp-friend-send-${friend.id}`}
                      className="px-2.5 py-1 rounded-lg border tone-emerald hover:brightness-105 text-xs font-bold flex items-center gap-1 transition"
                    >
                      <MessageCircle className="h-3 w-3" />
                      <span>واتساب: {friend.name}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Immutable Neglect Logs Table */}
        <section className="rounded-2xl mizan-card p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <AlertOctagon className="h-5 w-5 text-[var(--tone-red-strong)]" />
              <span>سجل حالات الإهمال (غير قابل للحذف)</span>
            </h2>
            <span className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <Lock className="h-3.5 w-3.5" />
              للقراءة فقط
            </span>
          </div>

          {reportPreview && reportPreview.neglectLogs.length === 0 ? (
            <div className="rounded-xl border tone-emerald p-6 text-center text-sm font-semibold">
              ✅ صفر حالات إهمال مسجلة لهذا اليوم
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table
                data-testid="neglect-logs-table"
                className="w-full text-xs sm:text-sm text-start border-collapse"
              >
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2 px-2 text-start">الوقت</th>
                    <th className="py-2 px-2 text-start">البلوك</th>
                    <th className="py-2 px-2 text-start">الدقائق</th>
                    <th className="py-2 px-2 text-start">السبب</th>
                    <th className="py-2 px-2 text-start">الصديق</th>
                  </tr>
                </thead>
                <tbody>
                  {(reportPreview?.neglectLogs ?? []).map((row) => (
                    <tr
                      key={row.id}
                      className="border-b border-[var(--border-subtle)]/60"
                    >
                      <td className="py-2 px-2 tabular-nums font-bold">{row.timeLabel}</td>
                      <td className="py-2 px-2">{BLOCK_ARABIC_NAMES[row.blockCode]}</td>
                      <td className="py-2 px-2 tabular-nums">{row.minutesMissed} د</td>
                      <td className="py-2 px-2">{row.reason}</td>
                      <td className="py-2 px-2">
                        {row.friendAlerted ? (
                          <span className="text-[var(--tone-red-text)] font-semibold">تنبيه فوري</span>
                        ) : (
                          <span className="text-[var(--text-muted)]">ضمن التقرير</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* 2b. Reports & Screenshots Vault */}
      <section
        data-testid="reports-archive-vault"
        className="rounded-2xl mizan-card p-5 space-y-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Archive className="h-5 w-5 text-[var(--tone-purple-strong)]" />
              <span>مخزون وأرشيف التقارير والاسكرينات (آخر 60 يوم)</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              كل جلساتك وتقاريرك محفوظة يومياً — تقدر ترجع لأي يوم (مثل الثلاثاء) وتحمّل اسكرينه أو تبعته لتيليجرام بضغطة.
            </p>
          </div>
          {onRefreshArchive && (
            <button
              type="button"
              disabled={archiveLoading}
              onClick={() => void onRefreshArchive()}
              className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {archiveLoading ? 'جارٍ التحديث...' : 'تحديث الأرشيف'}
            </button>
          )}
        </div>

        {reportArchive.length === 0 ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-5 text-center text-xs text-[var(--text-muted)]">
            {archiveLoading ? 'جارٍ تحميل الأرشيف...' : 'لا توجد أيام مسجلة في الأرشيف بعد.'}
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto mizan-scroll">
            {reportArchive.map((item) => {
              const isSelected = item.dateKey === activeReportDate;
              const isTodayItem = item.dateKey === effectiveTodayKey;
              return (
                <div
                  key={item.dateKey}
                  data-testid={`archive-day-${item.dateKey}`}
                  className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 transition ${
                    isSelected
                      ? 'border-emerald-500/60 bg-emerald-500/10'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onChangeReportDate?.(item.dateKey)}
                    className="flex flex-wrap items-center gap-2.5 text-start cursor-pointer"
                  >
                    <span className="font-extrabold text-sm">
                      {getWeekdayNameArabic(item.dateKey)}
                    </span>
                    <span className="text-xs text-[var(--text-muted)] tabular-nums" dir="ltr">
                      {item.dateKey}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-extrabold tabular-nums text-[var(--tone-emerald-strong)]" dir="ltr">
                      {formatSecondsToHHMM(item.soloXpSeconds)} / {formatMinutesToHHMM(item.targetMinutes)} ({item.percentage}%)
                    </span>
                    {isTodayItem && (
                      <span className="px-2 py-0.5 rounded-full border tone-blue text-[10px] font-bold">
                        اليوم الحالي
                      </span>
                    )}
                    {item.isExcused && (
                      <span className="px-2 py-0.5 rounded-full border tone-amber text-[10px] font-bold">
                        عذر
                      </span>
                    )}
                    {item.telegramDelivered ? (
                      <span className="px-2 py-0.5 rounded-full border tone-emerald text-[10px] font-bold">
                        تيليجرام ✓
                      </span>
                    ) : item.reportSent ? (
                      <span className="px-2 py-0.5 rounded-full border tone-emerald text-[10px] font-bold">
                        معتمد ✓
                      </span>
                    ) : null}
                  </button>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeReportDate?.(item.dateKey);
                        onOpenReportScreenshotForDate?.(item.dateKey);
                      }}
                      data-testid={`archive-open-card-${item.dateKey}`}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>عرض الاسكرين</span>
                    </button>

                    <a
                      href={`/api/reports/image?date=${encodeURIComponent(item.dateKey)}&download=1`}
                      download={`mizan-report-${item.dateKey}.png`}
                      data-testid={`archive-download-png-${item.dateKey}`}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] font-semibold flex items-center gap-1"
                    >
                      <Download className="h-3.5 w-3.5 text-[var(--tone-blue-strong)]" />
                      <span>PNG</span>
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Telegram Pairing & Web Push */}
      <div className="grid grid-cols-1 lg:grid-cols-2 items-start gap-5">
        {/* Telegram Pairing */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-[var(--tone-blue-strong)]" />
              <span>ربط بوت تيليجرام (للمتابعة والتقارير)</span>
            </h2>
            <button
              type="button"
              disabled={pairBusy}
              onClick={() => void handleGenerateToken('both')}
              className="px-3 py-1.5 rounded-xl border tone-blue hover:opacity-90 text-xs font-bold cursor-pointer"
            >
              توليد أكواد جديدة
            </button>
          </div>

          <div className="space-y-3">
            {/* User Pair Card */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">حسابك الشخصي (للتنبيهات واسكرين التقرير اليومي)</span>
                <span
                  className={`text-xs font-bold ${
                    settings?.userTelegramChatId
                      ? 'text-[var(--tone-emerald-strong)]'
                      : 'text-[var(--tone-amber-strong)]'
                  }`}
                >
                  {settings?.userTelegramChatId ? 'متصل ✓' : 'غير مربوط'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                بمجرد الربط تصلك التنبيهات واسكرين التقرير تلقائياً، وتقدر تطلب أي تقرير في أي وقت بأوامر البوت:{' '}
                <code className="font-mono" dir="ltr">/today</code> •{' '}
                <code className="font-mono" dir="ltr">/yesterday</code> •{' '}
                <code className="font-mono" dir="ltr">/status</code>
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pairBusy}
                  onClick={() => void handleGenerateToken('user')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  توليد كود حسابي
                </button>
                {settings?.pairTokenUser && (
                  <button
                    type="button"
                    onClick={() => void copyText('user-pair', `/start ${settings.pairTokenUser}`)}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-mono flex items-center gap-1.5 cursor-pointer"
                    dir="ltr"
                  >
                    <span>/start {settings.pairTokenUser}</span>
                    {copiedKey === 'user-pair' ? (
                      <Check className="h-3.5 w-3.5 text-[var(--tone-emerald-strong)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Friend Pair Card */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">حساب الصديق الموثوق (للتقرير الليلي وتنبيه البلوك 1)</span>
                <span
                  className={`text-xs font-bold ${
                    settings?.friendTelegramChatId
                      ? 'text-[var(--tone-emerald-strong)]'
                      : 'text-[var(--tone-amber-strong)]'
                  }`}
                >
                  {settings?.friendTelegramChatId ? 'متصل ✓' : 'غير مربوط'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pairBusy}
                  onClick={() => void handleGenerateToken('friend')}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                >
                  توليد كود الصديق
                </button>
                {settings?.pairTokenFriend && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText('friend-pair', `/start ${settings.pairTokenFriend}`)
                    }
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-mono flex items-center gap-1.5 cursor-pointer"
                    dir="ltr"
                  >
                    <span>/start {settings.pairTokenFriend}</span>
                    {copiedKey === 'friend-pair' ? (
                      <Check className="h-3.5 w-3.5 text-[var(--tone-emerald-strong)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
              {pairErr && <p className="text-xs text-[var(--tone-red-text)]">{pairErr}</p>}
            </div>

            {/* Server-side Webhook & Bot Command Menu Sync */}
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">حالة Webhook وأوامر البوت</span>
                {readinessData && (
                  <span
                    className={`text-xs font-bold tabular-nums ${
                      readinessData.webhookInfo.configured
                        ? 'text-[var(--tone-emerald-strong)]'
                        : 'text-[var(--tone-amber-strong)]'
                    }`}
                  >
                    {readinessData.webhookInfo.configured
                      ? `مربوط (${readinessData.webhookInfo.urlHost ?? 'HTTPS'})`
                      : 'غير مسجّل بعد'}
                  </span>
                )}
              </div>

              {readinessData?.webhookInfo.configured && (
                <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-2 tabular-nums">
                  <span>التحديثات المعلقة: {readinessData.webhookInfo.pendingUpdateCount}</span>
                  {readinessData.webhookInfo.lastErrorMessage && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--tone-amber-strong)]">
                        آخر ملاحظة: {readinessData.webhookInfo.lastErrorMessage}
                      </span>
                    </>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={webhookBusy}
                  data-testid="register-telegram-webhook-shared-btn"
                  onClick={() => void handleRegisterWebhook('shared')}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {webhookBusy ? (
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>تفعيل Webhook على رابط النشر الثابت</span>
                </button>
                <button
                  type="button"
                  disabled={webhookBusy}
                  onClick={() => void handleRegisterWebhook('current')}
                  className="px-3 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  ربط بالرابط الحالي
                </button>
              </div>

              {webhookFeedback && (
                <p
                  role={webhookFeedback.kind === 'error' ? 'alert' : 'status'}
                  className={`text-xs font-semibold ${
                    webhookFeedback.kind === 'error'
                      ? 'text-[var(--tone-red-text)]'
                      : 'text-[var(--tone-emerald-strong)]'
                  }`}
                >
                  {webhookFeedback.text}
                </p>
              )}
            </div>

            {/* Saved WhatsApp Friends (Optional 1-Click Direct Send) */}
            <details className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5">
              <summary className="font-bold text-sm flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-bold text-sm flex items-center gap-1.5">
                  <MessageCircle className="h-4 w-4 text-[var(--tone-emerald-strong)]" />
                  <span>أصدقاء واتساب السريعون (اختياري)</span>
                </span>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {whatsappFriends.length} أصدقاء
                </span>
              </summary>

              <div className="pt-3 space-y-2.5">
                <p className="text-[11px] text-[var(--text-muted)]">
                  هذه الأرقام للمشاركة اليدوية من التقرير فقط؛ التنبيهات التلقائية تصل عبر تيليجرام.
                </p>
                {whatsappFriends.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {whatsappFriends.map((friend) => (
                      <div
                        key={friend.id}
                        className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                      >
                        <span className="font-bold">{friend.name}</span>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums" dir="ltr">
                          +{friend.phone}
                        </span>
                        <button
                          type="button"
                          disabled={waBusy}
                          onClick={() => void handleRemoveWhatsAppFriend(friend.id)}
                          aria-label={`حذف ${friend.name}`}
                          className="text-[var(--tone-red-strong)] hover:opacity-80 cursor-pointer disabled:opacity-45"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleAddWhatsAppFriend} className="flex flex-wrap items-center gap-2">
                  <input
                    id="wa-friend-name"
                    type="text"
                    value={waName}
                    onChange={(e) => setWaName(e.target.value)}
                    placeholder="اسم الصديق (مثل أحمد)"
                    className="flex-1 min-w-[120px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    id="wa-friend-phone"
                    type="text"
                    dir="ltr"
                    value={waPhone}
                    onChange={(e) => setWaPhone(e.target.value)}
                    placeholder="01012345678"
                    className="flex-1 min-w-[130px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs tabular-nums"
                  />
                  <button
                    type="submit"
                    disabled={waBusy}
                    data-testid="whatsapp-add-friend-btn"
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {waBusy ? 'جارٍ الحفظ...' : 'إضافة رقم واتساب'}
                  </button>
                </form>
                {waErr && <p className="text-xs text-[var(--tone-red-text)]">{waErr}</p>}
              </div>
            </details>
          </div>
        </section>

        {/* Web Push Opt-In */}
        <section className="rounded-2xl mizan-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Bell className="h-5 w-5 text-[var(--tone-amber-strong)]" />
              <span>تنبيهات هذا الجهاز</span>
            </h2>
            <span className="text-xs font-bold tabular-nums text-[var(--text-muted)]">
              إجمالي الأجهزة: {pushStatus?.subscriptionCount ?? 0}
            </span>
          </div>

          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            المتابعة تتكرر كل 5 دقائق ما دامت لوحة التحكم مفتوحة؛ إغلاقها يوقف المتابعة. فعّل Web Push مرة واحدة ليصل التنبيه لهذا الجهاز.
          </p>

          {!pushStatus ? (
            <div className="rounded-xl border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-muted)]">
              جارٍ التحقق من إعدادات التنبيهات...
            </div>
          ) : !pushStatus.configured ? (
            <div className="rounded-xl border tone-amber p-3 text-xs">
              {pushStatus.configurationIssue === 'mismatch'
                ? 'مفتاحا VAPID العام والخاص غير متطابقين على الخادم؛ صحّح الزوج في إعدادات Secrets أو Vercel ثم أعد النشر.'
                : pushStatus.configurationIssue === 'invalid'
                  ? 'صيغة مفاتيح VAPID على الخادم غير صالحة؛ أنشئ زوج مفاتيح صحيحًا في Secrets أو Vercel ثم أعد النشر.'
                  : 'مفاتيح VAPID غير موجودة على الخادم؛ أضفها إلى إعدادات Secrets أو Vercel ثم أعد النشر.'}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`text-xs font-bold ${
                  pushStatus.currentDeviceSubscribed === true
                    ? 'text-[var(--tone-emerald-strong)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {pushStatus.currentDeviceSubscribed === true
                  ? 'هذا الجهاز مفعّل'
                  : pushStatus.currentDeviceSubscribed === false
                    ? 'هذا الجهاز غير مفعّل'
                    : 'تعذر التحقق من حالة هذا الجهاز'}
              </span>
              <button
                type="button"
                disabled={pushBusy}
                onClick={() =>
                  void (pushStatus.currentDeviceSubscribed
                    ? handleDisablePushClick()
                    : handleEnablePushClick())
                }
                className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  pushStatus.currentDeviceSubscribed
                    ? 'border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)]'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {pushStatus.currentDeviceSubscribed ? (
                  <>
                    <BellOff className="h-4 w-4" />
                    <span>إيقاف تنبيهات هذا الجهاز</span>
                  </>
                ) : (
                  <>
                    <Bell className="h-4 w-4" />
                    <span>تفعيل تنبيهات هذا الجهاز</span>
                  </>
                )}
              </button>
            </div>
          )}

          {pushMsg && (
            <p
              role={pushMsg.kind === 'error' ? 'alert' : 'status'}
              className={`text-xs font-semibold ${
                pushMsg.kind === 'error'
                  ? 'text-[var(--tone-red-text)]'
                  : 'text-[var(--tone-emerald-strong)]'
              }`}
            >
              {pushMsg.text}
            </p>
          )}

          {pushStatus?.configured && pushStatus.currentDeviceSubscribed && (
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
              <button
                type="button"
                disabled={testPushBusy}
                onClick={() => void handleTestPushClick()}
                data-testid="send-test-push-btn"
                className="px-3.5 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {testPushBusy ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>{testPushBusy ? 'جارٍ الإرسال...' : 'إرسال إشعار تجريبي'}</span>
              </button>
              {testPushMsg && (
                <p
                  role={testPushMsg.kind === 'error' ? 'alert' : 'status'}
                  className={`text-xs font-semibold ${
                    testPushMsg.kind === 'error'
                      ? 'text-[var(--tone-red-text)]'
                      : 'text-[var(--tone-emerald-strong)]'
                  }`}
                >
                  {testPushMsg.text}
                </p>
              )}
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                الإشعار التجريبي يُرسل لكل الأجهزة المسجلة. لو ظهر فشل متكرر فالأفضل
                الاعتماد على تيليجرام كقناة أساسية للمتابعة.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* 4. Settings Editor */}
      <details className="rounded-2xl mizan-card overflow-hidden">
        <summary className="p-5 text-base font-extrabold flex items-center gap-2 cursor-pointer">
          <Settings2 className="h-5 w-5 text-[var(--tone-emerald-strong)]" />
          <span>إعدادات الموقع، الصلاة، النوم والتقرير الليلي</span>
        </summary>
        <div className="px-5 pb-5">
          <SettingsEditorForm settings={settings} onSaveSettings={onSaveSettings} />
        </div>
      </details>

      {/* 5. Subjects & Habits Management */}
      <details className="space-y-4">
        <summary className="rounded-2xl mizan-card p-5 text-base font-extrabold flex items-center gap-2 cursor-pointer">
          <Palette className="h-5 w-5 text-[var(--tone-purple-strong)]" />
          <span>إدارة المواد والعادات</span>
        </summary>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Subjects Manager */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <h2 className="text-base font-extrabold flex items-center gap-2">
            <Palette className="h-5 w-5 text-[var(--tone-purple-strong)]" />
            <span>إدارة المواد الدراسية</span>
          </h2>

          <div className="space-y-2 max-h-64 overflow-y-auto mizan-scroll">
            {subjects.map((subject) => (
              <div
                key={subject.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-4 w-4 rounded-full border border-white/20"
                    style={{ backgroundColor: subject.color }}
                  />
                  <span className={`text-sm font-bold ${subject.isArchived ? 'line-through text-[var(--text-muted)]' : ''}`}>
                    {subject.name}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void onUpdateSubject({ id: subject.id, isArchived: !subject.isArchived })
                  }
                  className="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs font-semibold hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                >
                  {subject.isArchived ? 'استعادة' : 'أرشفة'}
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={handleCreateSubjectSubmit}
            className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={newSubjectName}
              onChange={(e) => setNewSubjectName(e.target.value)}
              placeholder="اسم مادة جديدة..."
              className="flex-1 min-w-[160px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
            />
            <input
              type="color"
              aria-label="لون المادة"
              value={newSubjectColor}
              onChange={(e) => setNewSubjectColor(e.target.value)}
              className="h-9 w-12 rounded-lg border border-[var(--border-strong)] bg-transparent cursor-pointer"
            />
            <button
              type="submit"
              disabled={subjectBusy}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة</span>
            </button>
            {subjectErr && (
              <p className="w-full text-xs text-[var(--tone-red-text)]">{subjectErr}</p>
            )}
          </form>
        </section>

        {/* Habits Archive Manager */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <h2 className="text-base font-extrabold">إدارة تفعيل / أرشفة العادات</h2>
          <div className="space-y-2 max-h-72 overflow-y-auto mizan-scroll">
            {allHabits.map((habit) => (
              <div
                key={habit.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className={`text-sm font-semibold truncate ${!habit.isActive ? 'line-through text-[var(--text-muted)]' : ''}`}>
                    {habit.title}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">{habit.category}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void onUpdateHabit(habit.id, { isActive: !habit.isActive })}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border-strong)] text-xs font-semibold hover:bg-[var(--bg-surface-hover)] cursor-pointer shrink-0"
                >
                  {habit.isActive ? 'أرشفة' : 'تفعيل'}
                </button>
              </div>
            ))}
          </div>
        </section>
        </div>
      </details>
    </div>
  );
}
