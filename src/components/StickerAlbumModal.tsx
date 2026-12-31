'use client';

import { useEffect, useMemo, useState } from 'react';
import { Award, Lock, Sparkles, Trophy, X } from 'lucide-react';
import {
  MEME_STICKER_CATALOG,
  RARITY_ARABIC_LABELS,
  getStickerDef,
  type StickerRarity,
} from '@/lib/stickers';
import type { EarnedStickerItem, MilestonesStatePayload, SubjectItem } from '@/lib/ui-types';
import { StickerArtwork } from './StickerArtwork';

export interface StickerRewardToastProps {
  reward: EarnedStickerItem;
  onDismiss: () => void;
  onOpenAlbum: () => void;
}

export function StickerRewardToast({
  reward,
  onDismiss,
  onOpenAlbum,
}: StickerRewardToastProps) {
  const def = getStickerDef(reward.stickerKey);
  const stageLabel =
    reward.stage === 4
      ? 'المرحلة الرابعة (بونص 100%+)'
      : `المرحلة ${reward.stage} من 3`;

  return (
    <div
      role="status"
      data-testid="sticker-reward-toast"
      className="fixed bottom-20 md:bottom-6 end-4 z-50 w-[310px] sm:w-[340px] rounded-3xl mizan-card border-2 border-emerald-400/60 p-4 shadow-2xl space-y-3 animate-[fadeIn_0.2s_ease-out]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="text-xs font-extrabold text-[var(--tone-emerald-strong)] flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            <span>عاش! مكافأة {stageLabel}</span>
          </div>
          <div className="text-[11px] font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: reward.subjectColor }}
            />
            <span>{reward.subjectName}</span>
            <span>•</span>
            <span>{RARITY_ARABIC_LABELS[reward.rarity]}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق إشعار الستيكر"
          className="p-1 rounded-lg hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex justify-center py-1">
        <StickerArtwork sticker={def} size="md" />
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            onDismiss();
            onOpenAlbum();
          }}
          className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Trophy className="h-3.5 w-3.5" />
          <span>عرض في ألبوم الستيكرز</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="px-3 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-xs font-semibold cursor-pointer"
        >
          كمل حل
        </button>
      </div>
    </div>
  );
}

export interface StickerAlbumModalProps {
  open: boolean;
  milestonesState: MilestonesStatePayload | null;
  subjects: SubjectItem[];
  defaultSubjectId?: string;
  onClose: () => void;
}

interface GroupedStickerEntry {
  stickerKey: string;
  count: number;
  latestDate: string;
  rarity: StickerRarity;
  bestStage: number;
}

