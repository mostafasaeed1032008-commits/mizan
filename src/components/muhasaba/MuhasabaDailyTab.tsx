'use client';

import { useMemo, useState } from 'react';
import type {
  DailyMuhasabaReportDTO,
  DayEvaluationSummary,
  MinimalCheckinPayload,
  MinimalPrayerChoice,
  MinimalSelfControlChoice,
  MinimalWorkChoice,
  MuhasabaStandardDTO,
} from '@/lib/muhasaba/types';
import { MIN_DAY_CAP_PER_WEEK_DEFAULT } from '@/lib/muhasaba/types';

export interface MuhasabaDailyTabProps {
  dateKey: string;
  report: DailyMuhasabaReportDTO | null;
  standards: MuhasabaStandardDTO[];
  promptText: string;
  evaluationSummary: DayEvaluationSummary | null;
  onSaveDraft: (journalText: string) => Promise<void>;
  onEvaluateAi: (rawAiOutput: string) => Promise<void>;
  onSaveMinimal: (checkin: MinimalCheckinPayload) => Promise<void>;
}

const PRAYER_OPTIONS: ReadonlyArray<{ value: MinimalPrayerChoice; label: string }> = [
  { value: 'done', label: 'تمام' },
  { value: 'partial', label: 'نص' },
  { value: 'missed', label: 'قصّرت' },
];

const WORK_OPTIONS: ReadonlyArray<{ value: MinimalWorkChoice; label: string }> = [
  { value: 'done', label: 'أنجزت' },
  { value: 'little', label: 'قليل' },
  { value: 'no', label: 'لأ' },
];

const SELF_CONTROL_OPTIONS: ReadonlyArray<{ value: MinimalSelfControlChoice; label: string }> = [
  { value: 'clean', label: 'مرتاح/ثابت' },
  { value: 'struggled', label: 'مجاهدة' },
  { value: 'skip', label: 'تخطّي' },
];

function formatSavedTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

