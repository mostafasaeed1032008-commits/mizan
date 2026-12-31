'use client';

import { memo, type CSSProperties } from 'react';
import { getCairoSecondsOfDay } from '@/lib/time';

export interface DayThreadPrayer {
  key: string;
  label: string;
  min: number;
}

/**
 * خيط اليوم: البلوكات الخمسة مقسومة بمواقيت الصلوات، ومؤشر «الآن».
 * بيستخدم نفس توقيت القاهرة اللي بيستخدمه باقي التطبيق.
 */
export const DayThread = memo(function DayThread({
  prayers,
  nowMs,
}: {
  prayers: ReadonlyArray<DayThreadPrayer>;
  nowMs: number;
}) {
  if (prayers.length < 5) {
    return <div className="mz-thread" aria-hidden="true" />;
  }

  const start = prayers[0].min;
  const end = start + 1440;
  const pos = (minute: number) =>
    Math.min(100, Math.max(0, ((minute - start) / (end - start)) * 100));

  const nowSeconds = getCairoSecondsOfDay(new Date(nowMs));
  const rawNowMin = nowSeconds / 60;
  const nowMin = rawNowMin < start ? rawNowMin + 1440 : rawNowMin;

  const blocks = [
    { code: 1, name: 'الصباحي', s: prayers[0].min, e: prayers[1].min, tone: 'critical' },
    { code: 2, name: 'الظهر والقيلولة', s: prayers[1].min, e: prayers[2].min, tone: 'normal' },
    { code: 3, name: 'العصر والمساء', s: prayers[2].min, e: prayers[3].min, tone: 'high' },
    { code: 4, name: 'الراحة والأسرة', s: prayers[3].min, e: prayers[4].min, tone: 'rest' },
    { code: 5, name: 'النوم والاستشفاء', s: prayers[4].min, e: end, tone: 'sleep' },
  ];

  const nextPrayer =
    prayers.find((prayer) => prayer.min * 60 > nowSeconds) ?? prayers[0];

  const knotPositions = prayers.map((prayer) => {
    const minute = prayer.min < start ? prayer.min + 1440 : prayer.min;
    return {
      prayer,
      minute,
      pct: pos(minute),
    };
  });

  // Separate close prayer labels (e.g. Maghrib & Isha in winter) cleanly on both mobile and desktop.
  const lgShifts = knotPositions.map(() => 0);
  const smShifts = knotPositions.map(() => 0);
  const smStaggers = knotPositions.map(() => false);
  for (let i = 1; i < knotPositions.length; i++) {
    const gap = knotPositions[i].pct - knotPositions[i - 1].pct;
    if (gap < 9.5) {
      lgShifts[i - 1] += 10;
      lgShifts[i] -= 10;
    }
    if (gap < 13) {
      smStaggers[i] = !smStaggers[i - 1];
      smShifts[i - 1] += 6;
      smShifts[i] -= 6;
    }
  }

  return (
    <div
      className="mz-thread"
      data-testid="prayer-pills-strip"
      role="img"
      aria-label="خيط اليوم: البلوكات الخمسة ومواقيت الصلوات ومؤشر الوقت الحالي"
    >
      <div className="mz-thread-track">
        {blocks.map((block) => {
          const from = pos(block.s);
          const to = pos(Math.min(block.e, end));
          const isPast = nowMin >= block.e;
          const isCurrent = !isPast && nowMin >= block.s;
          return (
            <i
              key={block.code}
              className={`mz-seg mz-seg--${block.tone} ${
                isPast ? 'is-past' : isCurrent ? 'is-current' : ''
              }`}
              style={{
                insetInlineStart: `${from}%`,
                width: `${Math.max(0, to - from - 0.4)}%`,
              }}
              title={`البلوك ${block.code}: ${block.name}`}
            />
          );
        })}

        <span
          className="mz-thread-endcap"
          title="نهاية اليوم عند فجر الغد"
          aria-hidden="true"
        />

        {knotPositions.map(({ prayer, minute, pct }, index) => {
          const isPast = minute <= nowMin;
          const isNext = prayer.key === nextPrayer.key && !isPast;
          const style = {
            insetInlineStart: `${pct}%`,
            '--label-shift-lg': `${lgShifts[index]}px`,
            '--label-shift-sm': `${smShifts[index]}px`,
          } as CSSProperties;

          return (
            <span
              key={prayer.key}
              className={`mz-knot ${isPast ? 'is-past' : ''} ${isNext ? 'is-next' : ''} ${
                smStaggers[index] ? 'is-stagger' : ''
              }`}
              style={style}
              title={`${prayer.label} ${String(Math.floor(prayer.min / 60)).padStart(2, '0')}:${String(
                prayer.min % 60
              ).padStart(2, '0')}`}
            >
              <i />
              <b>{prayer.label}</b>
            </span>
          );
        })}

        <span
          className="mz-now-mark"
          style={{ insetInlineStart: `${pos(nowMin)}%` }}
        />
      </div>
    </div>
  );
});
