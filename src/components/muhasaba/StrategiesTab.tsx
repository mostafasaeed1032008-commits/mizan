'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MuhasabaStandardDTO } from '@/lib/muhasaba/types';

interface StrategyStep {
  id: string;
  text: string;
  done: boolean;
}

interface StrategyItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  adoptionStage: 'idea' | 'trying' | 'forming' | 'adopted';
  linkedStandardId: string | null;
  linkedStandardTitle: string | null;
  stepsJson: StrategyStep[];
  notesCount: number;
}

interface StrategyNoteItem {
  id: string;
  slug: string;
  title: string;
  strategyId: string | null;
  standardId: string | null;
  sourceLabel: string | null;
  bodyMd: string;
  tagsJson: string[];
  linkedSlugsJson: string[];
  backlinks: Array<{ id: string; slug: string; title: string }>;
}

const STAGE_LABELS: Record<StrategyItem['adoptionStage'], string> = {
  idea: 'فكرة',
  trying: 'قيد التجربة',
  forming: 'بتتشكّل',
  adopted: 'مُتبنّاة ✓',
};

/** Safe React JSX renderer supporting headings, bullet lists, **bold**, and [[wikilinks]] with ZERO raw HTML. */
function renderSafeMarkdown(
  body: string,
  onOpenWikiLink: (target: string) => void,
): ReactNode[] {
  const lines = body.split('\n');
  const out: ReactNode[] = [];

  const renderInline = (line: string, keyPrefix: string): ReactNode[] => {
    const tokens: ReactNode[] = [];
    const re = /(\[\[[^\]]+\]\]|\*\*[^*]+\*\*)/g;
    let lastIndex = 0;
    let m: RegExpExecArray | null;
    let idx = 0;
    while ((m = re.exec(line)) !== null) {
      if (m.index > lastIndex) {
        tokens.push(line.slice(lastIndex, m.index));
      }
      const raw = m[0];
      if (raw.startsWith('[[') && raw.endsWith(']]')) {
        const inner = raw.slice(2, -2);
        const [target, alias] = inner.split('|');
        const cleanTarget = target.trim();
        const label = (alias ?? target).trim();
        tokens.push(
          <button
            key={`${keyPrefix}-wl-${idx}`}
            type="button"
            className="mu-wikilink"
            onClick={() => onOpenWikiLink(cleanTarget)}
          >
            {label}
          </button>,
        );
      } else if (raw.startsWith('**') && raw.endsWith('**')) {
        tokens.push(<strong key={`${keyPrefix}-b-${idx}`}>{raw.slice(2, -2)}</strong>);
      }
      lastIndex = m.index + raw.length;
      idx += 1;
    }
    if (lastIndex < line.length) {
      tokens.push(line.slice(lastIndex));
    }
    return tokens;
  };

  lines.forEach((rawLine, i) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push(<br key={`br-${i}`} />);
      return;
    }
    if (trimmed.startsWith('### ')) {
      out.push(
        <h4 key={`h4-${i}`} className="mu-md-h">
          {renderInline(trimmed.slice(4), `l${i}`)}
        </h4>,
      );
    } else if (trimmed.startsWith('## ')) {
      out.push(
        <h3 key={`h3-${i}`} className="mu-md-h">
          {renderInline(trimmed.slice(3), `l${i}`)}
        </h3>,
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      out.push(
        <div key={`li-${i}`} className="mu-md-li">
          • {renderInline(trimmed.slice(2), `l${i}`)}
        </div>,
      );
    } else {
      out.push(
        <p key={`p-${i}`} className="mu-md-p">
          {renderInline(trimmed, `l${i}`)}
        </p>,
      );
    }
  });

  return out;
}

