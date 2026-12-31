import { asc } from 'drizzle-orm';
import {
  dailyMuhasabaReports,
  getDb,
  muhasabaBranches,
  muhasabaBranchScores,
  muhasabaStandards,
  muhasabaSubProblems,
  type Database,
} from '@/db';
import { ensureMuhasabaSeeded } from '@/db/seed-muhasaba';
import { computeBranchCoverageStats, computeStandardAverage } from './scoring';

export interface YearlyBranchSummary {
  branchId: string;
  slug: string;
  title: string;
  avgScore: number | null;
  scoredDays: number;
  totalDays: number;
  coveragePct: number;
}

export interface YearlyStandardSummary {
  standardId: string;
  slug: string;
  title: string;
  avgScore: number | null;
  branches: YearlyBranchSummary[];
}

export interface YearlySummaryResult {
  periodPrefix: string; // e.g. '2026' or '2026-12'
  fullEvaluatedDays: number;
  minimalDays: number;
  draftDays: number;
  standards: YearlyStandardSummary[];
  resolvedProblems: Array<{
    id: string;
    title: string;
    openedDate: string;
    resolvedDate: string | null;
  }>;
}

/**
 * Pure aggregator for monthly (`YYYY-MM`) or yearly (`YYYY`) Muhasaba summaries.
 * Strictly excludes `unmentioned`/`not_applicable` from averages and reports
 * `minimalDays` separately so averages stay honest.
 */
export function buildYearlySummaryFromRows(params: {
  periodPrefix: string;
  standards: ReadonlyArray<{ id: string; slug: string; title: string; isArchived: boolean }>;
  branches: ReadonlyArray<{ id: string; standardId: string; slug: string; title: string; isArchived: boolean }>;
  reports: ReadonlyArray<{ id: string; date: string; status: 'draft' | 'evaluated' | 'minimal' }>;
  scores: ReadonlyArray<{
    reportId: string;
    date: string;
    branchId: string;
    state: 'scored' | 'unmentioned' | 'not_applicable';
    score: number | null;
  }>;
  problems: ReadonlyArray<{
    id: string;
    title: string;
    status: 'active' | 'improving' | 'worsened' | 'resolved';
    openedDate: string;
    resolvedDate: string | null;
  }>;
}): YearlySummaryResult {
  const { periodPrefix } = params;
  const periodReports = params.reports.filter((r) => r.date.startsWith(periodPrefix));
  const fullEvaluatedDays = periodReports.filter((r) => r.status === 'evaluated').length;
  const minimalDays = periodReports.filter((r) => r.status === 'minimal').length;
  const draftDays = periodReports.filter((r) => r.status === 'draft').length;
  const totalTrackedDays = Math.max(fullEvaluatedDays, periodReports.length);

  const periodScores = params.scores.filter((s) => s.date.startsWith(periodPrefix));
  const scoresByBranch = new Map<string, Array<{ state: 'scored' | 'unmentioned' | 'not_applicable'; score: number | null }>>();
  for (const s of periodScores) {
    const list = scoresByBranch.get(s.branchId) ?? [];
    list.push({ state: s.state, score: s.score });
    scoresByBranch.set(s.branchId, list);
  }

  const standards: YearlyStandardSummary[] = params.standards
    .filter((st) => !st.isArchived)
    .map((st) => {
      const stBranches = params.branches.filter((b) => b.standardId === st.id && !b.isArchived);
      const branchSummaries: YearlyBranchSummary[] = stBranches.map((br) => {
        const stats = computeBranchCoverageStats(
          scoresByBranch.get(br.id) ?? [],
          totalTrackedDays,
        );
        return {
          branchId: br.id,
          slug: br.slug,
          title: br.title,
          ...stats,
        };
      });

      const allScoredInStd = stBranches.flatMap((br) => scoresByBranch.get(br.id) ?? []);
      return {
        standardId: st.id,
        slug: st.slug,
        title: st.title,
        avgScore: computeStandardAverage(allScoredInStd),
        branches: branchSummaries,
      };
    });

  const resolvedProblems = params.problems
    .filter(
      (p) =>
        p.status === 'resolved' &&
        (p.resolvedDate?.startsWith(periodPrefix) || p.openedDate.startsWith(periodPrefix)),
    )
    .map((p) => ({
      id: p.id,
      title: p.title,
      openedDate: p.openedDate,
      resolvedDate: p.resolvedDate,
    }));

  return {
    periodPrefix,
    fullEvaluatedDays,
    minimalDays,
    draftDays,
    standards,
    resolvedProblems,
  };
}

export async function getMuhasabaYearlySummary(
  periodPrefix: string,
  db: Database = getDb(),
): Promise<YearlySummaryResult> {
  await ensureMuhasabaSeeded(db);
  const [standards, branches, reports, scores, problems] = await Promise.all([
    db.select().from(muhasabaStandards).orderBy(asc(muhasabaStandards.sortOrder)),
    db.select().from(muhasabaBranches).orderBy(asc(muhasabaBranches.sortOrder)),
    db.select().from(dailyMuhasabaReports),
    db.select().from(muhasabaBranchScores),
    db.select().from(muhasabaSubProblems),
  ]);

  return buildYearlySummaryFromRows({
    periodPrefix,
    standards,
    branches,
    reports,
    scores,
    problems,
  });
}
