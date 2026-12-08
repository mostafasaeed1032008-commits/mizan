'use client';

import { useEffect, useRef } from 'react';
import { Flag, Lock, Minimize2, Pause, Play, ShieldAlert } from 'lucide-react';
import type { BlockSyncSummary } from '@/lib/calendar-sync';
import {
  formatMinLabel,
  formatSecondsToHHMM,
  formatSecondsToHHMMSS,
  getSelectableStopwatchSubjects,
  type MilestonesStatePayload,
  type StopwatchSessionItem,
  type SubjectItem,
} from '@/lib/ui-types';
import { ScoreRing } from './ScoreRing';
import { SolveMilestonesStrip } from './SolveMilestonesStrip';

export interface FocusOverlayProps {
  open: boolean;
  liveXpSeconds: number;
  liveLapSeconds: number;
  dailyXpTargetMin: number;
  isRunning: boolean;
  isLocked: boolean;
  isBlock4Protected: boolean;
  busy: boolean;
  subjects: SubjectItem[];
  activeSession?: StopwatchSessionItem | null;
  activeSyncedBlock?: BlockSyncSummary | null;
  selectedSubjectId: string;
  onSelectSubject: (subjectId: string) => void;
  onStart: () => void;
  onPause: () => void;
  onLap: () => void;
  onClose: () => void;
  milestonesState?: MilestonesStatePayload | null;
  milestonesBusy?: boolean;
  onCompleteMilestone?: (stage: 1 | 2 | 3 | 4) => Promise<void>;
  onResetMilestones?: () => Promise<void>;
  onOpenStickerAlbum?: () => void;
}

