'use client';

import { useCallback, useEffect, useState } from 'react';
import type { YearlySummaryResult } from '@/lib/muhasaba/yearly';

export function YearlySummaryTab({ defaultPeriod }: { defaultPeriod: string }) {
  const [period, setPeriod] = useState(defaultPeriod.slice(0, 7)); // YYYY-MM default
  const [summary, setSummary] = useState<YearlySummaryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async (targetPeriod: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/muhasaba/yearly?period=${encodeURIComponent(targetPeriod)}`);
      const data = (await res.json().catch(() => ({}))) as YearlySummaryResult & {
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل الملخص');
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الملخص');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadSummary(period);
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadSummary, period]);

  const currentYear = defaultPeriod.slice(0, 4);
  const currentMonth = defaultPeriod.slice(0, 7);

  return (
    <article className="mu-card" aria-label="الملخص الشهري والسنوي">
      <div className="mu-card-head">
        <h2 className="mu-card-title">الملخص الشهري والسنوي</h2>
        <div className="mu-actions">
          <button
            type="button"
            className={`mu-btn mu-btn--sm ${period === currentMonth ? 'mu-btn--primary' : ''}`}
            onClick={() => setPeriod(currentMonth)}
          >
            هذا الشهر ({currentMonth})
          </button>
          <button
            type="button"
            className={`mu-btn mu-btn--sm ${period === currentYear ? 'mu-btn--primary' : ''}`}
            onClick={() => setPeriod(currentYear)}
          >
            هذه السنة ({currentYear})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mu-status is-err">
          {error}
        </div>
      )}

      {loading ? (
        <p className="mu-empty">جارٍ حساب المتوسطات ونسب التغطية...</p>
      ) : !summary ? (
        <p className="mu-empty">لا توجد بيانات للفترة المختارة بعد.</p>
      ) : (
        <>
          <div className="mu-summary-grid">
            <div className="mu-stat">
              <div className="mu-stat-label">تقييمات كاملة</div>
              <div className="mu-stat-value mz-num">{summary.fullEvaluatedDays}</div>
            </div>
            <div className="mu-stat">
              <div className="mu-stat-label">أيام حد أدنى (مفصولة)</div>
              <div className="mu-stat-value mz-num">{summary.minimalDays}</div>
            </div>
            <div className="mu-stat">
              <div className="mu-stat-label">مسودات غير مقيّمة</div>
              <div className="mu-stat-value mz-num">{summary.draftDays}</div>
            </div>
            <div className="mu-stat">
              <div className="mu-stat-label">مشاكل متخطّاة</div>
              <div className="mu-stat-value mz-num">{summary.resolvedProblems.length}</div>
            </div>
          </div>

          <div className="mu-yearly-list">
            {summary.standards.map((std) => (
              <div key={std.standardId} className="mu-yearly-std">
                <div className="mu-card-head">
                  <strong>{std.title}</strong>
                  <span className="mu-chip mz-num">
                    {std.avgScore !== null ? `${std.avgScore}/10` : '—'}
                  </span>
                </div>
                <div className="mu-yearly-branches">
                  {std.branches.map((br) => (
                    <div key={br.branchId} className="mu-yearly-branch">
                      <div className="mu-yearly-branch-head">
                        <span>{br.title}</span>
                        <span className="mu-meta mz-num">
                          {br.avgScore !== null ? `${br.avgScore}/10` : '—'} • تغطية {br.scoredDays}/
                          {br.totalDays} ({br.coveragePct}%)
                        </span>
                      </div>
                      <div className="mu-bar-track">
                        <div
                          className="mu-bar-fill"
                          style={{ width: `${br.coveragePct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {summary.resolvedProblems.length > 0 && (
            <div className="mu-callout is-good">
              <strong>مشاكل فرعية طرأت واتخطّت في الفترة:</strong>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                {summary.resolvedProblems.map((p) => (
                  <li key={p.id}>
                    {p.title} ({p.openedDate} ← {p.resolvedDate ?? '—'})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </article>
  );
}
