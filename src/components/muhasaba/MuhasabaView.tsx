'use client';

import { useCallback, useEffect, useState } from 'react';
import type { TodayUrgeStats } from '@/lib/muhasaba/consequences';
import type {
  DailyMuhasabaReportDTO,
  DayEvaluationSummary,
  MinimalCheckinPayload,
  MuhasabaStandardDTO,
  MuhasabaSubProblemDTO,
} from '@/lib/muhasaba/types';
import { ConsequencesPanel, type ConsequenceSnapshot } from './ConsequencesPanel';
import { LegacyImportBanner } from './LegacyImportBanner';
import { MuhasabaDailyTab } from './MuhasabaDailyTab';
import { StandardsCirclesTab } from './StandardsCirclesTab';
import { StrategiesTab } from './StrategiesTab';
import { SubProblemsSection } from './SubProblemsSection';
import { YearlySummaryTab } from './YearlySummaryTab';

export interface MuhasabaViewProps {
  todayDateKey?: string;
  onResolvedCountChange?: (count: number) => void;
}

interface ReportApiResponse {
  dateKey: string;
  fajrMin: number;
  report: DailyMuhasabaReportDTO | null;
  standards: MuhasabaStandardDTO[];
  allStandards?: MuhasabaStandardDTO[];
  activeProblems: MuhasabaSubProblemDTO[];
  archivedProblems?: MuhasabaSubProblemDTO[];
  pastReports: DailyMuhasabaReportDTO[];
  promptText: string;
  resolvedProblemsCount: number;
  evaluationSummary?: DayEvaluationSummary | null;
  consequenceState?: ConsequenceSnapshot | null;
  todayUrgeStats?: TodayUrgeStats | null;
  error?: string;
}

