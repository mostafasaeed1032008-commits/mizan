'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import { formatMinutesToHHMM, parseHHMM } from '@/lib/time';
import {
  ARABIC_WEEKDAYS,
  WEEKDAY_ORDER_SATURDAY_FIRST,
  type CalendarBlockKind,
  type CalendarBlockRow,
  type SubjectItem,
} from '@/lib/ui-types';

export interface BlockModalDraft {
  editingBlock: CalendarBlockRow | null;
  defaultDate: string;
  defaultStartMin: number;
  defaultEndMin: number;
}

export interface BlockModalProps {
  draft: BlockModalDraft;
  subjects: SubjectItem[];
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    title: string;
    kind: CalendarBlockKind;
    subjectId: string | null;
    date: string | null;
    recurrenceDays: number[] | null;
    startMin: number;
    endMin: number;
    notes: string | null;
  }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function BlockModal({
  draft,
  subjects,
  onClose,
  onSave,
  onDelete,
}: BlockModalProps) {
  const editing = draft.editingBlock;
  const activeSubjects = subjects.filter((s) => !s.isArchived || s.id === editing?.subjectId);

  const [title, setTitle] = useState(editing?.title ?? '');
  const [kind, setKind] = useState<CalendarBlockKind>(editing?.kind ?? 'study_plan');
  const [subjectId, setSubjectId] = useState<string>(editing?.subjectId ?? '');
  const [isRecurring, setIsRecurring] = useState<boolean>(
    Boolean(editing && editing.recurrenceDays && editing.recurrenceDays.length > 0)
  );
  const [date, setDate] = useState<string>(editing?.date ?? draft.defaultDate);
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>(
    editing?.recurrenceDays ?? []
  );
  const initialEndMin = editing?.endMin ?? draft.defaultEndMin;
  const [startHHMM, setStartHHMM] = useState<string>(
    formatMinutesToHHMM(editing?.startMin ?? draft.defaultStartMin)
  );
  const [endAtMidnight, setEndAtMidnight] = useState<boolean>(initialEndMin === 1440);
  const [endHHMM, setEndHHMM] = useState<string>(
    formatMinutesToHHMM(Math.min(1439, initialEndMin))
  );
  const [notes, setNotes] = useState<string>(editing?.notes ?? '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function applyQuickDuration(durationMin: number | 'midnight') {
    if (durationMin === 'midnight') {
      setEndAtMidnight(true);
      setEndHHMM('23:59');
      return;
    }
    try {
      const startM = parseHHMM(startHHMM);
      const nextEnd = startM + durationMin;
      if (nextEnd >= 1440) {
        setEndAtMidnight(true);
        setEndHHMM('23:59');
      } else {
        setEndAtMidnight(false);
        setEndHHMM(formatMinutesToHHMM(nextEnd));
      }
    } catch {
      // ignore if user hasn't typed valid start time yet
    }
  }

  function toggleWeekday(dayIdx: number) {
    setRecurrenceDays((prev) =>
      prev.includes(dayIdx) ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort()
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setErrorMsg('عنوان البلوك أو الدرس مطلوب');
      return;
    }

    let startMin: number;
    let endMin: number;
    try {
      startMin = parseHHMM(startHHMM);
      endMin = endAtMidnight || endHHMM === '24:00' ? 1440 : parseHHMM(endHHMM);
    } catch {
      setErrorMsg('يرجى إدخال وقت بداية ونهاية بصيغة HH:MM صحيحة');
      return;
    }

    if (startMin >= endMin) {
      setErrorMsg('يجب أن يكون وقت النهاية بعد وقت البداية');
      return;
    }

    if (isRecurring && recurrenceDays.length === 0) {
      setErrorMsg('اختر يوماً واحداً على الأقل للتكرار الأسبوعي');
      return;
    }

    setBusy(true);
    try {
      await onSave({
        id: editing?.id,
        title: trimmedTitle,
        kind,
        subjectId: subjectId.trim() ? subjectId : null,
        date: isRecurring ? null : date,
        recurrenceDays: isRecurring ? recurrenceDays : null,
        startMin,
        endMin,
        notes: notes.trim() ? notes.trim() : null,
      });
      onClose();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'تعذر حفظ البلوك');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!editing) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDelete(editing.id);
      onClose();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'تعذر حذف البلوك');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="block-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl mizan-card p-6 space-y-4 max-h-[90vh] overflow-y-auto mizan-scroll"
      >
        <div className="flex items-center justify-between">
          <h2 id="block-modal-title" className="text-lg font-bold">
            {editing ? 'تعديل بلوك / درس' : 'إضافة بلوك مذاكرة أو درس'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="block-title" className="block text-sm font-semibold">
              العنوان
            </label>
            <input
              id="block-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: مراجعة الكيمياء العضوية أو درس الفيزياء"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="block-kind" className="block text-sm font-semibold">
                النوع
              </label>
              <select
                id="block-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as CalendarBlockKind)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2.5 text-sm"
              >
                <option value="study_plan">مذاكرة فردية مخططة (XP)</option>
                <option value="lesson">درس / سنتر (توقف المراقبة)</option>
                <option value="other">نشاط آخر</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="block-subject" className="block text-sm font-semibold">
                المادة
              </label>
              <select
                id="block-subject"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2.5 text-sm"
              >
                <option value="">بدون مادة محددة</option>
                {activeSubjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {kind === 'lesson' && (
            <div className="rounded-xl border tone-purple px-3 py-2 text-xs">
              تتوقف مراقبة تيليجرام تلقائياً خلال موعد الدرس، ولا تُحتسب مدة الدرس ضمن ساعات المذاكرة الفردية (Solo XP).
            </div>
          )}

          {/* One-off vs Weekly Recurrence */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsRecurring(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  !isRecurring
                    ? 'tone-emerald'
                    : 'border-[var(--border-strong)] text-[var(--text-muted)]'
                }`}
              >
                مرة واحدة (تاريخ محدد)
              </button>
              <button
                type="button"
                onClick={() => setIsRecurring(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  isRecurring
                    ? 'tone-purple'
                    : 'border-[var(--border-strong)] text-[var(--text-muted)]'
                }`}
              >
                أسبوعي متكرر
              </button>
            </div>

            {!isRecurring ? (
              <div className="space-y-1">
                <label htmlFor="block-date" className="block text-xs font-semibold text-[var(--text-secondary)]">
                  التاريخ
                </label>
                <input
                  id="block-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-[var(--text-secondary)]">
                  أيام التكرار الأسبوعي
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_ORDER_SATURDAY_FIRST.map((dayIndex) => {
                    const dayName = ARABIC_WEEKDAYS[dayIndex];
                    const selected = recurrenceDays.includes(dayIndex);
                    return (
                      <button
                        key={dayIndex}
                        type="button"
                        onClick={() => toggleWeekday(dayIndex)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer transition ${
                          selected
                            ? 'tone-purple'
                            : 'border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]'
                        }`}
                      >
                        {dayName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Start / End Time + Quick Duration Presets */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="block-start" className="block text-xs font-semibold text-[var(--text-secondary)]">
                  من الساعة
                </label>
                <input
                  id="block-start"
                  type="time"
                  value={startHHMM}
                  onChange={(e) => setStartHHMM(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="block-end" className="block text-xs font-semibold text-[var(--text-secondary)]">
                    إلى الساعة
                  </label>
                  {endAtMidnight && (
                    <span className="text-[10px] font-bold text-[var(--tone-emerald-strong)]">
                      24:00 (منتصف الليل)
                    </span>
                  )}
                </div>
                <input
                  id="block-end"
                  type="time"
                  value={endHHMM}
                  onChange={(e) => {
                    setEndAtMidnight(false);
                    setEndHHMM(e.target.value);
                  }}
                  className={`w-full rounded-xl border bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm tabular-nums ${
                    endAtMidnight ? 'border-emerald-500/60 opacity-75' : 'border-[var(--border-strong)]'
                  }`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" aria-label="اختيار سريع للمدة">
              <span className="text-[11px] text-[var(--text-muted)]">المدة:</span>
              {[30, 45, 60, 90, 120].map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => applyQuickDuration(dur)}
                  className="px-2 py-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] text-[11px] font-semibold tabular-nums cursor-pointer transition"
                >
                  {dur}د
                </button>
              ))}
              <button
                type="button"
                onClick={() => applyQuickDuration('midnight')}
                className={`px-2 py-0.5 rounded-lg border text-[11px] font-semibold tabular-nums cursor-pointer transition ${
                  endAtMidnight
                    ? 'tone-emerald'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                24:00
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="block-notes" className="block text-xs font-semibold text-[var(--text-secondary)]">
              ملاحظات (اختياري)
            </label>
            <textarea
              id="block-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="تفاصيل الدرس أو صفحات المراجعة..."
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-2.5 text-sm"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border tone-red px-3 py-2 text-xs"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            {editing ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="px-3.5 py-2 rounded-xl border tone-red hover:opacity-90 text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>حذف</span>
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'جارٍ الحفظ...' : 'حفظ'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
