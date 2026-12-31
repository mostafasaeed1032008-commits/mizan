'use client';

import { useState, type FormEvent } from 'react';
import {
  PROBLEM_STATUS_LABELS,
  type DailyMuhasabaReportDTO,
  type MuhasabaProblemStatus,
  type MuhasabaStandardDTO,
  type MuhasabaSubProblemDTO,
} from '@/lib/muhasaba/types';

export interface SubProblemsSectionProps {
  activeProblems: MuhasabaSubProblemDTO[];
  archivedProblems: MuhasabaSubProblemDTO[];
  pastReports: DailyMuhasabaReportDTO[];
  standards: MuhasabaStandardDTO[];
  onRefresh: () => Promise<void>;
}

export function SubProblemsSection({
  activeProblems,
  archivedProblems,
  pastReports,
  standards,
  onRefresh,
}: SubProblemsSectionProps) {
  const [view, setView] = useState<'active' | 'archive'>('active');
  const [title, setTitle] = useState('');
  const [standardId, setStandardId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeStandards = standards.filter((s) => !s.isArchived);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/muhasaba/problems', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: clean,
          standardId: standardId || null,
          status: 'active',
          progress: 0,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'تعذر إضافة المشكلة');
      setTitle('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة المشكلة');
    } finally {
      setBusy(false);
    }
  }

  async function handlePatch(
    problem: MuhasabaSubProblemDTO,
    patch: { status?: MuhasabaProblemStatus; progress?: number }
  ) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/muhasaba/problems', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: problem.id, ...patch }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث المشكلة');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث المشكلة');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mu-card" aria-label="المشاكل الفرعية والأرشيف">
      <div className="mu-card-head">
        <div>
          <h2 className="mu-card-title">المشاكل الفرعية والأرشيف</h2>
          <p className="mu-meta" style={{ margin: '2px 0 0' }}>
            منفصلة تمامًا عن درجات المعايير. أي مشكلة حالتها «تم تجاوزها» تنتقل تلقائيًا للأرشيف.
          </p>
        </div>

        <div className="mu-subtabs" role="tablist" aria-label="عرض المشاكل">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'active'}
            className={`mu-subtab ${view === 'active' ? 'is-active' : ''}`}
            onClick={() => setView('active')}
          >
            النشطة ({activeProblems.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'archive'}
            className={`mu-subtab ${view === 'archive' ? 'is-active' : ''}`}
            onClick={() => setView('archive')}
          >
            الأرشيف ({archivedProblems.length})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mu-status is-err">
          {error}
        </div>
      )}

      {view === 'active' ? (
        <>
          <form onSubmit={handleCreate} className="mu-inline-form">
            <select
              className="mu-select"
              value={standardId}
              onChange={(e) => setStandardId(e.target.value)}
              aria-label="المعيار المرتبط"
            >
              <option value="">بدون معيار محدد</option>
              {activeStandards.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="mu-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مشكلة فرعية طارئة..."
              aria-label="عنوان المشكلة الفرعية"
            />
            <button
              type="submit"
              className="mu-btn mu-btn--primary mu-btn--sm"
              disabled={busy || !title.trim()}
            >
              + إضافة
            </button>
          </form>

          {activeProblems.length === 0 ? (
            <p className="mu-empty">
              لا توجد مشاكل فرعية نشطة حاليًا — ممتاز! يمكنك إضافتها يدويًا أو من رد الـAI.
            </p>
          ) : (
            <ul className="mu-problem-list">
              {activeProblems.map((prob) => (
                <li key={prob.id} className="mu-problem-row">
                  <div className="mu-problem-info">
                    <span className="mu-problem-title">{prob.title}</span>
                    <span className="mu-meta">
                      {prob.standardTitle ? `${prob.standardTitle} • ` : ''}
                      {PROBLEM_STATUS_LABELS[prob.status]} • {prob.progress}% • فتحت {prob.openedDate}
                    </span>
                  </div>
                  <div className="mu-problem-controls">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={prob.progress}
                      onChange={(e) =>
                        void handlePatch(prob, { progress: Number(e.target.value) })
                      }
                      className="mu-range"
                      aria-label={`نسبة تقدم ${prob.title}`}
                      disabled={busy}
                    />
                    <select
                      className="mu-select"
                      value={prob.status}
                      onChange={(e) =>
                        void handlePatch(prob, {
                          status: e.target.value as MuhasabaProblemStatus,
                        })
                      }
                      aria-label={`حالة ${prob.title}`}
                      disabled={busy}
                    >
                      <option value="active">مستمرة</option>
                      <option value="improving">بتتحسن</option>
                      <option value="worsened">اتصعّدت</option>
                      <option value="resolved">تم تجاوزها ✓ (للأرشيف)</option>
                    </select>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <h3 className="mu-tap-label" style={{ margin: '0 0 8px' }}>
              المشاكل المتخطّاة ({archivedProblems.length})
            </h3>
            {archivedProblems.length === 0 ? (
              <p className="mu-empty">لا توجد مشاكل مؤرشفة بعد.</p>
            ) : (
              <ul className="mu-problem-list">
                {archivedProblems.map((prob) => (
                  <li key={prob.id} className="mu-problem-row">
                    <div className="mu-problem-info">
                      <span className="mu-problem-title">✓ {prob.title}</span>
                      <span className="mu-meta">
                        {prob.standardTitle ? `${prob.standardTitle} • ` : ''}
                        فُتحت {prob.openedDate}
                        {prob.resolvedDate ? ` • أُغلقت ${prob.resolvedDate}` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mu-btn mu-btn--sm"
                      disabled={busy}
                      onClick={() => void handlePatch(prob, { status: 'active', progress: 50 })}
                    >
                      إعادة فتح
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h3 className="mu-tap-label" style={{ margin: '0 0 8px' }}>
              تقارير الأيام السابقة ({pastReports.length})
            </h3>
            {pastReports.length === 0 ? (
              <p className="mu-empty">لا توجد تقارير سابقة محفوظة بعد.</p>
            ) : (
              <div className="mu-past-grid">
                {pastReports.map((rep) => (
                  <details key={rep.id} className="mu-past-item">
                    <summary>
                      <span>{rep.date}</span>
                      <span className="mu-meta">
                        {rep.status === 'evaluated'
                          ? 'مُقيَّم'
                          : rep.status === 'minimal'
                            ? 'يوم حد أدنى'
                            : 'مسودة'}
                      </span>
                    </summary>
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {rep.aiSummary && <p className="mu-empty">{rep.aiSummary}</p>}
                      {rep.tomorrowAction && (
                        <div className="mu-meta">
                          <strong>المهمة:</strong> {rep.tomorrowAction}
                        </div>
                      )}
                      {rep.journalText && (
                        <pre className="mu-prompt-pre" style={{ maxHeight: 160 }}>
                          {rep.journalText}
                        </pre>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
