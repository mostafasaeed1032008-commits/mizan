import { describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../schema';
import type { Database } from '../index';
import { PRESEEDED_MUHASABA_STANDARDS, ensureMuhasabaSeeded } from '../seed-muhasaba';

describe('muhasaba phase 1 schema & seed', () => {
  it('defines the 5 muhasaba tables with required unique/FK constraints', () => {
    const stdCfg = getTableConfig(schema.muhasabaStandards);
    expect(stdCfg.name).toBe('muhasaba_standards');
    expect(stdCfg.columns.find((c) => c.name === 'slug')?.isUnique).toBe(true);

    const brCfg = getTableConfig(schema.muhasabaBranches);
    expect(brCfg.name).toBe('muhasaba_branches');
    expect(brCfg.columns.find((c) => c.name === 'slug')?.isUnique).toBe(true);
    expect(brCfg.foreignKeys.length).toBeGreaterThanOrEqual(1);

    const repCfg = getTableConfig(schema.dailyMuhasabaReports);
    expect(repCfg.name).toBe('daily_muhasaba_reports');
    expect(repCfg.columns.find((c) => c.name === 'date')?.isUnique).toBe(true);

    const scoreCfg = getTableConfig(schema.muhasabaBranchScores);
    expect(scoreCfg.name).toBe('muhasaba_branch_scores');
    expect(scoreCfg.indexes.some((i) => i.config.unique && i.config.columns.length === 2)).toBe(true);
    expect(scoreCfg.indexes.some((i) => !i.config.unique && i.config.columns.length === 1)).toBe(true);
    expect(scoreCfg.foreignKeys.length).toBeGreaterThanOrEqual(2);

    const probCfg = getTableConfig(schema.muhasabaSubProblems);
    expect(probCfg.name).toBe('muhasaba_sub_problems');
    expect(probCfg.foreignKeys.length).toBeGreaterThanOrEqual(1);
  });

  it('seeds exactly 7 approved standards with matching LIFE_ROLES slugs and approved branches', () => {
    expect(PRESEEDED_MUHASABA_STANDARDS.map((s) => s.slug)).toEqual([
      'worship',
      'character',
      'social',
      'study',
      'income',
      'health',
      'self_control',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS.map((s) => s.title)).toEqual([
      'العبادات',
      'المعاملات',
      'الاجتماعية',
      'المذاكرة والإنجاز',
      'الرزق والسعي',
      'الصحة والنوم',
      'ضبط النفس والنفسية',
    ]);

    const allBranches = PRESEEDED_MUHASABA_STANDARDS.flatMap((s) => s.branches);
    expect(allBranches).toHaveLength(25); // 5+4+4+3+3+3+3
    expect(new Set(allBranches.map((b) => b.slug)).size).toBe(25);

    expect(PRESEEDED_MUHASABA_STANDARDS[0].branches.map((b) => b.title)).toEqual([
      'الصلاة',
      'القرآن والورد اليومي',
      'أذكار الصباح والمساء',
      'صلاة النوافل',
      'الصلة بالله',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[1].branches.map((b) => b.title)).toEqual([
      'الأخلاق',
      'الصدق',
      'الأمانة',
      'ضبط الانفعال',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[2].branches.map((b) => b.title)).toEqual([
      'بر الوالدين',
      'الأهل',
      'الصحاب',
      'الحدود الصحية',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[3].branches.map((b) => b.title)).toEqual([
      'المذاكرة',
      'الحل والتطبيق',
      'الالتزام بالخطة',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[4].branches.map((b) => b.title)).toEqual([
      'الشغل',
      'بناء مهارة تدر دخل',
      'التدبير المادي',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[5].branches.map((b) => b.title)).toEqual([
      'نوم كافي',
      'أكل متوازن',
      'طاقة وحركة بسيطة',
    ]);
    expect(PRESEEDED_MUHASABA_STANDARDS[6].branches.map((b) => b.title)).toEqual([
      'مقاومة التشتت',
      'العفة',
      'صفاء الذهن',
    ]);
  });

  it('ensureMuhasabaSeeded is idempotent using onConflictDoNothing and maps every branch to its standardId', async () => {
    const insertedCalls: Array<{ table: unknown; rows: unknown }> = [];
    const onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn().mockImplementation((table: unknown) => ({
      values: (rows: unknown) => {
        insertedCalls.push({ table, rows });
        return { onConflictDoNothing };
      },
    }));
    const select = vi.fn().mockReturnValue({
      from: vi.fn().mockResolvedValue(
        PRESEEDED_MUHASABA_STANDARDS.map((s, idx) => ({ id: `std-${idx}`, slug: s.slug })),
      ),
    });
    const fakeDb = { insert, select } as unknown as Database;

    await ensureMuhasabaSeeded(fakeDb);

    expect(onConflictDoNothing).toHaveBeenCalledTimes(2);
    expect(insertedCalls).toHaveLength(2);
    expect(insertedCalls[0].table).toBe(schema.muhasabaStandards);
    expect(insertedCalls[0].rows).toHaveLength(7);
    expect(insertedCalls[1].table).toBe(schema.muhasabaBranches);
    const branchRows = insertedCalls[1].rows as Array<{ standardId: string; slug: string }>;
    expect(branchRows).toHaveLength(25);
    expect(branchRows.every((b) => b.standardId.startsWith('std-'))).toBe(true);
    expect(branchRows.find((b) => b.slug === 'prayer')?.standardId).toBe('std-0');
    expect(branchRows.find((b) => b.slug === 'studying')?.standardId).toBe('std-3');
    expect(branchRows.find((b) => b.slug === 'chastity')?.standardId).toBe('std-6');
  });

  it('caches seeding per Database instance and retries after transient errors', async () => {
    let shouldFail = true;
    let insertCount = 0;

    const flakyDb = {
      insert: () => ({
        values: () => ({
          onConflictDoNothing: async () => {
            insertCount += 1;
            if (shouldFail) throw new Error('transient neon error');
          },
        }),
      }),
      select: () => ({
        from: async () =>
          PRESEEDED_MUHASABA_STANDARDS.map((s, idx) => ({ id: `std-${idx}`, slug: s.slug })),
      }),
    } as unknown as Database;

    await expect(ensureMuhasabaSeeded(flakyDb)).rejects.toThrow('transient neon error');
    const afterFail = insertCount;
    expect(afterFail).toBe(1);

    shouldFail = false;
    await ensureMuhasabaSeeded(flakyDb);
    const afterSuccess = insertCount;
    expect(afterSuccess).toBe(afterFail + 2);

    await ensureMuhasabaSeeded(flakyDb);
    expect(insertCount).toBe(afterSuccess);
  });
});
