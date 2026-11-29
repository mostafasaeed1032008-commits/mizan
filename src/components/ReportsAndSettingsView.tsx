'use client';

import { useState, type FormEvent } from 'react';
import {
  AlertOctagon,
  BarChart3,
  Bell,
  BellOff,
  Check,
  Copy,
  KeyRound,
  Lock,
  Palette,
  Plus,
  Send,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import {
  BLOCK_ARABIC_NAMES,
  formatSecondsToHHMM,
  getWeekdayNameArabic,
  type AppSettingsData,
  type DailyHabitItem,
  type NightlyReportPreviewPayload,
  type PrayerName,
  type PrayerOffsetsMap,
  type PushStatusPayload,
  type SubjectItem,
} from '@/lib/ui-types';

export interface ReportsAndSettingsViewProps {
  reportPreview: NightlyReportPreviewPayload | null;
  settings: AppSettingsData | null;
  subjects: SubjectItem[];
  allHabits: DailyHabitItem[];
  pushStatus: PushStatusPayload | null;
  loading: boolean;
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

function SettingsEditorForm({
  settings,
  onSaveSettings,
}: {
  settings: AppSettingsData | null;
  onSaveSettings: (patch: Record<string, unknown>) => Promise<AppSettingsData>;
}) {
  const [cityName, setCityName] = useState(settings?.cityName ?? 'المحمودية، البحيرة، مصر');
  const [lat, setLat] = useState(String(settings?.lat ?? 31.1839));
  const [lng, setLng] = useState(String(settings?.lng ?? 30.5242));
  const [prayerMethod, setPrayerMethod] = useState(String(settings?.prayerMethod ?? 5));
  const [globalOffsetMin, setGlobalOffsetMin] = useState(String(settings?.globalOffsetMin ?? 0));
  const [prayerOffsets, setPrayerOffsets] = useState<PrayerOffsetsMap>(
    settings?.prayerOffsetsJson ?? DEFAULT_OFFSETS
  );
  const [wakeOffsetMin, setWakeOffsetMin] = useState(String(settings?.wakeOffsetMin ?? 20));
  const [sleepTargetMin, setSleepTargetMin] = useState(String(settings?.sleepTargetMin ?? 450));
  const [morningGraceMin, setMorningGraceMin] = useState(String(settings?.morningGraceMin ?? 50));
  const [dailyXpTargetMin, setDailyXpTargetMin] = useState(String(settings?.dailyXpTargetMin ?? 360));
  const [reportMode, setReportMode] = useState<'before_sleep' | 'fixed'>(
    settings?.reportMode ?? 'before_sleep'
  );
  const [reportFixedTime, setReportFixedTime] = useState(settings?.reportFixedTime ?? '21:00');
  const [theme, setTheme] = useState<'dark' | 'light'>(settings?.theme ?? 'dark');

  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [settingsErr, setSettingsErr] = useState<string | null>(null);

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
            onChange={(e) => setCityName(e.target.value)}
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
            onChange={(e) => setLat(e.target.value)}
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
            onChange={(e) => setLng(e.target.value)}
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
            onChange={(e) => setPrayerMethod(e.target.value)}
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
            onChange={(e) => setDailyXpTargetMin(e.target.value)}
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
            onChange={(e) => setWakeOffsetMin(e.target.value)}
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
            onChange={(e) => setSleepTargetMin(e.target.value)}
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
            onChange={(e) => setMorningGraceMin(e.target.value)}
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
            onChange={(e) => setReportMode(e.target.value as 'before_sleep' | 'fixed')}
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
            onChange={(e) => setReportFixedTime(e.target.value)}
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
            onChange={(e) => setGlobalOffsetMin(e.target.value)}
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
                setPrayerOffsets((prev) => ({
                  ...prev,
                  [key]: Math.trunc(Number(e.target.value) || 0),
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
            onChange={(e) => setTheme(e.target.value as 'dark' | 'light')}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs"
          >
            <option value="dark">داكن (افتراضي)</option>
            <option value="light">فاتح</option>
          </select>
        </div>
      </div>

      {settingsErr && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {settingsErr}
        </div>
      )}
      {settingsMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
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
  settings,
  subjects,
  allHabits,
  pushStatus,
  loading,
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
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  // Subject creator state
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectColor, setNewSubjectColor] = useState('#10b981');
  const [subjectBusy, setSubjectBusy] = useState(false);
  const [subjectErr, setSubjectErr] = useState<string | null>(null);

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
      setPushMsg('تم تفعيل إشعارات المتصفح لهذا الجهاز');
    } catch (error) {
      setPushMsg(error instanceof Error ? error.message : 'تعذر تفعيل الإشعارات');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisablePushClick() {
    setPushMsg(null);
    setPushBusy(true);
    try {
      await onDisableWebPush();
      setPushMsg('تم إلغاء اشتراك إشعارات هذا الجهاز');
    } catch (error) {
      setPushMsg(error instanceof Error ? error.message : 'تعذر إلغاء الإشعارات');
    } finally {
      setPushBusy(false);
    }
  }

  if (loading && !reportPreview && !settings) {
    return (
      <section className="rounded-2xl mizan-card p-8 text-center text-sm text-[var(--text-muted)]">
        جارٍ تحميل التقارير والإعدادات...
      </section>
    );
  }

  const weeklyDays = reportPreview?.weeklyDays ?? [];
  const maxWeeklySeconds = Math.max(
    3600,
    ...weeklyDays.map((d) => Math.max(d.soloXpSeconds, d.targetMinutes * 60))
  );

  return (
    <div className="space-y-6">
      {/* 1. Weekly Solo XP Analytics */}
      <section className="rounded-2xl mizan-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-emerald-400" />
            <span>ملخص المذاكرة الفردية الأسبوعي (7 أيام)</span>
          </h2>
          {reportPreview && (
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              نسبة إنجاز اليوم: {reportPreview.percentage}%
            </span>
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

            return (
              <div
                key={day.dateKey}
                className="flex flex-col items-center justify-end h-full gap-1.5"
              >
                <div className="text-[11px] font-bold tabular-nums text-emerald-400">
                  {formatSecondsToHHMM(day.soloXpSeconds)}
                </div>
                <div className="relative w-full max-w-[44px] h-28 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] flex items-end overflow-hidden">
                  {/* Target marker line */}
                  <div
                    className="absolute inset-x-0 border-t border-dashed border-amber-400/50 pointer-events-none"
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
                  <span className="px-1.5 py-0.2 rounded bg-red-500/20 text-red-300 text-[10px] font-bold tabular-nums">
                    {day.neglectCount} إهمال
                  </span>
                )}
                {day.isExcused && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                    عذر
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Live Nightly Report Preview + Immutable Neglect Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Nightly Report Preview */}
        <section className="rounded-2xl mizan-card p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Send className="h-5 w-5 text-blue-400" />
              <span>معاينة التقرير الليلي للصديق</span>
            </h2>
            {reportPreview && (
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                  reportPreview.reportSent
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                }`}
              >
                {reportPreview.reportSent
                  ? '🔒 تم الإرسال والقفل'
                  : `مجدول الساعة ${reportPreview.resolvedReportTime}`}
              </span>
            )}
          </div>

          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>التقرير يقتصر على ساعات المذاكرة، البلوكات، العذر، وحالات الإهمال — بدون أي عبادات خاصة.</span>
          </div>

          <pre
            data-testid="nightly-report-preview"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-4 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap font-sans overflow-x-auto"
          >
            {reportPreview?.previewText ?? 'لا تتوفر بيانات تقرير بعد.'}
          </pre>

          {reportPreview && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[var(--text-muted)] tabular-nums">
                {reportPreview.isLocked ? 'حالة اليوم: مقفول' : 'حالة اليوم: مفتوح حتى موعد التقرير'}
              </span>
              <button
                type="button"
                onClick={() => void copyText('report', reportPreview.previewText)}
                className="px-3 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'report' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedKey === 'report' ? 'تم النسخ' : 'نسخ نص التقرير'}</span>
              </button>
            </div>
          )}
        </section>

        {/* Immutable Neglect Logs Table */}
        <section className="rounded-2xl mizan-card p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <AlertOctagon className="h-5 w-5 text-red-400" />
              <span>سجل حالات الإهمال (غير قابل للحذف)</span>
            </h2>
            <span className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <Lock className="h-3.5 w-3.5" />
              للقراءة فقط
            </span>
          </div>

          {reportPreview && reportPreview.neglectLogs.length === 0 ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-6 text-center text-sm text-emerald-300 font-semibold">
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
                          <span className="text-red-300 font-semibold">تنبيه فوري</span>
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

      {/* 3. Telegram Pairing & Web Push */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Telegram Pairing */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-blue-400" />
              <span>ربط بوت تيليجرام (للمتابعة والتقارير)</span>
            </h2>
            <button
              type="button"
              disabled={pairBusy}
              onClick={() => void handleGenerateToken('both')}
              className="px-3 py-1.5 rounded-xl border border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 text-xs font-bold cursor-pointer"
            >
              توليد أكواد جديدة
            </button>
          </div>

          <div className="space-y-3">
            {/* User Pair Card */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">حسابك الشخصي (للتنبيهات والأزرار)</span>
                <span
                  className={`text-xs font-bold ${
                    settings?.userTelegramChatId ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {settings?.userTelegramChatId ? 'متصل ✓' : 'غير مربوط'}
                </span>
              </div>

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
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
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
                    settings?.friendTelegramChatId ? 'text-emerald-400' : 'text-amber-300'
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
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
              {pairErr && <p className="text-xs text-red-300">{pairErr}</p>}
            </div>
          </div>
        </section>

        {/* Web Push Opt-In */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Bell className="h-5 w-5 text-amber-400" />
              <span>إشعارات المتصفح الفورية (Web Push)</span>
            </h2>
            <span className="text-xs font-bold tabular-nums text-[var(--text-muted)]">
              الأجهزة المسجلة: {pushStatus?.subscriptionCount ?? 0}
            </span>
          </div>

          <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
            تصلك إشعارات المتابعة على المتصفح أو الهاتف بالتوازي مع تيليجرام إذا تأخر بدء المذاكرة داخل البلوكات النشطة.
          </p>

          {!pushStatus?.configured ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              مفاتيح VAPID غير مفعّلة بعد في ملف البيئة (.env). أضف NEXT_PUBLIC_VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY لتفعيل الإشعارات.
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePushClick()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                <span>تفعيل إشعارات هذا الجهاز</span>
              </button>

              {(pushStatus?.subscriptionCount ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleDisablePushClick()}
                  className="px-4 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <BellOff className="h-4 w-4" />
                  <span>إلغاء الاشتراك</span>
                </button>
              )}
            </div>
          )}

          {pushMsg && <p className="text-xs font-semibold text-emerald-400">{pushMsg}</p>}
        </section>
      </div>

      {/* 4. Settings Editor */}
      <section className="rounded-2xl mizan-card p-5 space-y-4">
        <h2 className="text-base font-extrabold flex items-center gap-2">
          <Settings2 className="h-5 w-5 text-emerald-400" />
          <span>إعدادات الموقع، الصلاة، النوم والتقرير الليلي</span>
        </h2>

        <SettingsEditorForm
          key={settings ? JSON.stringify(settings) : 'default-settings'}
          settings={settings}
          onSaveSettings={onSaveSettings}
        />
      </section>

      {/* 5. Subjects & Habits Management */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Subjects Manager */}
        <section className="rounded-2xl mizan-card p-5 space-y-4">
          <h2 className="text-base font-extrabold flex items-center gap-2">
            <Palette className="h-5 w-5 text-purple-400" />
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
            {subjectErr && <p className="w-full text-xs text-red-300">{subjectErr}</p>}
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
    </div>
  );
}
