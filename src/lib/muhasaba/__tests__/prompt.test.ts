import { describe, expect, it } from 'vitest';
import { buildMuhasabaPrompt, parseMuhasabaAiResponse } from '../prompt';

const VALID_BRANCHES = new Set(['prayer', 'quran', 'studying', 'chastity']);
const VALID_STANDARDS = new Set(['worship', 'study', 'self_control']);

describe('muhasaba prompt builder & strict JSON parser', () => {
  it('injects dateKey, journalText, habits facts, active sub-problems, and branch slugs', () => {
    const prompt = buildMuhasabaPrompt({
      dateKey: '2026-12-30',
      journalText: 'صليت الفجر في المسجد وذاكرت ساعتين كيمياء.',
      standards: [
        {
          slug: 'worship',
          title: 'العبادات',
          branches: [{ slug: 'prayer', title: 'الصلاة' }],
        },
        {
          slug: 'self_control',
          title: 'ضبط النفس والنفسية',
          branches: [{ slug: 'chastity', title: 'العفة' }],
        },
      ],
      habitsSnapshot: ['الفجر: تم (المسجد)', 'ورد القرآن: 2 صفحة'],
      activeProblems: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          title: 'التسويف الليلي',
          standardSlug: 'self_control',
          status: 'improving',
          progress: 40,
        },
      ],
    });

    expect(prompt).toContain('2026-12-30');
    expect(prompt).toContain('صليت الفجر في المسجد وذاكرت ساعتين كيمياء.');
    expect(prompt).toContain('prayer');
    expect(prompt).toContain('chastity');
    expect(prompt).toContain('الفجر: تم (المسجد)');
    expect(prompt).toContain('11111111-1111-4111-8111-111111111111');
    expect(prompt).toContain('التسويف الليلي');
    expect(prompt).toContain('unmentioned');
  });

  it('extracts fenced JSON wrapped in Arabic prose and forces null score for unmentioned/not_applicable', () => {
    const raw = `
تقييمك اليوم واضح ومباشر يا بطل:

\`\`\`json
{
  "summary": "يوم جيد مع فجوة في المراجعة.",
  "whatWorked": "الفجر والمذاكرة الأساسية.",
  "biggestExcuse": "التعب بعد العصر.",
  "tomorrowAction": "حل 20 سؤال كيمياء قبل المغرب.",
  "priorityStandardSlug": "study",
  "branches": [
    { "slug": "prayer", "state": "scored", "score": 8, "note": "التزام قوي", "question": null },
    { "slug": "chastity", "state": "unmentioned", "score": 0, "note": null, "question": "عملت إيه في العفة النهارده؟" },
    { "slug": "quran", "state": "not_applicable", "score": 5, "note": "يوم استثنائي", "question": null }
  ],
  "subProblems": [
    { "id": "new", "title": "تشتت السوشيال", "standardSlug": "self_control", "status": "active", "progress": 10 }
  ]
}
\`\`\`

شد حيلك بكرة!
`;
    const parsed = parseMuhasabaAiResponse(raw, VALID_BRANCHES, VALID_STANDARDS);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.priorityStandardSlug).toBe('study');
    expect(parsed.value.branches[0]).toEqual({
      slug: 'prayer',
      state: 'scored',
      score: 8,
      note: 'التزام قوي',
      question: null,
    });
    expect(parsed.value.branches[1]).toEqual({
      slug: 'chastity',
      state: 'unmentioned',
      score: null,
      note: null,
      question: 'عملت إيه في العفة النهارده؟',
    });
    expect(parsed.value.branches[2].score).toBeNull();
    expect(parsed.value.subProblems).toHaveLength(1);
    expect(parsed.value.subProblems[0].progress).toBe(10);
  });

  it('rejects score 0, score 11, non-integer score, unknown branch/standard slug, invalid state, invalid status, and non-finite progress', () => {
    const base = {
      summary: 'ملخص',
      whatWorked: 'عمل',
      biggestExcuse: 'لا يوجد',
      tomorrowAction: 'مهمة',
      priorityStandardSlug: 'worship',
      branches: [{ slug: 'prayer', state: 'scored', score: 8, note: null, question: null }],
      subProblems: [],
    };

    const cases: Array<{ label: string; patch: Record<string, unknown> }> = [
      { label: 'score 0', patch: { branches: [{ slug: 'prayer', state: 'scored', score: 0 }] } },
      { label: 'score 11', patch: { branches: [{ slug: 'prayer', state: 'scored', score: 11 }] } },
      {
        label: 'non-integer score',
        patch: { branches: [{ slug: 'prayer', state: 'scored', score: 7.5 }] },
      },
      {
        label: 'unknown branch',
        patch: { branches: [{ slug: 'unknown_branch', state: 'scored', score: 7 }] },
      },
      {
        label: 'unknown standard',
        patch: { priorityStandardSlug: 'ghost_std' },
      },
      {
        label: 'invalid state',
        patch: { branches: [{ slug: 'prayer', state: 'partial', score: 7 }] },
      },
      {
        label: 'invalid subProblem status',
        patch: {
          subProblems: [
            { id: 'new', title: 'مشكلة', standardSlug: 'study', status: 'overcome', progress: 50 },
          ],
        },
      },
      {
        label: 'progress out of range',
        patch: {
          subProblems: [
            { id: 'new', title: 'مشكلة', standardSlug: 'study', status: 'active', progress: 120 },
          ],
        },
      },
    ];

    for (const c of cases) {
      const res = parseMuhasabaAiResponse(
        JSON.stringify({ ...base, ...c.patch }),
        VALID_BRANCHES,
        VALID_STANDARDS,
      );
      expect(res.ok, c.label).toBe(false);
    }

    // Explicitly test non-finite progress via direct unparseable / null / string
    const badProgress = parseMuhasabaAiResponse(
      JSON.stringify({
        ...base,
        subProblems: [
          { id: 'new', title: 'مشكلة', standardSlug: 'study', status: 'active', progress: 'NaN' },
        ],
      }),
      VALID_BRANCHES,
      VALID_STANDARDS,
    );
    expect(badProgress.ok).toBe(false);
  });

  it('rejects empty input and invalid JSON cleanly in Arabic', () => {
    expect(parseMuhasabaAiResponse('   ', VALID_BRANCHES, VALID_STANDARDS).ok).toBe(false);
    const bad = parseMuhasabaAiResponse('مش JSON خالص', VALID_BRANCHES, VALID_STANDARDS);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toContain('JSON');
    }
  });
});
