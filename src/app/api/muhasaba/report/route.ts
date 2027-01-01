import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { resolveMuhasabaDateKey } from '@/lib/muhasaba/day-key';
import {
  applyMaturedRuleChanges,
  getTodayUrgeStats,
} from '@/lib/muhasaba/consequences';
import {
  applyMuhasabaEvaluation,
  getDailyMuhasabaReport,
  listPastMuhasabaReports,
  listStandardsWithBranches,
  listSubProblems,
  loadHabitsSnapshotForPrompt,
  MuhasabaNotFoundError,
  MuhasabaValidationError,
  saveMinimalCheckin,
  upsertMuhasabaDraft,
} from '@/lib/muhasaba/engine';
import { buildMuhasabaPrompt } from '@/lib/muhasaba/prompt';
import { computeDayEvaluationSummary } from '@/lib/muhasaba/scoring';
import type { MinimalCheckinPayload } from '@/lib/muhasaba/types';

export const maxDuration = 60;

function mapError(err: unknown) {
  if (err instanceof MuhasabaValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof MuhasabaNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

export async function GET(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    const requestedDate = url.searchParams.get('date')?.trim() || '';
    const resolved = await resolveMuhasabaDateKey();
    const dateKey = requestedDate || resolved.dateKey;

    const [report, allStandards, allProblems, pastReports, habitsSnapshot, consequenceState] =
      await Promise.all([
        getDailyMuhasabaReport(dateKey),
        listStandardsWithBranches({ includeArchived: true }),
        listSubProblems({ archived: 'all' }),
        listPastMuhasabaReports(30),
        loadHabitsSnapshotForPrompt(dateKey),
        applyMaturedRuleChanges(),
      ]);

    const todayUrgeStats = await getTodayUrgeStats(dateKey, {
      maxRewardedPerDay: consequenceState.maxRewardedResistsPerDay,
    });

    const standards = allStandards
      .filter((s) => !s.isArchived)
      .map((s) => ({ ...s, branches: s.branches.filter((b) => !b.isArchived) }));
    const activeProblems = allProblems.filter((p) => !p.isArchived);
    const archivedProblems = allProblems.filter((p) => p.isArchived);
    const resolvedProblemsCount = allProblems.filter(
      (p) => p.status === 'resolved' || p.isArchived,
    ).length;

    const promptText = buildMuhasabaPrompt({
      dateKey,
      journalText: report?.journalText ?? '',
      standards: standards.map((s) => ({
        slug: s.slug,
        title: s.title,
        description: s.description,
        branches: s.branches.map((b) => ({
          slug: b.slug,
          title: b.title,
          description: b.description,
        })),
      })),
      habitsSnapshot,
      activeProblems: activeProblems.map((p) => ({
        id: p.id,
        title: p.title,
        standardSlug: p.standardSlug ?? null,
        status: p.status,
        progress: p.progress,
      })),
    });

    const standardSlugById = new Map(standards.map((s) => [s.id, s.slug]));
    const evaluationSummary =
      report && report.status === 'evaluated'
        ? computeDayEvaluationSummary({
            branchScores: report.branchScores.map((s) => ({
              standardSlug:
                s.standardSlug ??
                (s.standardId ? (standardSlugById.get(s.standardId) ?? '') : ''),
              state: s.state,
              score: s.score,
            })),
            activeStandardsCount: standards.length,
          })
        : null;

    return NextResponse.json({
      dateKey,
      fajrMin: resolved.fajrMin,
      report,
      evaluationSummary,
      standards,
      allStandards,
      activeProblems,
      archivedProblems,
      pastReports,
      promptText,
      resolvedProblemsCount,
      consequenceState,
      todayUrgeStats,
    });
  } catch (err) {
    return mapError(err);
  }
}

export async function PUT(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  try {
    const rec = body as Record<string, unknown>;
    const dateKey =
      typeof rec.dateKey === 'string' && rec.dateKey.trim()
        ? rec.dateKey.trim()
        : (await resolveMuhasabaDateKey()).dateKey;
    const journalText = typeof rec.journalText === 'string' ? rec.journalText : '';
    const mode = rec.mode === 'append' ? 'append' : 'replace';

    const report = await upsertMuhasabaDraft(dateKey, journalText, mode);
    return NextResponse.json({ report });
  } catch (err) {
    return mapError(err);
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  try {
    const rec = body as Record<string, unknown>;
    const dateKey =
      typeof rec.dateKey === 'string' && rec.dateKey.trim()
        ? rec.dateKey.trim()
        : (await resolveMuhasabaDateKey()).dateKey;

    if (rec.action === 'evaluate') {
      const rawAiOutput = typeof rec.rawAiOutput === 'string' ? rec.rawAiOutput : '';
      const [report, standards] = await Promise.all([
        applyMuhasabaEvaluation(dateKey, rawAiOutput),
        listStandardsWithBranches({ includeArchived: false }),
      ]);
      const evaluationSummary = computeDayEvaluationSummary({
        branchScores: report.branchScores.map((s) => ({
          standardSlug: s.standardSlug ?? '',
          state: s.state,
          score: s.score,
        })),
        activeStandardsCount: standards.length,
      });
      return NextResponse.json({ report, evaluationSummary });
    }

    if (rec.action === 'minimal') {
      const checkin = rec.checkin as MinimalCheckinPayload;
      const report = await saveMinimalCheckin(dateKey, checkin);
      const standards = await listStandardsWithBranches({ includeArchived: false });
      const evaluationSummary = computeDayEvaluationSummary({
        branchScores: [],
        activeStandardsCount: standards.length,
      });
      return NextResponse.json({ report, evaluationSummary });
    }

    return NextResponse.json(
      { error: 'حقل action غير صالح (المسموح: evaluate | minimal).' },
      { status: 400 },
    );
  } catch (err) {
    return mapError(err);
  }
}