export function StickerAlbumModal({
  open,
  milestonesState,
  subjects,
  defaultSubjectId = '',
  onClose,
}: StickerAlbumModalProps) {
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string>(defaultSubjectId);
  const [rarityFilter, setRarityFilter] = useState<'all' | StickerRarity>('all');
  const [showLockedCatalog, setShowLockedCatalog] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const earned = useMemo(
    () => milestonesState?.earnedStickers ?? [],
    [milestonesState?.earnedStickers]
  );

  // Build subject buckets dynamically (only subjects that have earned stickers or are active)
  const subjectBuckets = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; color: string; count: number }>();
    for (const s of subjects) {
      if (!s.isArchived) {
        counts.set(s.id, { id: s.id, name: s.name, color: s.color, count: 0 });
      }
    }
    for (const item of earned) {
      const id = item.subjectId ?? '__general__';
      const existing = counts.get(id);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(id, {
          id,
          name: item.subjectName,
          color: item.subjectColor,
          count: 1,
        });
      }
    }
    return [...counts.values()].filter((b) => b.count > 0 || subjects.some((s) => s.id === b.id));
  }, [subjects, earned]);

  const filteredByRarityAndSubject = useMemo(() => {
    return earned.filter((item) => {
      const subjKey = item.subjectId ?? '__general__';
      if (selectedSubjectFilter && subjKey !== selectedSubjectFilter) {
        return false;
      }
      if (rarityFilter !== 'all' && item.rarity !== rarityFilter) {
        return false;
      }
      return true;
    });
  }, [earned, selectedSubjectFilter, rarityFilter]);

  // Organize stickers into clean subject sections ("مرتبة ومنظمة حسب كل مادة")
  const groupedSections = useMemo(() => {
    const bySubject = new Map<
      string,
      {
        subjectKey: string;
        subjectName: string;
        subjectColor: string;
        totalEarned: number;
        entries: GroupedStickerEntry[];
      }
    >();

    for (const item of filteredByRarityAndSubject) {
      const subjKey = item.subjectId ?? '__general__';
      let section = bySubject.get(subjKey);
      if (!section) {
        section = {
          subjectKey: subjKey,
          subjectName: item.subjectName,
          subjectColor: item.subjectColor,
          totalEarned: 0,
          entries: [],
        };
        bySubject.set(subjKey, section);
      }
      section.totalEarned += 1;

      const existingEntry = section.entries.find((e) => e.stickerKey === item.stickerKey);
      if (existingEntry) {
        existingEntry.count += 1;
        existingEntry.bestStage = Math.max(existingEntry.bestStage, item.stage);
      } else {
        section.entries.push({
          stickerKey: item.stickerKey,
          count: 1,
          latestDate: item.date,
          rarity: item.rarity,
          bestStage: item.stage,
        });
      }
    }

    return [...bySubject.values()];
  }, [filteredByRarityAndSubject]);

  const unlockedKeysSet = useMemo(
    () => new Set(earned.map((s) => s.stickerKey)),
    [earned]
  );
  const lockedDefs = useMemo(
    () => MEME_STICKER_CATALOG.filter((s) => !unlockedKeysSet.has(s.key)),
    [unlockedKeysSet]
  );

  if (!open) return null;

  const catalogTotal = milestonesState?.catalogTotal ?? MEME_STICKER_CATALOG.length;
  const uniqueCount = milestonesState?.uniqueUnlockedCount ?? unlockedKeysSet.size;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ألبوم ستيكرز المراحل والمكافآت"
      data-testid="sticker-album-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl rounded-3xl mizan-card p-5 sm:p-6 space-y-4 my-auto max-h-[90vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-extrabold flex items-center gap-2">
              <Trophy className="h-5 w-5 text-amber-400" />
              <span>ألبوم ستيكرز الحل والتريندات</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              مفتوح لديك {uniqueCount} من أصل {catalogTotal} ستيكر مميز • إجمالي المكتسب ({earned.length})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق ألبوم الستيكرز"
            className="p-1.5 rounded-xl hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Filter Bar: By Subject + By Rarity */}
        <div className="space-y-2 shrink-0 pb-2 border-b border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setSelectedSubjectFilter('')}
              className={`px-3 py-1 rounded-full border font-bold cursor-pointer transition ${
                selectedSubjectFilter === ''
                  ? 'bg-emerald-600 border-emerald-500 text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              كل المواد ({earned.length})
            </button>
            {subjectBuckets.map((bucket) => (
              <button
                key={bucket.id}
                type="button"
                onClick={() => setSelectedSubjectFilter(bucket.id)}
                className={`px-2.5 py-1 rounded-full border font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  selectedSubjectFilter === bucket.id
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: bucket.color }}
                />
                <span>{bucket.name}</span>
                <span className="opacity-75 tabular-nums">({bucket.count})</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'كل المستويات' },
                  { id: 'common', label: 'تريند خفيف' },
                  { id: 'trending', label: '🔥 تريند' },
                  { id: 'legendary', label: '👑 أسطوري 100%' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRarityFilter(tab.id)}
                  className={`px-2.5 py-0.5 rounded-lg font-bold cursor-pointer ${
                    rarityFilter === tab.id
                      ? 'tone-amber border'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {lockedDefs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowLockedCatalog((prev) => !prev)}
                className="text-[var(--tone-blue-strong)] font-bold hover:underline cursor-pointer"
              >
                {showLockedCatalog
                  ? 'إخفاء المقفول'
                  : `عرض الستيكرز المتبقية (${lockedDefs.length})`}
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Organized Album Body */}
        <div className="overflow-y-auto mizan-scroll space-y-5 pe-1">
          {groupedSections.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/60 p-8 text-center space-y-2">
              <Award className="h-9 w-9 mx-auto text-[var(--tone-amber-strong)] opacity-80" />
              <div className="text-sm font-bold">مفيش ستيكرز في التصنيف ده لسه</div>
              <p className="text-xs text-[var(--text-muted)]">
                ابدأ حل في أي مادة واضغط على المرحلة 1 ← 2 ← 3 ← بونص 100% وهتلاقي الستيكرز بتترص هنا تلقائياً!
              </p>
            </div>
          ) : (
            groupedSections.map((section) => (
              <section key={section.subjectKey} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full shrink-0"
                      style={{ backgroundColor: section.subjectColor }}
                    />
                    <span>{section.subjectName}</span>
                    <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                      ({section.totalEarned} مكافأة)
                    </span>
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-4 py-2 px-1">
                  {section.entries.map((entry) => {
                    const def = getStickerDef(entry.stickerKey);
                    return (
                      <div key={entry.stickerKey} className="relative">
                        <StickerArtwork sticker={def} size="md" />
                        {entry.count > 1 && (
                          <span className="absolute -bottom-2 -start-2 rounded-full border-2 border-white bg-emerald-600 px-2 py-0.5 text-[11px] font-black text-white shadow-md tabular-nums">
                            ×{entry.count}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}

          {showLockedCatalog && lockedDefs.length > 0 && (
            <section className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
              <h3 className="text-xs font-bold text-[var(--text-muted)] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                <span>ستيكرز قادمة في انتظار فتحها ({lockedDefs.length})</span>
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {lockedDefs.map((def) => (
                  <div
                    key={def.key}
                    className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-elevated)]/40 p-3 text-center space-y-1 opacity-65"
                  >
                    <Lock className="h-4 w-4 mx-auto text-[var(--text-muted)]" />
                    <div className="text-xs font-bold truncate">{def.title}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {RARITY_ARABIC_LABELS[def.rarity]}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
