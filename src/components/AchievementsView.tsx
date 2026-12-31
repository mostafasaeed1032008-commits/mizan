'use client';

import { useMemo } from 'react';
import { computeStreakSummary } from '@/lib/streak';
import { MEME_STICKER_CATALOG, getStickerDef } from '@/lib/stickers';
import {
  getWeekdayNameArabic,
  type MilestonesStatePayload,
  type ReportArchiveItem,
} from '@/lib/ui-types';
import { formatVesselHoursMinutes } from './ScoreRing';
import { StickerArtwork } from './StickerArtwork';

const ARCH_MEDAL_PATH =
  'M60 6 C75 31 108 46 108 79 L108 126 L12 126 L12 79 C12 46 45 31 60 6 Z';
const STAR_PATH =
  'M60 51 L68.3 69.9 L88.8 72.6 L73.9 87 L77.8 107.4 L60 97.4 L42.2 107.4 L46.1 87 L31.2 72.6 L51.7 69.9 Z';

interface Medal {
  id: string;
  title: string;
  subtitle: string;
  earned: boolean;
}

export interface AchievementsViewProps {
  reportArchive: ReportArchiveItem[];
  milestonesState: MilestonesStatePayload | null;
  liveXpSeconds: number;
  todayDateKey: string;
  streakDays?: number;
  bestStreakDays?: number;
  resolvedProblemsCount?: number;
  onOpenAlbum: () => void;
}

/**
 * «إنجازاتك» — أوسمة على شكل أقواس + معاينة ألبوم الستيكرز،
 * وكلها محسوبة من بيانات الأرشيف والمراحل الحقيقية فقط.
 */
