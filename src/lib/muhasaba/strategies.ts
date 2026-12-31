import { asc, desc, eq } from 'drizzle-orm';
import {
  getDb,
  muhasabaStandards,
  muhasabaStrategies,
  muhasabaStrategyNotes,
  type Database,
  type StrategyAdoptionStage,
  type StrategyStep,
} from '@/db';
import { ensureMuhasabaSeeded, ensureMuhasabaStrategiesSeeded } from '@/db/seed-muhasaba';
import { MuhasabaNotFoundError, MuhasabaValidationError } from './engine';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_STAGES = new Set<StrategyAdoptionStage>(['idea', 'trying', 'forming', 'adopted']);

function assertOptionalUuid(value: unknown, message: string): void {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new MuhasabaValidationError(message);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Extracts `[[slug]]` or `[[slug|label]]` wikilinks safely without executing HTML.
 */
export function extractWikiLinks(bodyMd: string): string[] {
  if (!bodyMd) return [];
  const matches = new Set<string>();
  const re = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bodyMd)) !== null) {
    const target = m[1].trim();
    if (target) matches.add(target);
  }
  return Array.from(matches);
}

/**
 * Computes backlinks map (`targetSlug -> notes referencing targetSlug or title`).
 */
export function computeBacklinks(
  notes: ReadonlyArray<{ id: string; slug: string; title: string; linkedSlugsJson: string[] }>,
): Map<string, Array<{ id: string; slug: string; title: string }>> {
  const result = new Map<string, Array<{ id: string; slug: string; title: string }>>();
  const byTitleLower = new Map(notes.map((n) => [n.title.trim().toLowerCase(), n.slug]));

  for (const source of notes) {
    for (const rawTarget of source.linkedSlugsJson ?? []) {
      const targetSlug = byTitleLower.get(rawTarget.trim().toLowerCase()) ?? rawTarget.trim();
      if (!targetSlug || targetSlug === source.slug) continue;
      const list = result.get(targetSlug) ?? [];
      if (!list.some((x) => x.id === source.id)) {
        list.push({ id: source.id, slug: source.slug, title: source.title });
      }
      result.set(targetSlug, list);
    }
  }
  return result;
}

function slugifyNote(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const suffix = Math.random().toString(36).slice(2, 7);
  return ascii ? `${ascii}-${suffix}` : `note-${Date.now().toString(36)}-${suffix}`;
}

export async function listStrategiesWithNotes(db: Database = getDb()) {
  await Promise.all([ensureMuhasabaSeeded(db), ensureMuhasabaStrategiesSeeded(db)]);
  const [strategies, notes, standards] = await Promise.all([
    db.select().from(muhasabaStrategies).orderBy(asc(muhasabaStrategies.sortOrder)),
    db.select().from(muhasabaStrategyNotes).orderBy(desc(muhasabaStrategyNotes.updatedAt)),
    db.select().from(muhasabaStandards),
  ]);
  const stdTitleById = new Map(standards.map((s) => [s.id, s.title]));
  const backlinks = computeBacklinks(notes);

  return {
    strategies: strategies.map((st) => ({
      ...st,
      linkedStandardTitle: st.linkedStandardId ? (stdTitleById.get(st.linkedStandardId) ?? null) : null,
      notesCount: notes.filter((n) => n.strategyId === st.id).length,
    })),
    notes: notes.map((n) => ({
      ...n,
      backlinks: backlinks.get(n.slug) ?? [],
    })),
  };
}

export async function updateStrategy(
  id: string,
  patch: {
    title?: string;
    summary?: string;
    adoptionStage?: StrategyAdoptionStage;
    linkedStandardId?: string | null;
    stepsJson?: StrategyStep[];
    isArchived?: boolean;
  },
  db: Database = getDb(),
) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new MuhasabaValidationError('معرّف الاستراتيجية غير صالح.');
  }
  if (!isPlainObject(patch)) {
    throw new MuhasabaValidationError('بيانات تحديث الاستراتيجية غير صالحة.');
  }

  const updates: Partial<typeof muhasabaStrategies.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (patch.title !== undefined) {
    if (typeof patch.title !== 'string') {
      throw new MuhasabaValidationError('عنوان الاستراتيجية يجب أن يكون نصًا.');
    }
    const trimmed = patch.title.trim();
    if (!trimmed) throw new MuhasabaValidationError('عنوان الاستراتيجية مطلوب.');
    updates.title = trimmed;
  }
  if (patch.summary !== undefined) {
    if (typeof patch.summary !== 'string') {
      throw new MuhasabaValidationError('ملخص الاستراتيجية يجب أن يكون نصًا.');
    }
    updates.summary = patch.summary.trim();
  }
  if (patch.adoptionStage !== undefined) {
    if (!VALID_STAGES.has(patch.adoptionStage)) {
      throw new MuhasabaValidationError('مرحلة التبني غير صالحة.');
    }
    updates.adoptionStage = patch.adoptionStage;
  }
  if (patch.linkedStandardId !== undefined) {
    assertOptionalUuid(patch.linkedStandardId, 'معرّف المعيار غير صالح.');
    updates.linkedStandardId = patch.linkedStandardId;
  }
  if (patch.stepsJson !== undefined) {
    if (!Array.isArray(patch.stepsJson)) {
      throw new MuhasabaValidationError('خطوات الاستراتيجية غير صالحة.');
    }
    updates.stepsJson = patch.stepsJson
      .filter((s) => isPlainObject(s) && typeof s.text === 'string' && s.text.trim())
      .map((s) => ({
        id:
          typeof s.id === 'string' && s.id.trim()
            ? s.id.trim()
            : `step_${Math.random().toString(36).slice(2, 7)}`,
        text: s.text.trim(),
        done: Boolean(s.done),
      }));
  }
  if (patch.isArchived !== undefined) {
    if (typeof patch.isArchived !== 'boolean') {
      throw new MuhasabaValidationError('قيمة الأرشفة غير صالحة.');
    }
    updates.isArchived = patch.isArchived;
  }

  await ensureMuhasabaSeeded(db);
  await ensureMuhasabaStrategiesSeeded(db);

  const [updated] = await db
    .update(muhasabaStrategies)
    .set(updates)
    .where(eq(muhasabaStrategies.id, id))
    .returning();
  if (!updated) throw new MuhasabaNotFoundError('الاستراتيجية غير موجودة.');
  return updated;
}

