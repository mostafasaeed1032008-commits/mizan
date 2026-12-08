'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
      className="focus-stage fixed inset-0 z-[70] flex flex-col items-center justify-center gap-5 p-6 text-center text-slate-50"
    >
      <span className="text-6xl" aria-hidden="true">🕌</span>
      <h2 id="prayer-gate-title" className="text-3xl font-black">
        وقت صلاة {prayer.label}
      </h2>
      <p className="max-w-xs text-sm text-slate-300">
        العدّاد واقف. قوم صلّي، ولما تخلص أكّد وكمّل يومك.
      </p>
      <button
        type="button"
        onClick={() => void onPrayed()}
        className="nav-active w-full max-w-xs rounded-full py-4 text-lg font-black cursor-pointer"
      >
        صلّيت الحمد لله
      </button>
      <button
        type="button"
        onClick={() => setSnoozedUntil(Date.now() + SNOOZE_MS)}
        className="text-xs text-slate-400 underline cursor-pointer"
      >
        ظرف طارئ: افتح 5 دقايق
      </button>
    </div>
  );
}