export function AchievementsView({
  reportArchive,
  milestonesState,
  liveXpSeconds,
  todayDateKey,
  streakDays,
  bestStreakDays,
  resolvedProblemsCount = 0,
  onOpenAlbum,
}: AchievementsViewProps) {

  const summary = useMemo(() => {
    const days = [...reportArchive].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    const studied = days.filter((d) => d.soloXpSeconds > 0);
    const totalSeconds = days.reduce((sum, d) => sum + Math.max(0, d.soloXpSeconds), 0);

    const computedStreak = computeStreakSummary(reportArchive, liveXpSeconds, todayDateKey);
    const currentStreak = typeof streakDays === 'number' ? streakDays : computedStreak.currentStreak;
    const bestStreak = typeof bestStreakDays === 'number' ? bestStreakDays : computedStreak.bestStreak;

    const bestDay = days.reduce<ReportArchiveItem | null>(
      (best, day) => (!best || day.soloXpSeconds > best.soloXpSeconds ? day : best),
      null
    );
    const bestSeconds = bestDay?.soloXpSeconds ?? 0;
    const bestLabel = formatVesselHoursMinutes(bestSeconds);

    const cleanDay = [...days]
      .reverse()
      .find((d) => d.soloXpSeconds > 0 && d.neglectCount === 0) ?? null;

    return {
      totalDays: days.length,
      studiedDays: studied.length,
      totalSeconds,
      currentStreak,
      bestStreak,
      bestDay,
      bestSeconds,
      bestLabel,
      cleanDay,
    };
  }, [reportArchive, liveXpSeconds, todayDateKey, streakDays, bestStreakDays]);

  const unlockedCount = milestonesState?.uniqueUnlockedCount ?? 0;
  const catalogTotal = milestonesState?.catalogTotal ?? MEME_STICKER_CATALOG.length;

  const medals: Medal[] = [
    {
      id: 'streak',
      title: `${summary.currentStreak} يوم ورا بعض`,
      subtitle:
        summary.currentStreak > 0
          ? `أطول سلسلة ${summary.bestStreak} يوم`
          : 'ابدأ سلسلتك النهارده',
      earned: summary.currentStreak > 0,
    },
    {
      id: 'eight-hours',
      title: 'يوم 8 ساعات',
      subtitle:
        summary.bestSeconds >= 8 * 3600 && summary.bestDay
          ? `${getWeekdayNameArabic(summary.bestDay.dateKey)} ${summary.bestLabel}`
          : `أعلى يوم ${summary.bestLabel}`,
      earned: summary.bestSeconds >= 8 * 3600,
    },
    {
      id: 'stickers',
      title: `${unlockedCount} ستيكر`,
      subtitle: `من ${catalogTotal}`,
      earned: unlockedCount > 0,
    },
    {
      id: 'thirty-days',
      title: '30 يوم ورا بعض',
      subtitle: `${Math.min(summary.bestStreak, 30)} من 30`,
      earned: summary.bestStreak >= 30,
    },
    {
      id: 'twelve-hours',
      title: 'يوم 12 ساعة',
      subtitle:
        summary.bestSeconds >= 12 * 3600 && summary.bestDay
          ? `${getWeekdayNameArabic(summary.bestDay.dateKey)} ${summary.bestLabel}`
          : `أعلى يوم ${summary.bestLabel}`,
      earned: summary.bestSeconds >= 12 * 3600,
    },
    {
      id: 'clean-day',
      title: 'يوم من غير تنبيه',
      subtitle: summary.cleanDay
        ? `${getWeekdayNameArabic(summary.cleanDay.dateKey)} من غير إهمال`
        : 'لسه',
      earned: Boolean(summary.cleanDay),
    },
  ];

  const earnedDefs = useMemo(() => {
    const seen = new Set<string>();
    const defs = [];
    for (const item of milestonesState?.earnedStickers ?? []) {
      if (seen.has(item.stickerKey)) continue;
      seen.add(item.stickerKey);
      defs.push(getStickerDef(item.stickerKey));
    }
    return defs;
  }, [milestonesState]);

  const previewLocked = earnedDefs.length === 0;
  const previewDefs = previewLocked
    ? MEME_STICKER_CATALOG.slice(0, 6)
    : earnedDefs.slice(0, 9);

  return (
    <section className="mz-ach" aria-label="الإنجازات والستيكرز">
      <div className="mz-ach-head">
        <div>
          <h1 className="mz-ach-title">إنجازاتك</h1>
          <p className="mz-ach-sub">
            {summary.studiedDays} يوم مذاكرة من {summary.totalDays} يوم في الأرشيف ·{' '}
            {formatVesselHoursMinutes(summary.totalSeconds)} ساعة
          </p>
        </div>
      </div>

      <ul className="mz-medals" aria-label="الأوسمة">
        {medals.map((medal) => (
          <li key={medal.id} className="mz-medal-item">
            <div
              className={`mz-medal ${medal.earned ? '' : 'mz-medal--off'}`}
              role="img"
              aria-label={medal.earned ? `وسام مفتوح: ${medal.title}` : `وسام مقفول: ${medal.title}`}
            >
              <svg viewBox="0 0 120 132" aria-hidden="true">
                <path className="mz-medal-shape" d={ARCH_MEDAL_PATH} />
                <path className="mz-medal-star mz-medal-star-fill" d={STAR_PATH} />
              </svg>
            </div>
            <div className="mz-medal-title">{medal.title}</div>
            <div className="mz-medal-sub">{medal.subtitle}</div>
          </li>
        ))}
      </ul>

      <div className="mz-ach-section-head">
        <h2 className="mz-ach-section-title">المشاكل المتخطّاة</h2>
        <span className="mu-chip mz-num">{resolvedProblemsCount} في الأرشيف</span>
      </div>

      <div className="mz-ach-section-head">
        <h2 className="mz-ach-section-title">ألبوم الستيكرز</h2>
        <button type="button" className="mz-link-btn" onClick={onOpenAlbum}>
          كل الستيكرز ({unlockedCount}/{catalogTotal})
        </button>
      </div>

      {previewLocked && (
        <p className="mz-ach-empty-note">
          لسه معندكش ستيكرز — كمّل مراحل الحل في العدّاد وهتلاقيهم هنا.
        </p>
      )}

      <div className="mz-sticker-grid">
        {previewDefs.map((def) => {
          const unlocked =
            !previewLocked &&
            (milestonesState?.earnedStickers ?? []).some((s) => s.stickerKey === def.key);
          return (
            <button
              key={def.key}
              type="button"
              className={`mz-sticker-tile ${unlocked ? 'is-unlocked' : ''}`}
              onClick={onOpenAlbum}
              aria-label={`افتح ألبوم الستيكرز: ${def.title}`}
            >
              <StickerArtwork sticker={def} size="md" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
