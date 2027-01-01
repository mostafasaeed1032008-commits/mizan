'use client';

import { useCallback, useEffect, useState } from 'react';

interface CategoryItem {
  key: 'prayers' | 'study' | 'habits' | 'topTasks' | 'muhasaba' | 'discipline';
  weight: number;
  active: boolean;
  ratio: number;
  weightedPoints: number;
}

interface AchievementPayload {
  dateKey: string;
  score: number;
  tier: 'excellent' | 'good' | 'pass' | 'weak' | 'failing';
  tierLabel: string;
  passed: boolean;
  passThreshold: number;
  categories: Record<CategoryItem['key'], CategoryItem>;
  debt: {
    debtBalanceAfter: number;
    nextLeisureCapMin: number;
    nextDistractionBudgetMin: number;
    blocklistTier: 'standard' | 'strict' | 'hard';
  };
  streak: number;
  devices: {
    activeCount: number;
    androidCount: number;
    windowsCount: number;
    offlineCount: number;
    tamperedCount: number;
    totalBlocksToday: number;
    totalTamperToday: number;
  };
}

const CATEGORY_LABELS: Record<CategoryItem['key'], string> = {
  prayers: 'الصلوات',
  study: 'المذاكرة',
  habits: 'العادات',
  topTasks: 'أهم 3 مهام',
  muhasaba: 'المحاسبة',
  discipline: 'الدرع والانضباط',
};

const TIER_STYLES: Record<AchievementPayload['tier'], string> = {
  excellent: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200',
  good: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300',
  pass: 'border-amber-300/35 bg-amber-400/10 text-amber-200',
  weak: 'border-orange-400/35 bg-orange-500/15 text-orange-200',
  failing: 'border-rose-400/40 bg-rose-500/15 text-rose-200',
};

export function DaiShieldCard({ dateKey }: { dateKey: string }) {
  const [data, setData] = useState<AchievementPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchAchievement = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch(`/api/achievement?date=${encodeURIComponent(dateKey)}`, {
      cache: 'no-store',
      signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as AchievementPayload;
  }, [dateKey]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAchievement(controller.signal)
      .then((json) => {
        if (json) setData(json);
      })
      .catch(() => {
        // Soft fail on dashboard widget until connectivity/data is ready.
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [fetchAchievement]);

  const handleRecompute = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await fetch('/api/achievement/recompute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: dateKey }),
      });
      if (res.ok) {
        const json = await fetchAchievement();
        if (json) setData(json);
      }
    } finally {
      setRefreshing(false);
    }
  };

  if (loading && !data) {
    return (
      <section className="rounded-3xl border border-white/10 bg-[#11201b]/80 p-5 text-sm text-[#97aca4]">
        جارٍ حساب مؤشر الإنجاز (DAI) وحالة الدرع…
      </section>
    );
  }

  if (!data) {
    return null;
  }

  const hasIssue = data.devices.tamperedCount > 0 || data.devices.offlineCount > 0;
  const shieldText =
    data.devices.activeCount === 0
      ? 'لا أجهزة مقترنة بعد'
      : data.devices.tamperedCount > 0
        ? `تنبيه عبث (${data.devices.tamperedCount})`
        : data.devices.offlineCount > 0
          ? `جهاز غير متصل (${data.devices.offlineCount})`
          : `محمي ✓ (${data.devices.windowsCount} لاب • ${data.devices.androidCount} موبايل)`;

  const orderedCategories: CategoryItem[] = [
    data.categories.prayers,
    data.categories.study,
    data.categories.habits,
    data.categories.topTasks,
    data.categories.muhasaba,
    data.categories.discipline,
  ].filter(Boolean);

  return (
    <section
      aria-label="مؤشر الإنجاز والدرع"
      className="rounded-3xl border border-[#223c33] bg-[#11201b]/95 p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-14 w-14 flex-col items-center justify-center rounded-2xl border border-[#ddbb78]/40 bg-[#0c1714]">
            <bdi dir="ltr" className="text-xl font-extrabold text-[#ddbb78] leading-none">
              {data.score}
            </bdi>
            <span className="text-[10px] text-[#97aca4]">/100</span>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-[#eef3ef]">مؤشر الإنجاز اليومي</h3>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${TIER_STYLES[data.tier]}`}
              >
                {data.tierLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#97aca4]">
              خط النجاح <bdi dir="ltr">{data.passThreshold}%</bdi> • سلسلة النجاح:{' '}
              <bdi dir="ltr">{data.streak}</bdi> يوم
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRecompute()}
          disabled={refreshing}
          className="rounded-full border border-[#2f4e44] bg-[#172b24] px-3.5 py-1.5 text-xs font-semibold text-[#cbe0d8] transition hover:border-[#ddbb78] disabled:opacity-50"
        >
          {refreshing ? 'جارٍ التحديث…' : 'تحديث المؤشر'}
        </button>
      </div>

      {/* Progress track with 60% threshold marker */}
      <div className="relative mt-4 h-3 w-full overflow-hidden rounded-full bg-[#0c1714] border border-[#223c33]">
        <div
          className={`h-full transition-all duration-300 ${data.passed ? 'bg-[#2e8469]' : 'bg-[#c55338]'}`}
          style={{ width: `${Math.min(100, Math.max(0, data.score))}%` }}
        />
        <span
          title={`خط النجاح ${data.passThreshold}%`}
          className="absolute top-0 bottom-0 w-0.5 bg-[#ddbb78]"
          style={{ insetInlineStart: `${data.passThreshold}%` }}
        />
      </div>

      {/* Adaptive limits & shield status pills */}
      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        <span
          className={`rounded-full border px-3 py-1 font-semibold ${
            hasIssue
              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
              : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          🛡️ {shieldText}
        </span>
        <span className="rounded-full border border-[#223c33] bg-[#0c1714] px-3 py-1 text-[#cbe0d8]">
          حد الترفيه غدًا: <bdi dir="ltr">{data.debt.nextLeisureCapMin}</bdi> د
        </span>
        <span className="rounded-full border border-[#223c33] bg-[#0c1714] px-3 py-1 text-[#cbe0d8]">
          ميزان المشتتات: <bdi dir="ltr">{data.debt.nextDistractionBudgetMin}</bdi> د
        </span>
        {data.debt.debtBalanceAfter > 0 && (
          <span className="rounded-full border border-rose-400/35 bg-rose-500/15 px-3 py-1 font-semibold text-rose-200">
            دين الانضباط: <bdi dir="ltr">{data.debt.debtBalanceAfter}</bdi> د
          </span>
        )}
        {data.devices.totalBlocksToday > 0 && (
          <span className="rounded-full border border-[#ddbb78]/30 bg-[#ddbb78]/10 px-3 py-1 text-[#ddbb78]">
            صدّ اليوم: <bdi dir="ltr">{data.devices.totalBlocksToday}</bdi>
          </span>
        )}
      </div>

      {/* 6 compact category progress bars */}
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {orderedCategories.map((cat) => {
          const pct = Math.round(cat.ratio * 100);
          return (
            <div
              key={cat.key}
              className="rounded-2xl border border-[#223c33] bg-[#0c1714]/70 px-3 py-2"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#cbe0d8]">{CATEGORY_LABELS[cat.key]}</span>
                <bdi dir="ltr" className="text-[#97aca4]">
                  {cat.active ? `${pct}%` : '—'}
                </bdi>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#172b24]">
                <div
                  className={`h-full ${cat.active ? 'bg-[#ddbb78]' : 'bg-white/10'}`}
                  style={{ width: cat.active ? `${pct}%` : '0%' }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
