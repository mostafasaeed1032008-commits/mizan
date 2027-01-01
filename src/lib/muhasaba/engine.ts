import { and, asc, desc, eq, inArray, ne, notInArray } from 'drizzle-orm';
import {
  dailyMuhasabaReports,
  getDb,
  habitLogs,
  habits,
  muhasabaBranches,
  muhasabaBranchScores,
  muhasabaStandards,
  muhasabaSubProblems,
  prayerDays,
  type Database,
} from '@/db';
import { ensureMuhasabaSeeded } from '@/db/seed-muhasaba';
import { isUniqueViolation } from '@/db/uow';
import { parseMuhasabaAiResponse } from './prompt';
import type {
  DailyMuhasabaReportDTO,
  LegacyImportPayload,
  LegacyImportResult,
  MinimalCheckinPayload,
  MuhasabaBranchDTO,
  MuhasabaBranchScoreDTO,
  MuhasabaProblemStatus,
  MuhasabaStandardDTO,
  MuhasabaSubProblemDTO,
} from './types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_PROBLEM_STATUSES = new Set<MuhasabaProblemStatus>([
  'active',
  'improving',
  'worsened',
  'resolved',
]);

/** Error thrown when Muhasaba API/engine inputs fail validation (HTTP 400). */
export class MuhasabaValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'MuhasabaValidationError';
  }
}

/** Error thrown when a requested standard, branch, report, or sub-problem is missing (HTTP 404). */
export class MuhasabaNotFoundError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = 'MuhasabaNotFoundError';
  }
}

/** Error thrown when a unique constraint or state transition conflicts (HTTP 409). */
export class MuhasabaConflictError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = 'MuhasabaConflictError';
  }
}

function assertValidUuid(id: string, label: string): void {
  if (!UUID_RE.test(id)) {
    throw new MuhasabaValidationError(`معرّف ${label} غير صالح.`);
  }
}

