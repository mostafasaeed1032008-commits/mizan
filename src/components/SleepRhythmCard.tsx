'use client';

import { useMemo, useState } from 'react';
import { getCairoMinutes } from '@/lib/time';
import {
  bedtimeToSleepTargetMin,
  clampSleepTargetMin,
  computeSleepRhythm,
  formatClockHHMM,
} from '@/lib/sleep-rhythm';

export interface SleepRhythmCardProps {
  fajrMin: number | null;
  wakeOffsetMin: number;
  sleepTargetMin: number;
  nowMs: number;
  onSaveSettings: (patch: Record<string, unknown>) => Promise<unknown>;
}

function formatArabicHours(minutes: number): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} س`;
}

export function SleepRhythmCard({
  fajrMin,
  wakeOffsetMin,
  sleepTargetMin,
  nowMs,
  onSaveSettings,
}: SleepRhythmCardProps) {
  const [open, setOpen] = useState(false);
  const [draftWakeOffset, setDraftWakeOffset] = useState(wakeOffsetMin);
  const [draftSleepTarget, setDraftSleepTarget] = useState(sleepTargetMin);
  const [syncedWake, setSyncedWake] = useState(wakeOffsetMin);
  const [syncedSleep, setSyncedSleep] = useState(sleepTargetMin);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  if (wakeOffsetMin !== syncedWake || sleepTargetMin !== syncedSleep) {
    setSyncedWake(wakeOffsetMin);
    setSyncedSleep(sleepTargetMin);
    setDraftWakeOffset(wakeOffsetMin);
    setDraftSleepTarget(sleepTargetMin);
  }

  const effectiveFajrMin = fajrMin ?? 310; // 05:10 safe display fallback until prayerDay loads
  const nowMin = getCairoMinutes(new Date(nowMs));

  const savedRhythm = useMemo(
    () =>
      computeSleepRhythm({
        fajrMin: effectiveFajrMin,
        wakeOffsetMin,
        sleepTargetMin,
        nowMin,
      }),
    [effectiveFajrMin, wakeOffsetMin, sleepTargetMin, nowMin],
  );

  const draftRhythm = useMemo(
    () =>
      computeSleepRhythm({
        fajrMin: effectiveFajrMin,
        wakeOffsetMin: draftWakeOffset,
        sleepTargetMin: draftSleepTarget,
        nowMin,
      }),
    [effectiveFajrMin, draftWakeOffset, draftSleepTarget, nowMin],
  );

  const sleepPct = Math.round((draftRhythm.sleepTargetMin / 1440) * 100);
  const dirty = draftWakeOffset !== wakeOffsetMin || draftSleepTarget !== sleepTargetMin;

  async function handleSave() {
    setBusy(true);
    setMsg(null);
    try {
      await onSaveSettings({
        wakeOffsetMin: draftWakeOffset,
        sleepTargetMin: clampSleepTargetMin(draftSleepTarget),
      });
      setMsg({ kind: 'ok', text: 'تم حفظ نظام الـ24 ساعة والنوم ✓' });
    } catch (err) {
      setMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ إعدادات النوم',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      className="mu-card mu-collapse-card mu-sleep-card"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      aria-label="تنظيم النوم واليوم 24 ساعة"
    >
      <summary className="mu-collapse-sum">
        <span className="mu-sleep-sum-main">
          <strong>🌙 نوم {formatClockHHMM(savedRhythm.bedtimeMin)}</strong>
          <span className="mu-meta">
            ← صحيان {formatClockHHMM(savedRhythm.wakeMin)} · {savedRhythm.sleepHours} س نوم /{' '}
            {savedRhythm.awakeHours} س صاحي
          </span>
        </span>
        {savedRhythm.isShortSleepIfNow ? (
          <span className="mu-chip mu-chip--warn mz-num">
            باقي {formatArabicHours(savedRhythm.remainingSleepIfNowMin)}
          </span>
        ) : (
          <span className="mu-meta">ضبط</span>
        )}
      </summary>

      <div className="mu-collapse-body">
        <div className="mu-sleep-bar" aria-label="توزيع اليوم 24 ساعة">
          <div
            className="mu-sleep-bar-sleep"
            style={{ width: `${sleepPct}%` }}
            title={`نوم: ${draftRhythm.sleepHours} ساعة`}
          />
          <div
            className="mu-sleep-bar-awake"
            style={{ width: `${100 - sleepPct}%` }}
            title={`يوم صاحي: ${draftRhythm.awakeHours} ساعة`}
          />
        </div>
        <div className="mu-sleep-legend">
          <span>نوم: {draftRhythm.sleepHours} س</span>
          <span>صاحي: {draftRhythm.awakeHours} س</span>
          <span>المجموع: 24 س</span>
        </div>

        <div className="mu-sleep-grid">
          <label className="mu-meta mu-sleep-field">
            ميعاد النوم (محسوب/مباشر)
            <input
              type="time"
              className="mu-input mz-num"
              value={formatClockHHMM(draftRhythm.bedtimeMin)}
              onChange={(e) => {
                const next = bedtimeToSleepTargetMin(draftRhythm.wakeMin, e.target.value);
                if (next !== null) setDraftSleepTarget(next);
              }}
            />
          </label>

          <label className="mu-meta mu-sleep-field">
            عدد ساعات النوم ({draftRhythm.sleepHours} س)
            <input
              type="range"
              min={300}
              max={600}
              step={30}
              value={Math.min(600, Math.max(300, draftSleepTarget))}
              onChange={(e) => setDraftSleepTarget(Number(e.target.value))}
            />
          </label>

          <label className="mu-meta mu-sleep-field">
            الصحيان قبل الفجر ({draftWakeOffset} د → {formatClockHHMM(draftRhythm.wakeMin)})
            <input
              type="range"
              min={0}
              max={120}
              step={5}
              value={Math.min(120, Math.max(0, draftWakeOffset))}
              onChange={(e) => setDraftWakeOffset(Number(e.target.value))}
            />
          </label>
        </div>

        <p className="mu-meta" style={{ margin: 0 }}>
          تذكير وضع الموبايل بره الأوضة: <strong>{formatClockHHMM(draftRhythm.curfewMin)}</strong>{' '}
          (قبل النوم بـ30 دقيقة) · خاص بيك 100%.
        </p>

        {draftRhythm.isShortSleepIfNow && (
          <div className="mu-status is-warn">
            لو نمت دلوقتي، هيفضلك {formatArabicHours(draftRhythm.remainingSleepIfNowMin)} فقط قبل
            صحيانك ({formatClockHHMM(draftRhythm.wakeMin)}) — قلل السهر عشان بكرة ميتكسرش.
          </div>
        )}

        {msg && (
          <div role={msg.kind === 'err' ? 'alert' : 'status'} className={`mu-status is-${msg.kind}`}>
            {msg.text}
          </div>
        )}

        <div className="mu-actions">
          <button
            type="button"
            className="mu-btn mu-btn--primary mu-btn--sm"
            disabled={busy || !dirty}
            onClick={() => void handleSave()}
          >
            {busy ? 'جارٍ الحفظ...' : 'حفظ نظام النوم'}
          </button>
        </div>
      </div>
    </details>
  );
}
