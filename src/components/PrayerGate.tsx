'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { isAndroidShell } from '@/lib/android-bridge';
import type { PendingPrayer } from '@/lib/prayer-gate';

const SNOOZE_MS = 5 * 60_000;
const subscribe = () => () => {};

function isGateOff(): boolean {
  try {
    return window.localStorage.getItem('mizan:prayer-gate') === 'off';
  } catch {
    return false;
  }
}

/** Full-screen stop at prayer time: pauses the counter until the prayer is ticked. */
export function PrayerGate({
  prayer,
  nowMs,
  running,
  onPauseStopwatch,
  onPrayed,
}: {
  prayer: PendingPrayer<{ id: string }>;
  nowMs: number;
  running: boolean;
  onPauseStopwatch: () => Promise<void>;
  onPrayed: () => Promise<void>;
}) {
  // Inside the APK the native prayer screen owns the lock; two full-screen gates would fight.
  const off = useSyncExternalStore(
    subscribe,
    () => isAndroidShell() || isGateOff(),
    () => true
  );
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  const pausedOnce = useRef(false);
  const duskId = `mz-dusk-${useId().replace(/:/g, '')}`;
  const visible = !off && nowMs >= snoozedUntil;

  useEffect(() => {
    if (visible && running && !pausedOnce.current) {
      pausedOnce.current = true;
      void onPauseStopwatch();
    }
  }, [visible, running, onPauseStopwatch]);

  if (!visible) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="prayer-gate-title"
      data-testid="prayer-gate"
      className="focus-stage mz-night mz-prayer-gate"
    >
      <svg
        className="mz-prayer-arch"
        viewBox="0 0 300 340"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={duskId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#27345f" />
            <stop offset="42%" stopColor="#4b4a7c" />
            <stop offset="76%" stopColor="#a87b82" />
            <stop offset="100%" stopColor="#e6a878" />
          </linearGradient>
        </defs>
        <path
          d="M150 8 C186 52 262 90 268 168 L268 332 L32 332 L32 168 C38 90 114 52 150 8 Z"
          fill={`url(#${duskId})`}
        />
      </svg>

      <h2 id="prayer-gate-title" className="mz-prayer-title">
        وقت صلاة {prayer.label}
      </h2>
      <p className="mz-prayer-sub">العداد واقف. صلّي، وبعدها كمّل يومك.</p>

      <button type="button" onClick={() => void onPrayed()} className="mz-prayer-btn">
        صلّيت الحمد لله
      </button>
      <button
        type="button"
        onClick={() => setSnoozedUntil(Date.now() + SNOOZE_MS)}
        className="mz-prayer-snooze"
      >
        فكرني بعد 5 دقايق
      </button>
    </div>
  );
}