function assertValidDateKey(dateKey: string): void {
  if (!DATE_KEY_RE.test(dateKey)) {
    throw new MuhasabaValidationError(`تاريخ غير صالح "${dateKey}" (المتوقع YYYY-MM-DD).`);
  }
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function slugifyTitle(title: string, prefix: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const suffix = Math.random().toString(36).slice(2, 8);
  return ascii ? `${prefix}_${ascii}_${suffix}` : `${prefix}_${Date.now().toString(36)}_${suffix}`;
}

function mapBranchRow(row: typeof muhasabaBranches.$inferSelect): MuhasabaBranchDTO {
  return {
    id: row.id,
    standardId: row.standardId,
    slug: row.slug,
    title: row.title,
    description: row.description,
    sortOrder: row.sortOrder,
    isArchived: row.isArchived,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapStandardRow(
  row: typeof muhasabaStandards.$inferSelect,
  branches: MuhasabaBranchDTO[],
): MuhasabaStandardDTO {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    colorToken: row.colorToken,
    sortOrder: row.sortOrder,
    isArchived: row.isArchived,
    branches,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapProblemRow(
  row: typeof muhasabaSubProblems.$inferSelect,
  standardById?: Map<string, typeof muhasabaStandards.$inferSelect>,
): MuhasabaSubProblemDTO {
  const std = row.standardId ? standardById?.get(row.standardId) : undefined;
  return {
    id: row.id,
    title: row.title,
    standardId: row.standardId,
    standardSlug: std?.slug ?? null,
    standardTitle: std?.title ?? null,
    status: row.status,
    progress: row.progress,
    openedDate: row.openedDate,
    resolvedDate: row.resolvedDate,
    isArchived: row.isArchived,
    notes: row.notes,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapReportRow(
  row: typeof dailyMuhasabaReports.$inferSelect,
  scores: MuhasabaBranchScoreDTO[],
): DailyMuhasabaReportDTO {
  return {
    id: row.id,
    date: row.date,
    entryMode: row.entryMode,
    minimalCheckinJson: row.minimalCheckinJson ?? null,
    journalText: row.journalText,
    aiSummary: row.aiSummary,
    whatWorked: row.whatWorked,
    biggestExcuse: row.biggestExcuse,
    tomorrowAction: row.tomorrowAction,
    priorityStandardId: row.priorityStandardId,
    followUpQuestionsJson: Array.isArray(row.followUpQuestionsJson)
      ? row.followUpQuestionsJson
      : [],
    rawAiJson: row.rawAiJson ?? null,
    status: row.status,
    branchScores: scores,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

async function hydrateBranchScores(
  scoreRows: Array<typeof muhasabaBranchScores.$inferSelect>,
  db: Database,
): Promise<MuhasabaBranchScoreDTO[]> {
  if (scoreRows.length === 0) return [];
  const [branchRows, stdRows] = await Promise.all([
    db.select().from(muhasabaBranches),
    db.select().from(muhasabaStandards),
  ]);
  const branchById = new Map(branchRows.map((b) => [b.id, b]));
  const stdById = new Map(stdRows.map((s) => [s.id, s]));

  return scoreRows.map((s) => {
    const branch = branchById.get(s.branchId);
    const std = branch ? stdById.get(branch.standardId) : undefined;
    return {
      id: s.id,
      reportId: s.reportId,
      date: s.date,
      branchId: s.branchId,
      branchSlug: branch?.slug,
      branchTitle: branch?.title,
      standardId: branch?.standardId,
      standardSlug: std?.slug,
      state: s.state,
      score: s.state === 'scored' ? s.score : null,
      note: s.note,
      aiQuestion: s.aiQuestion,
    };
  });
}

export async function listStandardsWithBranches(
  options: { db?: Database; includeArchived?: boolean } = {},
): Promise<MuhasabaStandardDTO[]> {
  const db = options.db ?? getDb();
  const includeArchived = Boolean(options.includeArchived);
  await ensureMuhasabaSeeded(db);

  const [stdRows, brRows] = await Promise.all([
    db.select().from(muhasabaStandards).orderBy(asc(muhasabaStandards.sortOrder)),
    db.select().from(muhasabaBranches).orderBy(asc(muhasabaBranches.sortOrder)),
  ]);

  const branchesByStd = new Map<string, MuhasabaBranchDTO[]>();
  for (const br of brRows) {
    if (!includeArchived && br.isArchived) continue;
    const list = branchesByStd.get(br.standardId) ?? [];
    list.push(mapBranchRow(br));
    branchesByStd.set(br.standardId, list);
  }

  return stdRows
    .filter((s) => includeArchived || !s.isArchived)
    .map((s) => mapStandardRow(s, branchesByStd.get(s.id) ?? []));
}

export async function createStandard(
  input: {
    title: string;
    description?: string;
    colorToken?: string;
    sortOrder?: number;
    slug?: string;
  },
  db: Database = getDb(),
): Promise<MuhasabaStandardDTO> {
  await ensureMuhasabaSeeded(db);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) {
    throw new MuhasabaValidationError('عنوان المعيار مطلوب.');
  }

  const slugCandidate =
    typeof input.slug === 'string' && input.slug.trim()
      ? input.slug.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
      : slugifyTitle(title, 'std');

  let created: typeof muhasabaStandards.$inferSelect;
  try {
    [created] = await db
      .insert(muhasabaStandards)
      .values({
        slug: slugCandidate,
        title,
        description: typeof input.description === 'string' ? input.description.trim() : '',
        colorToken:
          typeof input.colorToken === 'string' && input.colorToken.trim()
            ? input.colorToken.trim()
            : 'emerald',
        sortOrder: Number.isFinite(input.sortOrder) ? Math.trunc(input.sortOrder!) : 50,
      })
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new MuhasabaConflictError('يوجد معيار بنفس المعرّف (slug) بالفعل.');
    }
    throw error;
  }

  return mapStandardRow(created, []);
}

export async function updateStandard(
  id: string,
  patch: {
    title?: string;
    description?: string;
    colorToken?: string;
    sortOrder?: number;
    isArchived?: boolean;
  },
  db: Database = getDb(),
): Promise<MuhasabaStandardDTO> {
  assertValidUuid(id, 'المعيار');
  await ensureMuhasabaSeeded(db);

  // Intentionally omit `slug` so historical scores remain anchored forever.
  const updates: Partial<typeof muhasabaStandards.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (patch.title !== undefined) {
    const trimmed = typeof patch.title === 'string' ? patch.title.trim() : '';
    if (!trimmed) throw new MuhasabaValidationError('عنوان المعيار لا يمكن أن يكون فارغًا.');
    updates.title = trimmed;
  }
  if (patch.description !== undefined) {
    updates.description = typeof patch.description === 'string' ? patch.description.trim() : '';
  }
  if (patch.colorToken !== undefined && typeof patch.colorToken === 'string' && patch.colorToken.trim()) {
    updates.colorToken = patch.colorToken.trim();
  }
  if (patch.sortOrder !== undefined) {
    if (!Number.isFinite(patch.sortOrder)) {
      throw new MuhasabaValidationError('ترتيب المعيار غير صالح.');
    }
    updates.sortOrder = Math.trunc(patch.sortOrder);
  }
  if (patch.isArchived !== undefined) {
    updates.isArchived = Boolean(patch.isArchived);
  }

  const [updated] = await db
    .update(muhasabaStandards)
    .set(updates)
    .where(eq(muhasabaStandards.id, id))
    .returning();

  if (!updated) {
    throw new MuhasabaNotFoundError('المعيار غير موجود.');
  }

  const branches = await db
    .select()
    .from(muhasabaBranches)
    .where(eq(muhasabaBranches.standardId, updated.id))
    .orderBy(asc(muhasabaBranches.sortOrder));

  return mapStandardRow(updated, branches.map(mapBranchRow));
}

export async function createBranch(
  input: {
    standardId: string;
    title: string;
    description?: string;
    sortOrder?: number;
    slug?: string;
  },
  db: Database = getDb(),
): Promise<MuhasabaBranchDTO> {
  assertValidUuid(input.standardId, 'المعيار');
  await ensureMuhasabaSeeded(db);

  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) {
    throw new MuhasabaValidationError('عنوان الفرع مطلوب.');
  }

  const [std] = await db
    .select()
    .from(muhasabaStandards)
    .where(eq(muhasabaStandards.id, input.standardId))
    .limit(1);
  if (!std) {
    throw new MuhasabaNotFoundError('المعيار الأب غير موجود.');
  }

  const slugCandidate =
    typeof input.slug === 'string' && input.slug.trim()
      ? input.slug.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
      : slugifyTitle(title, 'br');

  let created: typeof muhasabaBranches.$inferSelect;
  try {
    [created] = await db
      .insert(muhasabaBranches)
      .values({
        standardId: input.standardId,
        slug: slugCandidate,
        title,
        description: typeof input.description === 'string' ? input.description.trim() : '',
        sortOrder: Number.isFinite(input.sortOrder) ? Math.trunc(input.sortOrder!) : 50,
      })
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new MuhasabaConflictError('يوجد فرع بنفس المعرّف (slug) بالفعل.');
    }
    throw error;
  }

  return mapBranchRow(created);
}

export async function updateBranch(
  id: string,
  patch: {
    title?: string;
    description?: string;
    sortOrder?: number;
    isArchived?: boolean;
  },
  db: Database = getDb(),
): Promise<MuhasabaBranchDTO> {
  assertValidUuid(id, 'الفرع');
  await ensureMuhasabaSeeded(db);

  // Intentionally omit `slug` so historical scores remain anchored forever.
  const updates: Partial<typeof muhasabaBranches.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (patch.title !== undefined) {
    const trimmed = typeof patch.title === 'string' ? patch.title.trim() : '';
    if (!trimmed) throw new MuhasabaValidationError('عنوان الفرع لا يمكن أن يكون فارغًا.');
    updates.title = trimmed;
  }
  if (patch.description !== undefined) {
    updates.description = typeof patch.description === 'string' ? patch.description.trim() : '';
  }
  if (patch.sortOrder !== undefined) {
    if (!Number.isFinite(patch.sortOrder)) {
      throw new MuhasabaValidationError('ترتيب الفرع غير صالح.');
    }
    updates.sortOrder = Math.trunc(patch.sortOrder);
  }
  if (patch.isArchived !== undefined) {
    updates.isArchived = Boolean(patch.isArchived);
  }

  const [updated] = await db
    .update(muhasabaBranches)
    .set(updates)
    .where(eq(muhasabaBranches.id, id))
    .returning();

  if (!updated) {
    throw new MuhasabaNotFoundError('الفرع غير موجود.');
  }

  return mapBranchRow(updated);
}

export async function getDailyMuhasabaReport(
  dateKey: string,
  db: Database = getDb(),
): Promise<DailyMuhasabaReportDTO | null> {
  assertValidDateKey(dateKey);
  await ensureMuhasabaSeeded(db);

  const [row] = await db
    .select()
    .from(dailyMuhasabaReports)
    .where(eq(dailyMuhasabaReports.date, dateKey))
    .limit(1);

  if (!row) return null;

  const scoreRows = await db
    .select()
    .from(muhasabaBranchScores)
    .where(eq(muhasabaBranchScores.reportId, row.id));

  const hydratedScores = await hydrateBranchScores(scoreRows, db);
  return mapReportRow(row, hydratedScores);
}

export async function listPastMuhasabaReports(
  limit: number = 30,
  db: Database = getDb(),
): Promise<DailyMuhasabaReportDTO[]> {
  await ensureMuhasabaSeeded(db);
  const safeLimit = Math.max(1, Math.min(90, Math.trunc(limit)));

  const rows = await db
    .select()
    .from(dailyMuhasabaReports)
    .orderBy(desc(dailyMuhasabaReports.date))
    .limit(safeLimit);

  if (rows.length === 0) return [];

  const reportIds = rows.map((r) => r.id);
  const allScores = await db
    .select()
    .from(muhasabaBranchScores)
    .where(inArray(muhasabaBranchScores.reportId, reportIds));
  const hydratedAll = await hydrateBranchScores(allScores, db);
  const scoresByReport = new Map<string, MuhasabaBranchScoreDTO[]>();
  for (const s of hydratedAll) {
    const list = scoresByReport.get(s.reportId) ?? [];
    list.push(s);
    scoresByReport.set(s.reportId, list);
  }

  return rows.map((row) => mapReportRow(row, scoresByReport.get(row.id) ?? []));
}

export async function upsertMuhasabaDraft(
  dateKey: string,
  journalText: string,
  mode: 'replace' | 'append' = 'replace',
  db: Database = getDb(),
): Promise<DailyMuhasabaReportDTO> {
  assertValidDateKey(dateKey);
  await ensureMuhasabaSeeded(db);

  const nextText = typeof journalText === 'string' ? journalText : '';
  const now = new Date();

  const [existing] = await db
    .select()
    .from(dailyMuhasabaReports)
    .where(eq(dailyMuhasabaReports.date, dateKey))
    .limit(1);

  if (!existing) {
    const [created] = await db
      .insert(dailyMuhasabaReports)
      .values({
        date: dateKey,
        entryMode: 'full_ai',
        journalText: nextText,
        status: 'draft',
        followUpQuestionsJson: [],
        updatedAt: now,
      })
      .returning();
    return mapReportRow(created, []);
  }

  const combinedText =
    mode === 'append'
      ? [existing.journalText.trim(), nextText.trim()].filter(Boolean).join('\n\n')
      : nextText;

  // Never downgrade an already-evaluated day back to 'draft' or touch its scores.
  const preservedStatus = existing.status === 'evaluated' ? 'evaluated' : existing.status;

  const [updated] = await db
    .update(dailyMuhasabaReports)
    .set({
      journalText: combinedText,
      status: preservedStatus,
      updatedAt: now,
    })
    .where(eq(dailyMuhasabaReports.id, existing.id))
    .returning();

  const scoreRows = await db
    .select()
    .from(muhasabaBranchScores)
    .where(eq(muhasabaBranchScores.reportId, updated.id));
  const hydratedScores = await hydrateBranchScores(scoreRows, db);
  return mapReportRow(updated, hydratedScores);
}

export async function applyMuhasabaEvaluation(
  dateKey: string,
  rawAiOutput: string,
  db: Database = getDb(),
): Promise<DailyMuhasabaReportDTO> {
  assertValidDateKey(dateKey);
  await ensureMuhasabaSeeded(db);

  const [stdRows, branchRows] = await Promise.all([
    db.select().from(muhasabaStandards),
    db.select().from(muhasabaBranches),
  ]);

  const stdBySlug = new Map(stdRows.map((s) => [s.slug, s]));
  const branchBySlug = new Map(branchRows.map((b) => [b.slug, b]));

  // Strictly validate BEFORE performing any database mutation.
  const parsed = parseMuhasabaAiResponse(
    rawAiOutput,
    new Set(branchBySlug.keys()),
    new Set(stdBySlug.keys()),
  );
  if (!parsed.ok) {
    throw new MuhasabaValidationError(parsed.error);
  }

  const ai = parsed.value;
  const now = new Date();
  const priorityStandardId = ai.priorityStandardSlug
    ? (stdBySlug.get(ai.priorityStandardSlug)?.id ?? null)
    : null;
  const followUpQuestions = ai.branches
    .filter((b) => b.state === 'unmentioned' && b.question)
    .map((b) => b.question!);

  const [existing] = await db
    .select()
    .from(dailyMuhasabaReports)
    .where(eq(dailyMuhasabaReports.date, dateKey))
    .limit(1);

  let reportRow: typeof dailyMuhasabaReports.$inferSelect;
  if (existing) {
    const [updated] = await db
      .update(dailyMuhasabaReports)
      .set({
        entryMode: 'full_ai',
        // Clear any prior minimal check-in payload when upgrading to a full evaluation (E-07).
        minimalCheckinJson: null,
        aiSummary: ai.summary || null,
        whatWorked: ai.whatWorked || null,
        biggestExcuse: ai.biggestExcuse || null,
        tomorrowAction: ai.tomorrowAction || null,
        priorityStandardId,
        followUpQuestionsJson: followUpQuestions,
        rawAiJson: ai.rawJson,
        status: 'evaluated',
        updatedAt: now,
      })
      .where(eq(dailyMuhasabaReports.id, existing.id))
      .returning();
    reportRow = updated;
  } else {
    const [created] = await db
      .insert(dailyMuhasabaReports)
      .values({
        date: dateKey,
        entryMode: 'full_ai',
        minimalCheckinJson: null,
        journalText: '',
        aiSummary: ai.summary || null,
        whatWorked: ai.whatWorked || null,
        biggestExcuse: ai.biggestExcuse || null,
        tomorrowAction: ai.tomorrowAction || null,
        priorityStandardId,
        followUpQuestionsJson: followUpQuestions,
        rawAiJson: ai.rawJson,
        status: 'evaluated',
        updatedAt: now,
      })
      .returning();
    reportRow = created;
  }

  for (const branchInput of ai.branches) {
    const branch = branchBySlug.get(branchInput.slug)!;
    const scoreValue = branchInput.state === 'scored' ? branchInput.score : null;
    await db
      .insert(muhasabaBranchScores)
      .values({
        reportId: reportRow.id,
        date: dateKey,
        branchId: branch.id,
        state: branchInput.state,
        score: scoreValue,
        note: branchInput.note,
        aiQuestion: branchInput.question,
      })
      .onConflictDoUpdate({
        target: [muhasabaBranchScores.reportId, muhasabaBranchScores.branchId],
        set: {
          state: branchInput.state,
          score: scoreValue,
          note: branchInput.note,
          aiQuestion: branchInput.question,
        },
      });
  }

  // Reconcile branch scores: remove stale rows for branches omitted from this AI response.
  const returnedBranchIds = ai.branches.map(
    (branchInput) => branchBySlug.get(branchInput.slug)!.id,
  );
  if (returnedBranchIds.length === 0) {
    await db
      .delete(muhasabaBranchScores)
      .where(eq(muhasabaBranchScores.reportId, reportRow.id));
  } else {
    await db
      .delete(muhasabaBranchScores)
      .where(
        and(
          eq(muhasabaBranchScores.reportId, reportRow.id),
          notInArray(muhasabaBranchScores.branchId, returnedBranchIds),
        ),
      );
  }

  // Apply emergent sub-problem updates and auto-archive resolved items.
  if (ai.subProblems.length > 0) {
    const existingProblems = await db.select().from(muhasabaSubProblems);
    for (const item of ai.subProblems) {
      const standardId = item.standardSlug ? (stdBySlug.get(item.standardSlug)?.id ?? null) : null;
      const isResolved = item.status === 'resolved';
      const matchById =
        item.id !== 'new' && UUID_RE.test(item.id)
          ? existingProblems.find((p) => p.id === item.id)
          : undefined;
      const match =
        matchById ?? existingProblems.find((p) => p.title.trim() === item.title.trim());

      if (match) {
        await db
          .update(muhasabaSubProblems)
          .set({
            title: item.title,
            standardId: standardId ?? match.standardId,
            status: item.status,
            progress: isResolved ? 100 : item.progress,
            isArchived: isResolved ? true : false,
            resolvedDate: isResolved ? (match.resolvedDate ?? dateKey) : null,
            updatedAt: now,
          })
          .where(eq(muhasabaSubProblems.id, match.id));
      } else {
        await db.insert(muhasabaSubProblems).values({
          title: item.title,
          standardId,
          status: item.status,
          progress: isResolved ? 100 : item.progress,
          openedDate: dateKey,
          resolvedDate: isResolved ? dateKey : null,
          isArchived: isResolved,
          updatedAt: now,
        });
      }
    }
  }

  const scoreRows = await db
    .select()
    .from(muhasabaBranchScores)
    .where(eq(muhasabaBranchScores.reportId, reportRow.id));
  const hydratedScores = await hydrateBranchScores(scoreRows, db);
  return mapReportRow(reportRow, hydratedScores);
}

const VALID_MIN_PRAYERS = new Set(['done', 'partial', 'missed']);
const VALID_MIN_WORK = new Set(['done', 'little', 'no']);
const VALID_MIN_SELF = new Set(['clean', 'struggled', 'skip']);

export async function saveMinimalCheckin(
  dateKey: string,
  checkin: MinimalCheckinPayload,
  db: Database = getDb(),
): Promise<DailyMuhasabaReportDTO> {
  assertValidDateKey(dateKey);
  if (
    !checkin ||
    typeof checkin !== 'object' ||
    !VALID_MIN_PRAYERS.has(checkin.prayers) ||
    !VALID_MIN_WORK.has(checkin.workOrStudy) ||
    (checkin.selfControl !== undefined && !VALID_MIN_SELF.has(checkin.selfControl))
  ) {
    throw new MuhasabaValidationError('اختيارات يوم الحد الأدنى غير صالحة.');
  }
  await ensureMuhasabaSeeded(db);

  const normalizedCheckin: MinimalCheckinPayload = {
    prayers: checkin.prayers,
    workOrStudy: checkin.workOrStudy,
    ...(checkin.selfControl ? { selfControl: checkin.selfControl } : {}),
  };
  const now = new Date();

  const [existing] = await db
    .select()
    .from(dailyMuhasabaReports)
    .where(eq(dailyMuhasabaReports.date, dateKey))
    .limit(1);

  if (existing && existing.status === 'evaluated') {
    throw new MuhasabaValidationError('لا يمكن استبدال يوم مُقيَّم بالكامل بيوم حد أدنى');
  }

  // Never fabricate numeric branch scores (keep all branches unmentioned / zero scored rows).
  let reportRow: typeof dailyMuhasabaReports.$inferSelect;
  if (existing) {
    const [updated] = await db
      .update(dailyMuhasabaReports)
      .set({
        entryMode: 'minimal',
        status: 'minimal',
        minimalCheckinJson: normalizedCheckin,
        updatedAt: now,
      })
      .where(
        and(
          eq(dailyMuhasabaReports.id, existing.id),
          ne(dailyMuhasabaReports.status, 'evaluated'),
        ),
      )
      .returning();
    if (!updated) {
      throw new MuhasabaValidationError('لا يمكن استبدال يوم مُقيَّم بالكامل بيوم حد أدنى');
    }
    reportRow = updated;
  } else {
    const [created] = await db
      .insert(dailyMuhasabaReports)
      .values({
        date: dateKey,
        entryMode: 'minimal',
        status: 'minimal',
        minimalCheckinJson: normalizedCheckin,
        journalText: '',
        followUpQuestionsJson: [],
        updatedAt: now,
      })
      .returning();
    reportRow = created;
  }

  return mapReportRow(reportRow, []);
}

export async function listSubProblems(
  filter: { archived?: 'active' | 'archived' | 'all' } = {},
  db: Database = getDb(),
): Promise<MuhasabaSubProblemDTO[]> {
  await ensureMuhasabaSeeded(db);
  const mode = filter.archived ?? 'active';

  const [rows, stdRows] = await Promise.all([
    db.select().from(muhasabaSubProblems).orderBy(desc(muhasabaSubProblems.updatedAt)),
    db.select().from(muhasabaStandards),
  ]);
  const stdById = new Map(stdRows.map((s) => [s.id, s]));

  return rows
    .filter((r) => {
      if (mode === 'active') return !r.isArchived;
      if (mode === 'archived') return r.isArchived;
      return true;
    })
    .map((r) => mapProblemRow(r, stdById));
}

export async function getResolvedSubProblemsCount(db: Database = getDb()): Promise<number> {
  const rows = await db.select().from(muhasabaSubProblems);
  return rows.filter((r) => r.status === 'resolved' || r.isArchived).length;
}

export async function createSubProblem(
  input: {
    title: string;
    standardId?: string | null;
    status?: MuhasabaProblemStatus;
    progress?: number;
    openedDate: string;
    notes?: string | null;
  },
  db: Database = getDb(),
): Promise<MuhasabaSubProblemDTO> {
  await ensureMuhasabaSeeded(db);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) {
    throw new MuhasabaValidationError('عنوان المشكلة الفرعية مطلوب.');
  }
  assertValidDateKey(input.openedDate);

  if (input.standardId) {
    assertValidUuid(input.standardId, 'المعيار');
  }
  const status: MuhasabaProblemStatus = input.status ?? 'active';
  if (!VALID_PROBLEM_STATUSES.has(status)) {
    throw new MuhasabaValidationError('حالة المشكلة غير صالحة.');
  }
  const rawProgress = input.progress ?? 0;
  if (!Number.isFinite(rawProgress) || rawProgress < 0 || rawProgress > 100) {
    throw new MuhasabaValidationError('نسبة التقدم يجب أن تكون بين 0 و 100.');
  }
  const isResolved = status === 'resolved';

  const [created] = await db
    .insert(muhasabaSubProblems)
    .values({
      title,
      standardId: input.standardId ?? null,
      status,
      progress: isResolved ? 100 : Math.round(rawProgress),
      openedDate: input.openedDate,
      resolvedDate: isResolved ? input.openedDate : null,
      isArchived: isResolved,
      notes: typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim() : null,
    })
    .returning();

  const stdRows = await db.select().from(muhasabaStandards);
  return mapProblemRow(created, new Map(stdRows.map((s) => [s.id, s])));
}

export async function updateSubProblem(
  id: string,
  patch: {
    title?: string;
    standardId?: string | null;
    status?: MuhasabaProblemStatus;
    progress?: number;
    resolvedDate?: string | null;
    isArchived?: boolean;
    notes?: string | null;
    todayDateKey?: string;
  },
  db: Database = getDb(),
): Promise<MuhasabaSubProblemDTO> {
  assertValidUuid(id, 'المشكلة');
  await ensureMuhasabaSeeded(db);

  const [existing] = await db
    .select()
    .from(muhasabaSubProblems)
    .where(eq(muhasabaSubProblems.id, id))
    .limit(1);
  if (!existing) {
    throw new MuhasabaNotFoundError('المشكلة الفرعية غير موجودة.');
  }

  const updates: Partial<typeof muhasabaSubProblems.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (patch.title !== undefined) {
    const trimmed = typeof patch.title === 'string' ? patch.title.trim() : '';
    if (!trimmed) throw new MuhasabaValidationError('عنوان المشكلة لا يمكن أن يكون فارغًا.');
    updates.title = trimmed;
  }
  if (patch.standardId !== undefined) {
    if (patch.standardId !== null) assertValidUuid(patch.standardId, 'المعيار');
    updates.standardId = patch.standardId;
  }
  if (patch.progress !== undefined) {
    if (!Number.isFinite(patch.progress) || patch.progress < 0 || patch.progress > 100) {
      throw new MuhasabaValidationError('نسبة التقدم يجب أن تكون بين 0 و 100.');
    }
    updates.progress = Math.round(patch.progress);
  }
  if (patch.notes !== undefined) {
    updates.notes =
      typeof patch.notes === 'string' && patch.notes.trim() ? patch.notes.trim() : null;
  }
  if (patch.isArchived !== undefined) {
    updates.isArchived = Boolean(patch.isArchived);
  }
  if (patch.status !== undefined) {
    if (!VALID_PROBLEM_STATUSES.has(patch.status)) {
      throw new MuhasabaValidationError('حالة المشكلة غير صالحة.');
    }
    updates.status = patch.status;
    if (patch.status === 'resolved') {
      updates.progress = 100;
      updates.isArchived = true;
      updates.resolvedDate = patch.resolvedDate ?? patch.todayDateKey ?? existing.openedDate;
    } else if (existing.status === 'resolved') {
      updates.isArchived = patch.isArchived ?? false;
      updates.resolvedDate = null;
    }
  } else if (patch.resolvedDate !== undefined) {
    updates.resolvedDate = patch.resolvedDate;
  }

  const [updated] = await db
    .update(muhasabaSubProblems)
    .set(updates)
    .where(eq(muhasabaSubProblems.id, id))
    .returning();

  const stdRows = await db.select().from(muhasabaStandards);
  return mapProblemRow(updated, new Map(stdRows.map((s) => [s.id, s])));
}

/**
 * Loads a concise Arabic facts snapshot of today's private habits & excuse flag
 * to inject directly into the Muhasaba AI prompt.
 */
export async function loadHabitsSnapshotForPrompt(
  dateKey: string,
  db: Database = getDb(),
): Promise<string[]> {
  assertValidDateKey(dateKey);
  const [habitRows, logRows, prayerDayRows] = await Promise.all([
    db.select().from(habits).where(eq(habits.isActive, true)).orderBy(asc(habits.sortOrder)),
    db.select().from(habitLogs).where(eq(habitLogs.date, dateKey)),
    db.select().from(prayerDays).where(eq(prayerDays.date, dateKey)).limit(1),
  ]);

  const logByHabitId = new Map(logRows.map((l) => [l.habitId, l]));
  const lines: string[] = [];

  if (prayerDayRows[0]?.isExcused) {
    lines.push(
      `حالة اليوم: معذور${prayerDayRows[0].excuseReason ? ` (${prayerDayRows[0].excuseReason})` : ''}`,
    );
  }

  for (const h of habitRows) {
    const log = logByHabitId.get(h.id);
    if (!log) {
      lines.push(`${h.title}: غير مسجّل`);
      continue;
    }
    if (h.tracksCount) {
      lines.push(`${h.title}: ${log.completed ? 'تم' : 'لم يتم'} (${log.countValue})`);
    } else if (h.tracksMosque) {
      lines.push(
        `${h.title}: ${log.completed ? (log.inMosque ? 'تم (في المسجد)' : 'تم') : 'لم يتم'}`,
      );
    } else {
      lines.push(`${h.title}: ${log.completed ? 'تم' : 'لم يتم'}`);
    }
  }

  return lines;
}

const VALID_LEGACY_PROBLEM_STATUS = new Set(['active', 'improving', 'worsened', 'overcome']);

/**
 * Idempotent one-time importer for all 4 legacy `localStorage` keys:
 * 1. `roadmapNodes` (`mizan:roadmap:v1`): `'overcome'` -> `'resolved'` + `isArchived: true`
 * 2. `journalDrafts` (`mizan:journal-drafts:v1`): merges non-empty drafts without overwriting existing text
 * 3. `aiAnalyses` (`mizan:ai-analyses:v1`): summary-only (ZERO fabricated branch scores)
 * 4. `journalEntries` (`mizan:journal:v1`): grouped per day, sorted by `createdAt`, concatenated with `\n\n`
 */
export async function importLocalMuhasabaData(
  payload: LegacyImportPayload,
  todayDateKey: string,
  db: Database = getDb(),
): Promise<LegacyImportResult> {
  assertValidDateKey(todayDateKey);
  await ensureMuhasabaSeeded(db);

  const result: LegacyImportResult = {
    importedProblems: 0,
    skippedProblems: 0,
    importedDrafts: 0,
    skippedDrafts: 0,
    importedAnalyses: 0,
    skippedAnalyses: 0,
    importedJournalDays: 0,
    importedJournalEntries: 0,
    skippedJournalEntries: 0,
  };

  const [stdRows, existingProblems, existingReports] = await Promise.all([
    db.select().from(muhasabaStandards),
    db.select().from(muhasabaSubProblems),
    db.select().from(dailyMuhasabaReports),
  ]);

  const stdIdBySlug = new Map(stdRows.map((s) => [s.slug, s.id]));
  const problemKeys = new Set(
    existingProblems.map((p) => `${p.title.trim().toLowerCase()}::${p.openedDate}`),
  );
  const problemTitlesLower = new Set(
    existingProblems.map((p) => p.title.trim().toLowerCase()),
  );
  const reportByDate = new Map(existingReports.map((r) => [r.date, r]));
  const now = new Date();

  const ensureReportForDate = async (dateKey: string) => {
    const existing = reportByDate.get(dateKey);
    if (existing) return existing;
    const [created] = await db
      .insert(dailyMuhasabaReports)
      .values({
        date: dateKey,
        entryMode: 'full_ai',
        journalText: '',
        followUpQuestionsJson: [],
        status: 'draft',
        updatedAt: now,
      })
      .returning();
    reportByDate.set(dateKey, created);
    return created;
  };

  // 1. roadmapNodes (mizan:roadmap:v1)
  if (Array.isArray(payload.roadmapNodes)) {
    for (const raw of payload.roadmapNodes) {
      if (!raw || typeof raw !== 'object') {
        result.skippedProblems += 1;
        continue;
      }
      const rec = raw as Record<string, unknown>;
      const title = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (!title) {
        result.skippedProblems += 1;
        continue;
      }
      const hasExplicitDate =
        typeof rec.createdDateKey === 'string' && DATE_KEY_RE.test(rec.createdDateKey);
      const openedDate = hasExplicitDate ? (rec.createdDateKey as string) : todayDateKey;
      const lowerTitle = title.toLowerCase();
      const dedupeKey = `${lowerTitle}::${openedDate}`;
      // When a legacy node lacks createdDateKey, dedupe by title alone so re-importing
      // on a different Fajr day cannot duplicate it (E-04).
      if (problemKeys.has(dedupeKey) || (!hasExplicitDate && problemTitlesLower.has(lowerTitle))) {
        result.skippedProblems += 1;
        continue;
      }

      const rawStatus =
        typeof rec.status === 'string' && VALID_LEGACY_PROBLEM_STATUS.has(rec.status)
          ? rec.status
          : 'active';
      const isResolved = rawStatus === 'overcome';
      const status: MuhasabaProblemStatus = isResolved
        ? 'resolved'
        : (rawStatus as MuhasabaProblemStatus);
      const updatedDate =
        typeof rec.updatedDateKey === 'string' && DATE_KEY_RE.test(rec.updatedDateKey)
          ? rec.updatedDateKey
          : openedDate;
      const progress = isResolved
        ? 100
        : typeof rec.progress === 'number' && Number.isFinite(rec.progress)
          ? Math.max(0, Math.min(100, Math.round(rec.progress)))
          : 0;
      const standardId =
        typeof rec.role === 'string' ? (stdIdBySlug.get(rec.role) ?? null) : null;

      await db.insert(muhasabaSubProblems).values({
        title,
        standardId,
        status,
        progress,
        openedDate,
        resolvedDate: isResolved ? updatedDate : null,
        isArchived: isResolved,
        notes: typeof rec.note === 'string' && rec.note.trim() ? rec.note.trim() : null,
        updatedAt: now,
      });
      problemKeys.add(dedupeKey);
      problemTitlesLower.add(lowerTitle);
      result.importedProblems += 1;
    }
  }

  // 2. journalDrafts (mizan:journal-drafts:v1)
  if (
    payload.journalDrafts &&
    typeof payload.journalDrafts === 'object' &&
    !Array.isArray(payload.journalDrafts)
  ) {
    for (const [dateKey, rawText] of Object.entries(payload.journalDrafts)) {
      const text = typeof rawText === 'string' ? rawText.trim() : '';
      if (!DATE_KEY_RE.test(dateKey) || !text) {
        result.skippedDrafts += 1;
        continue;
      }
      const existing = reportByDate.get(dateKey);
      if (existing && existing.journalText.trim().length > 0) {
        result.skippedDrafts += 1;
        continue;
      }
      if (existing) {
        const [updated] = await db
          .update(dailyMuhasabaReports)
          .set({ journalText: text, updatedAt: now })
          .where(eq(dailyMuhasabaReports.id, existing.id))
          .returning();
        reportByDate.set(dateKey, updated);
      } else {
        const [created] = await db
          .insert(dailyMuhasabaReports)
          .values({
            date: dateKey,
            entryMode: 'full_ai',
            journalText: text,
            followUpQuestionsJson: [],
            status: 'draft',
            updatedAt: now,
          })
          .returning();
        reportByDate.set(dateKey, created);
      }
      result.importedDrafts += 1;
    }
  }

  // 3. aiAnalyses (mizan:ai-analyses:v1) — summary-only, ZERO fabricated branch scores
  if (Array.isArray(payload.aiAnalyses)) {
    for (const raw of payload.aiAnalyses) {
      if (!raw || typeof raw !== 'object') {
        result.skippedAnalyses += 1;
        continue;
      }
      const rec = raw as Record<string, unknown>;
      const dateKey = typeof rec.dateKey === 'string' ? rec.dateKey.trim() : '';
      const summary = typeof rec.summary === 'string' ? rec.summary.trim() : '';
      if (!DATE_KEY_RE.test(dateKey) || !summary) {
        result.skippedAnalyses += 1;
        continue;
      }

      const existing = await ensureReportForDate(dateKey);
      if (existing.aiSummary && existing.aiSummary.trim().length > 0) {
        result.skippedAnalyses += 1;
        continue;
      }

      const biggestExcuse =
        typeof rec.biggestExcuse === 'string' && rec.biggestExcuse.trim()
          ? rec.biggestExcuse.trim()
          : null;
      const tomorrowAction =
        typeof rec.tomorrowAction === 'string' && rec.tomorrowAction.trim()
          ? rec.tomorrowAction.trim()
          : null;
      const followUps = Array.isArray(rec.missedRoles)
        ? rec.missedRoles
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => `ليه ما جبتش سيرة: ${x.trim()}؟`)
        : [];

      const [updated] = await db
        .update(dailyMuhasabaReports)
        .set({
          aiSummary: summary,
          biggestExcuse,
          tomorrowAction,
          followUpQuestionsJson: followUps,
          status: existing.status === 'evaluated' ? 'evaluated' : 'draft',
          updatedAt: now,
        })
        .where(eq(dailyMuhasabaReports.id, existing.id))
        .returning();
      reportByDate.set(dateKey, updated);
      result.importedAnalyses += 1;
    }
  }

  // 4. journalEntries (mizan:journal:v1) — grouped per dateKey, sorted by createdAt, joined with \n\n
  if (Array.isArray(payload.journalEntries)) {
    const grouped = new Map<string, Array<{ createdAt: string; text: string }>>();
    for (const raw of payload.journalEntries) {
      if (!raw || typeof raw !== 'object') {
        result.skippedJournalEntries += 1;
        continue;
      }
      const rec = raw as Record<string, unknown>;
      const dateKey = typeof rec.dateKey === 'string' ? rec.dateKey.trim() : '';
      const text = typeof rec.text === 'string' ? rec.text.trim() : '';
      if (!DATE_KEY_RE.test(dateKey) || !text) {
        result.skippedJournalEntries += 1;
        continue;
      }
      const createdAt =
        typeof rec.createdAt === 'string' ? rec.createdAt : '1970-01-01T00:00:00.000Z';
      const list = grouped.get(dateKey) ?? [];
      list.push({ createdAt, text });
      grouped.set(dateKey, list);
    }

    for (const [dateKey, entries] of grouped.entries()) {
      entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const report = await ensureReportForDate(dateKey);
      const currentText = report.journalText.trim();
      const missingEntries = entries.filter((e) => !currentText.includes(e.text));

      if (missingEntries.length === 0) {
        result.skippedJournalEntries += entries.length;
        continue;
      }

      const nextText = [currentText, ...missingEntries.map((e) => e.text)]
        .filter(Boolean)
        .join('\n\n');

      const [updated] = await db
        .update(dailyMuhasabaReports)
        .set({ journalText: nextText, updatedAt: now })
        .where(eq(dailyMuhasabaReports.id, report.id))
        .returning();
      reportByDate.set(dateKey, updated);

      result.importedJournalDays += 1;
      result.importedJournalEntries += missingEntries.length;
      result.skippedJournalEntries += entries.length - missingEntries.length;
    }
  }

  return result;
}
