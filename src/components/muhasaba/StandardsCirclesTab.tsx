'use client';

import { useState, type FormEvent } from 'react';
import type {
  DailyMuhasabaReportDTO,
  MuhasabaBranchDTO,
  MuhasabaBranchState,
  MuhasabaStandardDTO,
} from '@/lib/muhasaba/types';
import {
  computeBranchOrbitPositions,
  formatBranchBadge,
  formatStandardCenterScore,
} from './circle-geometry';

export interface StandardsCirclesTabProps {
  standards: MuhasabaStandardDTO[];
  report: DailyMuhasabaReportDTO | null;
  onRefresh: () => Promise<void>;
}

const COLOR_TOKEN_VAR: Record<string, string> = {
  emerald: 'var(--tone-emerald-strong)',
  blue: 'var(--tone-blue-strong)',
  indigo: 'var(--tone-indigo-strong)',
  gold: 'var(--accent-gold)',
  amber: 'var(--tone-amber-strong)',
  teal: 'var(--tone-teal-strong)',
  purple: 'var(--tone-purple-strong)',
  red: 'var(--tone-red-strong)',
};

export function StandardsCirclesTab({
  standards,
  report,
  onRefresh,
}: StandardsCirclesTabProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const [newStdTitle, setNewStdTitle] = useState('');
  const [newStdDesc, setNewStdDesc] = useState('');
  const [newBranchTitle, setNewBranchTitle] = useState('');
  const [editStdTitle, setEditStdTitle] = useState('');
  const [editStdDesc, setEditStdDesc] = useState('');
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [editingBranchTitle, setEditingBranchTitle] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const scoreByBranchId = new Map<string, { state: MuhasabaBranchState; score: number | null; note: string | null }>();
  for (const s of report?.branchScores ?? []) {
    scoreByBranchId.set(s.branchId, { state: s.state, score: s.score, note: s.note });
  }

  const visibleStandards = standards.filter((s) => showArchived || !s.isArchived);
  const selectedStandard = standards.find((s) => s.id === selectedId) ?? null;

  function selectStandard(std: MuhasabaStandardDTO) {
    if (selectedId === std.id) {
      setSelectedId(null);
      return;
    }
    setSelectedId(std.id);
    setEditStdTitle(std.title);
    setEditStdDesc(std.description);
    setNewBranchTitle('');
    setEditingBranchId(null);
    setFeedback(null);
  }

  async function apiMutate(url: string, method: 'POST' | 'PATCH', body: Record<string, unknown>) {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'تعذر تنفيذ التعديل');
    }
  }

  async function handleCreateStandard(e: FormEvent) {
    e.preventDefault();
    const title = newStdTitle.trim();
    if (!title) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiMutate('/api/muhasaba/standards', 'POST', {
        title,
        description: newStdDesc.trim(),
        colorToken: 'emerald',
      });
      setNewStdTitle('');
      setNewStdDesc('');
      await onRefresh();
      setFeedback({ kind: 'ok', text: 'تمت إضافة المعيار الجديد ✓' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر الإضافة' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveStandard(e: FormEvent) {
    e.preventDefault();
    if (!selectedStandard || !editStdTitle.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      // Never send or mutate slug
      await apiMutate('/api/muhasaba/standards', 'PATCH', {
        id: selectedStandard.id,
        title: editStdTitle.trim(),
        description: editStdDesc.trim(),
      });
      await onRefresh();
      setFeedback({ kind: 'ok', text: 'تم تحديث المعيار ✓ (المعرّف الداخلي ثابت للحفاظ على التاريخ)' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleArchiveStandard(std: MuhasabaStandardDTO) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiMutate('/api/muhasaba/standards', 'PATCH', {
        id: std.id,
        isArchived: !std.isArchived,
      });
      await onRefresh();
      setFeedback({ kind: 'ok', text: std.isArchived ? 'تمت استعادة المعيار ✓' : 'تمت أرشفة المعيار ✓' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddBranch(e: FormEvent) {
    e.preventDefault();
    if (!selectedStandard || !newBranchTitle.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiMutate('/api/muhasaba/branches', 'POST', {
        standardId: selectedStandard.id,
        title: newBranchTitle.trim(),
      });
      setNewBranchTitle('');
      await onRefresh();
      setFeedback({ kind: 'ok', text: 'تمت إضافة الفرع ✓' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر الإضافة' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameBranch(branch: MuhasabaBranchDTO) {
    const title = editingBranchTitle.trim();
    if (!title) return;
    setBusy(true);
    setFeedback(null);
    try {
      // Never send or mutate slug
      await apiMutate('/api/muhasaba/branches', 'PATCH', {
        id: branch.id,
        title,
      });
      setEditingBranchId(null);
      await onRefresh();
      setFeedback({ kind: 'ok', text: 'تم تحديث اسم الفرع ✓' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleArchiveBranch(branch: MuhasabaBranchDTO) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiMutate('/api/muhasaba/branches', 'PATCH', {
        id: branch.id,
        isArchived: !branch.isArchived,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mu-card" aria-label="المعايير الأساسية وفروعها">
      <div className="mu-card-head">
        <div>
          <h2 className="mu-card-title">دوائر المعايير الأساسية</h2>
          <p className="mu-meta" style={{ margin: '2px 0 0' }}>
            اضغط على أي معيار لتعديل اسمه أو إضافة/أرشفة فروعه. غير المذكور يظهر «—» ولا يُحسب صفرًا أبدًا.
          </p>
        </div>
        <button
          type="button"
          className="mu-btn mu-btn--sm"
          onClick={() => setShowArchived((v) => !v)}
        >
          {showArchived ? 'إخفاء المؤرشف' : 'عرض المؤرشف'}
        </button>
      </div>

      {feedback && (
        <div role={feedback.kind === 'err' ? 'alert' : 'status'} className={`mu-status is-${feedback.kind}`}>
          {feedback.text}
        </div>
      )}

      <div className="mu-circles-grid">
        {visibleStandards.map((std) => {
          const activeBranches = std.branches.filter((b) => !b.isArchived);
          const branchScoreEntries = activeBranches.map((b) => {
            const sc = scoreByBranchId.get(b.id);
            return sc ?? { state: 'unmentioned' as MuhasabaBranchState, score: null, note: null };
          });
          const centerText = formatStandardCenterScore(branchScoreEntries);
          const orbitPositions = computeBranchOrbitPositions(activeBranches.length, 110, 110, 76);
          const strokeColor = COLOR_TOKEN_VAR[std.colorToken] ?? 'var(--mz-green)';
          const isSelected = selectedId === std.id;

          return (
            <button
              key={std.id}
              type="button"
              onClick={() => selectStandard(std)}
              className={`mu-circle-card ${isSelected ? 'is-selected' : ''} ${std.isArchived ? 'is-archived' : ''}`}
              aria-expanded={isSelected}
            >
              <svg viewBox="0 0 220 220" className="mu-circle-svg" role="img" aria-label={`معيار ${std.title}: ${centerText}`}>
                {/* Outer orbit track */}
                <circle
                  cx="110"
                  cy="110"
                  r="76"
                  fill="none"
                  stroke="var(--border-subtle)"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />
                {/* Connector lines */}
                {orbitPositions.map((pos, idx) => (
                  <line
                    key={`ln-${activeBranches[idx].id}`}
                    x1="110"
                    y1="110"
                    x2={pos.x}
                    y2={pos.y}
                    stroke="var(--border-strong)"
                    strokeWidth="1"
                  />
                ))}
                {/* Center standard circle */}
                <circle
                  cx="110"
                  cy="110"
                  r="38"
                  fill="var(--bg-surface)"
                  stroke={strokeColor}
                  strokeWidth="3.5"
                />
                <text
                  x="110"
                  y="112"
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--text-primary)"
                  fontSize={centerText === '—' ? '22' : '20'}
                  fontWeight="700"
                >
                  {centerText}
                </text>
                {/* Orbit branch bubbles */}
                {orbitPositions.map((pos, idx) => {
                  const branch = activeBranches[idx];
                  const entry = branchScoreEntries[idx];
                  const badge = formatBranchBadge(entry.state, entry.score);
                  const scored = entry.state === 'scored' && badge !== '—';
                  return (
                    <g key={branch.id}>
                      <title>{`${branch.title}: ${badge}`}</title>
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r="19"
                        fill={scored ? strokeColor : 'var(--bg-surface)'}
                        stroke={scored ? strokeColor : 'var(--border-strong)'}
                        strokeWidth="2"
                      />
                      <text
                        x={pos.x}
                        y={pos.y + 1}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill={scored ? '#f7faf8' : 'var(--text-muted)'}
                        fontSize="12"
                        fontWeight="700"
                      >
                        {badge}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <h3 className="mu-circle-title">{std.title}</h3>
              <span className="mu-circle-meta">
                {activeBranches.length} فروع{std.isArchived ? ' • مؤرشف' : ''}
              </span>
            </button>
          );
        })}
      </div>

      {/* Inline Editor for Selected Standard & Its Branches */}
      {selectedStandard && (
        <div className="mu-editor-panel" aria-label={`تعديل معيار ${selectedStandard.title}`}>
          <div className="mu-card-head">
            <h3 className="mu-card-title">تعديل: {selectedStandard.title}</h3>
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                onClick={() => handleToggleArchiveStandard(selectedStandard)}
                disabled={busy}
              >
                {selectedStandard.isArchived ? 'استعادة' : 'أرشفة المعيار'}
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                onClick={() => setSelectedId(null)}
              >
                إغلاق
              </button>
            </div>
          </div>

          <form onSubmit={handleSaveStandard} className="mu-inline-form">
            <input
              type="text"
              className="mu-input"
              value={editStdTitle}
              onChange={(e) => setEditStdTitle(e.target.value)}
              placeholder="اسم المعيار"
              aria-label="اسم المعيار"
            />
            <input
              type="text"
              className="mu-input"
              value={editStdDesc}
              onChange={(e) => setEditStdDesc(e.target.value)}
              placeholder="وصف مختصر"
              aria-label="وصف المعيار"
            />
            <button type="submit" className="mu-btn mu-btn--primary mu-btn--sm" disabled={busy || !editStdTitle.trim()}>
              حفظ المعيار
            </button>
          </form>

          <h4 className="mu-tap-label" style={{ margin: '4px 0 0' }}>
            الفروع التابعة ({selectedStandard.branches.length})
          </h4>

          <ul className="mu-branch-list">
            {selectedStandard.branches.map((branch) => {
              const sc = scoreByBranchId.get(branch.id);
              const badge = formatBranchBadge(sc?.state ?? 'unmentioned', sc?.score ?? null);
              const isEditing = editingBranchId === branch.id;
              return (
                <li key={branch.id} className="mu-branch-row" style={branch.isArchived ? { opacity: 0.6 } : undefined}>
                  {isEditing ? (
                    <div className="mu-inline-form" style={{ flex: 1 }}>
                      <input
                        type="text"
                        className="mu-input"
                        value={editingBranchTitle}
                        onChange={(e) => setEditingBranchTitle(e.target.value)}
                        aria-label="تعديل اسم الفرع"
                      />
                      <button
                        type="button"
                        className="mu-btn mu-btn--primary mu-btn--sm"
                        onClick={() => handleRenameBranch(branch)}
                        disabled={busy || !editingBranchTitle.trim()}
                      >
                        حفظ
                      </button>
                      <button
                        type="button"
                        className="mu-btn mu-btn--sm"
                        onClick={() => setEditingBranchId(null)}
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <strong style={{ color: 'var(--text-primary)', fontSize: '0.9rem' }}>
                          {branch.title}
                        </strong>{' '}
                        <span className="mu-chip" style={{ marginInlineStart: 4 }}>
                          {badge}
                        </span>
                        {branch.isArchived && (
                          <span className="mu-meta" style={{ marginInlineStart: 6 }}>
                            (مؤرشف)
                          </span>
                        )}
                      </div>
                      <div className="mu-actions">
                        <button
                          type="button"
                          className="mu-btn mu-btn--sm"
                          onClick={() => {
                            setEditingBranchId(branch.id);
                            setEditingBranchTitle(branch.title);
                          }}
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          className="mu-btn mu-btn--sm"
                          onClick={() => handleToggleArchiveBranch(branch)}
                          disabled={busy}
                        >
                          {branch.isArchived ? 'استعادة' : 'أرشفة'}
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <form onSubmit={handleAddBranch} className="mu-inline-form">
            <input
              type="text"
              className="mu-input"
              value={newBranchTitle}
              onChange={(e) => setNewBranchTitle(e.target.value)}
              placeholder="+ اسم فرع جديد..."
              aria-label="اسم فرع جديد"
            />
            <button type="submit" className="mu-btn mu-btn--primary mu-btn--sm" disabled={busy || !newBranchTitle.trim()}>
              إضافة فرع
            </button>
          </form>
        </div>
      )}

      {/* + New Standard Form */}
      <details>
        <summary className="mu-details-sum">+ معيار جديد</summary>
        <form onSubmit={handleCreateStandard} className="mu-inline-form" style={{ marginTop: 10 }}>
          <input
            type="text"
            className="mu-input"
            value={newStdTitle}
            onChange={(e) => setNewStdTitle(e.target.value)}
            placeholder="عنوان المعيار الجديد"
            aria-label="عنوان المعيار الجديد"
          />
          <input
            type="text"
            className="mu-input"
            value={newStdDesc}
            onChange={(e) => setNewStdDesc(e.target.value)}
            placeholder="وصف مختصر (اختياري)"
            aria-label="وصف المعيار الجديد"
          />
          <button type="submit" className="mu-btn mu-btn--primary mu-btn--sm" disabled={busy || !newStdTitle.trim()}>
            إضافة معيار
          </button>
        </form>
      </details>
    </section>
  );
}
