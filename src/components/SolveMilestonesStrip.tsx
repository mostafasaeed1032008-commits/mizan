'use client';

import React from 'react';
import { Award, Check, Gift, Lock, RotateCcw } from 'lucide-react';
import type { MilestonesStatePayload, SolveMilestoneRun } from '@/lib/ui-types';

export interface SolveMilestonesStripProps {
  subjectId: string | null;
  subjectName: string;
  subjectColor?: string;
  milestonesState: MilestonesStatePayload | null;
  busy?: boolean;
  isLocked?: boolean;
  compact?: boolean;
  onCompleteStage: (stage: 1 | 2 | 3 | 4) => Promise<void> | void;
  onStartNewRound: () => Promise<void> | void;
  onOpenAlbum: () => void;
}

export function findActiveMilestoneRun(
  state: MilestonesStatePayload | null,
  subjectId: string | null
): SolveMilestoneRun | null {
  if (!state) return null;
  const target = subjectId || null;
  return (
    state.activeRuns.find((run) => run.isActive && (run.subjectId ?? null) === target) ?? null
  );
}

export function SolveMilestonesStrip({
  subjectId,
  subjectName,
  subjectColor = '#10b981',
  milestonesState,
  busy = false,
  isLocked = false,
  compact = false,
  onCompleteStage,
  onStartNewRound,
  onOpenAlbum,
}: SolveMilestonesStripProps) {
  const run = findActiveMilestoneRun(milestonesState, subjectId);
  const s1 = Boolean(run?.stage1Done);
  const s2 = Boolean(run?.stage2Done);
  const s3 = Boolean(run?.stage3Done);
  const bonus = Boolean(run?.bonusDone);

  const coreCompleted = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s3 ? 1 : 0);
  const corePct = Math.round((coreCompleted / 3) * 100);
  const earnedCount = milestonesState?.earnedStickers.length ?? 0;

  const canDo1 = !isLocked && !busy && !s1;
  const canDo2 = !isLocked && !busy && s1 && !s2;
  const canDo3 = !isLocked && !busy && s1 && s2 && !s3;
  const canDo4 = !isLocked && !busy && s1 && s2 && s3 && !bonus;

  const containerClass = compact
    ? 'w-full rounded-2xl border border-slate-800/90 bg-slate-900/75 px-3.5 py-2.5 space-y-2 backdrop-blur-sm'
    : 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/65 p-3 space-y-2';

  const pillBase =
    'relative flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition select-none';

  const getStageClasses = (done: boolean, clickable: boolean, isBonus = false) => {
    if (compact) {
      if (done) {
        return isBonus
          ? 'border-amber-500/45 bg-amber-500/20 text-amber-200'
          : 'border-emerald-500/45 bg-emerald-500/20 text-emerald-200';
      }
      if (clickable) {
        return isBonus
          ? 'border-amber-400/70 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 cursor-pointer shadow-sm'
          : 'border-slate-700 bg-slate-800/90 text-slate-100 hover:border-emerald-500/50 hover:bg-emerald-500/10 cursor-pointer';
      }
      return 'border-slate-800 bg-slate-900/60 text-slate-500 cursor-not-allowed opacity-70';
    }

    if (done) {
      return isBonus
        ? 'tone-amber font-extrabold'
        : 'tone-emerald font-extrabold';
    }
    if (clickable) {
      return isBonus
        ? 'border-[var(--tone-amber-border)] bg-[var(--tone-amber-bg)] text-[var(--tone-amber-strong)] hover:brightness-105 cursor-pointer shadow-xs'
        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--tone-emerald-border)] hover:bg-[var(--bg-surface-hover)] cursor-pointer';
    }
    return 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 text-[var(--text-faint)] cursor-not-allowed opacity-70';
  };

  return (
    <div data-testid="solve-milestones-strip" className={containerClass}>
      {/* Top slim header row */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{ backgroundColor: subjectColor }}
            aria-hidden="true"
          />
          <span
            className={
              compact
                ? 'font-bold text-slate-200 shrink-0'
                : 'font-bold text-[var(--text-primary)] shrink-0'
            }
          >
            مراحل الحل
          </span>
          <span
            className={
              compact
                ? 'truncate text-slate-400 font-medium'
                : 'truncate text-[var(--text-muted)] font-medium'
            }
            title={subjectName}
          >
            • {subjectName}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums shrink-0 ${
              bonus
                ? compact
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'tone-amber'
                : s3
                  ? compact
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'tone-emerald'
                  : compact
                    ? 'bg-slate-800 text-slate-300'
                    : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
            }`}
          >
            {bonus ? '100%+' : `${corePct}%`}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {s1 && (
            <button
              type="button"
              disabled={busy || isLocked}
              onClick={() => void onStartNewRound()}
              data-testid="milestone-reset-btn"
              title="بدء جولة حل جديدة لهذه المادة"
              className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold flex items-center gap-1 transition cursor-pointer disabled:opacity-45 ${
                compact
                  ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>جولة</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAlbum}
            data-testid="open-sticker-album-btn"
            title="فتح ألبوم الستيكرز"
            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
              compact
                ? 'border-amber-500/35 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                : 'border-[var(--tone-amber-border)] bg-[var(--tone-amber-bg)] text-[var(--tone-amber-strong)] hover:brightness-105'
            }`}
          >
            <Award className="h-3 w-3 shrink-0" />
            <span className="tabular-nums">{earnedCount}</span>
          </button>
        </div>
      </div>

      {/* 4 slim milestone pills: 1 -> 2 -> 3 -> Bonus 100% */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          data-testid="milestone-btn-1"
          disabled={!canDo1}
          onClick={() => void onCompleteStage(1)}
          title={s1 ? 'تم إنهاء المرحلة 1' : 'اضغط عند إنهاء المرحلة الأولى للحصول على ستيكر'}
          className={`${pillBase} ${getStageClasses(s1, canDo1)}`}
        >
          {s1 ? <Check className="h-3 w-3 shrink-0" /> : null}
          <span>1</span>
        </button>

        <button
          type="button"
          data-testid="milestone-btn-2"
          disabled={!canDo2}
          onClick={() => void onCompleteStage(2)}
          title={
            s2
              ? 'تم إنهاء المرحلة 2'
              : s1
                ? 'اضغط عند إنهاء المرحلة الثانية للحصول على ستيكر'
                : 'أنهِ المرحلة 1 أولاً'
          }
          className={`${pillBase} ${getStageClasses(s2, canDo2)}`}
        >
          {s2 ? (
            <Check className="h-3 w-3 shrink-0" />
          ) : !s1 ? (
            <Lock className="h-2.5 w-2.5 shrink-0 opacity-70" />
          ) : null}
          <span>2</span>
        </button>

        <button
          type="button"
          data-testid="milestone-btn-3"
          disabled={!canDo3}
          onClick={() => void onCompleteStage(3)}
          title={
            s3
              ? 'تم إنهاء المرحلة 3 (100%)'
              : s2
                ? 'اضغط عند إنهاء المرحلة الثالثة للحصول على ستيكر وفتح البونص'
                : 'أنهِ المرحلة 2 أولاً'
          }
          className={`${pillBase} ${getStageClasses(s3, canDo3)}`}
        >
          {s3 ? (
            <Check className="h-3 w-3 shrink-0" />
          ) : !s2 ? (
            <Lock className="h-2.5 w-2.5 shrink-0 opacity-70" />
          ) : null}
          <span>3</span>
        </button>

        <button
          type="button"
          data-testid="milestone-btn-4"
          disabled={!canDo4}
          onClick={() => void onCompleteStage(4)}
          title={
            bonus
              ? 'تم فتح مكافأة البونص!'
              : s3
                ? 'المفاجأة مفتوحة! اضغط للحصول على ستيكر نادر'
                : 'يفتح عند إتمام 100% من المراحل الثلاث'
          }
          className={`${pillBase} ${getStageClasses(bonus, canDo4, true)}`}
        >
          {bonus ? (
            <Check className="h-3 w-3 shrink-0" />
          ) : s3 ? (
            <Gift className="h-3 w-3 shrink-0 animate-pulse" />
          ) : (
            <Lock className="h-2.5 w-2.5 shrink-0 opacity-70" />
          )}
          <span>بونص</span>
        </button>
      </div>
    </div>
  );
}
