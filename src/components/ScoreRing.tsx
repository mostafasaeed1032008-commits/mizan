'use client';

import { OVERDRIVE_AFTER_SECONDS, toScoreSeconds } from '@/lib/counter';
import { formatSecondsToHHMMSS } from '@/lib/ui-types';

const R = 88;
const C = 2 * Math.PI * R;

/** One arc per hour: gold = gifted, violet = studied, pink = double-speed bonus. */
export function ScoreRing({
  realSeconds,
  running,
  testId,
  className = '',
}: {
  realSeconds: number;
  running: boolean;
  testId?: string;
  className?: string;
}) {
  const score = toScoreSeconds(realSeconds);
  const slots = Math.max(14, Math.ceil(score / 3600));
  const arc = C / slots;
  const gap = 4;
  const overdrive = realSeconds >= OVERDRIVE_AFTER_SECONDS;

  return (
    <div className={`relative mx-auto aspect-square w-full max-w-[300px] ${className}`}>
      <svg viewBox="0 0 200 200" className="h-full w-full -rotate-90" aria-hidden="true">
        {Array.from({ length: slots }, (_, i) => {
          const fill = Math.min(1, Math.max(0, score / 3600 - i));
          const color = i < 4 ? 'var(--score-gift)' : i < 14 ? 'var(--score-real)' : 'var(--score-bonus)';
          return (
            <g key={i} fill="none" strokeWidth="13">
              <circle
                cx="100"
                cy="100"
                r={R}
                stroke="var(--score-track)"
                strokeDasharray={`${arc - gap} ${C}`}
                strokeDashoffset={-i * arc}
              />
              {fill > 0 && (
                <circle
                  cx="100"
                  cy="100"
                  r={R}
                  stroke={color}
                  strokeDasharray={`${(arc - gap) * fill} ${C}`}
                  strokeDashoffset={-i * arc}
                />
              )}
            </g>
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[11px] font-bold text-[var(--text-muted)]">
          {overdrive ? '🔥 الساعة بساعتين' : 'عدّادك النهارده'}
        </span>
        <span
          data-testid={testId}
          dir="ltr"
          className={`text-[2.6rem] font-black leading-tight tabular-nums ${running ? 'score-live' : ''}`}
        >
          {formatSecondsToHHMMSS(score)}
        </span>
        <span className="mt-1 text-[11px] text-[var(--text-muted)]">
          مذاكرة فعلية{' '}
          <b dir="ltr" className="inline-block tabular-nums text-[var(--text-primary)]">
            {formatSecondsToHHMMSS(realSeconds)}
          </b>
        </span>
      </div>
    </div>
  );
}
