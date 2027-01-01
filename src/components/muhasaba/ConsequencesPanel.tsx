'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PendingKaffara, PendingRuleChange } from '@/db/schema';
import type { TodayUrgeStats, UrgeRewardStatus } from '@/lib/muhasaba/consequences';
import {
  pickUrgeMission,
  URGE_TRIGGER_OPTIONS,
  type UrgeTriggerKey,
} from '@/lib/muhasaba/urge-missions';
import { getCairoMinutes } from '@/lib/time';

export interface ConsequenceSnapshot {
  leisureBalanceMin: number;
  strictLockUntil: string | null;
  pendingKaffaraJson: PendingKaffara | null;
  futureSelfPledge: string;
  deadManEnabled: boolean;
  deadManThresholdDays: number;
  passThresholdPct: number;
  minStandardsCovered: number;
  excuseDeadManMonthlyCap: number;
  minDayCapPerWeek: number;
  maxRewardedResistsPerDay?: number;
  nightCurfewOffsetMin: number;
  pendingRuleChangesJson: PendingRuleChange[];
}

interface PairedDeviceItem {
  id: string;
  label: string;
  platform: string;
  appVersion: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export interface ConsequencesPanelProps {
  initialState: ConsequenceSnapshot | null;
  initialUrgeStats: TodayUrgeStats | null;
  triggerSignal?: number;
  onStateChange?: (next: ConsequenceSnapshot) => void;
}

type RescueMode = 'idle' | 'mission' | 'confirm_resist' | 'confirm_slip';

function formatElapsed(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function ConsequencesPanel({
  initialState,
  initialUrgeStats,
  triggerSignal = 0,
  onStateChange,
}: ConsequencesPanelProps) {
  const [state, setState] = useState<ConsequenceSnapshot | null>(initialState);
  const [urgeStats, setUrgeStats] = useState<TodayUrgeStats | null>(initialUrgeStats);
  const [syncedInitial, setSyncedInitial] = useState(initialState);
  const [syncedStats, setSyncedStats] = useState(initialUrgeStats);

  if (initialState !== syncedInitial) {
    setSyncedInitial(initialState);
    if (initialState) setState(initialState);
  }
  if (initialUrgeStats !== syncedStats) {
    setSyncedStats(initialUrgeStats);
    if (initialUrgeStats) setUrgeStats(initialUrgeStats);
  }

  const [devices, setDevices] = useState<PairedDeviceItem[]>([]);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [pairingCode, setPairingCode] = useState<{ code: string; expiresAt: string } | null>(null);

  const [panelOpen, setPanelOpen] = useState(false);
  const [rescueMode, setRescueMode] = useState<RescueMode>('idle');
  const [selectedTrigger, setSelectedTrigger] = useState<UrgeTriggerKey>('bedtime');
  const [seenMissionIds, setSeenMissionIds] = useState<string[]>([]);
  const [rescueStartedAtMs, setRescueStartedAtMs] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [handledSignal, setHandledSignal] = useState(0);

  const [pledgeDraft, setPledgeDraft] = useState(initialState?.futureSelfPledge ?? '');
  const [passPctDraft, setPassPctDraft] = useState(initialState?.passThresholdPct ?? 60);
  const [minDayCapDraft, setMinDayCapDraft] = useState(initialState?.minDayCapPerWeek ?? 2);
  const [excuseCapDraft, setExcuseCapDraft] = useState(initialState?.excuseDeadManMonthlyCap ?? 3);
  const [draftsSeeded, setDraftsSeeded] = useState(Boolean(initialState));

  if (state && !draftsSeeded) {
    setDraftsSeeded(true);
    setPledgeDraft(state.futureSelfPledge);
    setPassPctDraft(state.passThresholdPct);
    setMinDayCapDraft(state.minDayCapPerWeek);
    setExcuseCapDraft(state.excuseDeadManMonthlyCap);
  }

  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Triggered by the header `⚠️ بدأت أسرح` button — opens directly into smart rescue mission.
  useEffect(() => {
    if (triggerSignal <= 0 || triggerSignal === handledSignal) return;
    const t = window.setTimeout(() => {
      const now = Date.now();
      setNowMs(now);
      setHandledSignal(triggerSignal);
      setPanelOpen(true);
      setRescueMode('mission');
      setRescueStartedAtMs(now);
      setElapsedSec(0);
      setStatus(null);
    }, 0);
    return () => window.clearTimeout(t);
  }, [triggerSignal, handledSignal]);

  // Local 1s elapsed timer ONLY while actively in rescue mission (zero server calls).
  useEffect(() => {
    if (rescueMode !== 'mission' && rescueMode !== 'confirm_resist') return;
    if (!rescueStartedAtMs) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setElapsedSec(Math.floor((now - rescueStartedAtMs) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [rescueMode, rescueStartedAtMs]);

  const cairoHour = useMemo(() => Math.floor(getCairoMinutes(new Date(nowMs)) / 60), [nowMs]);

  const currentMission = useMemo(
    () =>
      pickUrgeMission({
        triggerTag: selectedTrigger,
        cairoHour,
        excludeIds: seenMissionIds,
      }),
    [selectedTrigger, cairoHour, seenMissionIds],
  );

  const applyServerState = useCallback(
    (next: ConsequenceSnapshot | undefined) => {
      if (!next) return;
      setState(next);
      onStateChange?.(next);
    },
    [onStateChange],
  );

  // Lazy-load paired devices ONLY when the user expands the pairing <details>.
  async function ensureDevicesLoaded() {
    if (devicesLoaded) return;
    try {
      const res = await fetch('/api/v1/mobile/devices');
      if (res.ok) {
        const d = (await res.json().catch(() => ({}))) as { devices?: PairedDeviceItem[] };
        setDevices(d.devices ?? []);
      }
      setDevicesLoaded(true);
    } catch {
      // Quiet fail
    }
  }

  async function submitUrgeOutcome(outcome: 'resisted' | 'slipped') {
    setBusy(true);
    setStatus(null);
    const recoverMin =
      rescueStartedAtMs !== null
        ? Math.max(0, Math.round((Date.now() - rescueStartedAtMs) / 60000))
        : 0;
    try {
      const res = await fetch('/api/muhasaba/consequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record_urge',
          kind: selectedTrigger === 'screen_habit' ? 'browser_urge' : 'rumination',
          outcome,
          triggerTag: selectedTrigger,
          minutesToRecover: recoverMin,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        state?: ConsequenceSnapshot;
        rewardStatus?: UrgeRewardStatus;
        cooldownRemainingMin?: number;
        resistsToday?: number;
        rewardedToday?: number;
        error?: string;
      };
      if (!res.ok || !data.state) {
        throw new Error(data.error || 'تعذر حفظ التسجيل');
      }

      applyServerState(data.state);
      setUrgeStats((prev) => ({
        resistsToday: data.resistsToday ?? prev?.resistsToday ?? (outcome === 'resisted' ? 1 : 0),
        rewardedToday: data.rewardedToday ?? prev?.rewardedToday ?? 0,
        slipsToday: (prev?.slipsToday ?? 0) + (outcome === 'slipped' ? 1 : 0),
        maxRewardedPerDay:
          data.state?.maxRewardedResistsPerDay ?? prev?.maxRewardedPerDay ?? 2,
        cooldownRemainingMin:
          data.rewardStatus === 'rewarded'
            ? 60
            : (data.cooldownRemainingMin ?? prev?.cooldownRemainingMin ?? 0),
      }));

      setRescueMode('idle');
      setRescueStartedAtMs(null);
      setSeenMissionIds([]);

      if (outcome === 'slipped') {
        setStatus({
          kind: 'warn',
          text: 'سُجّلت الانتكاسة بصدق — تصفير الترفيه وتفعيل قفل 24 ساعة ثابت مع الكفّارة. لا تجلد نفسك وابدأ الخطوة الأولى الآن.',
        });
      } else if (data.rewardStatus === 'rewarded') {
        setStatus({
          kind: 'ok',
          text: `عاش يا بطل! +15 دقيقة ترفيه (رصيدك: ${data.state.leisureBalanceMin} د · مكافآت اليوم: ${data.rewardedToday ?? 1}/${data.state.maxRewardedResistsPerDay ?? 2})`,
        });
      } else if (data.rewardStatus === 'cooldown') {
        setStatus({
          kind: 'ok',
          text: `انتصارك اتسجّل ✓ (فترة تهدئة بين المكافآت — متبقي ${data.cooldownRemainingMin ?? 60} د للمكافأة الجاية)`,
        });
      } else if (data.rewardStatus === 'daily_cap') {
        setStatus({
          kind: 'ok',
          text: `انتصارك اتسجّل في سجلك الخاص ✓ (وصلت لسقف مكافآت اليوم ${data.state.maxRewardedResistsPerDay ?? 2}/${data.state.maxRewardedResistsPerDay ?? 2})`,
        });
      } else {
        setStatus({
          kind: 'ok',
          text: 'انتصارك اتسجّل في سجلك الخاص ✓ (بدون دقائق ترفيه أثناء فترة قفل الـ24 ساعة)',
        });
      }
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر الحفظ' });
    } finally {
      setBusy(false);
    }
  }

  async function postSimpleAction(payload: Record<string, unknown>, okText: string) {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch('/api/muhasaba/consequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { state?: ConsequenceSnapshot };
      if (!res.ok) throw new Error('تعذر تنفيذ الإجراء');
      applyServerState(data.state);
      setStatus({ kind: 'ok', text: okText });
    } catch {
      setStatus({ kind: 'err', text: 'تعذر حفظ التحديث' });
    } finally {
      setBusy(false);
    }
  }

  async function saveRules() {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch('/api/muhasaba/consequences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          futureSelfPledge: pledgeDraft,
          passThresholdPct: Number(passPctDraft),
          minDayCapPerWeek: Number(minDayCapDraft),
          excuseDeadManMonthlyCap: Number(excuseCapDraft),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        state?: ConsequenceSnapshot;
        pendingChange?: PendingRuleChange | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث القواعد');
      applyServerState(data.state);
      setStatus(
        data.pendingChange
          ? {
              kind: 'warn',
              text: 'تم وضع التخفيف تحت مهلة تبريد 72 ساعة (Anti-Disarm) مع إشعار محايد لصاحبك إن كان مربوطًا.',
            }
          : { kind: 'ok', text: 'تم حفظ القواعد فورًا ✓' },
      );
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ القواعد' });
    } finally {
      setBusy(false);
    }
  }

  async function generatePairingCode() {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/mobile/pair/code', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { code?: string; expiresAt?: string };
      if (!res.ok || !data.code || !data.expiresAt) throw new Error('fail');
      setPairingCode({ code: data.code, expiresAt: data.expiresAt });
    } catch {
      setStatus({ kind: 'err', text: 'تعذر توليد كود الإقران' });
    } finally {
      setBusy(false);
    }
  }

  async function revokeDevice(id: string) {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch(`/api/v1/mobile/devices/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'تعذر إلغاء ربط الجهاز');
      }
      setDevices((prev) =>
        prev.map((d) => (d.id === id ? { ...d, revokedAt: new Date().toISOString() } : d)),
      );
      setStatus({ kind: 'ok', text: 'تم إلغاء ربط الجهاز بنجاح ✓' });
    } catch (err) {
      setStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر إلغاء ربط الجهاز',
      });
    } finally {
      setBusy(false);
    }
  }

  const lockActive =
    Boolean(state?.strictLockUntil) &&
    new Date(state!.strictLockUntil!).getTime() > nowMs;

  const shouldExpand =
    panelOpen ||
    rescueMode !== 'idle' ||
    lockActive ||
    Boolean(state?.pendingKaffaraJson);

  return (
    <details
      className="mu-card mu-collapse-card"
      open={shouldExpand}
      onToggle={(e) => setPanelOpen(e.currentTarget.open)}
      aria-label="درع الاسترسال والقواعد وربط الأجهزة"
    >
      <summary className="mu-collapse-sum">
        <span className="mu-card-title">الدرع، القواعد، وربط الأجهزة</span>
        <span className="mu-chip mz-num">
          {lockActive ? '🔒 قفل 24س' : `ترفيه: ${state?.leisureBalanceMin ?? 0} د`}
        </span>
      </summary>

      <div className="mu-collapse-body">
        {status && (
          <div role={status.kind === 'err' ? 'alert' : 'status'} className={`mu-status is-${status.kind}`}>
            {status.text}
          </div>
        )}

        {/* Smart Urge Rescue State Machine */}
        {rescueMode === 'idle' && (
          <div className="mu-rescue-idle">
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--danger mu-btn--sm"
                onClick={() => {
                  setRescueMode('mission');
                  setRescueStartedAtMs(Date.now());
                  setElapsedSec(0);
                  setStatus(null);
                }}
              >
                ⚠️ بدأت أسرح — هات مهمة
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                onClick={() => {
                  setRescueMode('confirm_slip');
                  setStatus(null);
                }}
              >
                حصلت انتكاسة فعلًا؟
              </button>
            </div>
            {urgeStats && (
              <span className="mu-meta mz-num">
                اليوم: {urgeStats.resistsToday} انتصار · مكافآت: {urgeStats.rewardedToday}/
                {urgeStats.maxRewardedPerDay}
                {urgeStats.cooldownRemainingMin > 0
                  ? ` · تهدئة ${urgeStats.cooldownRemainingMin} د`
                  : ''}
              </span>
            )}
          </div>
        )}

        {rescueMode === 'mission' && (
          <div className="mu-mission-box" role="region" aria-label="مهمة فورية لقطع الاسترسال">
            <div className="mu-card-head">
              <strong>{state?.futureSelfPledge || 'قوم فورًا — متجادلش الفكرة!'}</strong>
              <span className="mu-chip mz-num">{formatElapsed(elapsedSec)}</span>
            </div>

            <div className="mu-tap-row" role="group" aria-label="إيه اللي شدّك؟">
              {URGE_TRIGGER_OPTIONS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`mu-tap-btn mu-tap-btn--sm ${selectedTrigger === t.key ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedTrigger(t.key);
                    setSeenMissionIds([]);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="mu-mission-card">
              <div className="mu-card-head">
                <strong>مهمتك الآن ({currentMission.estimatedMin} د): {currentMission.title}</strong>
                <button
                  type="button"
                  className="mu-link-btn"
                  onClick={() => setSeenMissionIds((prev) => [...prev, currentMission.id])}
                >
                  🔄 مهمة تانية
                </button>
              </div>
              <ol className="mu-mission-steps">
                {currentMission.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--primary mu-btn--sm"
                onClick={() => setRescueMode('confirm_resist')}
              >
                ✅ نفّذتها وعدّت
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                onClick={() => setRescueMode('confirm_slip')}
              >
                😔 للأسف وقعت
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                onClick={() => {
                  setRescueMode('idle');
                  setRescueStartedAtMs(null);
                  setSeenMissionIds([]);
                }}
              >
                إلغاء (كنت بختبر)
              </button>
            </div>
          </div>
        )}

        {rescueMode === 'confirm_resist' && (
          <div className="mu-confirm-box is-good">
            <strong>تأكيد صادق: نفّذت المهمة فعلًا واللحظة عدّت؟</strong>
            <p className="mu-meta" style={{ margin: 0 }}>
              المكافأة تلقائية (+15 د ترفيه) بحد أقصى {state?.maxRewardedResistsPerDay ?? 2} مرات
              يوميًا وبفاصل 60 دقيقة — ومفيش مكافأة أثناء قفل الـ24 ساعة.
            </p>
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--primary mu-btn--sm"
                disabled={busy}
                onClick={() => void submitUrgeOutcome('resisted')}
              >
                {busy ? 'جارٍ التسجيل...' : 'أيوة، نفّذتها وعدّت ✓'}
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                disabled={busy}
                onClick={() => setRescueMode('mission')}
              >
                رجوع للمهمة
              </button>
            </div>
          </div>
        )}

        {rescueMode === 'confirm_slip' && (
          <div className="mu-confirm-box is-danger">
            <strong>هل أنت متأكد إنها انتكاسة حقيقية حصلت فعلًا؟</strong>
            <p className="mu-meta" style={{ margin: 0 }}>
              لو دي كانت ضغطة اختبار أو مجرّد وسوسة، اضغط إلغاء ومفيش أي عقوبة. التأكيد هيصفّر
              رصيد الترفيه ويفعّل قفل 24 ساعة ثابت + الكفّارة العملية (لن يصل شيء لصاحبك).
            </p>
            <div className="mu-tap-row" role="group" aria-label="السبب الأكبر">
              {URGE_TRIGGER_OPTIONS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`mu-tap-btn mu-tap-btn--sm ${selectedTrigger === t.key ? 'is-selected' : ''}`}
                  onClick={() => setSelectedTrigger(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--danger mu-btn--sm"
                disabled={busy}
                onClick={() => void submitUrgeOutcome('slipped')}
              >
                {busy ? 'جارٍ التسجيل...' : 'أيوة، وقعت فعلًا — فعّل قفل 24س'}
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                disabled={busy}
                onClick={() => setRescueMode('idle')}
              >
                لأ، كانت اختبار / وسوسة — إلغاء
              </button>
            </div>
          </div>
        )}

        {lockActive && (
          <div className="mu-callout is-miss">
            <strong>🔒 قفل صارم 24 ساعة فعّال حتى:</strong>{' '}
            {new Date(state!.strictLockUntil!).toLocaleString('ar-EG')}
            <div className="mu-meta" style={{ marginTop: 4 }}>
              قفل ذاتي على الويب حتى ربط دروع الموبايل واللابتوب — وإتمام الكفّارة لا يفك القفل
              بدري.
            </div>
          </div>
        )}

        {state?.pendingKaffaraJson && (
          <div className="mu-callout">
            <strong>الكفّارة العملية (لا تفك قفل الـ24 ساعة بدري):</strong>
            <ul className="mu-step-list" style={{ marginTop: 6 }}>
              {state.pendingKaffaraJson.tasks.map((task) => (
                <li key={task.id} className="mu-step-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={task.done}
                      disabled={task.done || busy}
                      onChange={() =>
                        void postSimpleAction(
                          { action: 'complete_kaffara', taskId: task.id },
                          'تم تحديث الكفّارة العملية ✓',
                        )
                      }
                    />
                    <span className={task.done ? 'is-done' : ''}>{task.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Anti-Disarm rules editor */}
        <details>
          <summary className="mu-details-sum">إعدادات قواعد اللعب (تبريد 72 ساعة)</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
            <input
              type="text"
              className="mu-input"
              aria-label="سطر التذكير الذاتي"
              value={pledgeDraft}
              onChange={(e) => setPledgeDraft(e.target.value)}
              placeholder="سطر حاد لنفسك وقت الاسترسال..."
            />
            <div className="mu-inline-form">
              <label className="mu-meta">
                نسبة النجاح (%)
                <input
                  type="number"
                  className="mu-input"
                  min={1}
                  max={100}
                  value={passPctDraft}
                  onChange={(e) => setPassPctDraft(Number(e.target.value))}
                />
              </label>
              <label className="mu-meta">
                حد أيام الحد الأدنى/أسبوع
                <input
                  type="number"
                  className="mu-input"
                  min={0}
                  max={7}
                  value={minDayCapDraft}
                  onChange={(e) => setMinDayCapDraft(Number(e.target.value))}
                />
              </label>
              <label className="mu-meta">
                حد الأعذار/شهر
                <input
                  type="number"
                  className="mu-input"
                  min={0}
                  max={15}
                  value={excuseCapDraft}
                  onChange={(e) => setExcuseCapDraft(Number(e.target.value))}
                />
              </label>
            </div>
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--primary mu-btn--sm"
                disabled={busy}
                onClick={() => void saveRules()}
              >
                حفظ القواعد
              </button>
            </div>

            {(state?.pendingRuleChangesJson ?? []).length > 0 && (
              <div className="mu-callout is-warn">
                <strong>تعديلات تخفيف معلّقة (72 ساعة تبريد):</strong>
                {state!.pendingRuleChangesJson.map((pc) => (
                  <div key={pc.id} className="mu-inline-form" style={{ marginTop: 6 }}>
                    <span className="mu-meta">
                      يسري في {new Date(pc.effectiveAt).toLocaleString('ar-EG')}
                    </span>
                    <button
                      type="button"
                      className="mu-btn mu-btn--sm"
                      onClick={() =>
                        void postSimpleAction(
                          { action: 'cancel_rule_change', changeId: pc.id },
                          'تم إلغاء طلب التخفيف المعلّق ✓',
                        )
                      }
                    >
                      إلغاء الطلب
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </details>

        {/* Lazy-loaded Mobile / Laptop Pairing Bridge */}
        <details
          onToggle={(e) => {
            if (e.currentTarget.open) void ensureDevicesLoaded();
          }}
        >
          <summary className="mu-details-sum">ربط الأجهزة (موبايل / لابتوب)</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--sm mu-btn--gold"
                disabled={busy}
                onClick={() => void generatePairingCode()}
              >
                توليد كود إقران (10 دقائق)
              </button>
            </div>

            {pairingCode && (
              <div className="mu-pair-code">
                <strong className="mz-num" style={{ fontSize: '1.25rem', letterSpacing: 3 }}>
                  {pairingCode.code}
                </strong>
                <span className="mu-meta">
                  ينتهي في {new Date(pairingCode.expiresAt).toLocaleTimeString('ar-EG')}
                </span>
              </div>
            )}

            {!devicesLoaded ? (
              <p className="mu-empty">جارٍ تحميل الأجهزة...</p>
            ) : devices.length === 0 ? (
              <p className="mu-empty">لا توجد أجهزة مقترنة بعد.</p>
            ) : (
              <ul className="mu-branch-list">
                {devices.map((d) => (
                  <li key={d.id} className="mu-branch-row">
                    <div>
                      <strong>{d.label}</strong>{' '}
                      <span className="mu-chip">{d.platform}</span>
                      {d.revokedAt && <span className="mu-meta"> (ملغى)</span>}
                    </div>
                    {!d.revokedAt && (
                      <button
                        type="button"
                        className="mu-btn mu-btn--sm mu-btn--danger"
                        onClick={() => void revokeDevice(d.id)}
                      >
                        فصل الجهاز
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      </div>
    </details>
  );
}
