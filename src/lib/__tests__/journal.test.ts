import { describe, expect, it } from 'vitest';
import {
  analyzeJournal,
  formatPersonalJournalSummary,
  type JournalEntry,
} from '../journal';

const SAMPLE: JournalEntry[] = [
  {
    id: '1',
    dateKey: '2026-12-24',
    createdAt: '2026-12-24T19:10:00.000Z',
    kind: 'guided',
    promptKey: 'win',
    tag: 'focus',
    mood: 4,
    text: 'خلصت مراجعة الفيزياء وحليت تمارين تركيز ممتازة',
  },
  {
    id: '2',
    dateKey: '2026-12-24',
    createdAt: '2026-12-24T20:20:00.000Z',
    kind: 'free',
    tag: 'struggle',
    mood: 2,
    text: 'اتشتت شوية بالموبايل قبل ما أقفل التابات وأرجع تاني للتركيز',
  },
  {
    id: '3',
    dateKey: '2026-12-25',
    createdAt: '2026-12-25T08:00:00.000Z',
    kind: 'guided',
    promptKey: 'tomorrow',
    tag: 'idea',
    mood: 5,
    text: 'هبدأ يومي بـ 25 دقيقة تركيز فيزياء من غير موبايل',
  },
];

describe('journal local analytics and private Telegram summary', () => {
  it('computes mood average, counts, tags, and recurring keywords accurately', () => {
    const res = analyzeJournal(SAMPLE, '2026-12-25');
    expect(res.totalEntries).toBe(3);
    expect(res.todayEntries).toBe(1);
    expect(res.avgMood).toBe(3.7);
    expect(res.moodByDay).toHaveLength(2);
    expect(res.tagCounts.focus).toBe(1);
    expect(res.tagCounts.struggle).toBe(1);
    expect(res.tagCounts.idea).toBe(1);
    expect(res.topKeywords.some((k) => k.word === 'فيزياء')).toBe(true);
  });

  it('formats a clean personal summary strictly for the owner chat', () => {
    const text = formatPersonalJournalSummary(SAMPLE, '2026-12-24');
    expect(text).toContain('ملخص تدوينك الخاص');
    expect(text).toContain('عدد التدوينات: 2');
    expect(text).toContain('متوسط المزاج: 3/5');
  });
});
