'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Circle,
  Edit3,
  Flag,
  Lock,
  Maximize2,
  Move,
  Pause,
  PictureInPicture2,
  Play,
  ShieldAlert,
  X,
} from 'lucide-react';
import { getCairoDateKey, getCairoMinutes, parseHHMM } from '@/lib/time';
import type { BlockSyncSummary, FiveBlockSyncSummary } from '@/lib/calendar-sync';
import {
  BLOCK_ARABIC_NAMES,
  formatSecondsToHHMM,
  formatSecondsToHHMMSS,
  getPrayerHabitLockState,
  getSelectableStopwatchSubjects,
  type DailyHabitsAndTasksPayload,
  type MilestonesStatePayload,
  type PrayerDayResult,
  type StopwatchSnapshot,
  type SubjectItem,
} from '@/lib/ui-types';
import { SolveMilestonesStrip } from './SolveMilestonesStrip';

interface DocumentPictureInPictureApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  window?: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureApi;
  }
}

export interface StopwatchSidebarProps {
  variant?: 'sidebar' | 'mobile-bar' | 'mobile-focus';
  snapshot: StopwatchSnapshot | null;
  subjects: SubjectItem[];
  habitsData: DailyHabitsAndTasksPayload | null;
  liveXpSeconds: number;
  liveLapSeconds: number;
  selectedSubjectId: string;
  activeSyncedBlock?: BlockSyncSummary | null;
  currentFiveBlock?: FiveBlockSyncSummary | null;
  busy: boolean;
  errorMsg: string | null;
  onSelectSubject: (subjectId: string) => void;
  onStart: () => Promise<void>;
  onPause: () => Promise<void>;
  onLap: () => Promise<void>;
  onSubmitManualAdjustment: (payload: {
    dateKey: string;
    subjectId: string | null;
    startMin: number;
    endMin: number;
    reason: string;
    notes: string | null;
  }) => Promise<void>;
  onOpenFocusOverlay: () => void;
  onQuickToggleHabit: (habitId: string, nextCompleted: boolean, countValue?: number) => Promise<void>;
  onOpenHabitsTab: () => void;
  todayPrayerDay?: PrayerDayResult | null;
  nowMs?: number;
  milestonesState?: MilestonesStatePayload | null;
  milestonesBusy?: boolean;
  onCompleteMilestone?: (stage: 1 | 2 | 3 | 4) => Promise<void>;
  onResetMilestones?: () => Promise<void>;
  onOpenStickerAlbum?: () => void;
}

