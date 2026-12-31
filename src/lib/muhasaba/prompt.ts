import {
  PROBLEM_STATUS_LABELS,
  type MuhasabaBranchState,
  type MuhasabaProblemStatus,
  type MuhasabaPromptInput,
  type ParsedMuhasabaAiResponse,
  type ParsedMuhasabaBranchScore,
  type ParsedMuhasabaSubProblemUpdate,
} from './types';

const VALID_BRANCH_STATES = new Set<MuhasabaBranchState>([
  'scored',
  'unmentioned',
  'not_applicable',
]);
const VALID_PROBLEM_STATUSES = new Set<MuhasabaProblemStatus>([
  'active',
  'improving',
  'worsened',
  'resolved',
]);

/**
 * Builds the unified firm-yet-realistic accountability coach prompt injecting:
 * - active standards & branches with stable immutable slugs,
 * - today's habits facts snapshot,
 * - active sub-problems (UUID + title + status + progress),
 * - the strict spec §5.6 JSON output schema.
 */
export function buildMuhasabaPrompt(input: MuhasabaPromptInput): string {
  const standardsBlock = input.standards
    .map((std, i) => {
      const branchesList = std.branches
        .map((b) => `   - slug: "${b.slug}" — **${b.title}**${b.description ? ` (${b.description})` : ''}`)
        .join('\n');
      return `${i + 1}. **${std.title}** (slug: "${std.slug}")\n${branchesList}`;
    })
    .join('\n');

  const habitsBlock = input.habitsSnapshot.length
    ? input.habitsSnapshot.map((line) => `- ${line}`).join('\n')
    : '- لا توجد حقائق عادات مسجّلة لهذا اليوم بعد.';

  const problemsBlock = input.activeProblems.length
    ? input.activeProblems
        .map(
          (p) =>
            `- id: "${p.id}" | [${PROBLEM_STATUS_LABELS[p.status]} | ${p.progress}%] (${p.standardSlug ?? 'general'}) ${p.title}`,
        )
        .join('\n')
    : '- لا توجد مشاكل فرعية نشطة حاليًا.';

  const journalBlock = input.journalText.trim() || '(اكتب تدوين اليوم هنا قبل الإرسال)';

  return [
    'أنت **كوتش محاسبة حازم ومباشر** — صريح بدون مجاملة أو تجميل، لكن واقعي **بدون مثالية قاتلة**.',
    `المبدأ: الإنسان أقوال وأفعال، والإنسان ابن يومه. حلّل يوم المحاسبة **${input.dateKey}**:`,
    '',
    '### تدوين اليوم:',
    journalBlock,
    '',
    '### حقائق العادات المسجّلة من ميزان اليوم:',
    habitsBlock,
    '',
    '### المعايير الأساسية وفروعها (التزم بالـslug الثابت حرفيًا):',
    standardsBlock,
    '',
    '### المشاكل الفرعية النشطة حاليًا:',
    problemsBlock,
    '',
    '### قواعد صارمة للتقييم:',
    '- أي فرع لم أذكره في تدويني أو حقائق العادات ضعه **`state: "unmentioned"`** مع **`score: null`** واكتب سؤالًا صريحًا عنه في `question`. **ممنوع تعطيه 0 أو درجة مُلفّقة!**',
    '- إذا كان فرع غير قابل للتطبيق اليوم (عذر/ظرف)، ضعه `state: "not_applicable"` مع `score: null`.',
    '- الفروع التي ذكرتها فعليًا فقط تأخذ `state: "scored"` ودرجة عددية صحيحة من **`1` إلى `10` فقط**.',
    '- المذاكرة الورقية إنجاز حقيقي — لا تخفّض تقييمها لمجرد غياب عدّاد إلكتروني.',
    '',
    '### المطلوب في نهاية ردك فقط:',
    'أخرج كتلة JSON واحدة مطابقة تمامًا للشكل التالي (داخل ```json```):',
    '```json',
    '{',
    '  "summary": "ملخص حاسم في جملتين",',
    '  "whatWorked": "ما أنجز فعليًا بدون نفخ",',
    '  "biggestExcuse": "أكبر تبرير أو تسويف ظهر (أو لا يوجد)",',
    '  "tomorrowAction": "مهمة عملية واحدة محددة لبكرة",',
    '  "priorityStandardSlug": "slug_المعيار_الأولى_الآن_أو_null",',
    '  "branches": [',
    '    { "slug": "prayer", "state": "scored", "score": 8, "note": "ملاحظة قصيرة", "question": null },',
    '    { "slug": "chastity", "state": "unmentioned", "score": null, "note": null, "question": "عملت إيه النهارده في العفة؟" }',
    '  ],',
    '  "subProblems": [',
    '    { "id": "uuid_أو_new", "title": "عنوان مختصر", "standardSlug": "self_control", "status": "active|improving|worsened|resolved", "progress": 0 }',
    '  ]',
    '}',
    '```',
  ].join('\n');
}

