import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FutureActionLockedError } from '@/lib/habits-service';
import { MilestonesValidationError } from '@/lib/milestones-service';

const mockIsAuthenticatedRequest = vi.fn<() => Promise<boolean>>();
const mockGetSolveMilestonesState = vi.fn();
const mockCompleteSolveMilestone = vi.fn();
const mockStartNewMilestoneRun = vi.fn();
const mockToggleHabitLog = vi.fn();
const mockToggleTopTask = vi.fn();

vi.mock('@/lib/auth', () => ({
  isAuthenticatedRequest: () => mockIsAuthenticatedRequest(),
}));

vi.mock('@/lib/milestones-service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/milestones-service')>(
    '@/lib/milestones-service'
  );
  return {
    ...actual,
    getSolveMilestonesState: (...args: unknown[]) => mockGetSolveMilestonesState(...args),
    completeSolveMilestone: (...args: unknown[]) => mockCompleteSolveMilestone(...args),
    startNewMilestoneRun: (...args: unknown[]) => mockStartNewMilestoneRun(...args),
  };
});

vi.mock('@/lib/habits-service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/habits-service')>(
    '@/lib/habits-service'
  );
  return {
    ...actual,
    toggleHabitLog: (...args: unknown[]) => mockToggleHabitLog(...args),
    toggleTopTask: (...args: unknown[]) => mockToggleTopTask(...args),
  };
});

import { GET as getMilestones } from '../milestones/route';
import { POST as postMilestoneComplete } from '../milestones/complete/route';
import { POST as postMilestoneReset } from '../milestones/reset/route';
import { POST as postHabitsLog } from '../habits/log/route';
import { PATCH as patchTopTask } from '../tasks/top3/[id]/route';

describe('Milestones & Future-Lock API route handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAuthenticatedRequest.mockResolvedValue(true);
  });

  it('GET /api/milestones enforces auth and returns state', async () => {
    mockIsAuthenticatedRequest.mockResolvedValueOnce(false);
    const unauth = await getMilestones();
    expect(unauth.status).toBe(401);

    mockGetSolveMilestonesState.mockResolvedValueOnce({
      activeRuns: [],
      earnedStickers: [],
      catalogTotal: 32,
      uniqueUnlockedCount: 0,
    });
    const ok = await getMilestones();
    expect(ok.status).toBe(200);
    const json = await ok.json();
    expect(json.catalogTotal).toBe(32);
  });

  it('POST /api/milestones/complete validates auth, body, order errors, and success', async () => {
    mockIsAuthenticatedRequest.mockResolvedValueOnce(false);
    const unauth = await postMilestoneComplete(
      new Request('http://localhost/api/milestones/complete', { method: 'POST', body: '{}' })
    );
    expect(unauth.status).toBe(401);

    mockCompleteSolveMilestone.mockRejectedValueOnce(
      new MilestonesValidationError('أنهِ المرحلة 1 أولاً')
    );
    const badOrder = await postMilestoneComplete(
      new Request('http://localhost/api/milestones/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectId: null, stage: 2 }),
      })
    );
    expect(badOrder.status).toBe(400);

    mockCompleteSolveMilestone.mockResolvedValueOnce({
      state: { activeRuns: [], earnedStickers: [], catalogTotal: 32, uniqueUnlockedCount: 1 },
      run: { id: 'r1', stage1Done: true },
      unlockedSticker: { id: 's1', stickerKey: 'khalasna_1', stage: 1 },
    });
    const ok = await postMilestoneComplete(
      new Request('http://localhost/api/milestones/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectId: null, stage: 1 }),
      })
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).unlockedSticker.stickerKey).toBe('khalasna_1');
  });

  it('POST /api/milestones/reset returns fresh state for authenticated request', async () => {
    mockIsAuthenticatedRequest.mockResolvedValueOnce(false);
    const unauth = await postMilestoneReset(
      new Request('http://localhost/api/milestones/reset', { method: 'POST', body: '{}' })
    );
    expect(unauth.status).toBe(401);

    mockStartNewMilestoneRun.mockResolvedValueOnce({
      activeRuns: [{ id: 'r2', stage1Done: false }],
      earnedStickers: [],
      catalogTotal: 32,
      uniqueUnlockedCount: 1,
    });
    const ok = await postMilestoneReset(
      new Request('http://localhost/api/milestones/reset', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectId: null }),
      })
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).state.activeRuns).toHaveLength(1);
  });

  it('POST /api/habits/log & PATCH /api/tasks/top3/[id] return 403 when FutureActionLockedError is thrown', async () => {
    mockToggleHabitLog.mockRejectedValueOnce(
      new FutureActionLockedError('لا يمكن تسجيل صلاة العشاء قبل أذانها')
    );
    const habitRes = await postHabitsLog(
      new Request('http://localhost/api/habits/log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dateKey: '2026-12-02', habitId: 'h1', completed: true }),
      })
    );
    expect(habitRes.status).toBe(403);

    mockToggleTopTask.mockRejectedValueOnce(
      new FutureActionLockedError('لا يمكن تعليم مهام الغد قبل حلول يومها')
    );
    const taskRes = await patchTopTask(
      new Request('http://localhost/api/tasks/top3/task-1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ completed: true }),
      }),
      { params: Promise.resolve({ id: 'task-1' }) }
    );
    expect(taskRes.status).toBe(403);
  });
});
