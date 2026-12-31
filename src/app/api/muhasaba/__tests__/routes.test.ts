import { describe, expect, it, vi } from 'vitest';

const authMock = vi.hoisted(() => ({ isAuthenticatedRequest: vi.fn() }));
const dayKeyMock = vi.hoisted(() => ({
  resolveMuhasabaDateKey: vi.fn(),
}));
const engineMock = vi.hoisted(() => ({
  MuhasabaValidationError: class MuhasabaValidationError extends Error {
    readonly status = 400;
  },
  MuhasabaNotFoundError: class MuhasabaNotFoundError extends Error {
    readonly status = 404;
  },
  listStandardsWithBranches: vi.fn(),
  createStandard: vi.fn(),
  updateStandard: vi.fn(),
  createBranch: vi.fn(),
  updateBranch: vi.fn(),
  getDailyMuhasabaReport: vi.fn(),
  listPastMuhasabaReports: vi.fn(),
  upsertMuhasabaDraft: vi.fn(),
  applyMuhasabaEvaluation: vi.fn(),
  saveMinimalCheckin: vi.fn(),
  listSubProblems: vi.fn(),
  getResolvedSubProblemsCount: vi.fn(),
  createSubProblem: vi.fn(),
  updateSubProblem: vi.fn(),
  loadHabitsSnapshotForPrompt: vi.fn(),
  importLocalMuhasabaData: vi.fn(),
}));

const consequencesMock = vi.hoisted(() => ({
  applyMaturedRuleChanges: vi.fn(),
  getTodayUrgeStats: vi.fn(),
}));

vi.mock('@/lib/auth', () => authMock);
vi.mock('@/lib/muhasaba/day-key', () => dayKeyMock);
vi.mock('@/lib/muhasaba/engine', () => engineMock);
vi.mock('@/lib/muhasaba/consequences', () => consequencesMock);

import * as standardsRoute from '../standards/route';
import * as branchesRoute from '../branches/route';
import * as reportRoute from '../report/route';
import * as problemsRoute from '../problems/route';
import * as importLocalRoute from '../import-local/route';

function req(url: string, init?: RequestInit): Request {
  return new Request(url, init);
}

