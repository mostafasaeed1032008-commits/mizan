import { describe, expect, it } from 'vitest';
import {
  applyMuhasabaEvaluation,
  importLocalMuhasabaData,
  MuhasabaValidationError,
  saveMinimalCheckin,
  updateBranch,
  updateStandard,
  upsertMuhasabaDraft,
} from '../engine';
import {
  dailyMuhasabaReports,
  muhasabaBranches,
  muhasabaBranchScores,
  muhasabaStandards,
  muhasabaSubProblems,
} from '@/db/schema';
import type { Database } from '@/db';

const STD_WORSHIP_ID = '11111111-1111-4111-8111-111111111111';
const STD_STUDY_ID = '22222222-2222-4222-8222-222222222222';
const STD_SELF_ID = '33333333-3333-4333-8333-333333333333';
const BR_PRAYER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BR_STUDY_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BR_CHASTITY_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const REP_ID = '99999999-9999-4999-8999-999999999999';
const PROB_ID = '77777777-7777-4777-8777-777777777777';

interface FakeStore {
  standards: Array<Record<string, unknown>>;
  branches: Array<Record<string, unknown>>;
  reports: Array<Record<string, unknown>>;
  scores: Array<Record<string, unknown>>;
  problems: Array<Record<string, unknown>>;
  writes: Array<{ table: unknown; op: 'insert' | 'update' | 'delete'; payload: unknown }>;
}

/**
 * Lightweight stateful fake DB matching the exact Drizzle chained queries used by engine.ts.
 */
