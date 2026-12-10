'use client';

import Image from 'next/image';
import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Lock,
  Moon,
  Send,
  Share2,
  Sun,
} from 'lucide-react';
import {
  computeReportCardMetrics,
  copyPngBlobToClipboard,
  downloadPngBlob,
  formatReportImageFilename,
  renderReportCardToBlob,
  sharePngBlobOrFallback,
  type ReportSubjectBreakdownItem,
} from '@/lib/report-image';
import type { NightlyReportPreviewPayload } from '@/lib/ui-types';

export interface ReportShareCardProps {
  reportPreview: NightlyReportPreviewPayload;
  subjectBreakdown?: ReportSubjectBreakdownItem[];
  defaultTheme?: 'dark' | 'light';
  onSentToTelegram?: () => Promise<void> | void;
}

export function ReportShareCard({
  reportPreview,
  subjectBreakdown = [],
  defaultTheme = 'dark',
  onSentToTelegram,
}: ReportShareCardProps) {
  const [cardTheme, setCardTheme] = useState<'dark' | 'light'>(defaultTheme);
  const [busyAction, setBusyAction] = useState<'share' | 'telegram' | 'copy' | 'download' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const metrics = computeReportCardMetrics(reportPreview, subjectBreakdown);
  const isLight = cardTheme === 'light';

  async function handleShareImage() {
    setFeedback(null);
    setBusyAction('share');
    try {
      const blob = await renderReportCardToBlob(metrics, cardTheme);
      const filename = formatReportImageFilename(metrics.dateKey);
      const outcome = await sharePngBlobOrFallback(
        blob,
        filename,
        `تقرير ميزان — ${metrics.dateKey}`,
        `ملخص المذاكرة اليومي — العدّاد ${metrics.scoreLabel} • الفعلي ${metrics.xpLabel} / ${metrics.targetLabel} (${metrics.percentage}%)`
      );
      if (outcome === 'shared') {
        setFeedback({ kind: 'ok', text: 'تم فتح نافذة مشاركة الصورة بنجاح ✓' });
      } else if (outcome === 'copied') {
        setFeedback({
          kind: 'ok',
          text: 'تم نسخ صورة التقرير ✓ — افتح واتساب واضغط لصق (Ctrl+V)',
        });
      } else if (outcome === 'downloaded') {
        setFeedback({
          kind: 'ok',
          text: 'تم حفظ صورة التقرير PNG ✓ — أرفقها مباشرة في واتساب',
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر تجهيز صورة التقرير',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCopyImage() {
    setFeedback(null);
    setBusyAction('copy');
    try {
      const blob = await renderReportCardToBlob(metrics, cardTheme);
      const copied = await copyPngBlobToClipboard(blob);
      if (copied) {
        setFeedback({
          kind: 'ok',
          text: 'تم نسخ الصورة ✓ — افتح واتساب أو تيليجرام واضغط لصق (Ctrl+V)',
        });
      } else {
        downloadPngBlob(blob, formatReportImageFilename(metrics.dateKey));
        setFeedback({
          kind: 'ok',
          text: 'المتصفح لا يدعم نسخ الصور مباشرة — تم تحميل الصورة PNG بدلاً من ذلك ✓',
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر نسخ صورة التقرير',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDownloadImage() {
    setFeedback(null);
    setBusyAction('download');
    try {
      const blob = await renderReportCardToBlob(metrics, cardTheme);
      downloadPngBlob(blob, formatReportImageFilename(metrics.dateKey));
      setFeedback({ kind: 'ok', text: 'تم تحميل صورة التقرير PNG بنجاح ✓' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحميل صورة التقرير',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendTelegram() {
    setFeedback(null);
    setBusyAction('telegram');
    try {
      const blob = await renderReportCardToBlob(metrics, cardTheme);
      const form = new FormData();
      form.append('dateKey', metrics.dateKey);
      form.append('target', 'both');
      form.append('photo', blob, formatReportImageFilename(metrics.dateKey));

      const res = await fetch('/api/reports/send-telegram', {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        sentToUser?: boolean;
        sentToFriend?: boolean;
        friendPaired?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }

      if (data.sentToUser && data.sentToFriend) {
        setFeedback({
          kind: 'ok',
          text: `تم إرسال اسكرين وتقرير ${metrics.dateKey} إلى تيليجرام (حسابك + الصديق) ✓`,
        });
      } else if (data.sentToUser) {
        setFeedback({
          kind: 'ok',
          text: data.friendPaired
            ? `تم إرسال اسكرين ${metrics.dateKey} لحسابك على تيليجرام ✓`
            : `تم إرسال اسكرين وتقرير ${metrics.dateKey} لحسابك على تيليجرام ✓ (حساب الصديق غير مربوط بعد)`,
        });
      } else if (data.sentToFriend) {
        setFeedback({
          kind: 'ok',
          text: `تم إرسال اسكرين وتقرير ${metrics.dateKey} لحساب الصديق على تيليجرام ✓`,
        });
      }
      await onSentToTelegram?.();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر إرسال التقرير إلى تيليجرام',
      });
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-3">
      {/* Toolbar: Card look toggle & quick instructions */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-[var(--text-secondary)]">
          بطاقة التقرير المينيمال (جاهزة للسكرين شوت)
        </span>
        <div
          role="group"
          aria-label="مظهر بطاقة الاسكرين"
          className="inline-flex rounded-xl bg-[var(--bg-surface-elevated)] p-0.5 border border-[var(--border-subtle)]"
        >
          <button
            type="button"
            onClick={() => setCardTheme('dark')}
            data-testid="report-card-theme-dark"
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
              !isLight
                ? 'bg-[#12231c] text-[#7fc8a9] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Moon className="h-3 w-3" />
            <span>داكن</span>
          </button>
          <button
            type="button"
            onClick={() => setCardTheme('light')}
            data-testid="report-card-theme-light"
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
              isLight
                ? 'bg-white text-emerald-700 shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sun className="h-3 w-3" />
            <span>فاتح</span>
          </button>
        </div>
      </div>

      {/* Minimal Visual Screenshot Card */}
      <div
        data-testid="report-screenshot-card"
        data-card-theme={cardTheme}
        dir="rtl"
        className={`relative overflow-hidden rounded-[26px] border p-5 sm:p-6 space-y-4 transition-colors duration-200 ${
          isLight
            ? 'bg-[#fffdf8] border-[#e3dccb] text-[#13241e] shadow-[0_14px_40px_rgba(19,36,30,0.08)]'
            : 'bg-[#0f1c17] border-[#263b32] text-[#f6f2e7] shadow-[0_18px_46px_rgba(0,0,0,0.45)]'
        }`}
      >
        {/* Subtle Radial Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -end-16 h-64 w-64 rounded-full blur-3xl opacity-35"
          style={{
            background: metrics.isExcused
              ? 'radial-gradient(circle, rgba(245,158,11,0.45), transparent 70%)'
              : 'radial-gradient(circle, rgba(16,185,129,0.45), transparent 70%)',
          }}
        />

        {/* 1. Card Header */}
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Image
              src="/logo.png"
              alt="شعار ميزان"
              width={44}
              height={44}
              className="h-11 w-11 shrink-0 rounded-2xl object-cover shadow-xs ring-1 ring-amber-400/30"
            />
            <div>
              <div className="font-extrabold text-base sm:text-lg leading-tight">
                ميزان • التقرير اليومي
              </div>
              <div
                className={`text-xs font-medium tabular-nums ${
                  isLight ? 'text-[#6b7a72]' : 'text-[#9aaba2]'
                }`}
              >
                {metrics.arabicDateLabel} • {metrics.dateKey}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {metrics.reportSent && (
              <span
                className={`px-2.5 py-1 rounded-full border text-[11px] font-bold flex items-center gap-1 ${
                  isLight
                    ? 'bg-[#f1ebdd] border-[#e3dccb] text-[#33473f]'
                    : 'bg-[#172a23]/90 border-[#2b4438] text-[#e7efe9]'
                }`}
              >
                <Lock className="h-3 w-3" />
                معتمد
              </span>
            )}
            <span
              className={`px-3 py-1 rounded-full border text-xs font-bold ${
                metrics.isExcused
                  ? isLight
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-amber-500/15 border-amber-400/45 text-amber-200'
                  : isLight
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
              }`}
            >
              {metrics.isExcused ? '● يوم عذر' : '● يوم التزام'}
            </span>
          </div>
        </div>

        {/* Excuse Reason Banner */}
        {metrics.isExcused && (
          <div
            className={`relative rounded-2xl border px-3.5 py-2 text-xs font-semibold ${
              isLight
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
            }`}
          >
            سبب العذر: {metrics.excuseReason ?? 'عذر مسجل'}
          </div>
        )}

        {/* 2. Hero counter + real study time (both visible, never conflated) */}
        <div
          className={`relative rounded-2xl border p-4 sm:p-5 space-y-3 ${
            isLight
              ? 'bg-[#f1ebdd]/90 border-[#e3dccb]'
              : 'bg-[#12231c]/90 border-[#2b4438]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-xs sm:text-sm font-bold ${
                isLight ? 'text-[#33473f]' : 'text-[#d3dcd6]'
              }`}
            >
              عدّاد المذاكرة
            </span>
            <span
              dir="ltr"
              className={`px-2.5 py-0.5 rounded-full border text-xs font-extrabold tabular-nums ${
                metrics.isExcused
                  ? isLight
                    ? 'bg-amber-100 border-amber-300 text-amber-800'
                    : 'bg-amber-500/15 border-amber-400/45 text-amber-200'
                  : isLight
                    ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                    : 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
              }`}
            >
              {metrics.percentage}%
            </span>
          </div>

          <div className="text-4xl sm:text-5xl font-extrabold tracking-tight tabular-nums" dir="ltr">
            {metrics.scoreLabel}
          </div>

          <div
            className={`flex flex-wrap items-center justify-between gap-1.5 text-xs font-semibold tabular-nums ${
              isLight ? 'text-[#33473f]' : 'text-[#d3dcd6]'
            }`}
          >
            <span>
              الفعلي <span dir="ltr">{metrics.xpLabel}</span> /{' '}
              <span dir="ltr">{metrics.targetLabel}</span>
            </span>
            <span className={isLight ? 'text-[#6b7a72]' : 'text-[#9aaba2]'}>
              الهدية والمضاعفة داخل العدّاد فقط
            </span>
          </div>

          <div
            className={`h-3 w-full rounded-full overflow-hidden ${
              isLight ? 'bg-[#e3dccb]' : 'bg-white/10'
            }`}
          >
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${metrics.barPercentage}%`,
                background: metrics.isExcused
                  ? 'linear-gradient(90deg, #e2b45c, #b07a22)'
                  : 'linear-gradient(90deg, #7fc8a9, #1f5c46)',
              }}
            />
          </div>
        </div>

        {/* 3. Studied Subjects Breakdown Chips (optional when > 0s recorded) */}
        {metrics.subjects.length > 0 && (
          <div className="relative flex flex-wrap items-center gap-2">
            {metrics.subjects.map((subj) => (
              <span
                key={subj.subjectId ?? '__general__'}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-bold tabular-nums ${
                  isLight
                    ? 'bg-[#f1ebdd] border-[#e3dccb] text-[#33473f]'
                    : 'bg-[#12231c] border-[#2b4438] text-[#e7efe9]'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: subj.color }}
                />
                <span>{subj.name}</span>
                <span className={isLight ? 'text-[#6b7a72]' : 'text-[#9aaba2]'}>
                  {subj.timeLabel}
                </span>
              </span>
            ))}
          </div>
        )}

        {/* 4. Three Study Blocks Grid */}
        <div className="relative grid grid-cols-3 gap-2.5">
          {metrics.blocks.map((blk) => (
            <div
              key={blk.code}
              className={`rounded-2xl border p-3 space-y-2 ${
                isLight
                  ? 'bg-[#f1ebdd]/90 border-[#e3dccb]'
                  : 'bg-[#12231c]/90 border-[#2b4438]'
              }`}
            >
              <div>
                <div
                  className={`text-xs font-bold ${
                    isLight ? 'text-[#33473f]' : 'text-[#e7efe9]'
                  }`}
                >
                  {blk.title}
                </div>
                <div
                  className={`text-[10px] font-medium ${
                    isLight ? 'text-[#6b7a72]' : 'text-[#9aaba2]'
                  }`}
                >
                  {blk.subtitle}
                </div>
              </div>
              <div className="text-lg sm:text-xl font-extrabold tabular-nums">
                {blk.minutes} <span className="text-xs font-semibold opacity-75">د</span>
              </div>
              <div
                className={`h-1.5 w-full rounded-full overflow-hidden ${
                  isLight ? 'bg-[#e3dccb]' : 'bg-white/10'
                }`}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${blk.minutes > 0 ? Math.max(8, blk.sharePct) : 0}%`,
                    backgroundColor: blk.color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>

        {/* Optional Extra Minutes beyond Blocks 1-3 */}
        {metrics.extraMinutes > 0 && (
          <div
            className={`relative text-xs font-semibold tabular-nums ${
              isLight ? 'text-[#33473f]' : 'text-[#9aaba2]'
            }`}
          >
            + وقت إضافي خارج البلوكات (1–3): {metrics.extraMinutes} دقيقة
          </div>
        )}

        {/* 5. Integrity & Schedule Row */}
        <div
          className={`relative rounded-2xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
            isLight
              ? 'bg-[#f1ebdd]/90 border-[#e3dccb] text-[#33473f]'
              : 'bg-[#12231c]/90 border-[#2b4438] text-[#d3dcd6]'
          }`}
        >
          <span className="font-semibold tabular-nums">
            ☀️ استيقاظ {metrics.wakeLabel} • 🌙 نوم {metrics.sleepLabel}
          </span>
          <span
            className={`font-bold tabular-nums ${
              metrics.neglectCount > 0
                ? isLight
                  ? 'text-red-700'
                  : 'text-red-300'
                : isLight
                  ? 'text-emerald-700'
                  : 'text-emerald-300'
            }`}
          >
            {metrics.neglectSummaryText}
            {metrics.manualTotalMinutes > 0 ? ` • تعديل +${metrics.manualTotalMinutes}د` : ''}
          </span>
        </div>

        {/* Condensed Neglect Lines if any */}
        {metrics.neglectItems.length > 0 && (
          <div
            className={`relative space-y-1 text-xs ${
              isLight ? 'text-red-700' : 'text-red-300'
            }`}
          >
            {metrics.neglectItems.slice(0, 2).map((item, idx) => (
              <div key={`${item.timeLabel}-${idx}`} className="truncate tabular-nums">
                • {item.timeLabel} ({item.blockLabel}) — {item.minutesMissed} د: {item.reason}
              </div>
            ))}
          </div>
        )}

        {/* Quiet Footer */}
        <div
          className={`relative text-center text-[10px] font-semibold tracking-wide ${
            isLight ? 'text-[#9aaba2]' : 'text-[#6b7a72]'
          }`}
        >
          ميزان • mizan-accountability.vercel.app
        </div>
      </div>

      {/* Screenshot Action Strip */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleShareImage()}
          data-testid="report-share-image-btn"
          className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs"
        >
          <Share2 className="h-4 w-4" />
          <span>{busyAction === 'share' ? 'جارٍ التجهيز...' : 'مشاركة كاسكرين (واتساب)'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleSendTelegram()}
          data-testid="report-send-telegram-btn"
          className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{busyAction === 'telegram' ? 'جارٍ الإرسال...' : 'إرسال لتيليجرام'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleCopyImage()}
          data-testid="report-copy-image-btn"
          className="px-3.5 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
        >
          {feedback?.kind === 'ok' && feedback.text.includes('نسخ') ? (
            <Check className="h-3.5 w-3.5 text-[var(--tone-emerald-strong)]" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{busyAction === 'copy' ? 'جارٍ النسخ...' : 'نسخ الصورة'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleDownloadImage()}
          data-testid="report-download-image-btn"
          className="px-3.5 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 text-[var(--tone-blue-strong)]" />
          <span>{busyAction === 'download' ? 'جارٍ التحميل...' : 'حفظ PNG'}</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          data-testid="report-image-feedback"
          className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
            feedback.kind === 'ok' ? 'tone-emerald' : 'tone-red'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