export function FocusOverlay({
  open,
  liveXpSeconds,
  liveLapSeconds,
  dailyXpTargetMin,
  isRunning,
  isLocked,
  isBlock4Protected,
  busy,
  subjects,
  activeSession = null,
  activeSyncedBlock = null,
  selectedSubjectId,
  onSelectSubject,
  onStart,
  onPause,
  onLap,
  onClose,
  milestonesState = null,
  milestonesBusy = false,
  onCompleteMilestone,
  onResetMilestones,
  onOpenStickerAlbum,
}: FocusOverlayProps) {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const milestoneSelectableSubjects = getSelectableStopwatchSubjects(subjects, activeSession);
  const effectiveMilestoneSubjectId = activeSession
    ? activeSession.subjectId
    : selectedSubjectId || null;
  const focusSubject = effectiveMilestoneSubjectId
    ? milestoneSelectableSubjects.find((s) => s.id === effectiveMilestoneSubjectId) ?? null
    : null;

  useEffect(() => {
    if (!open) {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onCloseRef.current();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    };
  }, []);

  if (!open) return null;

  const selectableSubjects = getSelectableStopwatchSubjects(subjects, activeSession);
  const effectiveSubjectId = activeSession ? activeSession.subjectId : selectedSubjectId || null;
  const currentSubject =
    (effectiveSubjectId ? selectableSubjects.find((s) => s.id === effectiveSubjectId) : null) ??
    null;
  const targetSeconds = Math.max(60, dailyXpTargetMin * 60);
  const progressPct = Math.min(100, Math.round((liveXpSeconds / targetSeconds) * 100));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="وضع التركيز الكامل"
      data-testid="focus-overlay"
      data-theme="dark"
      className="focus-stage fixed inset-0 z-50 overflow-y-auto text-slate-50 flex flex-col justify-between p-5 sm:p-8"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-sm font-bold px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
            وضع التركيز — Solo XP
          </span>
          {currentSubject && (
            <span
              className="text-sm font-bold px-3 py-1 rounded-full border"
              style={{
                borderColor: `${currentSubject.color}66`,
                backgroundColor: `${currentSubject.color}20`,
                color: currentSubject.color,
              }}
            >
              {currentSubject.name}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <Minimize2 className="h-4 w-4" />
          <span>إغلاق ملء الشاشة</span>
        </button>
      </div>

      {/* Center Giant Stopwatch (Windows Clock Minimal Style) */}
      <div className="flex flex-col items-center justify-center text-center space-y-6 my-auto">
        {isLocked && (
          <div className="px-4 py-2 rounded-xl border border-red-500/40 bg-red-500/15 text-red-200 text-sm font-semibold flex items-center gap-2">
            <Lock className="h-4 w-4" />
            <span>تم قفل اليوم بعد إرسال التقرير الليلي</span>
          </div>
        )}

        {isBlock4Protected && (
          <div className="px-4 py-2 rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-200 text-sm flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <span>تنبيه لطيف: Block 4 وقت راحة وأسرة محمي — خذ راحتك</span>
          </div>
        )}

        <ScoreRing
          realSeconds={liveXpSeconds}
          running={isRunning}
          testId="focus-timer-display"
          className="!max-w-[min(420px,45vh)] shrink-0"
        />

        <div className="text-base sm:text-xl text-slate-400 tabular-nums">
          الجلسة الحالية:{' '}
          <span className="text-emerald-400 font-bold">
            {formatSecondsToHHMMSS(liveLapSeconds)}
          </span>
        </div>

        {/* Target Progress */}
        <div className="w-full max-w-md space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
            <span>التقدم نحو الهدف اليومي</span>
            <span>
              {formatSecondsToHHMM(liveXpSeconds)} / {formatMinLabel(dailyXpTargetMin)} ({progressPct}%)
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {activeSyncedBlock && (
            <div className="pt-2 flex items-center justify-between text-xs text-emerald-300 tabular-nums">
              <span className="truncate">
                البلوك المتزامن: {activeSyncedBlock.block.title}
              </span>
              <span>
                {formatSecondsToHHMMSS(activeSyncedBlock.studiedSeconds)} /{' '}
                {formatSecondsToHHMM(activeSyncedBlock.plannedSeconds)} ({activeSyncedBlock.progressPct}%)
              </span>
            </div>
          )}
        </div>

        {/* Subject Selector & Giant Controls */}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <select
            aria-label="المادة الدراسية"
            value={selectedSubjectId}
            disabled={isLocked || busy}
            onChange={(e) => onSelectSubject(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-100"
          >
            <option value="">بدون مادة محددة</option>
            {selectableSubjects.map((subj) => (
              <option key={subj.id} value={subj.id}>
                {subj.isArchived ? `${subj.name} (مؤرشفة)` : subj.name}
              </option>
            ))}
          </select>

          {!isRunning ? (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onStart}
              className="px-7 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-base font-bold flex items-center gap-2 cursor-pointer"
            >
              <Play className="h-5 w-5 fill-current" />
              <span>ابدأ التركيز</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onPause}
              className="px-7 py-3.5 rounded-2xl bg-amber-600 hover:bg-amber-500 disabled:opacity-45 text-white text-base font-bold flex items-center gap-2 cursor-pointer"
            >
              <Pause className="h-5 w-5" />
              <span>إيقاف مؤقت</span>
            </button>
          )}

          <button
            type="button"
            disabled={isLocked || !isRunning || busy}
            onClick={onLap}
            className="px-5 py-3.5 rounded-2xl border border-slate-700 bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-slate-100 text-base font-bold flex items-center gap-2 cursor-pointer"
          >
            <Flag className="h-5 w-5 text-emerald-400" />
            <span>لفة (Lap)</span>
          </button>
        </div>

        {/* Compact Solve Milestones Strip inside Focus Mode */}
        {onCompleteMilestone && onResetMilestones && onOpenStickerAlbum && (
          <div className="max-w-md mx-auto pt-2">
            <SolveMilestonesStrip
              compact
              subjectId={effectiveMilestoneSubjectId}
              subjectName={focusSubject?.name ?? 'مذاكرة عامة'}
              subjectColor={focusSubject?.color ?? '#10b981'}
              milestonesState={milestonesState}
              busy={milestonesBusy}
              isLocked={isLocked}
              onCompleteStage={onCompleteMilestone}
              onStartNewRound={onResetMilestones}
              onOpenAlbum={onOpenStickerAlbum}
            />
          </div>
        )}
      </div>

      <div className="text-center text-xs text-slate-500">
        اضغط ESC أو زر الإغلاق للعودة إلى التقويم
      </div>
    </div>
  );
}