export async function createStrategyNote(
  input: {
    title: string;
    bodyMd?: string;
    strategyId?: string | null;
    standardId?: string | null;
    sourceLabel?: string | null;
    tags?: string[];
  },
  db: Database = getDb(),
) {
  if (!isPlainObject(input)) {
    throw new MuhasabaValidationError('بيانات الملاحظة غير صالحة.');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new MuhasabaValidationError('عنوان الملاحظة مطلوب.');
  if (input.bodyMd !== undefined && typeof input.bodyMd !== 'string') {
    throw new MuhasabaValidationError('نص الملاحظة يجب أن يكون نصًا.');
  }
  const bodyMd = input.bodyMd ?? '';
  assertOptionalUuid(input.strategyId, 'معرّف الاستراتيجية غير صالح.');
  assertOptionalUuid(input.standardId, 'معرّف المعيار غير صالح.');
  if (
    input.sourceLabel !== undefined &&
    input.sourceLabel !== null &&
    typeof input.sourceLabel !== 'string'
  ) {
    throw new MuhasabaValidationError('مصدر الملاحظة غير صالح.');
  }
  if (
    input.tags !== undefined &&
    (!Array.isArray(input.tags) || input.tags.some((t) => typeof t !== 'string'))
  ) {
    throw new MuhasabaValidationError('وسوم الملاحظة غير صالحة.');
  }
  const linkedSlugsJson = extractWikiLinks(bodyMd);
  const tagsJson = Array.isArray(input.tags)
    ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
    : [];

  await ensureMuhasabaSeeded(db);

  const [created] = await db
    .insert(muhasabaStrategyNotes)
    .values({
      slug: slugifyNote(title),
      title,
      bodyMd,
      strategyId: input.strategyId ?? null,
      standardId: input.standardId ?? null,
      sourceLabel: input.sourceLabel?.trim() || null,
      tagsJson,
      linkedSlugsJson,
    })
    .returning();
  return created;
}

export async function updateStrategyNote(
  id: string,
  patch: {
    title?: string;
    bodyMd?: string;
    strategyId?: string | null;
    standardId?: string | null;
    sourceLabel?: string | null;
    tags?: string[];
  },
  db: Database = getDb(),
) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new MuhasabaValidationError('معرّف الملاحظة غير صالح.');
  }
  if (!isPlainObject(patch)) {
    throw new MuhasabaValidationError('بيانات تحديث الملاحظة غير صالحة.');
  }

  const updates: Partial<typeof muhasabaStrategyNotes.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (patch.title !== undefined) {
    if (typeof patch.title !== 'string') {
      throw new MuhasabaValidationError('عنوان الملاحظة يجب أن يكون نصًا.');
    }
    const trimmed = patch.title.trim();
    if (!trimmed) throw new MuhasabaValidationError('عنوان الملاحظة لا يمكن أن يكون فارغًا.');
    updates.title = trimmed;
  }
  if (patch.bodyMd !== undefined) {
    if (typeof patch.bodyMd !== 'string') {
      throw new MuhasabaValidationError('نص الملاحظة يجب أن يكون نصًا.');
    }
    updates.bodyMd = patch.bodyMd;
    updates.linkedSlugsJson = extractWikiLinks(patch.bodyMd);
  }
  if (patch.strategyId !== undefined) {
    assertOptionalUuid(patch.strategyId, 'معرّف الاستراتيجية غير صالح.');
    updates.strategyId = patch.strategyId;
  }
  if (patch.standardId !== undefined) {
    assertOptionalUuid(patch.standardId, 'معرّف المعيار غير صالح.');
    updates.standardId = patch.standardId;
  }
  if (patch.sourceLabel !== undefined) {
    if (patch.sourceLabel !== null && typeof patch.sourceLabel !== 'string') {
      throw new MuhasabaValidationError('مصدر الملاحظة غير صالح.');
    }
    updates.sourceLabel = patch.sourceLabel?.trim() || null;
  }
  if (patch.tags !== undefined) {
    if (!Array.isArray(patch.tags) || patch.tags.some((t) => typeof t !== 'string')) {
      throw new MuhasabaValidationError('وسوم الملاحظة غير صالحة.');
    }
    updates.tagsJson = Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean)));
  }

  await ensureMuhasabaSeeded(db);

  const [updated] = await db
    .update(muhasabaStrategyNotes)
    .set(updates)
    .where(eq(muhasabaStrategyNotes.id, id))
    .returning();
  if (!updated) throw new MuhasabaNotFoundError('الملاحظة غير موجودة.');
  return updated;
}
