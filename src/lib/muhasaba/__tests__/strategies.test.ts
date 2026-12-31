import { describe, expect, it } from 'vitest';
import type { Database } from '@/db';
import { MuhasabaValidationError } from '../engine';
import {
  computeBacklinks,
  createStrategyNote,
  extractWikiLinks,
  updateStrategy,
  updateStrategyNote,
} from '../strategies';

const VALID_ID = '11111111-1111-4111-8111-111111111111';
// Validation happens before any DB access, so an empty stub is sufficient for reject cases.
const noDb = {} as Database;

describe('muhasaba strategies wikilinks & backlinks', () => {
  it('extracts [[slug]] and [[slug|label]] deduplicated', () => {
    const links = extractWikiLinks(
      'راجع [[deep-work|العمل العميق]] وربطها مع [[sleep-routine]] و[[deep-work]].',
    );
    expect(links).toEqual(['deep-work', 'sleep-routine']);
  });

  it('computes backlinks across notes by slug and title without self-links', () => {
    const notes = [
      { id: '1', slug: 'deep-work', title: 'العمل العميق', linkedSlugsJson: ['deep-work', 'sleep-routine'] },
      { id: '2', slug: 'sleep-routine', title: 'روتين النوم', linkedSlugsJson: ['العمل العميق'] },
    ];
    const backlinks = computeBacklinks(notes);
    expect(backlinks.get('sleep-routine')).toEqual([
      { id: '1', slug: 'deep-work', title: 'العمل العميق' },
    ]);
    expect(backlinks.get('deep-work')).toEqual([
      { id: '2', slug: 'sleep-routine', title: 'روتين النوم' },
    ]);
  });
});

describe('muhasaba strategies input validation', () => {
  it('rejects non-UUID strategy/note ids with MuhasabaValidationError', async () => {
    await expect(updateStrategy('not-a-uuid', {}, noDb)).rejects.toBeInstanceOf(
      MuhasabaValidationError,
    );
    await expect(updateStrategyNote('not-a-uuid', {}, noDb)).rejects.toBeInstanceOf(
      MuhasabaValidationError,
    );
  });

  it('rejects wrong types and invalid linkedStandardId in updateStrategy', async () => {
    const invalidPatches: Array<Parameters<typeof updateStrategy>[1]> = [
      { title: 123 as unknown as string },
      { title: '   ' },
      { summary: null as unknown as string },
      { linkedStandardId: 'not-a-uuid' },
      { linkedStandardId: 42 as unknown as string },
      { stepsJson: 'not-an-array' as unknown as [] },
      { isArchived: 'true' as unknown as boolean },
      { adoptionStage: 'invalid' as unknown as Parameters<typeof updateStrategy>[1]['adoptionStage'] },
    ];

    for (const patch of invalidPatches) {
      await expect(updateStrategy(VALID_ID, patch, noDb)).rejects.toBeInstanceOf(
        MuhasabaValidationError,
      );
    }
  });

  it('rejects wrong types and invalid UUIDs in updateStrategyNote', async () => {
    const invalidPatches: Array<Parameters<typeof updateStrategyNote>[1]> = [
      { title: 123 as unknown as string },
      { title: '   ' },
      { bodyMd: 123 as unknown as string },
      { strategyId: 'not-a-uuid' },
      { standardId: 'not-a-uuid' },
      { strategyId: 42 as unknown as string },
      { standardId: {} as unknown as string },
      { sourceLabel: 123 as unknown as string },
      { tags: 'not-an-array' as unknown as string[] },
      { tags: ['ok', 5] as unknown as string[] },
    ];

    for (const patch of invalidPatches) {
      await expect(updateStrategyNote(VALID_ID, patch, noDb)).rejects.toBeInstanceOf(
        MuhasabaValidationError,
      );
    }
  });

  it('rejects wrong types and invalid UUIDs in createStrategyNote', async () => {
    const invalidInputs: Array<Parameters<typeof createStrategyNote>[0]> = [
      { title: '' },
      { title: 'ملاحظة', bodyMd: 123 as unknown as string },
      { title: 'ملاحظة', strategyId: 'not-a-uuid' },
      { title: 'ملاحظة', standardId: 'not-a-uuid' },
      { title: 'ملاحظة', strategyId: 42 as unknown as string },
      { title: 'ملاحظة', standardId: 42 as unknown as string },
      { title: 'ملاحظة', sourceLabel: 123 as unknown as string },
      { title: 'ملاحظة', tags: 'not-an-array' as unknown as string[] },
      { title: 'ملاحظة', tags: ['ok', 5] as unknown as string[] },
    ];

    for (const input of invalidInputs) {
      await expect(createStrategyNote(input, noDb)).rejects.toBeInstanceOf(
        MuhasabaValidationError,
      );
    }
  });
});