export function StopwatchSidebar({
  variant = 'sidebar',
  snapshot,
  subjects,
  habitsData,
  liveXpSeconds,
  liveLapSeconds,
  selectedSubjectId,
  activeSyncedBlock = null,
  currentFiveBlock = null,
  busy,
  errorMsg,
  onSelectSubject,
  onStart,
  onPause,
  onLap,
  onSubmitManualAdjustment,
  onOpenFocusOverlay,
  onQuickToggleHabit,
  onOpenHabitsTab,
  todayPrayerDay = null,
  nowMs,
  milestonesState = null,
  milestonesBusy = false,
  onCompleteMilestone,
  onResetMilestones,
  onOpenStickerAlbum,
}: StopwatchSidebarProps) {
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualStartHHMM, setManualStartHHMM] = useState('09:00');
  const [manualEndHHMM, setManualEndHHMM] = useState('09:30');
  const [manualSubjectId, setManualSubjectId] = useState('');
  const [manualReason, setManualReason] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualBusy, setManualBusy] = useState(false);
  const [fallbackNowMs] = useState(() => Date.now());

  const [floatingFallbackOpen, setFloatingFallbackOpen] = useState(false);
  const [floatingPos, setFloatingPos] = useState({ x: 20, y: 88 });
  const dragOriginRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const isRunning = Boolean(snapshot?.activeSession);
  const isLocked = Boolean(snapshot?.isLocked);
  const isBlock4Protected = Boolean(snapshot?.isBlock4Protected);
  const activeSubjects = subjects.filter((s) => !s.isArchived);
  const selectableSubjects = getSelectableStopwatchSubjects(subjects, snapshot?.activeSession);
  const effectiveSubjectId = snapshot?.activeSession
    ? snapshot.activeSession.subjectId
    : selectedSubjectId || null;
  const currentSubject =
    (effectiveSubjectId ? selectableSubjects.find((s) => s.id === effectiveSubjectId) : null) ??
    null;

  const pipWindowRef = useRef<Window | null>(null);
  const callbacksRef = useRef({ onStart, onPause, onLap, isRunning });

  useEffect(() => {
    callbacksRef.current = { onStart, onPause, onLap, isRunning };
  }, [onStart, onPause, onLap, isRunning]);

  // Keep Document Picture-in-Picture window DOM synchronized with live timer
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed) return;

    const timerEl = pipWin.document.getElementById('mizan-pip-timer');
    const subjEl = pipWin.document.getElementById('mizan-pip-subject');
    const toggleBtn = pipWin.document.getElementById('mizan-pip-toggle') as HTMLButtonElement | null;
    const lapBtn = pipWin.document.getElementById('mizan-pip-lap') as HTMLButtonElement | null;

    if (timerEl) timerEl.textContent = formatSecondsToHHMMSS(liveXpSeconds);
    if (subjEl) subjEl.textContent = currentSubject?.name ?? 'مذاكرة فردية';
    if (toggleBtn) {
      toggleBtn.textContent = isRunning ? '⏸ إيقاف' : '▶ ابدأ';
      toggleBtn.disabled = isLocked || busy;
      toggleBtn.style.backgroundColor = isRunning ? '#d97706' : '#059669';
    }
    if (lapBtn) {
      lapBtn.disabled = isLocked || !isRunning || busy;
    }
  }, [liveXpSeconds, isRunning, isLocked, busy, currentSubject?.name]);

  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
    };
  }, []);

  async function handleToggleFloatingPip() {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      return;
    }

    const docPip = typeof window !== 'undefined' ? window.documentPictureInPicture : undefined;
    if (docPip && typeof docPip.requestWindow === 'function') {
      try {
        const pipWin = await docPip.requestWindow({ width: 340, height: 210 });
        pipWindowRef.current = pipWin;

        const doc = pipWin.document;
        doc.documentElement.lang = 'ar';
        doc.documentElement.dir = 'rtl';
        doc.body.style.cssText =
          'margin:0;padding:16px;background:#0b0f17;color:#f8fafc;font-family:Cairo,Tajawal,sans-serif;display:flex;flex-direction:column;justify-content:space-between;height:100vh;box-sizing:border-box;';

        doc.body.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-size:12px;color:#94a3b8;font-weight:700;">ميزان — Solo XP</span>
            <span id="mizan-pip-subject" style="font-size:12px;color:#34d399;font-weight:700;"></span>
          </div>
          <div id="mizan-pip-timer" style="font-size:40px;font-weight:800;font-variant-numeric:tabular-nums;text-align:center;letter-spacing:1px;"></div>
          <div style="display:flex;gap:8px;">
            <button id="mizan-pip-toggle" style="flex:1;border:none;border-radius:10px;padding:10px;color:#fff;font-weight:700;cursor:pointer;font-family:inherit;"></button>
            <button id="mizan-pip-lap" style="border:1px solid #334155;background:#162032;border-radius:10px;padding:10px 14px;color:#f8fafc;font-weight:700;cursor:pointer;font-family:inherit;">🚩 لفة</button>
          </div>
        `;

        const timerEl = doc.getElementById('mizan-pip-timer');
        const subjEl = doc.getElementById('mizan-pip-subject');
        const toggleBtn = doc.getElementById('mizan-pip-toggle') as HTMLButtonElement | null;
        const lapBtn = doc.getElementById('mizan-pip-lap') as HTMLButtonElement | null;

        if (timerEl) timerEl.textContent = formatSecondsToHHMMSS(liveXpSeconds);
        if (subjEl) subjEl.textContent = currentSubject?.name ?? 'مذاكرة فردية';
        if (toggleBtn) {
          toggleBtn.textContent = isRunning ? '⏸ إيقاف' : '▶ ابدأ';
          toggleBtn.style.backgroundColor = isRunning ? '#d97706' : '#059669';
          toggleBtn.addEventListener('click', () => {
            if (pipWindowRef.current?.closed) return;
            if (callbacksRef.current.isRunning) {
              void callbacksRef.current.onPause();
            } else {
              void callbacksRef.current.onStart();
            }
          });
        }
        if (lapBtn) {
          lapBtn.disabled = isLocked || !isRunning;
          lapBtn.addEventListener('click', () => {
            void callbacksRef.current.onLap();
          });
        }

        pipWin.addEventListener('pagehide', () => {
          pipWindowRef.current = null;
        });
        return;
      } catch {
        pipWindowRef.current = null;
      }
    }

    setFloatingFallbackOpen((prev) => !prev);
  }

  function openManualModal() {
    const manualInitialSubjectId = activeSubjects.some((s) => s.id === selectedSubjectId)
      ? selectedSubjectId
      : '';
    setManualSubjectId(manualInitialSubjectId);
    setManualReason('');
    setManualNotes('');
    setManualError(null);
    setManualModalOpen(true);
  }

  async function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setManualError(null);

    const trimmedReason = manualReason.trim();
    if (trimmedReason.length === 0) {
      setManualError('سبب التعديل اليدوي إلزامي ويظهر في التقرير الليلي');
      return;
    }

    let startMin: number;
    let endMin: number;
    try {
      startMin = parseHHMM(manualStartHHMM);
      endMin = manualEndHHMM === '24:00' ? 1440 : parseHHMM(manualEndHHMM);
    } catch {
      setManualError('يرجى إدخال وقت بداية ونهاية صحيح');
      return;
    }

    if (startMin >= endMin) {
      setManualError('يجب أن يكون وقت النهاية بعد وقت البداية');
      return;
    }

    if (!snapshot) return;
    const todayKey = getCairoDateKey(new Date(nowMs ?? Date.now()));
    if (snapshot.dateKey > todayKey) {
      setManualError('لا يمكن تسجيل ساعات مذاكرة ليوم لم يأتِ بعد');
      return;
    }
    setManualBusy(true);
    try {
      await onSubmitManualAdjustment({
        dateKey: snapshot.dateKey,
        subjectId: manualSubjectId || null,
        startMin,
        endMin,
        reason: trimmedReason,
        notes: manualNotes.trim() ? manualNotes.trim() : null,
      });
      setManualModalOpen(false);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : 'تعذر حفظ التعديل اليدوي');
    } finally {
      setManualBusy(false);
    }
  }

  // Compute compact habits stats & time locks
  const effectiveTodayKey = getCairoDateKey(new Date(nowMs ?? fallbackNowMs));
  const effectiveHabitsDateKey = habitsData?.dateKey ?? snapshot?.dateKey ?? effectiveTodayKey;
  const nowMinCairo = getCairoMinutes(new Date(nowMs ?? fallbackNowMs));
  const isFutureHabitsDay = effectiveHabitsDateKey > effectiveTodayKey;
  const allActiveHabits = habitsData?.habits ?? [];
  const prayerHabits = allActiveHabits.filter((h) => h.category === 'prayer');
  const prayersCompletedCount = prayerHabits.filter((h) => h.completed).length;
  const adhkarHabits = allActiveHabits.filter((h) => h.key.startsWith('adhkar_'));
  const adhkarCompletedCount = adhkarHabits.filter((h) => h.completed).length;
  const quranHabit = allActiveHabits.find((h) => h.key === 'quran_daily' || h.tracksCount);

  if (variant === 'mobile-bar') {
    return (
      <div
        data-testid="mobile-stopwatch-bar"
        className="md:hidden sticky top-2 z-20 mx-3 mt-2 rounded-2xl mizan-card px-3.5 py-2.5 flex items-center justify-between gap-2"
      >
        <div className="min-w-0">
          <div className="text-[11px] text-[var(--text-muted)] truncate">
            {currentSubject?.name ?? 'Solo XP'} {isLocked ? '• 🔒 مقفول' : ''}
          </div>
          <div className="text-xl font-extrabold tabular-nums text-[var(--tone-emerald-strong)]">
            {formatSecondsToHHMMSS(liveXpSeconds)}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isRunning ? (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onStart}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-45 cursor-pointer"
            >
              ▶ ابدأ
            </button>
          ) : (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onPause}
              className="px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold disabled:opacity-45 cursor-pointer"
            >
              ⏸ إيقاف
            </button>
          )}
          <button
            type="button"
            disabled={isLocked || !isRunning || busy}
            onClick={onLap}
            className="px-2.5 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-xs font-semibold disabled:opacity-45 cursor-pointer"
          >
            🚩 لفة
          </button>
          <button
            type="button"
            onClick={onOpenFocusOverlay}
            aria-label="وضع التركيز ملء الشاشة"
            className="p-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] cursor-pointer"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <aside className="space-y-4">
      {/* Main Cloud Stopwatch Card */}
      <section
        aria-label="ساعة المذاكرة السحابية"
        data-testid={variant === 'mobile-focus' ? 'mobile-stopwatch-card' : 'stopwatch-card'}
        className="rounded-2xl mizan-card p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold tracking-tight">ساعة المذاكرة</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {snapshot?.currentBlockCode
                ? BLOCK_ARABIC_NAMES[snapshot.currentBlockCode]
                : 'مزامنة سحابية فورية'}
              {currentFiveBlock && !activeSyncedBlock
                ? ` • متبقي ${formatSecondsToHHMM(currentFiveBlock.remainingWindowSeconds)}`
                : ''}
            </p>
          </div>
          {isRunning && (
            <span className="px-2 py-0.5 rounded-md border tone-emerald text-[11px] font-bold">
              نشط الآن
            </span>
          )}
        </div>

        {/* Locked Day Notice */}
        {isLocked && (
          <div
            role="status"
            data-testid="stopwatch-locked-badge"
            className="rounded-xl border tone-red px-3 py-2.5 text-xs flex items-center gap-2"
          >
            <Lock className="h-4 w-4 shrink-0 text-[var(--tone-red-strong)]" />
            <span>تم قفل اليوم بعد إرسال التقرير الليلي — التعديل معطل نهائياً.</span>
          </div>
        )}

        {/* Block 4 Gentle Protected Rest Notice */}
        {isBlock4Protected && (
          <div
            role="status"
            data-testid="block4-gentle-warning"
            className="rounded-xl border tone-amber px-3 py-2 text-xs flex items-center gap-2"
          >
            <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--tone-amber-strong)]" />
            <span>Block 4 وقت راحة وأسرة محمي — خذ راحتك ولا ترهق نفسك.</span>
          </div>
        )}

        {/* Clean Typographic Stopwatch Readout */}
        <div
          className={`rounded-2xl border py-4 px-4 text-center space-y-1.5 transition-colors ${
            isRunning
              ? 'border-[var(--tone-emerald-border)]/75 bg-[var(--tone-emerald-bg)]/30'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/45'
          }`}
        >
          <div className="text-[11px] font-bold text-[var(--text-muted)]">
            {currentSubject ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: currentSubject.color }}
                />
                <span>{currentSubject.name}</span>
              </span>
            ) : (
              'مذاكرة عامة'
            )}
          </div>
          <div
            data-testid="stopwatch-display"
            className="text-4xl sm:text-5xl font-extrabold tracking-tight tabular-nums text-[var(--text-primary)]"
          >
            {formatSecondsToHHMMSS(liveXpSeconds)}
          </div>
          <div className="text-xs text-[var(--text-muted)] tabular-nums flex items-center justify-center gap-1.5">
            <span>الجلسة الحالية:</span>
            <span className="font-bold text-[var(--tone-emerald-strong)]">
              {formatSecondsToHHMMSS(liveLapSeconds)}
            </span>
          </div>
        </div>

        {/* Synchronized Calendar Planned Block Card (shown cleanly only when a study plan block is active/matched) */}
        {activeSyncedBlock && (
          <div
            data-testid="stopwatch-block-sync-card"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/55 px-3 py-2.5 space-y-1.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold truncate text-[var(--text-primary)]">
                {activeSyncedBlock.isLiveSynced ? '● متزامن: ' : 'البلوك المخطط: '}
                {activeSyncedBlock.block.title}
              </span>
              <span className="shrink-0 font-extrabold tabular-nums text-[var(--tone-emerald-strong)]">
                {activeSyncedBlock.progressPct}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-black/15 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${activeSyncedBlock.progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
              <span>
                {formatSecondsToHHMMSS(activeSyncedBlock.studiedSeconds)} /{' '}
                {formatSecondsToHHMM(activeSyncedBlock.plannedSeconds)}
              </span>
              <span>
                {activeSyncedBlock.isCompleted
                  ? activeSyncedBlock.overtimeSeconds > 0
                    ? `تجاوز +${formatSecondsToHHMMSS(activeSyncedBlock.overtimeSeconds)}`
                    : 'مكتمل'
                  : `متبقي ${formatSecondsToHHMMSS(activeSyncedBlock.remainingSeconds)}`}
              </span>
            </div>
          </div>
        )}

        {/* Subject Selector + Quick Subject Switcher */}
        <div className="space-y-2">
          <label
            htmlFor={`stopwatch-subject-select-${variant}`}
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            المادة الحالية {isRunning ? '(تغيير المادة عبر «لفة»)' : ''}
          </label>
          <select
            id={`stopwatch-subject-select-${variant}`}
            value={selectedSubjectId}
            disabled={isLocked || busy}
            onChange={(e) => onSelectSubject(e.target.value)}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm disabled:opacity-50"
          >
            <option value="">بدون مادة محددة</option>
            {selectableSubjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.isArchived ? `${subject.name} (مؤرشفة)` : subject.name}
              </option>
            ))}
          </select>

          {activeSubjects.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {activeSubjects.slice(0, 6).map((subject) => {
                const isSelected = selectedSubjectId === subject.id;
                return (
                  <button
                    key={subject.id}
                    type="button"
                    disabled={isLocked || busy}
                    onClick={() => onSelectSubject(subject.id)}
                    className={`px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-45 ${
                      isSelected
                        ? 'border-emerald-500/70 bg-emerald-500/15 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/65 text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: subject.color }}
                    />
                    <span>{subject.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border tone-red px-3 py-2 text-xs"
          >
            {errorMsg}
          </div>
        )}

        {/* Primary Play/Pause & Lap Controls */}
        <div className="grid grid-cols-2 gap-2">
          {!isRunning ? (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onStart}
              data-testid="stopwatch-start-btn"
              className="col-span-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-sm font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>ابدأ</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onPause}
              data-testid="stopwatch-pause-btn"
              className="col-span-1 py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-45 text-white text-sm font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Pause className="h-4 w-4" />
              <span>إيقاف مؤقت</span>
            </button>
          )}

          <button
            type="button"
            disabled={isLocked || !isRunning || busy}
            onClick={onLap}
            data-testid="stopwatch-lap-btn"
            className="col-span-1 py-2.5 px-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-45 text-sm font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Flag className="h-4 w-4 text-[var(--tone-emerald-strong)]" />
            <span>لفة (Lap)</span>
          </button>
        </div>

        {/* Solve Milestones & Stickers Strip (الشكل 1) */}
        {onCompleteMilestone && onResetMilestones && onOpenStickerAlbum && (
          <SolveMilestonesStrip
            subjectId={effectiveSubjectId}
            subjectName={currentSubject?.name ?? 'مذاكرة عامة'}
            subjectColor={currentSubject?.color ?? '#10b981'}
            milestonesState={milestonesState}
            busy={milestonesBusy}
            isLocked={isLocked}
            onCompleteStage={onCompleteMilestone}
            onStartNewRound={onResetMilestones}
            onOpenAlbum={onOpenStickerAlbum}
          />
        )}

        {/* Secondary Focus / PiP / Manual Controls */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={handleToggleFloatingPip}
            className="py-2 px-1.5 rounded-xl bg-[var(--bg-surface-elevated)]/65 hover:bg-[var(--bg-surface-hover)] text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition"
          >
            <PictureInPicture2 className="h-3.5 w-3.5 shrink-0 text-[var(--tone-blue-strong)]" />
            <span>نافذة عائمة</span>
          </button>

          <button
            type="button"
            onClick={onOpenFocusOverlay}
            data-testid="focus-fullscreen-btn"
            className="py-2 px-1.5 rounded-xl bg-[var(--bg-surface-elevated)]/65 hover:bg-[var(--bg-surface-hover)] text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition"
          >
            <Maximize2 className="h-3.5 w-3.5 shrink-0 text-[var(--tone-emerald-strong)]" />
            <span>ملء الشاشة</span>
          </button>

          <button
            type="button"
            disabled={isLocked || busy}
            onClick={openManualModal}
            data-testid="manual-adjust-btn"
            className="py-2 px-1.5 rounded-xl bg-[var(--bg-surface-elevated)]/65 hover:bg-[var(--bg-surface-hover)] disabled:opacity-45 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition"
          >
            <Edit3 className="h-3.5 w-3.5 shrink-0 text-[var(--tone-amber-strong)]" />
            <span>تعديل يدوي</span>
          </button>
        </div>

        {/* Today's Sessions List */}
        <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--text-secondary)]">
            <span>جلسات اليوم ({snapshot?.sessions.length ?? 0})</span>
          </div>
          {snapshot && snapshot.sessions.length > 0 ? (
            <ul className="space-y-1.5 max-h-40 overflow-y-auto mizan-scroll">
              {[...snapshot.sessions].reverse().map((session) => (
                <li
                  key={session.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: session.subjectColor || '#10b981' }}
                    />
                    <span className="truncate font-semibold">
                      {session.subjectName ?? 'مذاكرة فردية'}
                    </span>
                    {session.source === 'manual' && (
                      <span className="px-1.5 py-0.2 rounded border tone-amber text-[10px]">
                        يدوي
                      </span>
                    )}
                  </div>
                  <span className="tabular-nums font-bold text-[var(--tone-emerald-strong)] shrink-0">
                    {session.isActive
                      ? formatSecondsToHHMMSS(liveLapSeconds)
                      : formatSecondsToHHMMSS(session.durationSeconds)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">لا توجد جلسات مسجلة اليوم بعد.</p>
          )}
        </div>
      </section>

      {/* Compact Quick Habits Widget (Desktop Sidebar) */}
      {variant === 'sidebar' && (
        <section
          aria-label="ملخص العادات اليومية السريع"
          className="rounded-2xl mizan-card p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold">العادات السريعة (خاصة)</h3>
            <button
              type="button"
              onClick={onOpenHabitsTab}
              className="text-xs font-bold text-[var(--tone-emerald-strong)] hover:underline cursor-pointer"
            >
              عرض الكل ←
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[var(--bg-surface-elevated)] p-2">
              <div className="text-[11px] text-[var(--text-muted)]">الصلوات</div>
              <div className="text-sm font-extrabold tabular-nums text-[var(--tone-emerald-strong)]">
                {prayersCompletedCount}/5
              </div>
            </div>
            <div className="rounded-xl bg-[var(--bg-surface-elevated)] p-2">
              <div className="text-[11px] text-[var(--text-muted)]">الأذكار</div>
              <div className="text-sm font-extrabold tabular-nums text-[var(--tone-blue-strong)]">
                {adhkarCompletedCount}/{Math.max(3, adhkarHabits.length)}
              </div>
            </div>
            <div className="rounded-xl bg-[var(--bg-surface-elevated)] p-2">
              <div className="text-[11px] text-[var(--text-muted)]">القرآن</div>
              <div className="text-sm font-extrabold tabular-nums text-[var(--tone-amber-strong)]">
                {quranHabit?.countValue ?? 0} ص
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            {allActiveHabits.slice(0, 6).map((habit) => {
              const prayerLock =
                habit.category === 'prayer'
                  ? getPrayerHabitLockState(
                      habit.key,
                      effectiveHabitsDateKey,
                      effectiveTodayKey,
                      todayPrayerDay?.prayers,
                      nowMinCairo
                    )
                  : null;
              const isHabitLocked =
                !habit.completed && (isFutureHabitsDay || Boolean(prayerLock?.isLocked));

              return (
                <button
                  key={habit.id}
                  type="button"
                  disabled={isHabitLocked}
                  title={
                    isHabitLocked
                      ? (prayerLock?.reason ?? 'لا يمكن تعليم مهام يوم لم يأتِ بعد')
                      : undefined
                  }
                  onClick={() =>
                    void onQuickToggleHabit(
                      habit.id,
                      !habit.completed,
                      habit.tracksCount ? Math.max(1, habit.countValue || 1) : undefined
                    )
                  }
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition ${
                    isHabitLocked
                      ? 'bg-[var(--bg-surface-elevated)]/45 text-[var(--text-faint)] opacity-60 cursor-not-allowed'
                      : 'bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] cursor-pointer'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {habit.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-[var(--tone-emerald-strong)] shrink-0" />
                    ) : isHabitLocked ? (
                      <Lock className="h-3.5 w-3.5 text-[var(--text-faint)] shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                    )}
                    <span className={habit.completed ? 'line-through text-[var(--text-muted)]' : ''}>
                      {habit.title}
                    </span>
                  </span>
                  {isHabitLocked && prayerLock?.reason ? (
                    <span className="text-[10px] tabular-nums text-[var(--text-faint)] shrink-0">
                      {prayerLock.reason.replace('يفتح عند أذان ', '')}
                    </span>
                  ) : habit.tracksCount && habit.countValue > 0 ? (
                    <span className="text-[11px] tabular-nums text-[var(--tone-amber-strong)]">
                      {habit.countValue} ص
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Draggable In-App Floating Mini Bar Fallback (when Document PiP unavailable) */}
      {floatingFallbackOpen && (
        <div
          data-testid="floating-stopwatch-fallback"
          style={{ left: `${floatingPos.x}px`, top: `${floatingPos.y}px` }}
          className="fixed z-50 w-72 rounded-2xl mizan-card border-2 border-emerald-500/60 p-3 shadow-2xl space-y-2.5 select-none"
        >
          <div
            onPointerDown={(e) => {
              dragOriginRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origX: floatingPos.x,
                origY: floatingPos.y,
              };
              const onMove = (moveEvent: PointerEvent) => {
                const origin = dragOriginRef.current;
                if (!origin) return;
                setFloatingPos({
                  x: Math.max(8, origin.origX + (moveEvent.clientX - origin.startX)),
                  y: Math.max(8, origin.origY + (moveEvent.clientY - origin.startY)),
                });
              };
              const onUp = () => {
                dragOriginRef.current = null;
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
            }}
            className="flex items-center justify-between text-xs text-[var(--text-muted)] cursor-move"
          >
            <span className="flex items-center gap-1 font-bold">
              <Move className="h-3.5 w-3.5" />
              <span>نافذة مصغّرة — {currentSubject?.name ?? 'مذاكرة'}</span>
            </span>
            <button
              type="button"
              onClick={() => setFloatingFallbackOpen(false)}
              aria-label="إغلاق النافذة العائمة"
              className="p-0.5 hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="text-2xl font-extrabold tabular-nums text-center text-[var(--tone-emerald-strong)]">
            {formatSecondsToHHMMSS(liveXpSeconds)}
          </div>

          <div className="flex items-center gap-2">
            {!isRunning ? (
              <button
                type="button"
                disabled={isLocked || busy}
                onClick={onStart}
                className="flex-1 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-45 cursor-pointer"
              >
                ▶ ابدأ
              </button>
            ) : (
              <button
                type="button"
                disabled={isLocked || busy}
                onClick={onPause}
                className="flex-1 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold disabled:opacity-45 cursor-pointer"
              >
                ⏸ إيقاف
              </button>
            )}
            <button
              type="button"
              disabled={isLocked || !isRunning || busy}
              onClick={onLap}
              className="px-3 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-xs font-bold disabled:opacity-45 cursor-pointer"
            >
              🚩 لفة
            </button>
          </div>
        </div>
      )}

      {/* Manual XP Adjustment Modal */}
      {manualModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl mizan-card p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="manual-modal-title" className="text-lg font-bold">
                تعديل يدوي لساعات المذاكرة
              </h2>
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                aria-label="إغلاق"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-[var(--text-muted)]">
              يُستخدم لإضافة مذاكرة دون اتصال بالإنترنت، ويظهر السبب بوضوح في التقرير الليلي للصديق.
            </p>

            <form onSubmit={handleManualSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label htmlFor="manual-subject" className="block text-xs font-semibold">
                  المادة
                </label>
                <select
                  id="manual-subject"
                  value={manualSubjectId}
                  onChange={(e) => setManualSubjectId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
                >
                  <option value="">بدون مادة محددة</option>
                  {activeSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="manual-start" className="block text-xs font-semibold">
                    من الساعة
                  </label>
                  <input
                    id="manual-start"
                    type="time"
                    value={manualStartHHMM}
                    onChange={(e) => setManualStartHHMM(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="manual-end" className="block text-xs font-semibold">
                    إلى الساعة
                  </label>
                  <input
                    id="manual-end"
                    type="time"
                    value={manualEndHHMM}
                    onChange={(e) => setManualEndHHMM(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="manual-reason" className="block text-xs font-semibold">
                  سبب التعديل اليدوي (إلزامي)
                </label>
                <input
                  id="manual-reason"
                  type="text"
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                  placeholder="مثال: مذاكرة ورقية أثناء انقطاع الكهرباء"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="manual-notes" className="block text-xs font-semibold">
                  ملاحظات (اختياري)
                </label>
                <input
                  id="manual-notes"
                  type="text"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm"
                />
              </div>

              {manualError && (
                <div
                  role="alert"
                  className="rounded-xl border tone-red px-3 py-2 text-xs"
                >
                  {manualError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[var(--border-strong)] text-sm cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={manualBusy || isLocked}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
                >
                  {manualBusy ? 'جارٍ الحفظ...' : 'حفظ التعديل اليدوي'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </aside>
  );
}