function extractJsonCandidate(rawInput: string): string {
  const trimmed = rawInput.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  let candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith('{')) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      candidate = candidate.slice(start, end + 1);
    }
  }
  return candidate;
}

function readOptionalTrimmedString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extracts and strictly validates the AI JSON block.
 * Rejects scores outside integer `1..10`, unknown slugs, invalid state/status,
 * or non-finite progress instead of silently coercing bad values to `0`.
 */
export function parseMuhasabaAiResponse(
  rawInput: string,
  validBranchSlugs: ReadonlySet<string>,
  validStandardSlugs: ReadonlySet<string>,
): { ok: true; value: ParsedMuhasabaAiResponse } | { ok: false; error: string } {
  if (!rawInput || !rawInput.trim()) {
    return { ok: false, error: 'الصق رد الـAI أو كتلة الـJSON أولًا.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonCandidate(rawInput));
  } catch {
    return {
      ok: false,
      error: 'تعذر قراءة الـJSON — تأكد أن رد الـAI يحتوي على بلوك ```json``` كامل وسليم.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'الصيغة غير مطابقة: يجب أن يكون الناتج كائن JSON.' };
  }

  const root = parsed as Record<string, unknown>;
  const summary = readOptionalTrimmedString(root.summary) ?? '';
  const whatWorked = readOptionalTrimmedString(root.whatWorked) ?? '';
  const biggestExcuse = readOptionalTrimmedString(root.biggestExcuse) ?? '';
  const tomorrowAction = readOptionalTrimmedString(root.tomorrowAction) ?? '';

  let priorityStandardSlug: string | null = null;
  if (root.priorityStandardSlug !== undefined && root.priorityStandardSlug !== null) {
    if (typeof root.priorityStandardSlug !== 'string') {
      return { ok: false, error: 'حقل priorityStandardSlug غير صالح.' };
    }
    const candidate = root.priorityStandardSlug.trim();
    if (candidate.length > 0) {
      if (!validStandardSlugs.has(candidate)) {
        return { ok: false, error: `معيار الأولوية غير معروف: "${candidate}".` };
      }
      priorityStandardSlug = candidate;
    }
  }

  if (!Array.isArray(root.branches)) {
    return { ok: false, error: 'الصيغة غير مطابقة: يجب أن تحتوي على قائمة branches.' };
  }

  const branches: ParsedMuhasabaBranchScore[] = [];
  const seenBranches = new Set<string>();
  for (let i = 0; i < root.branches.length; i += 1) {
    const rawItem = root.branches[i];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return { ok: false, error: `عنصر الفرع رقم ${i + 1} غير صالح.` };
    }
    const rec = rawItem as Record<string, unknown>;
    const slug = typeof rec.slug === 'string' ? rec.slug.trim() : '';
    if (!slug || !validBranchSlugs.has(slug)) {
      return { ok: false, error: `slug فرع غير معروف أو فارغ: "${slug || '—'}".` };
    }
    if (seenBranches.has(slug)) {
      return { ok: false, error: `تكرار الفرع "${slug}" أكثر من مرة داخل branches.` };
    }
    seenBranches.add(slug);

    const stateRaw = typeof rec.state === 'string' ? rec.state.trim() : '';
    if (!VALID_BRANCH_STATES.has(stateRaw as MuhasabaBranchState)) {
      return {
        ok: false,
        error: `حالة غير صالحة للفرع "${slug}": "${stateRaw || '—'}" (المسموح: scored | unmentioned | not_applicable).`,
      };
    }
    const state = stateRaw as MuhasabaBranchState;

    let score: number | null = null;
    if (state === 'scored') {
      if (
        typeof rec.score !== 'number' ||
        !Number.isFinite(rec.score) ||
        !Number.isInteger(rec.score) ||
        rec.score < 1 ||
        rec.score > 10
      ) {
        return {
          ok: false,
          error: `درجة غير صالحة للفرع "${slug}": يجب أن تكون عددًا صحيحًا بين 1 و 10.`,
        };
      }
      score = rec.score;
    }

    branches.push({
      slug,
      state,
      score,
      note: readOptionalTrimmedString(rec.note),
      question: readOptionalTrimmedString(rec.question),
    });
  }

  const rawProblems = root.subProblems === undefined ? [] : root.subProblems;
  if (!Array.isArray(rawProblems)) {
    return { ok: false, error: 'الصيغة غير مطابقة: يجب أن يكون subProblems مصفوفة.' };
  }

  const subProblems: ParsedMuhasabaSubProblemUpdate[] = [];
  for (let i = 0; i < rawProblems.length; i += 1) {
    const rawItem = rawProblems[i];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return { ok: false, error: `عنصر المشكلة الفرعية رقم ${i + 1} غير صالح.` };
    }
    const rec = rawItem as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : 'new';
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    if (!title) {
      return { ok: false, error: `المشكلة الفرعية رقم ${i + 1} بدون عنوان صالح.` };
    }

    let standardSlug: string | null = null;
    if (rec.standardSlug !== undefined && rec.standardSlug !== null) {
      if (typeof rec.standardSlug !== 'string') {
        return { ok: false, error: `standardSlug غير صالح للمشكلة "${title}".` };
      }
      const trimmedStd = rec.standardSlug.trim();
      if (trimmedStd.length > 0) {
        if (!validStandardSlugs.has(trimmedStd)) {
          return { ok: false, error: `معيار غير معروف للمشكلة "${title}": "${trimmedStd}".` };
        }
        standardSlug = trimmedStd;
      }
    }

    const statusRaw = typeof rec.status === 'string' ? rec.status.trim() : '';
    if (!VALID_PROBLEM_STATUSES.has(statusRaw as MuhasabaProblemStatus)) {
      return {
        ok: false,
        error: `حالة غير صالحة للمشكلة "${title}": "${statusRaw || '—'}" (المسموح: active | improving | worsened | resolved).`,
      };
    }
    const status = statusRaw as MuhasabaProblemStatus;

    if (
      typeof rec.progress !== 'number' ||
      !Number.isFinite(rec.progress) ||
      rec.progress < 0 ||
      rec.progress > 100
    ) {
      return {
        ok: false,
        error: `نسبة التقدم غير صالحة للمشكلة "${title}": يجب أن تكون رقمًا بين 0 و 100.`,
      };
    }
    const progress = status === 'resolved' ? 100 : Math.round(rec.progress);

    subProblems.push({
      id,
      title,
      standardSlug,
      status,
      progress,
    });
  }

  return {
    ok: true,
    value: {
      summary,
      whatWorked,
      biggestExcuse,
      tomorrowAction,
      priorityStandardSlug,
      branches,
      subProblems,
      rawJson: root,
    },
  };
}