export function MuhasabaDailyTab({
  dateKey,
  report,
  standards,
  promptText,
  evaluationSummary,
  onSaveDraft,
  onEvaluateAi,
  onSaveMinimal,
}: MuhasabaDailyTabProps) {
  const [draftText, setDraftText] = useState<string>(report?.journalText ?? '');
  const [syncedDateKey, setSyncedDateKey] = useState<string>(dateKey);
  const [syncedUpdatedAt, setSyncedUpdatedAt] = useState<string>(report?.updatedAt ?? '');
  const [aiReply, setAiReply] = useState('');

  const [prayerChoice, setPrayerChoice] = useState<MinimalPrayerChoice>(
    report?.minimalCheckinJson?.prayers ?? 'done'
  );
  const [workChoice, setWorkChoice] = useState<MinimalWorkChoice>(
    report?.minimalCheckinJson?.workOrStudy ?? 'done'
  );
  const [selfControlChoice, setSelfControlChoice] = useState<MinimalSelfControlChoice>(
    report?.minimalCheckinJson?.selfControl ?? 'skip'
  );

  const [draftBusy, setDraftBusy] = useState(false);
  const [evalBusy, setEvalBusy] = useState(false);
  const [minimalBusy, setMinimalBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  // Sync draft text only when server report changes identity or timestamp
  const currentUpdatedAt = report?.updatedAt ?? '';
  if (syncedDateKey !== dateKey || (currentUpdatedAt && currentUpdatedAt !== syncedUpdatedAt)) {
    setSyncedDateKey(dateKey);
    setSyncedUpdatedAt(currentUpdatedAt);
    setDraftText(report?.journalText ?? '');
    if (report?.minimalCheckinJson) {
      setPrayerChoice(report.minimalCheckinJson.prayers);
      setWorkChoice(report.minimalCheckinJson.workOrStudy);
      setSelfControlChoice(report.minimalCheckinJson.selfControl ?? 'skip');
    }
  }

  const wordCount = useMemo(
    () => (draftText.trim() ? draftText.trim().split(/\s+/).length : 0),
    [draftText]
  );

  const isDirty = draftText !== (report?.journalText ?? '');

  const activeStandardsCount = useMemo(
    () => standards.filter((s) => !s.isArchived).length || 7,
    [standards]
  );

  const branchQuestions = useMemo(
    () =>
      (report?.branchScores ?? [])
        .filter((s) => s.state === 'unmentioned' && s.aiQuestion)
        .map((s) => s.aiQuestion!),
    [report]
  );

  const followUpQuestions = useMemo(() => {
    const merged = [...(report?.followUpQuestionsJson ?? []), ...branchQuestions];
    return Array.from(new Set(merged.map((q) => q.trim()).filter(Boolean)));
  }, [report, branchQuestions]);

  async function handleSaveDraft() {
    setDraftBusy(true);
    setStatus(null);
    try {
      await onSaveDraft(draftText);
      setStatus({ kind: 'ok', text: 'تم حفظ المسودة في قاعدة البيانات ✓' });
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ المسودة' });
    } finally {
      setDraftBusy(false);
    }
  }

  async function handleCopyPrompt() {
    setStatus(null);
    let textToCopy = promptText;
    if (isDirty) {
      setDraftBusy(true);
      try {
        await onSaveDraft(draftText);
        // Ensure latest unsaved draft is injected immediately inside copied text.
        if (report?.journalText && textToCopy.includes(report.journalText)) {
          textToCopy = textToCopy.replace(report.journalText, draftText);
        } else if (draftText.trim() && !textToCopy.includes(draftText.trim())) {
          textToCopy = `${textToCopy}\n\n--- تدوين اليوم ---\n${draftText.trim()}`;
        }
      } catch (err) {
        setStatus({
          kind: 'err',
          text: err instanceof Error ? err.message : 'تعذر حفظ التعديلات قبل النسخ',
        });
        setDraftBusy(false);
        return;
      } finally {
        setDraftBusy(false);
      }
    }
    try {
      await navigator.clipboard.writeText(textToCopy);
      setStatus({
        kind: 'ok',
        text: draftText.trim()
          ? 'تم حفظ ونسخ التدوين + الـPrompt — الصقه في الـAI بتاعك ✓'
          : 'تم نسخ الـPrompt — اكتب تدوينك أولًا عشان التقييم يكون دقيق',
      });
    } catch {
      setStatus({
        kind: 'warn',
        text: 'تعذر النسخ التلقائي — افتح «عرض الـPrompt» وانسخه يدويًا',
      });
    }
  }

  async function handleEvaluate() {
    if (!aiReply.trim()) return;
    setEvalBusy(true);
    setStatus(null);
    try {
      await onEvaluateAi(aiReply);
      setAiReply('');
      setStatus({ kind: 'ok', text: 'تم حفظ التقييم اليومي وتحديث المعايير والمشاكل ✓' });
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : 'رد الـAI غير مطابق' });
    } finally {
      setEvalBusy(false);
    }
  }

  async function handleMinimalSave() {
    setMinimalBusy(true);
    setStatus(null);
    try {
      await onSaveMinimal({
        prayers: prayerChoice,
        workOrStudy: workChoice,
        selfControl: selfControlChoice,
      });
      setStatus({
        kind: 'ok',
        text: 'تم تسجيل يوم الحد الأدنى ✓ (الفروع غير مقيّمة — بدون درجات مُلفّقة)',
      });
    } catch (err) {
      setStatus({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ التسجيل' });
    } finally {
      setMinimalBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {status && (
        <div role={status.kind === 'err' ? 'alert' : 'status'} className={`mu-status is-${status.kind}`}>
          {status.text}
        </div>
      )}

      {/* Collapsible 30-second Minimal Day Check-in */}
      <details className="mu-minimal" open={report?.status === 'minimal'}>
        <summary className="mu-minimal-sum">
          <span>⚡ يوم حد أدنى (30 ثانية)</span>
          <span className="mu-meta">
            {report?.status === 'minimal' ? 'مُسجَّل اليوم ✓' : 'لو اليوم مضغوط'}
          </span>
        </summary>
        <div className="mu-minimal-body">
          <div className="mu-tap-group">
            <span className="mu-tap-label">1) الصلوات</span>
            <div className="mu-tap-row" role="group" aria-label="حالة الصلوات">
              {PRAYER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`mu-tap-btn ${prayerChoice === opt.value ? 'is-selected' : ''}`}
                  onClick={() => setPrayerChoice(opt.value)}
                  aria-pressed={prayerChoice === opt.value}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mu-tap-group">
            <span className="mu-tap-label">2) المذاكرة أو الشغل</span>
            <div className="mu-tap-row" role="group" aria-label="حالة المذاكرة أو الشغل">
              {WORK_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`mu-tap-btn ${workChoice === opt.value ? 'is-selected' : ''}`}
                  onClick={() => setWorkChoice(opt.value)}
                  aria-pressed={workChoice === opt.value}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mu-tap-group">
            <span className="mu-tap-label">3) ضبط النفس (اختياري وخاص 100%)</span>
            <div className="mu-tap-row" role="group" aria-label="حالة ضبط النفس الخاصة">
              {SELF_CONTROL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`mu-tap-btn ${selfControlChoice === opt.value ? 'is-selected' : ''}`}
                  onClick={() => setSelfControlChoice(opt.value)}
                  aria-pressed={selfControlChoice === opt.value}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <p className="mu-empty">
            تبقى الفروع غير مقيّمة (—) بلا درجات مُلفّقة ولا تُحسب صفرًا في المتوسطات — الحد
            الأسبوعي الافتراضي: {MIN_DAY_CAP_PER_WEEK_DEFAULT} أيام في الأسبوع.
          </p>

          <div className="mu-actions">
            <button
              type="button"
              className="mu-btn mu-btn--gold mu-btn--sm"
              onClick={handleMinimalSave}
              disabled={minimalBusy}
            >
              {minimalBusy ? 'جارٍ الحفظ...' : 'حفظ يوم الحد الأدنى'}
            </button>
          </div>
        </div>
      </details>

      {/* 1. Daily Journal Draft + Prompt */}
      <article className="mu-card">
        <div className="mu-card-head">
          <h2 className="mu-card-title">تدوين اليوم</h2>
          <span className="mu-meta">
            {isDirty
              ? 'تعديلات غير محفوظة'
              : wordCount > 0
                ? `${wordCount} كلمة · محفوظ ✓`
                : 'مسودة فارغة'}
            {!isDirty && report?.updatedAt ? ` (${formatSavedTime(report.updatedAt)})` : ''}
          </span>
        </div>

        <textarea
          className="mu-textarea mu-textarea--tall"
          rows={5}
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !draftBusy) {
              e.preventDefault();
              void handleSaveDraft();
            }
          }}
          placeholder="اكتب يومك بصراحة من الفجر للفجر... (Ctrl+Enter للحفظ السريع)"
        />

        <div className="mu-actions">
          <button
            type="button"
            className={`mu-btn ${isDirty || !draftText.trim() ? 'mu-btn--primary' : ''}`}
            onClick={handleSaveDraft}
            disabled={draftBusy}
          >
            {draftBusy ? 'جارٍ الحفظ...' : isDirty ? 'حفظ التعديلات' : 'حفظ'}
          </button>
          <button
            type="button"
            className={`mu-btn ${!isDirty && draftText.trim() ? 'mu-btn--primary' : ''}`}
            onClick={() => void handleCopyPrompt()}
            disabled={draftBusy}
          >
            {isDirty ? 'حفظ ونسخ الـPrompt' : 'نسخ الـPrompt'}
          </button>
        </div>

        <details>
          <summary className="mu-details-sum">عرض الـPrompt</summary>
          <pre className="mu-prompt-pre">{promptText}</pre>
        </details>
      </article>

      {/* 2. Paste AI JSON Reply (collapsible advanced section, T5.3) */}
      <details className="mu-card mu-collapse-card" open={Boolean(aiReply.trim())}>
        <summary className="mu-collapse-sum">
          <h2 className="mu-card-title">لصق رد الـAI (JSON متقدم)</h2>
          <span className="mu-meta">
            {report?.status === 'evaluated'
              ? 'مُقيَّم ✓'
              : report?.status === 'minimal'
                ? 'حد أدنى'
                : 'بانتظار الرد'}
          </span>
        </summary>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 10 }}>
          <textarea
            className="mu-textarea"
            rows={4}
            value={aiReply}
            onChange={(e) => setAiReply(e.target.value)}
            placeholder="الصق رد الـAI كاملًا هنا..."
          />

          <div className="mu-actions">
            <button
              type="button"
              className="mu-btn mu-btn--primary"
              onClick={handleEvaluate}
              disabled={evalBusy || !aiReply.trim()}
            >
              {evalBusy ? 'جارٍ الحفظ...' : 'حفظ التقييم'}
            </button>
          </div>
        </div>
      </details>

      {/* 3. Summary Card */}
      {report && (report.status === 'evaluated' || report.aiSummary || report.tomorrowAction) && (
        <article className="mu-card" aria-label="خلاصة تقييم اليوم">
          <div className="mu-card-head">
            <h2 className="mu-card-title">خلاصة اليوم</h2>
            <span className="mu-meta">
              {evaluationSummary && evaluationSummary.standardsCovered > 0
                ? `${evaluationSummary.standardsCovered}/${activeStandardsCount} معايير`
                : '—'}
            </span>
          </div>

          <div className="mu-summary-grid">
            <div className="mu-stat">
              <div className="mu-stat-label">متوسط الفروع المُقيَّمة</div>
              <div className="mu-stat-value mz-num">
                {evaluationSummary?.avgScore !== null && evaluationSummary?.avgScore !== undefined
                  ? `${evaluationSummary.avgScore}/10`
                  : '—'}
              </div>
            </div>
            <div className="mu-stat">
              <div className="mu-stat-label">تغطية المعايير</div>
              <div className="mu-stat-value mz-num">
                {evaluationSummary ? `${evaluationSummary.standardsCovered}/${activeStandardsCount}` : '—'}
              </div>
            </div>
            <div className="mu-stat">
              <div className="mu-stat-label">حالة اليوم</div>
              <div className="mu-stat-value" style={{ fontSize: '1rem' }}>
                {report.status === 'minimal'
                  ? 'حد أدنى'
                  : evaluationSummary?.isPassing
                    ? 'متزن ✓'
                    : 'يحتاج مراجعة'}
              </div>
            </div>
          </div>

          {report.aiSummary && <div className="mu-callout">{report.aiSummary}</div>}

          {report.whatWorked && (
            <div className="mu-callout is-good">
              <strong>اللي اتعمل فعليًا:</strong> {report.whatWorked}
            </div>
          )}

          {report.biggestExcuse && (
            <div className="mu-callout is-warn">
              <strong>أكبر تبرير / تسويف:</strong> {report.biggestExcuse}
            </div>
          )}

          {followUpQuestions.length > 0 && (
            <details className="mu-callout is-miss">
              <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
                أسئلة الفروع غير المذكورة ({followUpQuestions.length})
              </summary>
              <ul style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                {followUpQuestions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </details>
          )}

          {report.tomorrowAction && (
            <div className="mu-callout is-good">
              <strong>مهمة بكرة الواحدة:</strong> {report.tomorrowAction}
            </div>
          )}
        </article>
      )}
    </div>
  );
}