export function StrategiesTab({ standards }: { standards: MuhasabaStandardDTO[] }) {
  const [strategies, setStrategies] = useState<StrategyItem[]>([]);
  const [notes, setNotes] = useState<StrategyNoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [filterStrategyId, setFilterStrategyId] = useState<string>('all');
  const [filterTag, setFilterTag] = useState<string>('');
  const [newStepTextById, setNewStepTextById] = useState<Record<string, string>>({});

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteSource, setNoteSource] = useState('');
  const [noteTags, setNoteTags] = useState('');
  const [noteStrategyId, setNoteStrategyId] = useState('');
  const [noteStandardId, setNoteStandardId] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/muhasaba/strategies');
      const data = (await res.json().catch(() => ({}))) as {
        strategies?: StrategyItem[];
        notes?: StrategyNoteItem[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل الاستراتيجيات');
      setStrategies(data.strategies ?? []);
      setNotes(data.notes ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الاستراتيجيات');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  const filteredNotes = useMemo(() => {
    const tagQuery = filterTag.trim().toLowerCase();
    return notes.filter((n) => {
      if (filterStrategyId !== 'all' && n.strategyId !== filterStrategyId) return false;
      if (tagQuery && !n.tagsJson.some((t) => t.toLowerCase().includes(tagQuery))) return false;
      return true;
    });
  }, [notes, filterStrategyId, filterTag]);

  async function patchStrategy(id: string, patch: Record<string, unknown>) {
    setStatus(null);
    const res = await fetch('/api/muhasaba/strategies', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    });
    if (!res.ok) {
      setError('تعذر تحديث الاستراتيجية');
      return;
    }
    await loadData();
  }

  async function handleAddStep(st: StrategyItem) {
    const text = (newStepTextById[st.id] ?? '').trim();
    if (!text) return;
    const nextSteps: StrategyStep[] = [
      ...(st.stepsJson ?? []),
      { id: `step_${Date.now().toString(36)}`, text, done: false },
    ];
    setNewStepTextById((prev) => ({ ...prev, [st.id]: '' }));
    await patchStrategy(st.id, { stepsJson: nextSteps });
  }

  async function handleSaveNote() {
    if (!noteTitle.trim()) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    const payload = {
      title: noteTitle.trim(),
      bodyMd: noteBody,
      sourceLabel: noteSource.trim() || null,
      strategyId: noteStrategyId || null,
      standardId: noteStandardId || null,
      tags: noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    };
    try {
      const res = await fetch('/api/muhasaba/strategies', {
        method: editingNoteId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingNoteId ? { id: editingNoteId, kind: 'note', ...payload } : payload),
      });
      if (!res.ok) throw new Error('تعذر حفظ الملاحظة');
      setEditingNoteId(null);
      setNoteTitle('');
      setNoteBody('');
      setNoteSource('');
      setNoteTags('');
      setStatus('تم حفظ الملاحظة وتحديث الروابط ✓');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الملاحظة');
    } finally {
      setSaving(false);
    }
  }

  function startEditNote(note: StrategyNoteItem) {
    setEditingNoteId(note.id);
    setNoteTitle(note.title);
    setNoteBody(note.bodyMd);
    setNoteSource(note.sourceLabel ?? '');
    setNoteTags(note.tagsJson.join(', '));
    setNoteStrategyId(note.strategyId ?? '');
    setNoteStandardId(note.standardId ?? '');
  }

  function handleOpenWikiLink(target: string) {
    const clean = target.trim().toLowerCase();
    const found = notes.find(
      (n) => n.slug.toLowerCase() === clean || n.title.trim().toLowerCase() === clean,
    );
    if (found) {
      startEditNote(found);
      setStatus(`تم فتح الملاحظة المرتبطة: ${found.title}`);
    } else {
      setEditingNoteId(null);
      setNoteTitle(target.trim());
      setNoteBody('');
      setStatus(`لا توجد ملاحظة بعد باسم «${target}» — يمكنك إنشاؤها الآن.`);
    }
  }

  if (loading) {
    return (
      <div className="mu-card">
        <p className="mu-empty">جارٍ تحميل الاستراتيجيات والملاحظات...</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && (
        <div role="alert" className="mu-status is-err">
          {error}
        </div>
      )}
      {status && (
        <div role="status" className="mu-status is-ok">
          {status}
        </div>
      )}

      {/* 7 Strategy Cards */}
      <article className="mu-card">
        <div className="mu-card-head">
          <h2 className="mu-card-title">الاستراتيجيات الـ7 (Notion-lite)</h2>
          <span className="mu-meta">مفصولة عن درجات المعايير اليومية</span>
        </div>

        <div className="mu-strategy-grid">
          {strategies.map((st) => (
            <div key={st.id} className="mu-strategy-card">
              <div className="mu-card-head">
                <strong className="mu-circle-title">{st.title}</strong>
                <span className="mu-chip">{st.notesCount} ملاحظات</span>
              </div>
              <p className="mu-empty">{st.summary}</p>

              <div className="mu-inline-form">
                <select
                  className="mu-select"
                  aria-label={`مرحلة تبنّي ${st.title}`}
                  value={st.adoptionStage}
                  onChange={(e) =>
                    void patchStrategy(st.id, {
                      adoptionStage: e.target.value as StrategyItem['adoptionStage'],
                    })
                  }
                >
                  {(Object.keys(STAGE_LABELS) as StrategyItem['adoptionStage'][]).map((k) => (
                    <option key={k} value={k}>
                      {STAGE_LABELS[k]}
                    </option>
                  ))}
                </select>

                <select
                  className="mu-select"
                  aria-label={`ربط ${st.title} بمعيار`}
                  value={st.linkedStandardId ?? ''}
                  onChange={(e) =>
                    void patchStrategy(st.id, {
                      linkedStandardId: e.target.value || null,
                    })
                  }
                >
                  <option value="">بدون معيار</option>
                  {standards.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </div>

              {(st.stepsJson ?? []).length > 0 && (
                <ul className="mu-step-list">
                  {st.stepsJson.map((step) => (
                    <li key={step.id} className="mu-step-item">
                      <label>
                        <input
                          type="checkbox"
                          checked={step.done}
                          onChange={() =>
                            void patchStrategy(st.id, {
                              stepsJson: st.stepsJson.map((x) =>
                                x.id === step.id ? { ...x, done: !x.done } : x,
                              ),
                            })
                          }
                        />
                        <span className={step.done ? 'is-done' : ''}>{step.text}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mu-inline-form">
                <input
                  type="text"
                  className="mu-input"
                  placeholder="أضف خطوة تطبيق..."
                  value={newStepTextById[st.id] ?? ''}
                  onChange={(e) =>
                    setNewStepTextById((prev) => ({ ...prev, [st.id]: e.target.value }))
                  }
                />
                <button
                  type="button"
                  className="mu-btn mu-btn--sm"
                  onClick={() => void handleAddStep(st)}
                >
                  + خطوة
                </button>
              </div>
            </div>
          ))}
        </div>
      </article>

      {/* Safe Markdown Notes with [[wikilinks]] & backlinks */}
      <article className="mu-card">
        <div className="mu-card-head">
          <h2 className="mu-card-title">ملاحظات Markdown المترابطة (Obsidian-lite)</h2>
          <span className="mu-meta">استخدم [[عنوان الملاحظة]] لربط الأفكار</span>
        </div>

        <div className="mu-inline-form">
          <input
            type="text"
            className="mu-input"
            placeholder="عنوان الملاحظة"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
          />
          <input
            type="text"
            className="mu-input"
            placeholder="المصدر (كتاب / تجربة / كورس)"
            value={noteSource}
            onChange={(e) => setNoteSource(e.target.value)}
          />
        </div>

        <div className="mu-inline-form">
          <select
            className="mu-select"
            value={noteStrategyId}
            onChange={(e) => setNoteStrategyId(e.target.value)}
          >
            <option value="">استراتيجية مرتبطة</option>
            {strategies.map((st) => (
              <option key={st.id} value={st.id}>
                {st.title}
              </option>
            ))}
          </select>
          <select
            className="mu-select"
            value={noteStandardId}
            onChange={(e) => setNoteStandardId(e.target.value)}
          >
            <option value="">معيار مرتبط</option>
            {standards.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="mu-input"
            placeholder="تاجات (مفصولة بفاصلة)"
            value={noteTags}
            onChange={(e) => setNoteTags(e.target.value)}
          />
        </div>

        <textarea
          className="mu-textarea"
          rows={4}
          value={noteBody}
          onChange={(e) => setNoteBody(e.target.value)}
          placeholder="اكتب ملاحظة Markdown آمنة... مثال: - قاعدة بسيطة: اربطها بـ [[الالتزام]]"
        />

        <div className="mu-actions">
          <button
            type="button"
            className="mu-btn mu-btn--primary"
            onClick={() => void handleSaveNote()}
            disabled={saving || !noteTitle.trim()}
          >
            {saving ? 'جارٍ الحفظ...' : editingNoteId ? 'تحديث الملاحظة' : 'حفظ ملاحظة جديدة'}
          </button>
          {editingNoteId && (
            <button
              type="button"
              className="mu-btn mu-btn--sm"
              onClick={() => {
                setEditingNoteId(null);
                setNoteTitle('');
                setNoteBody('');
                setNoteSource('');
                setNoteTags('');
              }}
            >
              إلغاء التعديل
            </button>
          )}
        </div>

        <div className="mu-inline-form">
          <select
            className="mu-select"
            aria-label="فلترة حسب الاستراتيجية"
            value={filterStrategyId}
            onChange={(e) => setFilterStrategyId(e.target.value)}
          >
            <option value="all">كل الاستراتيجيات</option>
            {strategies.map((st) => (
              <option key={st.id} value={st.id}>
                {st.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="mu-input"
            placeholder="فلترة بالتاج..."
            value={filterTag}
            onChange={(e) => setFilterTag(e.target.value)}
          />
        </div>

        {filteredNotes.length === 0 ? (
          <p className="mu-empty">لا توجد ملاحظات مطابقة بعد.</p>
        ) : (
          <div className="mu-note-list">
            {filteredNotes.map((n) => (
              <div key={n.id} className="mu-note-card">
                <div className="mu-card-head">
                  <strong>{n.title}</strong>
                  <button
                    type="button"
                    className="mu-btn mu-btn--sm"
                    onClick={() => startEditNote(n)}
                  >
                    تعديل
                  </button>
                </div>
                {n.sourceLabel && <span className="mu-meta">المصدر: {n.sourceLabel}</span>}
                <div className="mu-md-preview">
                  {renderSafeMarkdown(n.bodyMd, handleOpenWikiLink)}
                </div>
                <div className="mu-chips">
                  {n.tagsJson.map((tag) => (
                    <span key={tag} className="mu-chip">
                      #{tag}
                    </span>
                  ))}
                  {n.backlinks.map((bl) => (
                    <button
                      key={bl.id}
                      type="button"
                      className="mu-wikilink"
                      onClick={() => handleOpenWikiLink(bl.slug)}
                    >
                      ↩ {bl.title}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </article>
    </div>
  );
}
