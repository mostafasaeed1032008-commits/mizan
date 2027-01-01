'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertOctagon,
  Archive,
  BarChart3,
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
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
import { formatVesselHoursMinutes } from './ScoreRing';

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
        reportMode,
        reportFixedTime,
        theme,
      });
      setDraft({});
      setSettingsMsg('تم حفظ الإعدادات وإعادة حساب جدول الصلوات بنجاح');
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
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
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

  // Direct Telegram Chat ID linking (no pairing code required)
  const [userChatIdInput, setUserChatIdInput] = useState('');
  const [friendChatIdInput, setFriendChatIdInput] = useState('');
  const [chatLinkBusy, setChatLinkBusy] = useState<'user' | 'friend' | null>(null);
  const [chatLinkMsg, setChatLinkMsg] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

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

  const whatsappFriends = settings?.whatsappFriendsJson ?? [];

  useEffect(() => {
    // Keep the editable field in sync when the server settings row arrives/changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUserChatIdInput(settings?.userTelegramChatId ?? '');
  }, [settings?.userTelegramChatId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFriendChatIdInput(settings?.friendTelegramChatId ?? '');
  }, [settings?.friendTelegramChatId]);

  async function saveChatId(target: 'user' | 'friend', rawValue: string) {
    setPairErr(null);
    setChatLinkMsg(null);
    const trimmed = rawValue.trim();
    if (trimmed.length > 0 && !/^-?\d{5,20}$/.test(trimmed)) {
      setChatLinkMsg({
        kind: 'error',
        text: 'Chat ID يجب أن يكون أرقاماً فقط (مثال: 123456789).',
      });
      return;
    }

    setChatLinkBusy(target);
    try {
      const field = target === 'user' ? 'userTelegramChatId' : 'friendTelegramChatId';
      await onSaveSettings({ [field]: trimmed.length > 0 ? trimmed : null });
      setChatLinkMsg({
        kind: 'success',
        text:
          trimmed.length > 0
            ? `تم ربط ${target === 'user' ? 'حسابك' : 'صديقك'} وتفعيل الإرسال التلقائي ✓`
            : 'تم فك الربط وحذف Chat ID.',
      });
    } catch (error) {
      setChatLinkMsg({
        kind: 'error',
        text: error instanceof Error ? error.message : 'تعذر حفظ Chat ID',
      });
    } finally {
      setChatLinkBusy(null);
    }
  }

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

  const totalWeeklySeconds = weeklyDays.reduce(
    (sum, day) => sum + Math.max(0, day.soloXpSeconds),
    0
  );
  const weeklyTotalLabel = formatVesselHoursMinutes(totalWeeklySeconds);
  const liveNeglectLogs = reportPreview?.neglectLogs ?? [];
  const neglectCount = liveNeglectLogs.length;
  const morningNeglectCount = liveNeglectLogs.filter((log) => log.blockCode === 'block_1').length;
  const afternoonEveningNeglectCount = neglectCount - morningNeglectCount;
  const missedMinutesTotal = liveNeglectLogs.reduce(
    (sum, log) => sum + Math.max(0, log.minutesMissed),
    0
  );
  const neglectTimeLabels = liveNeglectLogs
    .map((log) => log.timeLabel)
    .filter((label) => Boolean(label))
    .sort();
  const neglectEarliest = neglectTimeLabels[0] ?? null;
  const neglectLatest = neglectTimeLabels[neglectTimeLabels.length - 1] ?? null;
  const neglectDetailText =
    neglectCount > 0
      ? `${
          morningNeglectCount >= afternoonEveningNeglectCount
            ? 'أغلبها في البلوك الصباحي'
            : 'موزعة على العصر والمساء'
        }${
          neglectEarliest && neglectLatest ? `، من ${neglectEarliest} لـ ${neglectLatest}` : ''
        } — المجموع ${missedMinutesTotal} دقيقة.`
      : '';

  return (
    <div className="space-y-4">
      {/* Mizan overview — last 7 days + gentle neglect digest */}
      <section
        className="mz-report-overview"
        data-testid="reports-overview"
        aria-label="ملخص آخر 7 أيام"
      >
        <div className="mz-report-card">
          <div className="mz-report-total">
            {weeklyTotalLabel} <b>ساعة</b>
          </div>
          <p className="mz-report-sub">آخر 7 أيام · الأرقام الحمرا تنبيهات الإهمال</p>

          {weeklyDays.length > 0 ? (
            <div className="mz-report-bars">
              {weeklyDays.map((day) => {
                const heightPct = Math.max(
                  4,
                  Math.round((day.soloXpSeconds / maxWeeklySeconds) * 100)
                );
                const isSelectedDay = day.dateKey === activeReportDate;
                const isTodayDay = day.dateKey === effectiveTodayKey;
                const dayNumber = Number(day.dateKey.slice(8, 10));
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    data-testid={`overview-bar-${day.dateKey}`}
                    onClick={() => onChangeReportDate?.(day.dateKey)}
                    aria-label={`${getWeekdayNameArabic(day.dateKey)} ${formatVesselHoursMinutes(
                      day.soloXpSeconds
                    )} ساعة${
                      day.neglectCount > 0 ? ` — ${day.neglectCount} تنبيه إهمال` : ''
                    }`}
                    aria-pressed={isSelectedDay}
                    className={`mz-report-bar ${isSelectedDay || isTodayDay ? 'is-selected' : ''} ${
                      day.isExcused ? 'is-excused' : ''
                    }`}
                  >
                    <span className="mz-report-bar-val">
                      {formatVesselHoursMinutes(day.soloXpSeconds)}
                    </span>
                    <span className="mz-report-bar-track">
                      <span
                        className="mz-report-bar-fill"
                        style={{ height: `${heightPct}%` }}
                      />
                    </span>
                    <span className="mz-report-bar-weekday">
                      {getWeekdayNameArabic(day.dateKey)}
                    </span>
                    <span className="mz-report-bar-date">{dayNumber}</span>
                    <span className="mz-report-bar-neglect">
                      {day.neglectCount > 0 ? `⚠ ${day.neglectCount}` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-[var(--text-muted)]">
              لسه مفيش بيانات أسبوعية.
            </p>
          )}
        </div>

        <div className="mz-report-card">
          <h2 className="mz-report-neglect-title">
            {neglectCount > 0
              ? `${neglectCount} متابعة اتجاهلت النهارده`
              : 'مفيش متابعة اتجاهلت النهارده'}
          </h2>
          <p className="mz-report-neglect-text">
            {neglectCount > 0
              ? neglectDetailText
              : 'كمّل يومك بهدوء — مفيش تنبيهات إهمال لحد دلوقتي.'}
          </p>

          {neglectCount > 0 && (
            <div className="mz-report-neglect-pills">
              <span className="mz-neglect-pill is-clay">
                الصباحي {morningNeglectCount}
              </span>
              <span className="mz-neglect-pill is-slate">
                العصر والمساء {afternoonEveningNeglectCount}
              </span>
            </div>
          )}

          <div className="mz-report-more">
            <button
              type="button"
              className="mz-link-btn"
              onClick={() => {
                const vault = document.querySelector<HTMLDetailsElement>(
                  '[data-testid="reports-archive-vault"]'
                );
                if (vault) {
                  vault.open = true;
                  vault.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }}
            >
              اعرض السجل كله
            </button>
          </div>
        </div>

        {reportPreview?.previewText ? (
          <a
            href={buildWhatsAppShareUrl(reportPreview.previewText)}
            target="_blank"
            rel="noopener noreferrer"
            className="mz-report-share-btn"
          >
            شارك تقرير النهارده
          </a>
        ) : (
          <button type="button" disabled className="mz-report-share-btn">
            شارك تقرير النهارده
          </button>
        )}
      </section>

      {/* 0. Accountability & Monitoring Control Center (collapsed when healthy) */}
      <details
        open={Boolean(monitoringStatus.lastError) || !channelReady}
        className="rounded-2xl mizan-card overflow-hidden"
      >
        <summary className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--tone-emerald-strong)]" />
            <h2 className="text-sm font-extrabold truncate">مركز المتابعة</h2>
            <span
              className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${monitoringToneClass(monitoringTone)}`}
            >
              {monitoringLabel}
            </span>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {pushDeviceCount} جهاز · {friendPaired ? 'الصديق مربوط' : 'بدون صديق'}
          </span>
        </summary>

        <div className="px-4 pb-4 space-y-3 border-t border-[var(--border-subtle)]/50 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {monitoringStatus.lastCheckedAt ? (
              <span
                className="text-[11px] text-[var(--text-muted)] tabular-nums flex items-center gap-1"
                title="وقت آخر فحص"
              >
                <Clock className="h-3 w-3" />
                آخر فحص {formatMonitoringTime(monitoringStatus.lastCheckedAt)}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">جاهز للفحص</span>
            )}
            <button
              type="button"
              data-testid="monitoring-check-now-btn"
              disabled={monitoringBusy || monitoringStatus.running}
              onClick={() => void handleMonitoringCheckClick()}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {monitoringBusy || monitoringStatus.running ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{monitoringBusy || monitoringStatus.running ? 'جارٍ الفحص...' : 'فحص الآن'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span
              className={`rounded-full px-2.5 py-1 flex items-center gap-1.5 font-semibold ${
                userPaired ? 'tone-emerald' : 'tone-amber'
              }`}
            >
              {userPaired ? <UserRoundCheck className="h-3.5 w-3.5" /> : <UserRoundX className="h-3.5 w-3.5" />}
              <span>حسابك: {userPaired ? 'مربوط' : 'غير مربوط'}</span>
            </span>
            <span
              className={`rounded-full px-2.5 py-1 flex items-center gap-1.5 font-semibold ${
                friendPaired ? 'tone-emerald' : 'tone-amber'
              }`}
            >
              {friendPaired ? <UserRoundCheck className="h-3.5 w-3.5" /> : <UserRoundX className="h-3.5 w-3.5" />}
              <span>الصديق: {friendPaired ? 'مربوط' : 'غير مربوط'}</span>
            </span>
            <span
              className={`rounded-full px-2.5 py-1 flex items-center gap-1.5 font-semibold ${
                pushDeviceCount > 0 ? 'tone-emerald' : 'border border-[var(--border-subtle)] text-[var(--text-muted)]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>{pushDeviceCount} جهاز</span>
            </span>
            {pushStatus?.currentDeviceSubscribed === true && (
              <span className="rounded-full px-2.5 py-1 flex items-center gap-1.5 font-semibold tone-emerald">
                <Bell className="h-3.5 w-3.5" />
                <span>الجهاز مفعّل</span>
              </span>
            )}
          </div>

          {monitoringStatus.lastError && (
            <p className="rounded-lg border tone-red px-3 py-2 text-[11px] leading-relaxed">
              {monitoringStatus.lastError}
            </p>
          )}

          {!channelReady && (
            <p className="rounded-lg border tone-amber px-3 py-2 text-[11px] leading-relaxed">
              لا توجد قناة تنبيه جاهزة — اربط تيليجرام أو فعّل تنبيهات هذا الجهاز بالأسفل.
            </p>
          )}
        </div>
      </details>

      {/* 1. Weekly Solo XP Analytics + Day Navigator (collapsed since hero already shows week chart) */}
      <details className="rounded-2xl mizan-card overflow-hidden">
        <summary className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[var(--tone-emerald-strong)]" />
              <span>تفاصيل الأسبوع وتصفّح الأيام</span>
            </h2>
            {reportPreview && (
              <span className="px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[11px] font-bold tabular-nums text-[var(--tone-emerald-strong)]">
                {reportPreview.percentage}%
              </span>
            )}
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">عرض / إخفاء</span>
        </summary>
        <div className="px-4 pb-4 space-y-3 border-t border-[var(--border-subtle)]/50 pt-3">
          <div className="flex flex-wrap items-center justify-end gap-2">

          {onChangeReportDate && activeReportDate && (
            <div className="flex items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeReportDate(addDaysToDateKey(activeReportDate, -1))}
                aria-label="تقرير اليوم السابق"
                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>

              {isViewingHistory && effectiveTodayKey ? (
                <button
                  type="button"
                  data-testid="report-back-today-btn"
                  onClick={() => onChangeReportDate(effectiveTodayKey)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>اليوم</span>
                </button>
              ) : (
                <span className="px-2 py-1 font-semibold text-[var(--text-muted)]">هذا الأسبوع</span>
              )}

              <button
                type="button"
                disabled={!isViewingHistory}
                onClick={() => onChangeReportDate(addDaysToDateKey(activeReportDate, 1))}
                aria-label="تقرير اليوم التالي"
                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              {yesterdayKey && activeReportDate !== yesterdayKey && (
                <button
                  type="button"
                  data-testid="report-jump-yesterday-btn"
                  onClick={() => onChangeReportDate(yesterdayKey)}
                  className="px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] font-semibold cursor-pointer"
                >
                  أمس
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-2 pt-2">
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
                className={`min-w-0 flex flex-col items-center justify-end gap-1 rounded-xl px-0.5 py-2 transition cursor-pointer ${
                  isSelectedDay
                    ? 'bg-emerald-500/10 ring-1 ring-emerald-500/60'
                    : 'hover:bg-[var(--bg-surface-hover)]/60'
                }`}
              >
                <div className="text-[10px] sm:text-[11px] font-bold tabular-nums text-[var(--tone-emerald-strong)]">
                  {formatSecondsToHHMM(day.soloXpSeconds)}
                </div>
                <div className="relative w-full max-w-[40px] h-24 sm:h-28 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] flex items-end overflow-hidden">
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
                <div className="w-full text-center leading-tight">
                  <div className="text-[10px] sm:text-[11px] font-semibold truncate">
                    {getWeekdayNameArabic(day.dateKey)}
                  </div>
                  <div className="text-[9px] sm:text-[10px] text-[var(--text-muted)] tabular-nums">
                    {day.dateKey.slice(5)}
                  </div>
                </div>
                <div className="h-4 flex items-center justify-center">
                  {day.neglectCount > 0 ? (
                    <span
                      title={`${day.neglectCount} حالات إهمال`}
                      className="px-1 py-0.2 rounded border tone-red text-[9px] font-bold tabular-nums whitespace-nowrap"
                    >
                      ⚠ {day.neglectCount}
                    </span>
                  ) : day.isExcused ? (
                    <span className="px-1 py-0.2 rounded border tone-amber text-[9px] font-bold">
                      عذر
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
        </div>
      </details>

      {/* Historical Context Banner when viewing archived day */}
      {isViewingHistory && (
        <div
          data-testid="historical-report-banner"
          className="rounded-xl border tone-blue px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold"
        >
          <span>
            📅 أرشيف {getWeekdayNameArabic(activeReportDate)} — {activeReportDate}
          </span>
          {onChangeReportDate && effectiveTodayKey && (
            <button
              type="button"
              onClick={() => onChangeReportDate(effectiveTodayKey)}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
            >
              العودة لتقرير اليوم
            </button>
          )}
        </div>
      )}

      {/* 2. Live Nightly Report Preview + Immutable Neglect Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Nightly Report Preview */}
        <section className="rounded-2xl mizan-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <Send className="h-4 w-4 text-[var(--tone-blue-strong)]" />
              <span>
                {isViewingHistory
                  ? `تقرير ${getWeekdayNameArabic(activeReportDate)}`
                  : 'معاينة التقرير الليلي'}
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

          <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--tone-emerald-strong)]" />
            <span>بدون عبادات خاصة — مذاكرة وبلوكات وعذر وإهمال فقط.</span>
          </p>

          {reportPreview && (
            <ReportShareCard
              reportPreview={reportPreview}
              subjectBreakdown={subjectBreakdown}
              defaultTheme={settings?.theme ?? 'dark'}
              onSentToTelegram={onSentToTelegram}
            />
          )}

          <details className="group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]">
            <summary className="px-3 py-2 text-[11px] font-bold text-[var(--text-muted)] cursor-pointer select-none">
              نص التقرير الجاهز للمشاركة
            </summary>
            <pre
              data-testid="nightly-report-preview"
              className="px-3 pb-3 text-xs leading-relaxed whitespace-pre-wrap font-sans overflow-x-auto max-h-44 overflow-y-auto mizan-scroll"
            >
              {reportPreview?.previewText ?? 'لا تتوفر بيانات تقرير بعد.'}
            </pre>
          </details>

          {reportPreview && (
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {reportPreview.isLocked ? 'مقفول' : 'مفتوح حتى موعد التقرير'}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyText('report', reportPreview.previewText)}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'report' ? (
                      <Check className="h-3.5 w-3.5 text-[var(--tone-emerald-strong)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === 'report' ? 'تم النسخ' : 'نسخ النص'}</span>
                  </button>

                  <a
                    href={buildWhatsAppShareUrl(reportPreview.previewText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="whatsapp-share-picker-btn"
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1.5 transition shadow-xs"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>واتساب</span>
                  </a>
                </div>
              </div>

              {whatsappFriends.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-subtle)]/70">
                  {whatsappFriends.map((friend) => (
                    <a
                      key={friend.id}
                      href={buildWhatsAppShareUrl(reportPreview.previewText, friend.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`whatsapp-friend-send-${friend.id}`}
                      className="px-2.5 py-1 rounded-lg border tone-emerald hover:brightness-105 text-[11px] font-bold flex items-center gap-1 transition"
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
        <section className="rounded-2xl mizan-card p-4 space-y-3 self-start">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <AlertOctagon className="h-4 w-4 text-[var(--tone-red-strong)]" />
              <span>سجل الإهمال</span>
            </h2>
            <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
              <Lock className="h-3 w-3" />
              للقراءة فقط
            </span>
          </div>

          {reportPreview && reportPreview.neglectLogs.length === 0 ? (
            <p className="rounded-xl border tone-emerald px-3.5 py-3 text-xs font-semibold text-center">
              ✅ صفر حالات إهمال لهذا اليوم
            </p>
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
      <details
        data-testid="reports-archive-vault"
        className="rounded-2xl mizan-card overflow-hidden"
      >
        <summary className="px-4 py-3 flex items-center justify-between gap-2 cursor-pointer select-none">
          <span className="text-sm font-extrabold flex items-center gap-2">
            <Archive className="h-4 w-4 text-[var(--tone-purple-strong)]" />
            <span>أرشيف التقارير والاسكرين</span>
          </span>
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {reportArchive.length} يوم
          </span>
        </summary>

        <div className="px-4 pb-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-[var(--text-muted)]">
              آخر 60 يوم — اختر أي يوم لعرضه أو تحميل اسكرينه.
            </p>
            {onRefreshArchive && (
              <button
                type="button"
                disabled={archiveLoading}
                onClick={() => void onRefreshArchive()}
                className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {archiveLoading ? 'جارٍ التحديث...' : 'تحديث'}
              </button>
            )}
          </div>

          {reportArchive.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-4 text-center text-[11px] text-[var(--text-muted)]">
              {archiveLoading ? 'جارٍ تحميل الأرشيف...' : 'لا توجد أيام مسجلة في الأرشيف بعد.'}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-72 overflow-y-auto mizan-scroll">
              {reportArchive.map((item) => {
                const isSelected = item.dateKey === activeReportDate;
                const isTodayItem = item.dateKey === effectiveTodayKey;
                return (
                  <div
                    key={item.dateKey}
                    data-testid={`archive-day-${item.dateKey}`}
                    className={`rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2 transition ${
                      isSelected
                        ? 'border-emerald-500/60 bg-emerald-500/10'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onChangeReportDate?.(item.dateKey)}
                      className="flex flex-wrap items-center gap-2 text-start cursor-pointer min-w-0"
                    >
                      <span className="font-extrabold text-xs">
                        {getWeekdayNameArabic(item.dateKey)}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums" dir="ltr">
                        {item.dateKey}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-extrabold tabular-nums text-[var(--tone-emerald-strong)]" dir="ltr">
                        {formatSecondsToHHMM(item.soloXpSeconds)} / {formatMinutesToHHMM(item.targetMinutes)}
                      </span>
                      {isTodayItem && (
                        <span className="px-1.5 py-0.5 rounded-full border tone-blue text-[10px] font-bold">
                          اليوم
                        </span>
                      )}
                      {item.isExcused && (
                        <span className="px-1.5 py-0.5 rounded-full border tone-amber text-[10px] font-bold">
                          عذر
                        </span>
                      )}
                      {item.telegramDelivered ? (
                        <span className="text-[10px] font-bold text-[var(--tone-emerald-strong)]">
                          تيليجرام ✓
                        </span>
                      ) : item.reportSent ? (
                        <span className="text-[10px] font-bold text-[var(--tone-emerald-strong)]">
                          معتمد ✓
                        </span>
                      ) : null}
                    </button>

                    <div className="flex items-center gap-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeReportDate?.(item.dateKey);
                          onOpenReportScreenshotForDate?.(item.dateKey);
                        }}
                        data-testid={`archive-open-card-${item.dateKey}`}
                        className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <ImageIcon className="h-3 w-3" />
                        <span>اسكرين</span>
                      </button>

                      <a
                        href={`/api/reports/image?date=${encodeURIComponent(item.dateKey)}&download=1`}
                        download={`mizan-report-${item.dateKey}.png`}
                        data-testid={`archive-download-png-${item.dateKey}`}
                        className="px-2 py-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] font-semibold flex items-center gap-1"
                      >
                        <Download className="h-3 w-3 text-[var(--tone-blue-strong)]" />
                        <span>PNG</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </details>

      {/* 3. Telegram Pairing & Web Push (clean collapsible block) */}
      <details>
        <summary className="rounded-2xl mizan-card px-4 py-3 text-sm font-extrabold flex items-center justify-between gap-2 cursor-pointer select-none">
          <span className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--tone-blue-strong)]" />
            <span>ربط تيليجرام وتنبيهات هذا الجهاز</span>
          </span>
          <span
            className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
              userPaired && friendPaired ? 'tone-emerald' : 'tone-amber'
            }`}
          >
            {userPaired && friendPaired ? 'مربوط ✓' : `${Number(userPaired) + Number(friendPaired)}/2 مربوط`}
          </span>
        </summary>
      <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 items-start gap-4">
        {/* Telegram Pairing */}
        <section className="rounded-2xl mizan-card p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <h2 className="text-sm font-extrabold flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--tone-blue-strong)]" />
                <span>ربط تيليجرام</span>
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                الصق Telegram Chat ID مباشرة — الإرسال يشتغل تلقائياً.
              </p>
            </div>
            <span
              className={`shrink-0 px-2.5 py-1 rounded-full border text-[11px] font-bold ${
                userPaired && friendPaired ? 'tone-emerald' : 'tone-amber'
              }`}
            >
              {userPaired && friendPaired ? 'مربوط بالكامل ✓' : `${Number(userPaired) + Number(friendPaired)}/2 مربوط`}
            </span>
          </div>

          <div className="space-y-3">
            {/* User account direct Chat ID */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-sm">حسابك الشخصي</div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    التنبيهات الشخصية وتقرير اليوم على تيليجرام.
                  </p>
                </div>
                <span className={`shrink-0 text-[11px] font-bold ${userPaired ? 'text-[var(--tone-emerald-strong)]' : 'text-[var(--tone-amber-strong)]'}`}>
                  {userPaired ? 'مربوط ✓' : 'غير مربوط'}
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveChatId('user', userChatIdInput);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  value={userChatIdInput}
                  onChange={(e) => setUserChatIdInput(e.target.value)}
                  placeholder="123456789"
                  aria-label="Chat ID حسابك على تيليجرام"
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
                <button
                  type="submit"
                  disabled={chatLinkBusy !== null}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {chatLinkBusy === 'user' ? 'جارٍ الحفظ...' : 'حفظ'}
                </button>
                {userPaired && (
                  <button
                    type="button"
                    disabled={chatLinkBusy !== null}
                    onClick={() => void saveChatId('user', '')}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--tone-red-strong)] disabled:opacity-50 cursor-pointer"
                  >
                    فك
                  </button>
                )}
              </form>
            </div>

            {/* Friend account direct Chat ID */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-sm">حساب الصديق الموثوق</div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    التقرير الليلي وتنبيه البلوك الأول. لازم يفتح البوت ويضغط Start مرة واحدة.
                  </p>
                </div>
                <span className={`shrink-0 text-[11px] font-bold ${friendPaired ? 'text-[var(--tone-emerald-strong)]' : 'text-[var(--tone-amber-strong)]'}`}>
                  {friendPaired ? 'مربوط ✓' : 'غير مربوط'}
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveChatId('friend', friendChatIdInput);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  value={friendChatIdInput}
                  onChange={(e) => setFriendChatIdInput(e.target.value)}
                  placeholder="123456789"
                  aria-label="Chat ID حساب الصديق على تيليجرام"
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
                <button
                  type="submit"
                  disabled={chatLinkBusy !== null}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {chatLinkBusy === 'friend' ? 'جارٍ الحفظ...' : 'حفظ'}
                </button>
                {friendPaired && (
                  <button
                    type="button"
                    disabled={chatLinkBusy !== null}
                    onClick={() => void saveChatId('friend', '')}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--tone-red-strong)] disabled:opacity-50 cursor-pointer"
                  >
                    فك
                  </button>
                )}
              </form>
            </div>
          </div>

          {chatLinkMsg && (
            <p
              role={chatLinkMsg.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                chatLinkMsg.kind === 'error'
                  ? 'text-[var(--tone-red-text)]'
                  : 'text-[var(--tone-emerald-strong)]'
              }`}
            >
              {chatLinkMsg.text}
            </p>
          )}

          <details className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5">
            <summary className="font-bold text-sm flex items-center justify-between gap-2 cursor-pointer">
              <span>الربط عبر كود /start (بديل)</span>
              <span className="text-[11px] text-[var(--text-muted)] font-normal">اختياري</span>
            </summary>

            <div className="pt-3 space-y-2.5">
              <button
                type="button"
                disabled={pairBusy}
                onClick={() => void handleGenerateToken('both')}
                className="px-3 py-1.5 rounded-lg border tone-blue hover:opacity-90 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                توليد كودين جديدين
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pairBusy}
                  onClick={() => void handleGenerateToken('user')}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  كود حسابي
                </button>
                {settings?.pairTokenUser && (
                  <button
                    type="button"
                    onClick={() => void copyText('user-pair', `/start ${settings.pairTokenUser}`)}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[11px] font-mono flex items-center gap-1.5 cursor-pointer"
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

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pairBusy}
                  onClick={() => void handleGenerateToken('friend')}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  كود الصديق
                </button>
                {settings?.pairTokenFriend && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText('friend-pair', `/start ${settings.pairTokenFriend}`)
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[11px] font-mono flex items-center gap-1.5 cursor-pointer"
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

              <p className="text-[11px] text-[var(--text-muted)]">
                أرسل الكود للبوت من الحساب المطلوب، وسيتم الربط تلقائياً.
              </p>
              {pairErr && <p className="text-xs text-[var(--tone-red-text)]">{pairErr}</p>}
            </div>
          </details>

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
        </section>

        {/* Web Push Opt-In */}
        <section className="rounded-2xl mizan-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <Bell className="h-4 w-4 text-[var(--tone-amber-strong)]" />
              <span>تنبيهات هذا الجهاز</span>
            </h2>
            <span className="text-[11px] font-bold tabular-nums text-[var(--text-muted)]">
              {pushStatus?.subscriptionCount ?? 0} جهاز
            </span>
          </div>

          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            فعّل Web Push مرة واحدة ليصل التنبيه لهذا الجهاز. المتابعة تعمل طالما لوحة التحكم مفتوحة.
          </p>

          {!pushStatus ? (
            <div className="rounded-xl border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-muted)]">
              جارٍ التحقق من إعدادات التنبيهات...
            </div>
          ) : !pushStatus.configured ? (
            <div className="rounded-xl border tone-amber p-3 text-xs">
              {pushStatus.configurationIssue === 'mismatch'
                ? 'مفتاحا VAPID العام والخاص غير متطابقين على الخادم؛ صحّح الزوج في إعدادات Vercel ثم أعد النشر.'
                : pushStatus.configurationIssue === 'invalid'
                  ? 'صيغة مفاتيح VAPID على الخادم غير صالحة؛ أنشئ زوج مفاتيح صحيحًا ثم أعد النشر.'
                  : 'مفاتيح VAPID غير موجودة على الخادم؛ أضفها إلى إعدادات Vercel ثم أعد النشر.'}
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
      </details>

      {/* 4. Settings Editor */}
      <details className="rounded-2xl mizan-card overflow-hidden">
        <summary className="px-4 py-3 text-sm font-extrabold flex items-center gap-2 cursor-pointer select-none">
          <Settings2 className="h-4 w-4 text-[var(--tone-emerald-strong)]" />
          <span>إعدادات الموقع، الصلاة، النوم والتقرير الليلي</span>
        </summary>
        <div className="px-4 pb-4">
          <SettingsEditorForm settings={settings} onSaveSettings={onSaveSettings} />
        </div>
      </details>

      {/* 5. Subjects & Habits Management */}
      <details>
        <summary className="rounded-2xl mizan-card px-4 py-3 text-sm font-extrabold flex items-center gap-2 cursor-pointer select-none">
          <Palette className="h-4 w-4 text-[var(--tone-purple-strong)]" />
          <span>إدارة المواد والعادات</span>
        </summary>
        <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Subjects Manager */}
        <section className="rounded-2xl mizan-card p-4 space-y-3">
          <h2 className="text-sm font-extrabold flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--tone-purple-strong)]" />
            <span>المواد الدراسية</span>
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
        <section className="rounded-2xl mizan-card p-4 space-y-3">
          <h2 className="text-sm font-extrabold">تفعيل / أرشفة العادات</h2>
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
