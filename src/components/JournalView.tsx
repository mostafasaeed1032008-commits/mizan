'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  applyAiRoadmapJson,
  buildAiAnalysisPromptTemplate,
  LIFE_ROLES,
  loadJournalDrafts,
  loadRoadmapNodes,
  loadSavedAiAnalyses,
  ROADMAP_STATUS_LABELS,
  saveAiAnalyses,
  saveJournalDrafts,
  saveRoadmapNodes,
  type LifeRoleKey,
  type RoadmapNode,
  type RoadmapStatus,
  type SavedAiAnalysis,
} from '@/lib/roadmap';

export interface JournalViewProps {
  todayDateKey: string;
}

function formatSavedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

/**
 * «تدوين» — بسيطة، حادة، ومركّزة على سير عمل واحد فقط:
 * 1) اكتب تدوين يومك في مكان واحد هادي.
 * 2) انسخ التدوين + الـPrompt الجاهز للـAI (الأدوار الـ7 + الأدوار الغائبة + JSON).
 * 3) الصق رد الـAI ← يتحفظ ملخص التحليل وتتحدّث الـRoadmap في «الإنجازات» تلقائيًا.
 */
export function JournalView({ todayDateKey }: JournalViewProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>(loadJournalDrafts);
  const [roadmapNodes, setRoadmapNodes] = useState<RoadmapNode[]>(loadRoadmapNodes);
  const [analyses, setAnalyses] = useState<SavedAiAnalysis[]>(loadSavedAiAnalyses);

  const [aiReplyDraft, setAiReplyDraft] = useState('');
  const [aiStatusMsg, setAiStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [newProblemTitle, setNewProblemTitle] = useState('');
  const [newProblemRole, setNewProblemRole] = useState<LifeRoleKey>('study');

  useEffect(() => {
    saveJournalDrafts(drafts);
  }, [drafts]);

  useEffect(() => {
    saveRoadmapNodes(roadmapNodes);
  }, [roadmapNodes]);

  useEffect(() => {
    saveAiAnalyses(analyses);
  }, [analyses]);

  const todayText = drafts[todayDateKey] ?? '';
  const wordCount = useMemo(
    () => (todayText.trim() ? todayText.trim().split(/\s+/).length : 0),
    [todayText]
  );

  const promptPreview = useMemo(
    () =>
      buildAiAnalysisPromptTemplate({
        dateKey: todayDateKey,
        journalTexts: todayText.trim() ? [todayText.trim()] : [],
        roadmapNodes,
      }),
    [todayDateKey, todayText, roadmapNodes]
  );

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  }

  function handleChangeDraft(value: string) {
    setDrafts((prev) => ({ ...prev, [todayDateKey]: value }));
  }

  async function handleCopyFullPrompt() {
    try {
      await navigator.clipboard.writeText(promptPreview);
      flash(
        todayText.trim()
          ? 'تم نسخ تدوينك + الـPrompt — الصقه في الـAI بتاعك ✓'
          : 'تم نسخ الـPrompt — اكتب تدوينك قبل ما تبعته للـAI'
      );
    } catch {
      flash('تعذر النسخ التلقائي — افتح «عرض الـPrompt» وانسخه يدويًا');
    }
  }

  function handleApplyAiReply() {
    const res = applyAiRoadmapJson(aiReplyDraft, roadmapNodes, todayDateKey);
    if (!res.ok) {
      setAiStatusMsg({ kind: 'err', text: res.error });
      return;
    }

    const { nextNodes, updatedCount, addedCount, analysis } = res.value;
    setRoadmapNodes(nextNodes);

    if (
      analysis.summary ||
      analysis.biggestExcuse ||
      analysis.missedRoles.length > 0 ||
      analysis.tomorrowAction
    ) {
      const saved: SavedAiAnalysis = {
        id: `an-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        dateKey: todayDateKey,
        savedAt: new Date().toISOString(),
        summary: analysis.summary,
        biggestExcuse: analysis.biggestExcuse,
        missedRoles: analysis.missedRoles,
        tomorrowAction: analysis.tomorrowAction,
        updatedCount,
        addedCount,
      };
      setAnalyses((prev) => [saved, ...prev]);
    }

    setAiReplyDraft('');
    setAiStatusMsg({
      kind: 'ok',
      text: `تم الحفظ والتحديث ✓ (تحديث: ${updatedCount} • جديد في الـRoadmap: ${addedCount})`,
    });
    flash('تحليلك اتحفظ واتحدّثت خارطة التطور ✓');
  }

  function handleAddManualProblem(e: FormEvent) {
    e.preventDefault();
    const title = newProblemTitle.trim();
    if (!title) return;
    setRoadmapNodes((prev) => [
      {
        id: `rm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        role: newProblemRole,
        status: 'active',
        progress: 10,
        createdDateKey: todayDateKey,
        updatedDateKey: todayDateKey,
      },
      ...prev,
    ]);
    setNewProblemTitle('');
    flash('اتضافت للـRoadmap ✓');
  }

  function updateNode(id: string, status: RoadmapStatus) {
    setRoadmapNodes((prev) =>
      prev.map((n) => {
        if (n.id !== id) return n;
        const progress =
          status === 'overcome'
            ? 100
            : status === 'improving'
              ? Math.max(n.progress, 50)
              : status === 'worsened'
                ? Math.min(n.progress, 15)
                : n.progress;
        return { ...n, status, progress, updatedDateKey: todayDateKey };
      })
    );
  }

  function removeNode(id: string) {
    setRoadmapNodes((prev) => prev.filter((n) => n.id !== id));
  }

  function removeAnalysis(id: string) {
    setAnalyses((prev) => prev.filter((a) => a.id !== id));
  }

  const latestAnalysis = analyses[0] ?? null;

  return (
    <section className="mz-journal" aria-label="التدوين والتحليل">
      <header className="mz-journal-head">
        <div>
          <h1 className="mz-journal-title">تدوين</h1>
          <p className="mz-journal-sub">
            اكتب يومك بصراحة ← انسخ الـPrompt للـAI ← الصق رده هنا وهيتحفظ الملخص وتتحدّث الـRoadmap.
          </p>
        </div>
        <span className="mz-jprivacy-badge">خاص بيك على جهازك 100%</span>
      </header>

      {toast && (
        <div className="mz-journal-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {/* 1. Today's clean free-writing box + copy prompt button */}
      <article className="mz-jcard">
        <div className="mz-jcard-head mz-jcard-head--wrap">
          <h2>1) تدوين اليوم ({todayDateKey})</h2>
          <span className="mz-jtl-time">
            {wordCount > 0 ? `${wordCount} كلمة • محفوظ تلقائيًا` : 'محفوظ تلقائيًا'}
          </span>
        </div>

        <textarea
          className="mz-jtextarea mz-jtextarea--tall"
          rows={7}
          value={todayText}
          onChange={(e) => handleChangeDraft(e.target.value)}
          placeholder="اكتب بحرية عن يومك: عملت إيه في العبادات، المعاملات، الأهل والصحاب، المذاكرة، السعي والرزق، صحتك ونومك، وضبط نفسك..."
        />

        <div className="mz-jroles-strip" aria-label="الأدوار السبعة التي يغطيها الـPrompt">
          {LIFE_ROLES.map((r) => (
            <span key={r.key} className="mz-jchip" title={r.desc}>
              {r.label}
            </span>
          ))}
        </div>

        <div className="mz-jactions-bar">
          <button type="button" className="mz-primary-pill" onClick={handleCopyFullPrompt}>
            نسخ التدوين + الـPrompt للـAI
          </button>
          {todayText.trim() && (
            <button
              type="button"
              className="mz-pill-btn"
              onClick={() => handleChangeDraft('')}
            >
              مسح مسودة اليوم
            </button>
          )}
        </div>

        <details className="mz-jdetails">
          <summary className="mz-jdetails-sum">عرض الـPrompt الكامل قبل النسخ</summary>
          <pre className="mz-jprompt-pre">{promptPreview}</pre>
        </details>
      </article>

      {/* 2. Paste AI reply -> saves summary & updates Roadmap */}
      <article className="mz-jcard mz-jcard--analysis">
        <div className="mz-jcard-head mz-jcard-head--wrap">
          <h2>2) الصق رد الـAI لتحديث التحليل والـRoadmap</h2>
        </div>

        <textarea
          className="mz-jtextarea"
          rows={4}
          value={aiReplyDraft}
          onChange={(e) => setAiReplyDraft(e.target.value)}
          placeholder="الصق رد الـAI كاملًا هنا (بياخد بلوك الـJSON من آخر الرد تلقائيًا)..."
        />

        <div className="mz-jactions-bar">
          <button
            type="button"
            className="mz-primary-pill"
            disabled={!aiReplyDraft.trim()}
            onClick={handleApplyAiReply}
          >
            حفظ التحليل وتحديث الـRoadmap
          </button>
        </div>

        {aiStatusMsg && (
          <div
            role={aiStatusMsg.kind === 'err' ? 'alert' : 'status'}
            className={`mz-jstatus ${aiStatusMsg.kind === 'err' ? 'is-err' : 'is-ok'}`}
          >
            {aiStatusMsg.text}
          </div>
        )}

        {latestAnalysis && (
          <div className="mz-janalysis-box">
            <div className="mz-jtl-meta">
              <strong style={{ color: 'var(--text-primary)' }}>
                آخر تحليل محفوظ ({latestAnalysis.dateKey})
              </strong>
              <span className="mz-jtl-time">{formatSavedTime(latestAnalysis.savedAt)}</span>
              <button
                type="button"
                className="mz-jtl-del"
                onClick={() => removeAnalysis(latestAnalysis.id)}
              >
                حذف
              </button>
            </div>

            {latestAnalysis.summary && (
              <p className="mz-jinsight">{latestAnalysis.summary}</p>
            )}

            {latestAnalysis.biggestExcuse && (
              <div className="mz-jcallout is-warn">
                <strong>أكبر تبرير / تسويف:</strong> {latestAnalysis.biggestExcuse}
              </div>
            )}

            {latestAnalysis.missedRoles.length > 0 && (
              <div className="mz-jcallout is-miss">
                <strong>أدوار ما جبتش سيرتها النهارده:</strong>
                <div className="mz-jchip-row" style={{ marginTop: 6 }}>
                  {latestAnalysis.missedRoles.map((role) => (
                    <span key={role} className="mz-jmiss-pill">
                      {role}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {latestAnalysis.tomorrowAction && (
              <div className="mz-jcallout is-next">
                <strong>مهمة بكرة الواحدة:</strong> {latestAnalysis.tomorrowAction}
              </div>
            )}
          </div>
        )}

        {analyses.length > 1 && (
          <details className="mz-jdetails">
            <summary className="mz-jdetails-sum">
              التحليلات السابقة ({analyses.length - 1})
            </summary>
            <ul className="mz-jrm-list" style={{ marginTop: 10 }}>
              {analyses.slice(1).map((item) => (
                <li key={item.id} className="mz-jrm-row">
                  <div className="mz-jrm-info">
                    <strong>{item.dateKey}</strong>
                    <span className="mz-jtl-time">
                      {item.summary || item.tomorrowAction || 'تحديث Roadmap'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mz-jtl-del"
                    onClick={() => removeAnalysis(item.id)}
                  >
                    حذف
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </article>

      {/* 3. Compact collapsible Roadmap tracker */}
      <details className="mz-jcard mz-jcard--collapsible">
        <summary className="mz-jcard-sum">
          <span>3) المشاكل الحالية في الـRoadmap</span>
          <span className="mz-jprivacy-badge">{roadmapNodes.length} بند</span>
        </summary>

        <div className="mz-jform" style={{ marginTop: 12 }}>
          <form onSubmit={handleAddManualProblem} className="mz-jprompt-row">
            <select
              className="mz-jselect"
              value={newProblemRole}
              onChange={(e) => setNewProblemRole(e.target.value as LifeRoleKey)}
              aria-label="المجال"
            >
              {LIFE_ROLES.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="mz-jinput"
              value={newProblemTitle}
              onChange={(e) => setNewProblemTitle(e.target.value)}
              placeholder="إضافة مشكلة يدويًا (اختياري)..."
            />
            <button type="submit" className="mz-pill-btn" disabled={!newProblemTitle.trim()}>
              + أضف
            </button>
          </form>

          {roadmapNodes.length === 0 ? (
            <p className="mz-jempty">
              مفيش مشاكل متسجلة لسه — أول ما تلصق رد الـAI فوق هتتضاف هنا وفي الإنجازات تلقائيًا.
            </p>
          ) : (
            <ul className="mz-jrm-list">
              {roadmapNodes.map((node) => {
                const roleLabel = LIFE_ROLES.find((r) => r.key === node.role)?.label ?? node.role;
                return (
                  <li key={node.id} className="mz-jrm-row">
                    <div className="mz-jrm-info">
                      <strong>{node.title}</strong>
                      <span className="mz-jtl-time">
                        {roleLabel} • {ROADMAP_STATUS_LABELS[node.status]} ({node.progress}%)
                      </span>
                    </div>
                    <div className="mz-jrm-controls">
                      <select
                        className="mz-jselect mz-jselect--sm"
                        value={node.status}
                        onChange={(e) => updateNode(node.id, e.target.value as RoadmapStatus)}
                      >
                        <option value="active">مستمرة</option>
                        <option value="improving">بتتحسن</option>
                        <option value="overcome">اتخطيتها ✓</option>
                        <option value="worsened">اتصعّدت</option>
                      </select>
                      <button
                        type="button"
                        className="mz-jtl-del"
                        onClick={() => removeNode(node.id)}
                      >
                        حذف
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </details>
    </section>
  );
}
