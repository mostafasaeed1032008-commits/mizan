import { describe, expect, it } from 'vitest';
import {
  applyAiRoadmapJson,
  buildAiAnalysisPromptTemplate,
  LIFE_ROLES,
  type RoadmapNode,
} from '../roadmap';

describe('7-pillar accountability coach prompt and JSON analysis updater', () => {
  const existing: RoadmapNode[] = [
    {
      id: 'rm-1',
      title: 'تشتت الموبايل قبل المذاكرة',
      role: 'self_control',
      status: 'active',
      progress: 20,
      createdDateKey: '2026-12-24',
      updatedDateKey: '2026-12-24',
    },
  ];

  it('includes all 7 roles, missed-roles check, firm tone, and JSON schema', () => {
    expect(LIFE_ROLES).toHaveLength(7);
    expect(LIFE_ROLES.some((r) => r.key === 'income')).toBe(true);
    const prompt = buildAiAnalysisPromptTemplate({
      dateKey: '2026-12-25',
      journalTexts: ['أجّلت المذاكرة شوية'],
      roadmapNodes: existing,
    });
    expect(prompt).toContain('كوتش محاسبة حازم ومباشر');
    expect(prompt).toContain('الرزق والسعي');
    expect(prompt).toContain('بدون مثالية');
    expect(prompt).toContain('الأدوار اللي ما جبتش سيرتها');
    expect(prompt).toContain('missedRoles');
    expect(prompt).toContain('tomorrowAction');
    expect(prompt).toContain('```json');
  });

  it('extracts summary, missedRoles, excuse, tomorrowAction, and updates Roadmap nodes', () => {
    const aiReply = [
      'أحسنت في المبادرة، لكنك سوّفت أول ساعة.',
      '```json',
      JSON.stringify({
        summary: 'يوم متوسط؛ بدأت كويس لكنك هربت للموبايل قبل الفيزياء.',
        biggestExcuse: 'قلت لنفسي أرتاح 10 دقايق بعد الأكل وراحت ساعة.',
        missedRoles: ['الرزق والسعي', 'الصحة والنوم'],
        tomorrowAction: 'اقفل الموبايل في أوضة تانية وابدأ 25 دقيقة فيزياء.',
        updates: [
          { id: 'rm-1', status: 'improving', progress: 60, role: 'self_control' },
          { id: 'new', title: 'تطوير مهارة دخل أسبوعية', role: 'income', status: 'active', progress: 15 },
        ],
      }),
      '```',
    ].join('\n');

    const res = applyAiRoadmapJson(aiReply, existing, '2026-12-25');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.updatedCount).toBe(1);
    expect(res.value.addedCount).toBe(1);
    expect(res.value.analysis.summary).toContain('يوم متوسط');
    expect(res.value.analysis.biggestExcuse).toContain('10 دقايق');
    expect(res.value.analysis.missedRoles).toEqual(['الرزق والسعي', 'الصحة والنوم']);
    expect(res.value.analysis.tomorrowAction).toContain('25 دقيقة');
    expect(res.value.nextNodes.find((n) => n.id === 'rm-1')?.progress).toBe(60);
    expect(res.value.nextNodes.some((n) => n.role === 'income')).toBe(true);
  });

  it('stays backwards compatible when JSON only provides updates', () => {
    const res = applyAiRoadmapJson(
      JSON.stringify({ updates: [{ id: 'rm-1', status: 'overcome', progress: 80, role: 'self_control' }] }),
      existing,
      '2026-12-25'
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.nextNodes[0]?.status).toBe('overcome');
    expect(res.value.nextNodes[0]?.progress).toBe(100);
    expect(res.value.analysis.missedRoles).toEqual([]);
  });
});
