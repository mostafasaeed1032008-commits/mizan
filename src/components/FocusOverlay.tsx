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
  const effectiveSubjectId = (activeSession ? activeSession.subjectId : selectedSubjectId) ?? '';
  const targetSeconds = Math.max(60, dailyXpTargetMin * 60);
  const progressPct = Math.min(100, Math.round((liveXpSeconds / targetSeconds) * 100));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="وضع التركيز الكامل"
      data-testid="focus-overlay"
      data-theme="dark"
      className="focus-stage mz-night mz-focus"
    >
      {/* Top bar — subject centered, quiet close control */}
      <div className="mz-focus-top">
        <h2 className="mz-focus-subject">{focusSubject?.name ?? 'مذاكرة'}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق ملء الشاشة"
          className="mz-focus-close"
        >
          <Minimize2 className="h-4 w-4" aria-hidden="true" />
          <span className="mz-focus-close-label">إغلاق ملء الشاشة</span>
        </button>
      </div>

      <div className="mz-focus-center">
        {isLocked && (
          <div className="mz-focus-notice is-danger">
            <Lock className="h-4 w-4 shrink-0" />
            <span>تم قفل اليوم بعد إرسال التقرير الليلي</span>
          </div>
        )}

        {isBlock4Protected && (
          <div className="mz-focus-notice">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>Block 4 وقت راحة وأسرة محمي — خذ راحتك</span>
          </div>
        )}

        <div className="mz-focus-vessel">
          <ScoreRing
            realSeconds={liveXpSeconds}
            running={isRunning}
            targetMinutes={dailyXpTargetMin}
            testId="focus-timer-display"
            className="mz-vessel--focus shrink-0"
          />
        </div>

        {/* Giant thin lap timer */}
        <div className="mz-focus-lap">
          <span className="mz-focus-lap-label">الجلسة الحالية</span>
          <span className="mz-focus-lap-time">{formatSecondsToHHMMSS(liveLapSeconds)}</span>
        </div>

        {/* Main action — full-width green pill */}
        <div className="mz-focus-controls">
          {!isRunning ? (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onStart}
              className="mz-focus-main-btn"
            >
              <Play className="h-5 w-5 fill-current" aria-hidden="true" />
              <span>ابدأ التركيز</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isLocked || busy}
              onClick={onPause}
              className="mz-focus-main-btn"
            >
              <Pause className="h-5 w-5" aria-hidden="true" />
              <span>وقّف مؤقتًا</span>
            </button>
          )}

          <div className="mz-focus-sub-controls">
            <button
              type="button"
              disabled={isLocked || !isRunning || busy}
              onClick={onLap}
              className="mz-focus-ghost-btn"
            >
              <Flag className="h-4 w-4" aria-hidden="true" />
              <span>لفة</span>
            </button>

            <select
              aria-label="المادة الدراسية"
              value={effectiveSubjectId}
              disabled={isLocked || busy}
              onChange={(e) => onSelectSubject(e.target.value)}
              className="mz-focus-select"
            >
              <option value="">بدون مادة محددة</option>
              {selectableSubjects.map((subj) => (
                <option key={subj.id} value={subj.id}>
                  {subj.isArchived ? `${subj.name} (مؤرشفة)` : subj.name}
                </option>
              ))}
            </select>
          </div>

          {/* Daily target progress — quiet */}
          <div className="mz-focus-progress">
            <div className="mz-focus-progress-row">
              <span>الهدف اليومي</span>
              <span dir="ltr">
                {formatSecondsToHHMM(liveXpSeconds)} / {formatMinLabel(dailyXpTargetMin)} ({progressPct}%)
              </span>
            </div>
            <div className="mz-focus-progress-track">
              <div
                className="mz-focus-progress-fill"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {activeSyncedBlock && (
              <div className="mz-focus-progress-row mz-focus-progress-sync">
                <span className="truncate">{activeSyncedBlock.block.title}</span>
                <span dir="ltr">
                  {formatSecondsToHHMMSS(activeSyncedBlock.studiedSeconds)} /{' '}
                  {formatSecondsToHHMM(activeSyncedBlock.plannedSeconds)} ({activeSyncedBlock.progressPct}%)
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Compact Solve Milestones Strip inside Focus Mode */}
        {onCompleteMilestone && onResetMilestones && onOpenStickerAlbum && (
          <div className="mz-focus-milestones">
            <SolveMilestonesStrip
              compact
              subjectId={effectiveMilestoneSubjectId}
              subjectName={focusSubject?.name ?? 'مذاكرة عامة'}
              subjectColor={focusSubject?.color ?? '#1f5c49'}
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

      <div className="mz-focus-bottom">
        <button type="button" onClick={onClose} className="mz-focus-link">
          خروج من التركيز
        </button>
        <span className="mz-focus-hint" aria-hidden="true">
          ESC
        </span>
      </div>
    </div>
  );
}
