'use client';

import { useEffect, useState } from 'react';
import { loadJournalEntries } from '@/lib/journal';
import {
  loadJournalDrafts,
  loadRoadmapNodes,
  loadSavedAiAnalyses,
} from '@/lib/roadmap';
import type { LegacyImportResult } from '@/lib/muhasaba/types';

export interface LegacyImportBannerProps {
  onImported: () => Promise<void> | void;
}

interface DetectedCounts {
  roadmapNodes: number;
  journalDrafts: number;
  aiAnalyses: number;
  journalEntries: number;
}

function readLegacyCounts(): DetectedCounts {
  if (typeof window === 'undefined') {
    return { roadmapNodes: 0, journalDrafts: 0, aiAnalyses: 0, journalEntries: 0 };
  }
  const roadmapNodes = loadRoadmapNodes().length;
  const journalDrafts = Object.values(loadJournalDrafts()).filter(
    (v) => typeof v === 'string' && v.trim().length > 0
  ).length;
  const aiAnalyses = loadSavedAiAnalyses().length;
  const journalEntries = loadJournalEntries().length;
  return { roadmapNodes, journalDrafts, aiAnalyses, journalEntries };
}

export function LegacyImportBanner({ onImported }: LegacyImportBannerProps) {
  const [counts, setCounts] = useState<DetectedCounts | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LegacyImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setCounts(readLegacyCounts());
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  if (dismissed || !counts) return null;

  const total =
    counts.roadmapNodes +
    counts.journalDrafts +
    counts.aiAnalyses +
    counts.journalEntries;

  if (total === 0 && !result) return null;

  async function handleImport() {
    setBusy(true);
    setError(null);
    try {
      const payload = {
        roadmapNodes: loadRoadmapNodes(),
        journalDrafts: loadJournalDrafts(),
        aiAnalyses: loadSavedAiAnalyses(),
        journalEntries: loadJournalEntries(),
      };
      const res = await fetch('/api/muhasaba/import-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as LegacyImportResult & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر استيراد البيانات القديمة');
      }
      setResult(data);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر استيراد البيانات القديمة');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mu-import-banner" aria-label="استيراد بيانات التدوين القديمة">
      {result ? (
        <div className="mu-import-row">
          <div className="mu-meta" style={{ color: 'inherit' }}>
            <strong>تم الاستيراد بأمان ✓</strong> — مشاكل: {result.importedProblems} (تُخطّي{' '}
            {result.skippedProblems}) • مسودات: {result.importedDrafts} • تحليلات:{' '}
            {result.importedAnalyses} • تدوينات: {result.importedJournalEntries} (في{' '}
            {result.importedJournalDays} يوم). النسخة القديمة على جهازك محفوظة كما هي لحين
            تأكيدك في المرحلة 4.
          </div>
          <button
            type="button"
            className="mu-btn mu-btn--sm"
            onClick={() => setDismissed(true)}
          >
            إخفاء
          </button>
        </div>
      ) : (
        <>
          <div className="mu-import-row">
            <div style={{ fontSize: '0.88rem', lineHeight: 1.55 }}>
              <strong>تم العثور على بيانات قديمة محفوظة على جهازك:</strong>{' '}
              {counts.roadmapNodes > 0 ? `مشاكل (${counts.roadmapNodes}) ` : ''}
              {counts.journalDrafts > 0 ? `مسودات (${counts.journalDrafts}) ` : ''}
              {counts.aiAnalyses > 0 ? `تحليلات (${counts.aiAnalyses}) ` : ''}
              {counts.journalEntries > 0 ? `تدوينات (${counts.journalEntries})` : ''}
              <div className="mu-meta" style={{ color: 'inherit', marginTop: 2 }}>
                الاستيراد آمن ويمكن تكراره بدون تكرار بيانات، ولن يُحذف أي مفتاح قديم من المتصفح الآن.
              </div>
            </div>
            <div className="mu-actions">
              <button
                type="button"
                className="mu-btn mu-btn--gold mu-btn--sm"
                onClick={handleImport}
                disabled={busy}
              >
                {busy ? 'جارٍ الاستيراد...' : 'استيراد بياناتي القديمة لقاعدة البيانات'}
              </button>
              <button
                type="button"
                className="mu-btn mu-btn--sm"
                onClick={() => setDismissed(true)}
                disabled={busy}
              >
                لاحقًا
              </button>
            </div>
          </div>
          {error && (
            <div role="alert" className="mu-status is-err">
              {error}
            </div>
          )}
        </>
      )}
    </section>
  );
}