function createFakeDb(seed: Partial<FakeStore> = {}): { db: Database; store: FakeStore } {
  const now = new Date('2026-12-30T10:00:00.000Z');
  const store: FakeStore = {
    standards: seed.standards ?? [
      {
        id: STD_WORSHIP_ID,
        slug: 'worship',
        title: 'العبادات',
        description: '',
        colorToken: 'emerald',
        sortOrder: 1,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: STD_STUDY_ID,
        slug: 'study',
        title: 'المذاكرة والإنجاز',
        description: '',
        colorToken: 'gold',
        sortOrder: 2,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: STD_SELF_ID,
        slug: 'self_control',
        title: 'ضبط النفس والنفسية',
        description: '',
        colorToken: 'purple',
        sortOrder: 3,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    branches: seed.branches ?? [
      {
        id: BR_PRAYER_ID,
        standardId: STD_WORSHIP_ID,
        slug: 'prayer',
        title: 'الصلاة',
        description: '',
        sortOrder: 1,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: BR_STUDY_ID,
        standardId: STD_STUDY_ID,
        slug: 'studying',
        title: 'المذاكرة',
        description: '',
        sortOrder: 1,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: BR_CHASTITY_ID,
        standardId: STD_SELF_ID,
        slug: 'chastity',
        title: 'العفة',
        description: '',
        sortOrder: 1,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    reports: seed.reports ?? [],
    scores: seed.scores ?? [],
    problems: seed.problems ?? [],
    writes: [],
  };

  const rowsForTable = (table: unknown): Array<Record<string, unknown>> => {
    if (table === muhasabaStandards) return store.standards;
    if (table === muhasabaBranches) return store.branches;
    if (table === dailyMuhasabaReports) return store.reports;
    if (table === muhasabaBranchScores) return store.scores;
    if (table === muhasabaSubProblems) return store.problems;
    return [];
  };

  let idCounter = 100;
  const nextUuid = () => {
    idCounter += 1;
    return `00000000-0000-4000-8000-${String(idCounter).padStart(12, '0')}`;
  };

  type SqlToken =
    | { type: 'col'; name: string }
    | { type: 'param'; value: unknown }
    | { type: 'text'; text: string };

  const tokenizeCondition = (chunks: unknown[], out: SqlToken[] = []): SqlToken[] => {
    for (const ch of chunks) {
      if (!ch || typeof ch !== 'object') continue;
      if (Array.isArray(ch)) {
        tokenizeCondition(ch, out);
        continue;
      }
      const c = ch as Record<string, unknown>;
      if (Array.isArray(c.value) && typeof c.value[0] === 'string' && !('encoder' in c)) {
        const text = c.value.join('').trim().toLowerCase();
        if (text) out.push({ type: 'text', text });
      } else if (typeof c.name === 'string' && 'table' in c) {
        out.push({ type: 'col', name: c.name });
      } else if ('encoder' in c && 'value' in c) {
        out.push({ type: 'param', value: c.value });
      } else if (Array.isArray(c.queryChunks)) {
        tokenizeCondition(c.queryChunks, out);
      }
    }
    return out;
  };

  const snakeToCamel = (s: string) => s.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());

  const evalPred = (row: Record<string, unknown>, cond: unknown): boolean => {
    if (!cond || typeof cond !== 'object') return true;
    const rec = cond as { queryChunks?: unknown[] };
    if (!Array.isArray(rec.queryChunks)) return true;

    // Inspect Drizzle AST chunks for eq / inArray / notInArray / and / or
    const tokens = tokenizeCondition(rec.queryChunks);
    let pos = 0;
    const peek = () => tokens[pos];
    const isText = (tok: SqlToken | undefined, text: string) =>
      tok?.type === 'text' && tok.text === text;

    function parseAtom(): boolean {
      const tok = peek();
      if (isText(tok, '(')) {
        pos += 1;
        const value = parseOr();
        if (isText(peek(), ')')) pos += 1;
        return value;
      }
      if (tok?.type === 'text' && (tok.text === 'true' || tok.text === 'false')) {
        pos += 1;
        return tok.text === 'true';
      }
      if (tok?.type === 'col') {
        pos += 1;
        const op = peek();
        if (!op || op.type !== 'text') return true;
        pos += 1;
        const values: unknown[] = [];
        while (pos < tokens.length && tokens[pos].type === 'param') {
          values.push((tokens[pos] as { type: 'param'; value: unknown }).value);
          pos += 1;
        }
        const rowValue = row[snakeToCamel(tok.name)];
        if (op.text === '=') return rowValue === values[0];
        if (op.text === '<>' || op.text === '!=') return rowValue !== values[0];
        if (op.text === 'in') return values.includes(rowValue);
        if (op.text === 'not in') return !values.includes(rowValue);
        return true;
      }
      pos += 1;
      return true;
    }

    function parseAnd(): boolean {
      let value = parseAtom();
      while (isText(peek(), 'and')) {
        pos += 1;
        const rhs = parseAtom();
        value = value && rhs;
      }
      return value;
    }

    function parseOr(): boolean {
      let value = parseAnd();
      while (isText(peek(), 'or')) {
        pos += 1;
        const rhs = parseAnd();
        value = value || rhs;
      }
      return value;
    }

    return parseOr();
  };

  const makeSelectChain = (table: unknown) => {
    let predicate: unknown = undefined;
    const resolve = () => rowsForTable(table).filter((r) => evalPred(r, predicate)).map((r) => ({ ...r }));
    const chain = {
      where: (p: unknown) => {
        predicate = p;
        return chain;
      },
      orderBy: () => chain,
      limit: (n: number) => Promise.resolve(resolve().slice(0, n)),
      then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
        Promise.resolve(resolve()).then(onFulfilled, onRejected),
    };
    return chain;
  };

  const insertRow = (table: unknown, raw: Record<string, unknown>, isSeed: boolean) => {
    const rows = rowsForTable(table);
    const created: Record<string, unknown> = {
      id: raw.id ?? nextUuid(),
      createdAt: raw.createdAt ?? now,
      updatedAt: raw.updatedAt ?? now,
      ...raw,
    };

    // Unique slug check for standards/branches (simulate onConflictDoNothing)
    if (table === muhasabaStandards || table === muhasabaBranches) {
      if (rows.some((r) => r.slug === created.slug)) {
        return rows.find((r) => r.slug === created.slug)!;
      }
    }
    if (table === dailyMuhasabaReports) {
      const dup = rows.find((r) => r.date === created.date);
      if (dup) return dup;
    }
    if (table === muhasabaBranchScores) {
      const dup = rows.find((r) => r.reportId === created.reportId && r.branchId === created.branchId);
      if (dup) {
        Object.assign(dup, {
          state: created.state,
          score: created.score,
          note: created.note,
          aiQuestion: created.aiQuestion,
        });
        return dup;
      }
    }

    if (!isSeed) {
      store.writes.push({ table, op: 'insert', payload: created });
    }
    rows.push(created);
    return created;
  };

  const db = {
    select: () => ({
      from: (table: unknown) => makeSelectChain(table),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const list = Array.isArray(vals) ? vals : [vals];
        const chain = {
          onConflictDoNothing: async () => {
            for (const item of list) insertRow(table, item, true);
          },
          onConflictDoUpdate: () => ({
            returning: async () => list.map((item) => insertRow(table, item, false)),
            then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
              Promise.resolve(list.map((item) => insertRow(table, item, false))).then(onFulfilled, onRejected),
          }),
          returning: async () => list.map((item) => insertRow(table, item, false)),
          then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
            Promise.resolve(list.map((item) => insertRow(table, item, false))).then(onFulfilled, onRejected),
        };
        return chain;
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: (pred: unknown) => {
          const rows = rowsForTable(table);
          const matched: Array<Record<string, unknown>> = [];
          for (const row of rows) {
            if (evalPred(row, pred)) {
              Object.assign(row, patch);
              matched.push({ ...row });
              store.writes.push({ table, op: 'update', payload: patch });
            }
          }
          return {
            returning: async () => matched,
            then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
              Promise.resolve(matched).then(onFulfilled, onRejected),
          };
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: (pred: unknown) => {
        const rows = rowsForTable(table);
        const removed = rows.filter((row) => evalPred(row, pred));
        for (const row of removed) {
          const idx = rows.indexOf(row);
          if (idx >= 0) rows.splice(idx, 1);
          store.writes.push({ table, op: 'delete', payload: { ...row } });
        }
        const removedCopies = removed.map((row) => ({ ...row }));
        return {
          returning: async () => removedCopies,
          then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
            Promise.resolve(removedCopies).then(onFulfilled, onRejected),
        };
      },
    }),
  } as unknown as Database;

  return { db, store };
}

describe('muhasaba db engine & legacy importer', () => {
  it('updateStandard and updateBranch preserve immutable slug even if patch attempts to change it', async () => {
    const { db } = createFakeDb();

    const updatedStd = await updateStandard(
      STD_WORSHIP_ID,
      { title: 'العبادات والطاعات', slug: 'hacked_slug' } as Parameters<typeof updateStandard>[1],
      db,
    );
    expect(updatedStd.title).toBe('العبادات والطاعات');
    expect(updatedStd.slug).toBe('worship');

    const updatedBr = await updateBranch(
      BR_PRAYER_ID,
      { title: 'الصلوات الخمس', slug: 'hacked_branch' } as Parameters<typeof updateBranch>[1],
      db,
    );
    expect(updatedBr.title).toBe('الصلوات الخمس');
    expect(updatedBr.slug).toBe('prayer');
  });

  it('upsertMuhasabaDraft in append mode preserves status=evaluated and existing branch scores', async () => {
    const { db, store } = createFakeDb({
      reports: [
        {
          id: REP_ID,
          date: '2026-12-30',
          entryMode: 'full_ai',
          minimalCheckinJson: null,
          journalText: 'تدوين أولي',
          aiSummary: 'ملخص محفوظ',
          whatWorked: 'الفجر',
          biggestExcuse: 'لا يوجد',
          tomorrowAction: 'مراجعة',
          priorityStandardId: STD_STUDY_ID,
          followUpQuestionsJson: ['عملت إيه في العفة؟'],
          rawAiJson: { summary: 'ملخص محفوظ' },
          status: 'evaluated',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      scores: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          reportId: REP_ID,
          date: '2026-12-30',
          branchId: BR_PRAYER_ID,
          state: 'scored',
          score: 9,
          note: 'ممتاز',
          aiQuestion: null,
        },
      ],
    });

    const updated = await upsertMuhasabaDraft('2026-12-30', 'إضافة آخر الليل', 'append', db);
    expect(updated.status).toBe('evaluated');
    expect(updated.journalText).toBe('تدوين أولي\n\nإضافة آخر الليل');
    expect(updated.branchScores).toHaveLength(1);
    expect(updated.branchScores[0].score).toBe(9);
    expect(store.scores).toHaveLength(1);
  });

  it('applyMuhasabaEvaluation leaves unmentioned without numeric score and auto-archives resolved sub-problems', async () => {
    const { db, store } = createFakeDb({
      problems: [
        {
          id: PROB_ID,
          title: 'سهر الموبايل',
          standardId: STD_SELF_ID,
          status: 'improving',
          progress: 80,
          openedDate: '2026-12-20',
          resolvedDate: null,
          isArchived: false,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const rawAi = JSON.stringify({
      summary: 'يوم قوي في الصلاة والمذاكرة.',
      whatWorked: 'الفجر وحل الكيمياء.',
      biggestExcuse: 'لا يوجد.',
      tomorrowAction: 'ثبّت النوم بدري.',
      priorityStandardSlug: 'study',
      branches: [
        { slug: 'prayer', state: 'scored', score: 9, note: 'في وقتها', question: null },
        { slug: 'studying', state: 'scored', score: 8, note: 'ورقي', question: null },
        { slug: 'chastity', state: 'unmentioned', score: null, note: null, question: 'عملت إيه في العفة؟' },
      ],
      subProblems: [
        { id: PROB_ID, title: 'سهر الموبايل', standardSlug: 'self_control', status: 'resolved', progress: 90 },
      ],
    });

    const report = await applyMuhasabaEvaluation('2026-12-30', rawAi, db);
    expect(report.status).toBe('evaluated');
    expect(report.entryMode).toBe('full_ai');
    const chastity = report.branchScores.find((b) => b.branchId === BR_CHASTITY_ID);
    expect(chastity?.state).toBe('unmentioned');
    expect(chastity?.score).toBeNull();
    expect(report.followUpQuestionsJson).toContain('عملت إيه في العفة؟');

    const prob = store.problems.find((p) => p.id === PROB_ID);
    expect(prob?.status).toBe('resolved');
    expect(prob?.progress).toBe(100);
    expect(prob?.isArchived).toBe(true);
    expect(prob?.resolvedDate).toBe('2026-12-30');
  });

  it('applyMuhasabaEvaluation makes zero DB writes when AI JSON is invalid', async () => {
    const { db, store } = createFakeDb();
    await expect(
      applyMuhasabaEvaluation(
        '2026-12-30',
        JSON.stringify({
          summary: 'x',
          branches: [{ slug: 'prayer', state: 'scored', score: 11 }],
          subProblems: [],
        }),
        db,
      ),
    ).rejects.toBeInstanceOf(MuhasabaValidationError);
    expect(store.writes).toHaveLength(0);
    expect(store.reports).toHaveLength(0);
    expect(store.scores).toHaveLength(0);
  });

  it('saveMinimalCheckin writes entryMode=minimal, status=minimal, and ZERO scored branch rows', async () => {
    const { db, store } = createFakeDb();
    const report = await saveMinimalCheckin(
      '2026-12-30',
      { prayers: 'done', workOrStudy: 'little', selfControl: 'clean' },
      db,
    );
    expect(report.entryMode).toBe('minimal');
    expect(report.status).toBe('minimal');
    expect(report.minimalCheckinJson).toEqual({
      prayers: 'done',
      workOrStudy: 'little',
      selfControl: 'clean',
    });
    expect(store.scores.filter((s) => s.state === 'scored')).toHaveLength(0);
    expect(report.branchScores).toHaveLength(0);
  });

  it('saveMinimalCheckin rejects downgrading an already evaluated report', async () => {
    const { db, store } = createFakeDb({
      reports: [
        {
          id: REP_ID,
          date: '2026-12-30',
          entryMode: 'full_ai',
          minimalCheckinJson: null,
          journalText: 'تدوين كامل',
          aiSummary: 'ملخص',
          whatWorked: 'الفجر',
          biggestExcuse: 'لا يوجد',
          tomorrowAction: 'ثبّت',
          priorityStandardId: STD_WORSHIP_ID,
          followUpQuestionsJson: [],
          rawAiJson: {},
          status: 'evaluated',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      scores: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          reportId: REP_ID,
          date: '2026-12-30',
          branchId: BR_PRAYER_ID,
          state: 'scored',
          score: 8,
          note: null,
          aiQuestion: null,
        },
      ],
    });

    await expect(
      saveMinimalCheckin('2026-12-30', { prayers: 'done', workOrStudy: 'done' }, db),
    ).rejects.toBeInstanceOf(MuhasabaValidationError);
    expect(store.reports[0].status).toBe('evaluated');
    expect(store.scores).toHaveLength(1);
  });

  it('importLocalMuhasabaData imports all 4 legacy keys cleanly, creates zero fake scores, skips malformed rows, and is idempotent', async () => {
    const { db, store } = createFakeDb();
    const payload = {
      roadmapNodes: [
        {
          id: 'rm-1',
          title: 'إدمان الريلز',
          role: 'self_control',
          status: 'overcome',
          progress: 60,
          createdDateKey: '2026-12-01',
          updatedDateKey: '2026-12-25',
        },
        { id: 'bad', title: '   ' }, // malformed -> skipped
      ],
      journalDrafts: {
        '2026-12-28': 'مسودة قديمة ليوم 28',
        'bad-date': 'تجاهل',
      },
      aiAnalyses: [
        {
          id: 'ai-1',
          dateKey: '2026-12-27',
          summary: 'تحليل قديم محفوظ',
          biggestExcuse: 'تسويف',
          tomorrowAction: 'ابدأ بدري',
        },
        { id: 'bad-ai' }, // malformed
      ],
      journalEntries: [
        {
          id: 'j-2',
          dateKey: '2026-12-26',
          createdAt: '2026-12-26T20:00:00.000Z',
          text: 'السطر الثاني',
        },
        {
          id: 'j-1',
          dateKey: '2026-12-26',
          createdAt: '2026-12-26T10:00:00.000Z',
          text: 'السطر الأول',
        },
        { id: 'j-bad', dateKey: '2026-12-26', text: '' }, // malformed
      ],
    };

    const first = await importLocalMuhasabaData(payload, '2026-12-30', db);
    expect(first.importedProblems).toBe(1);
    expect(first.skippedProblems).toBe(1);
    expect(first.importedDrafts).toBe(1);
    expect(first.skippedDrafts).toBe(1);
    expect(first.importedAnalyses).toBe(1);
    expect(first.skippedAnalyses).toBe(1);
    expect(first.importedJournalDays).toBe(1);
    expect(first.importedJournalEntries).toBe(2);
    expect(first.skippedJournalEntries).toBe(1);

    // overcome -> resolved + isArchived=true + resolvedDate=updatedDateKey
    expect(store.problems[0].status).toBe('resolved');
    expect(store.problems[0].isArchived).toBe(true);
    expect(store.problems[0].progress).toBe(100);
    expect(store.problems[0].resolvedDate).toBe('2026-12-25');

    // Same-day entries sorted chronologically & concatenated with \n\n
    const day26 = store.reports.find((r) => r.date === '2026-12-26');
    expect(day26?.journalText).toBe('السطر الأول\n\nالسطر الثاني');

    // SavedAiAnalysis creates zero fabricated branch scores
    expect(store.scores).toHaveLength(0);
    const day27 = store.reports.find((r) => r.date === '2026-12-27');
    expect(day27?.aiSummary).toBe('تحليل قديم محفوظ');

    // Re-running import is strictly idempotent
    const second = await importLocalMuhasabaData(payload, '2026-12-30', db);
    expect(second.importedProblems).toBe(0);
    expect(second.importedDrafts).toBe(0);
    expect(second.importedAnalyses).toBe(0);
    expect(second.importedJournalEntries).toBe(0);
    expect(store.problems).toHaveLength(1);
    expect(store.reports).toHaveLength(3);
  });
});