describe('/api/muhasaba/* routes', () => {
  it('returns 401 on all 5 routes when unauthenticated', async () => {
    authMock.isAuthenticatedRequest.mockResolvedValue(false);

    const responses = await Promise.all([
      standardsRoute.GET(req('http://localhost/api/muhasaba/standards')),
      standardsRoute.POST(req('http://localhost/api/muhasaba/standards', { method: 'POST', body: '{}' })),
      standardsRoute.PATCH(req('http://localhost/api/muhasaba/standards', { method: 'PATCH', body: '{}' })),
      branchesRoute.POST(req('http://localhost/api/muhasaba/branches', { method: 'POST', body: '{}' })),
      branchesRoute.PATCH(req('http://localhost/api/muhasaba/branches', { method: 'PATCH', body: '{}' })),
      reportRoute.GET(req('http://localhost/api/muhasaba/report')),
      reportRoute.PUT(req('http://localhost/api/muhasaba/report', { method: 'PUT', body: '{}' })),
      reportRoute.POST(req('http://localhost/api/muhasaba/report', { method: 'POST', body: '{}' })),
      problemsRoute.GET(req('http://localhost/api/muhasaba/problems')),
      problemsRoute.POST(req('http://localhost/api/muhasaba/problems', { method: 'POST', body: '{}' })),
      problemsRoute.PATCH(req('http://localhost/api/muhasaba/problems', { method: 'PATCH', body: '{}' })),
      importLocalRoute.POST(req('http://localhost/api/muhasaba/import-local', { method: 'POST', body: '{}' })),
    ]);

    for (const r of responses) {
      expect(r.status).toBe(401);
    }
  });

  it('PATCH /standards and /branches strip slug and return 400 on missing id', async () => {
    authMock.isAuthenticatedRequest.mockResolvedValue(true);
    const stdId = '11111111-1111-4111-8111-111111111111';
    engineMock.updateStandard.mockResolvedValue({ id: stdId, slug: 'worship', title: 'جديد' });
    engineMock.updateBranch.mockResolvedValue({ id: stdId, slug: 'prayer', title: 'جديد' });

    const missingId = await standardsRoute.PATCH(
      req('http://localhost/api/muhasaba/standards', {
        method: 'PATCH',
        body: JSON.stringify({ title: 'بدون معرف' }),
      }),
    );
    expect(missingId.status).toBe(400);

    const stdRes = await standardsRoute.PATCH(
      req('http://localhost/api/muhasaba/standards', {
        method: 'PATCH',
        body: JSON.stringify({ id: stdId, title: 'جديد', slug: 'evil_slug' }),
      }),
    );
    expect(stdRes.status).toBe(200);
    expect(engineMock.updateStandard).toHaveBeenCalledWith(stdId, { title: 'جديد' });

    const brRes = await branchesRoute.PATCH(
      req('http://localhost/api/muhasaba/branches', {
        method: 'PATCH',
        body: JSON.stringify({ id: stdId, title: 'فرع معدل', slug: 'evil_branch' }),
      }),
    );
    expect(brRes.status).toBe(200);
    expect(engineMock.updateBranch).toHaveBeenCalledWith(stdId, { title: 'فرع معدل' });
  });

  it('GET /report returns full prompt payload with resolved Fajr-to-Fajr dateKey', async () => {
    authMock.isAuthenticatedRequest.mockResolvedValue(true);
    dayKeyMock.resolveMuhasabaDateKey.mockResolvedValue({ dateKey: '2026-12-30', fajrMin: 310 });
    engineMock.getDailyMuhasabaReport.mockResolvedValue(null);
    engineMock.listStandardsWithBranches.mockResolvedValue([
      { id: 's1', slug: 'worship', title: 'العبادات', branches: [{ id: 'b1', slug: 'prayer', title: 'الصلاة' }] },
    ]);
    engineMock.listSubProblems.mockResolvedValue([
      { id: 'p1', status: 'resolved', isArchived: true },
      { id: 'p2', status: 'resolved', isArchived: true },
      { id: 'p3', status: 'resolved', isArchived: true },
    ]);
    engineMock.listPastMuhasabaReports.mockResolvedValue([]);
    engineMock.loadHabitsSnapshotForPrompt.mockResolvedValue(['الفجر: تم']);
    consequencesMock.applyMaturedRuleChanges.mockResolvedValue({
      maxRewardedResistsPerDay: 2,
      leisureBalanceMin: 0,
      strictLockUntil: null,
      pendingKaffaraJson: null,
      futureSelfPledge: 'قوم',
      deadManEnabled: true,
      deadManThresholdDays: 2,
      passThresholdPct: 60,
      minStandardsCovered: 4,
      excuseDeadManMonthlyCap: 3,
      minDayCapPerWeek: 2,
      nightCurfewOffsetMin: 30,
      pendingRuleChangesJson: [],
    });
    consequencesMock.getTodayUrgeStats.mockResolvedValue({
      resistsToday: 0,
      rewardedToday: 0,
      slipsToday: 0,
      maxRewardedPerDay: 2,
      cooldownRemainingMin: 0,
    });

    const res = await reportRoute.GET(req('http://localhost/api/muhasaba/report'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.dateKey).toBe('2026-12-30');
    expect(data.fajrMin).toBe(310);
    expect(data.evaluationSummary).toBeNull();
    expect(data.resolvedProblemsCount).toBe(3);
    expect(typeof data.promptText).toBe('string');
    expect(data.promptText).toContain('الفجر: تم');

    engineMock.getDailyMuhasabaReport.mockResolvedValue({
      id: 'r1',
      date: '2026-12-30',
      status: 'evaluated',
      journalText: 'يوم ممتاز',
      branchScores: [{ standardId: 's1', state: 'scored', score: 9 }],
    });
    const evalGetRes = await reportRoute.GET(req('http://localhost/api/muhasaba/report'));
    expect(evalGetRes.status).toBe(200);
    const evalGetData = await evalGetRes.json();
    expect(evalGetData.evaluationSummary).toEqual({
      avgScore: 9,
      pct: 90,
      scoredBranchesCount: 1,
      standardsCovered: 1,
      passesCorePillarGate: true,
      isPassing: true,
    });
  });

  it('POST /report rejects bad action, forwards evaluate/minimal, and maps validation/not-found errors', async () => {
    authMock.isAuthenticatedRequest.mockResolvedValue(true);
    dayKeyMock.resolveMuhasabaDateKey.mockResolvedValue({ dateKey: '2026-12-30', fajrMin: 310 });
    engineMock.listStandardsWithBranches.mockResolvedValue([
      { id: 's1', slug: 'worship', branches: [{ id: 'b1', slug: 'prayer' }] },
    ]);

    const badAction = await reportRoute.POST(
      req('http://localhost/api/muhasaba/report', {
        method: 'POST',
        body: JSON.stringify({ action: 'unknown' }),
      }),
    );
    expect(badAction.status).toBe(400);

    engineMock.applyMuhasabaEvaluation.mockResolvedValue({
      id: 'r1',
      date: '2026-12-30',
      branchScores: [{ standardSlug: 'worship', state: 'scored', score: 8 }],
    });
    const evalRes = await reportRoute.POST(
      req('http://localhost/api/muhasaba/report', {
        method: 'POST',
        body: JSON.stringify({ action: 'evaluate', rawAiOutput: '{}' }),
      }),
    );
    expect(evalRes.status).toBe(200);
    const evalBody = await evalRes.json();
    expect(evalBody.evaluationSummary.avgScore).toBe(8);

    engineMock.applyMuhasabaEvaluation.mockRejectedValue(
      new engineMock.MuhasabaValidationError('JSON غير صالح'),
    );
    const errRes = await reportRoute.POST(
      req('http://localhost/api/muhasaba/report', {
        method: 'POST',
        body: JSON.stringify({ action: 'evaluate', rawAiOutput: 'bad' }),
      }),
    );
    expect(errRes.status).toBe(400);

    engineMock.updateSubProblem.mockRejectedValue(
      new engineMock.MuhasabaNotFoundError('المشكلة غير موجودة'),
    );
    const nfRes = await problemsRoute.PATCH(
      req('http://localhost/api/muhasaba/problems', {
        method: 'PATCH',
        body: JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', status: 'resolved' }),
      }),
    );
    expect(nfRes.status).toBe(404);
  });

  it('POST /import-local rejects non-object body with 400 and forwards valid payload', async () => {
    authMock.isAuthenticatedRequest.mockResolvedValue(true);
    dayKeyMock.resolveMuhasabaDateKey.mockResolvedValue({ dateKey: '2026-12-30', fajrMin: 310 });

    const bad = await importLocalRoute.POST(
      req('http://localhost/api/muhasaba/import-local', {
        method: 'POST',
        body: JSON.stringify(['not', 'an', 'object']),
      }),
    );
    expect(bad.status).toBe(400);

    engineMock.importLocalMuhasabaData.mockResolvedValue({
      importedProblems: 1,
      skippedProblems: 0,
      importedDrafts: 1,
      skippedDrafts: 0,
      importedAnalyses: 1,
      skippedAnalyses: 0,
      importedJournalDays: 1,
      importedJournalEntries: 2,
      skippedJournalEntries: 0,
    });
    const ok = await importLocalRoute.POST(
      req('http://localhost/api/muhasaba/import-local', {
        method: 'POST',
        body: JSON.stringify({ roadmapNodes: [], journalDrafts: {}, aiAnalyses: [], journalEntries: [] }),
      }),
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).importedJournalEntries).toBe(2);
  });
});