export function MuhasabaView({
  todayDateKey,
  onResolvedCountChange,
}: MuhasabaViewProps) {
  const [subTab, setSubTab] = useState<'daily' | 'standards' | 'strategies'>('daily');
  const [showYearly, setShowYearly] = useState(false);
  const [shieldSignal, setShieldSignal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dateKey, setDateKey] = useState(todayDateKey ?? '');
  const [report, setReport] = useState<DailyMuhasabaReportDTO | null>(null);
  const [standards, setStandards] = useState<MuhasabaStandardDTO[]>([]);
  const [allStandards, setAllStandards] = useState<MuhasabaStandardDTO[]>([]);
  const [activeProblems, setActiveProblems] = useState<MuhasabaSubProblemDTO[]>([]);
  const [archivedProblems, setArchivedProblems] = useState<MuhasabaSubProblemDTO[]>([]);
  const [pastReports, setPastReports] = useState<DailyMuhasabaReportDTO[]>([]);
  const [promptText, setPromptText] = useState('');
  const [evaluationSummary, setEvaluationSummary] = useState<DayEvaluationSummary | null>(null);
  const [consequenceState, setConsequenceState] = useState<ConsequenceSnapshot | null>(null);
  const [todayUrgeStats, setTodayUrgeStats] = useState<TodayUrgeStats | null>(null);

  // Single unified bootstrap call (was 5 parallel calls before!)
  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const repRes = await fetch('/api/muhasaba/report');
      const repData = (await repRes.json().catch(() => ({}))) as ReportApiResponse;
      if (!repRes.ok) {
        throw new Error(repData.error || 'تعذر تحميل محرك المحاسبة');
      }

      setDateKey(repData.dateKey);
      setReport(repData.report);
      setStandards(repData.standards ?? []);
      setAllStandards(repData.allStandards ?? repData.standards ?? []);
      setActiveProblems(repData.activeProblems ?? []);
      setArchivedProblems(repData.archivedProblems ?? []);
      setPastReports(repData.pastReports ?? []);
      setPromptText(repData.promptText ?? '');
      if (repData.evaluationSummary !== undefined) {
        setEvaluationSummary(repData.evaluationSummary);
      }
      if (repData.consequenceState !== undefined) {
        setConsequenceState(repData.consequenceState);
      }
      if (repData.todayUrgeStats !== undefined) {
        setTodayUrgeStats(repData.todayUrgeStats);
      }
      onResolvedCountChange?.(repData.resolvedProblemsCount ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات المحاسبة');
    } finally {
      setLoading(false);
    }
  }, [onResolvedCountChange]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadAll, todayDateKey]);

  // Keep logical dateKey fresh if Fajr crosses while tab is hidden (F-03).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadAll();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadAll]);

  // Local-first update on draft save (zero redundant GET round-trips!)
  async function handleSaveDraft(journalText: string) {
    const res = await fetch('/api/muhasaba/report', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateKey, journalText, mode: 'replace' }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      report?: DailyMuhasabaReportDTO;
      error?: string;
    };
    if (!res.ok || !data.report) {
      throw new Error(data.error || 'تعذر حفظ المسودة');
    }
    const previousJournal = report?.journalText ?? '';
    setReport(data.report);
    if (previousJournal && promptText.includes(previousJournal)) {
      setPromptText(promptText.replace(previousJournal, data.report.journalText));
    }
  }

  async function handleEvaluateAi(rawAiOutput: string) {
    const res = await fetch('/api/muhasaba/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateKey, action: 'evaluate', rawAiOutput }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      report?: DailyMuhasabaReportDTO;
      evaluationSummary?: DayEvaluationSummary | null;
      error?: string;
    };
    if (!res.ok || !data.report) {
      throw new Error(data.error || 'تعذر تحليل رد الـAI');
    }
    setReport(data.report);
    setEvaluationSummary(data.evaluationSummary ?? null);
    // Refresh once to pick up any auto-created/archived sub-problems.
    await loadAll();
  }

  async function handleSaveMinimal(checkin: MinimalCheckinPayload) {
    const res = await fetch('/api/muhasaba/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateKey, action: 'minimal', checkin }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      report?: DailyMuhasabaReportDTO;
      evaluationSummary?: DayEvaluationSummary | null;
      error?: string;
    };
    if (!res.ok || !data.report) {
      throw new Error(data.error || 'تعذر حفظ يوم الحد الأدنى');
    }
    setReport(data.report);
    setEvaluationSummary(data.evaluationSummary ?? null);
  }

  return (
    <section className="mu-shell" aria-label="محرك المحاسبة">
      <header className="mu-head">
        <div className="mu-head-main">
          <h1 className="mu-title">المحاسبة</h1>
          {dateKey && (
            <span className="mu-date-badge" title="اليوم المنطقي يُحسب من الفجر للفجر">
              {dateKey}
            </span>
          )}
        </div>
        <button
          type="button"
          className="mu-btn mu-btn--danger mu-btn--sm"
          onClick={() => {
            setSubTab('daily');
            setShieldSignal((n) => n + 1);
          }}
        >
          ⚠️ بدأت أسرح
        </button>
      </header>

      <LegacyImportBanner onImported={loadAll} />

      <div className="mu-subtabs" role="tablist" aria-label="أقسام المحاسبة">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'daily'}
          className={`mu-subtab ${subTab === 'daily' ? 'is-active' : ''}`}
          onClick={() => setSubTab('daily')}
        >
          يومي
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'standards'}
          className={`mu-subtab ${subTab === 'standards' ? 'is-active' : ''}`}
          onClick={() => setSubTab('standards')}
        >
          المعايير والمشاكل
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'strategies'}
          className={`mu-subtab ${subTab === 'strategies' ? 'is-active' : ''}`}
          onClick={() => setSubTab('strategies')}
        >
          الاستراتيجيات
        </button>
      </div>

      {error && (
        <div role="alert" className="mu-status is-err">
          {error}{' '}
          <button type="button" className="mu-btn mu-btn--sm" onClick={() => void loadAll()}>
            إعادة المحاولة
          </button>
        </div>
      )}

      {loading ? (
        <div className="mu-card">
          <p className="mu-empty">جارٍ تحميل بيانات المحاسبة...</p>
        </div>
      ) : (
        <>
          <div className="mu-stack" hidden={subTab !== 'daily'}>
            <MuhasabaDailyTab
              dateKey={dateKey}
              report={report}
              standards={standards}
              promptText={promptText}
              evaluationSummary={evaluationSummary}
              onSaveDraft={handleSaveDraft}
              onEvaluateAi={handleEvaluateAi}
              onSaveMinimal={handleSaveMinimal}
            />
            <ConsequencesPanel
              initialState={consequenceState}
              initialUrgeStats={todayUrgeStats}
              triggerSignal={shieldSignal}
              onStateChange={setConsequenceState}
            />
          </div>

          {subTab === 'strategies' && (
            <StrategiesTab standards={allStandards.length > 0 ? allStandards : standards} />
          )}

          {subTab === 'standards' && (
            <div className="mu-stack">
              <div className="mu-actions">
                <button
                  type="button"
                  className={`mu-btn mu-btn--sm ${showYearly ? 'mu-btn--primary' : ''}`}
                  onClick={() => setShowYearly((prev) => !prev)}
                >
                  {showYearly ? 'إخفاء الملخص السنوي' : 'الملخص الشهري / السنوي'}
                </button>
              </div>
              {showYearly && dateKey && <YearlySummaryTab defaultPeriod={dateKey} />}
              <StandardsCirclesTab
                standards={allStandards.length > 0 ? allStandards : standards}
                report={report}
                onRefresh={loadAll}
              />
              <SubProblemsSection
                activeProblems={activeProblems}
                archivedProblems={archivedProblems}
                pastReports={pastReports}
                standards={allStandards.length > 0 ? allStandards : standards}
                onRefresh={loadAll}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
