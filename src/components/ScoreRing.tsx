'use client';

import { useId } from 'react';
import { OVERDRIVE_AFTER_SECONDS, toScoreSeconds } from '@/lib/counter';

/**
 * «الميزان» — قوس/قبة المسجد الهندسية المحسّنة.
 *
 * منحنى قبة أوسع وأكثر توازناً في الأعلى مع زوايا سفلية ناعمة وإطار مزدوج
 * رقيق، بحيث يستقر كل سطر من النص في مكانه المريح بدون لمس الحواف.
 */
const ARCH_PATH =
  'M150 12 C196 42 266 78 268 156 L268 332 Q268 358 242 358 L58 358 Q32 358 32 332 L32 156 C34 78 104 42 150 12 Z';

const INNER_ARCH_PATH =
  'M150 21 C191 49 257 83 259 156 L259 330 Q259 349 240 349 L60 349 Q41 349 41 330 L41 156 C43 83 109 49 150 21 Z';

const WAVE_PERIOD = 300;
const WAVE_AMPLITUDE = 7;
const GREEN_WAVE_BASE = 224;
const GOLD_WAVE_BASE = 294;

function buildWavePath(base: number, amp: number): string {
  let x = -WAVE_PERIOD;
  const parts: string[] = [`M ${x} ${base + amp}`];
  const segments = 8;
  for (let i = 0; i < segments; i += 1) {
    const y0 = i % 2 === 0 ? base + amp : base - amp;
    const y1 = i % 2 === 0 ? base - amp : base + amp;
    const nextX = x + WAVE_PERIOD / 2;
    parts.push(
      `C ${x + 50} ${y0} ${nextX - 50} ${y1} ${nextX} ${y1}`
    );
    x = nextX;
  }
  return `${parts.join(' ')} L ${x} 440 L ${-WAVE_PERIOD} 440 Z`;
}

const GREEN_WAVE = buildWavePath(GREEN_WAVE_BASE, WAVE_AMPLITUDE);
const GOLD_WAVE = buildWavePath(GOLD_WAVE_BASE, WAVE_AMPLITUDE - 1);

const pad = (n: number) => String(n).padStart(2, '0');

function splitSeconds(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return {
    hh: pad(hours),
    mm: pad(minutes),
    ss: pad(seconds),
    hmDisplay: `${hours}:${pad(minutes)}`,
  };
}

/** 3:32 — ساعات ودقايق بدون أصفار بادئة، زي أرقام دليل ميزان. */
export function formatVesselHoursMinutes(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  return `${hours}:${pad(minutes)}`;
}

export function ScoreRing({
  realSeconds,
  running,
  testId,
  className = '',
  targetMinutes,
  display = 'hm',
}: {
  realSeconds: number;
  running: boolean;
  testId?: string;
  className?: string;
  /** هدف المذاكرة الفعلية اليومي بالدقايق — لو موجود بنحسب «فاضل كام». */
  targetMinutes?: number;
  /** hms = 04:00:00 (شاشة العدّاد)، hm = 4:00 (القوس الكبير). */
  display?: 'hms' | 'hm';
}) {
  const uid = useId().replace(/[:]/g, '');
  const clipId = `mz-clip-${uid}`;
  const topId = `mz-top-${uid}`;

  const score = toScoreSeconds(realSeconds);
  const overdrive = realSeconds >= OVERDRIVE_AFTER_SECONDS;
  const time = splitSeconds(score);
  const realLabel = formatVesselHoursMinutes(realSeconds);

  const hasTarget = typeof targetMinutes === 'number' && targetMinutes > 0;
  const remainingSeconds = hasTarget
    ? Math.max(0, Math.floor(targetMinutes * 60) - Math.floor(realSeconds))
    : 0;
  const targetReached = hasTarget && remainingSeconds <= 0;
  const remainingLabel = hasTarget
    ? targetReached
      ? 'هدف النهارده خلص ✓'
      : `فاضل ${formatVesselHoursMinutes(remainingSeconds)}`
    : null;

  const isHms = display === 'hms';

  return (
    <div
      className={`mz-vessel ${isHms ? 'mz-vessel--hms' : ''} ${
        running ? 'is-running' : ''
      } ${overdrive ? 'is-overdrive' : ''} ${className}`}
      role="img"
      aria-label={`عدّاد النهارده ${time.hh}:${time.mm} — مذاكرة فعلية ${realLabel}${
        remainingLabel ? ` — ${remainingLabel}` : ''
      }`}
    >
      <svg
        className="mz-vessel-svg"
        viewBox="0 0 300 370"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={topId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="mz-vessel-stop-top" />
            <stop offset="1" className="mz-vessel-stop-bottom" />
          </linearGradient>
          <clipPath id={clipId}>
            <path d={ARCH_PATH} />
          </clipPath>
        </defs>

        <path d={ARCH_PATH} fill={`url(#${topId})`} />

        <g clipPath={`url(#${clipId})`}>
          <g className="mz-vessel-wave">
            <path className="mz-vessel-band" d={GREEN_WAVE} />
            <path className="mz-vessel-gold" d={GOLD_WAVE} />
          </g>
        </g>

        <path d={ARCH_PATH} className="mz-vessel-edge" fill="none" />
        <path d={INNER_ARCH_PATH} className="mz-vessel-inner-edge" fill="none" />
        <path d="M150 9.5 L150 13" className="mz-vessel-inner-edge" fill="none" />
        <circle cx="150" cy="6.5" r="3.1" className="mz-vessel-finial" />
      </svg>

      <div className="mz-vessel-copy">
        <div className="mz-vessel-score">
          {isHms ? (
            <span data-testid={testId} dir="ltr" className="mz-vessel-time">
              {time.hh}:{time.mm}
              <small>:{time.ss}</small>
            </span>
          ) : (
            <span data-testid={testId} dir="ltr" className="mz-vessel-time">
              {time.hmDisplay}
            </span>
          )}
        </div>

        <div className="mz-vessel-caption">
          {overdrive ? 'الساعة بساعتين' : 'عدّاد النهارده'}
        </div>

        {remainingLabel ? (
          <div className="mz-vessel-remaining">{remainingLabel}</div>
        ) : null}

        <div className="mz-vessel-band-label">
          <span>مذاكرة فعلية</span>
          <b dir="ltr">{realLabel}</b>
        </div>

        <div className="mz-vessel-gold-label">
          مش بتبدأ من الصفر إن شاء الله
        </div>
      </div>
    </div>
  );
}
