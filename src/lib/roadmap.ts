export type LifeRoleKey =
  | 'worship'
  | 'character'
  | 'social'
  | 'study'
  | 'income'
  | 'health'
  | 'self_control';

export type RoadmapStatus = 'active' | 'improving' | 'overcome' | 'worsened';

export interface LifeRoleDef {
  key: LifeRoleKey;
  label: string;
  desc: string;
}

export const LIFE_ROLES: readonly LifeRoleDef[] = [
  { key: 'worship', label: 'العبادات', desc: 'الصلاة، القرآن، الأذكار، الصلة بالله' },
  { key: 'character', label: 'المعاملات', desc: 'الأخلاق، الصدق، الأمانة، ضبط الانفعال' },
  { key: 'social', label: 'الاجتماعية', desc: 'بر الوالدين، الأهل، الصحاب، الحدود الصحية' },
  { key: 'study', label: 'المذاكرة والإنجاز', desc: 'تقدم حقيقي واقعي بدون مثالية مفرطة' },
  { key: 'income', label: 'الرزق والسعي', desc: 'شغل، بناء مهارة تدر دخل، تدبير مادي' },
  { key: 'health', label: 'الصحة والنوم', desc: 'نوم كافي، أكل متوازن، طاقة وحركة بسيطة' },
  { key: 'self_control', label: 'ضبط النفس والنفسية', desc: 'مقاومة التشتت، العفة، صفاء الذهن' },
];

export interface RoadmapNode {
  id: string;
  title: string;
  role: LifeRoleKey;
  status: RoadmapStatus;
  /** 0 = just started / heavy problem, 100 = completely overcome */
  progress: number;
  note?: string;
  createdDateKey: string;
  updatedDateKey: string;
}

export interface SavedAiAnalysis {
  id: string;
  dateKey: string;
  savedAt: string;
  summary: string;
  biggestExcuse: string;
  missedRoles: string[];
  tomorrowAction: string;
  updatedCount: number;
  addedCount: number;
}

export const ROADMAP_STORAGE_KEY = 'mizan:roadmap:v1';
export const JOURNAL_DRAFTS_STORAGE_KEY = 'mizan:journal-drafts:v1';
export const AI_ANALYSES_STORAGE_KEY = 'mizan:ai-analyses:v1';

export const ROADMAP_STATUS_LABELS: Record<RoadmapStatus, string> = {
  active: 'مستمرة / بداية',
  improving: 'بتتحسن',
  overcome: 'اتخطيتها ✓',
  worsened: 'اتصعّدت / تحتاج انتباه',
};

const VALID_ROLES = new Set<string>(LIFE_ROLES.map((r) => r.key));
const VALID_STATUSES = new Set<string>(['active', 'improving', 'overcome', 'worsened']);

export function loadRoadmapNodes(): RoadmapNode[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ROADMAP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (n): n is RoadmapNode =>
        Boolean(n) && typeof n.id === 'string' && typeof n.title === 'string' && n.title.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function saveRoadmapNodes(nodes: RoadmapNode[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROADMAP_STORAGE_KEY, JSON.stringify(nodes.slice(0, 100)));
  } catch {
    // Private browsing or storage quota fallback
  }
}

export function loadJournalDrafts(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(JOURNAL_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveJournalDrafts(drafts: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  try {
    const keys = Object.keys(drafts).sort().slice(-60);
    const trimmed: Record<string, string> = {};
    for (const k of keys) trimmed[k] = drafts[k];
    window.localStorage.setItem(JOURNAL_DRAFTS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Private browsing or storage quota fallback
  }
}

export function loadSavedAiAnalyses(): SavedAiAnalysis[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AI_ANALYSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is SavedAiAnalysis =>
        Boolean(a) && typeof a.id === 'string' && typeof a.dateKey === 'string'
    );
  } catch {
    return [];
  }
}

export function saveAiAnalyses(items: SavedAiAnalysis[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AI_ANALYSES_STORAGE_KEY, JSON.stringify(items.slice(0, 60)));
  } catch {
    // Private browsing or storage quota fallback
  }
}

/**
 * Generates a sharp, direct accountability-coach Arabic prompt covering all
 * 7 life pillars. Explicitly calls out:
 * - what was actually done,
 * - what was neglected and why,
 * - which life roles were not mentioned at all today,
 * - a concise summary + one realistic task for tomorrow,
 * - a compact JSON block (`summary`, `biggestExcuse`, `missedRoles`, `tomorrowAction`, `updates`)
 *   to update Mizan's Roadmap and save the analysis automatically.
 */
export function buildAiAnalysisPromptTemplate(params: {
  dateKey: string;
  journalTexts: string[];
  roadmapNodes: RoadmapNode[];
}): string {
  const { dateKey, journalTexts, roadmapNodes } = params;
  const rolesBlock = LIFE_ROLES.map(
    (r, i) => `${i + 1}. **${r.label}** (${r.desc}) — تقييم من 10 + تشخيص صريح في سطر واحد`
  ).join('\n');

  const activeProblems = roadmapNodes.length
    ? roadmapNodes
        .map(
          (n) =>
            `- id: "${n.id}" | [${ROADMAP_STATUS_LABELS[n.status]} | ${n.progress}%] (${LIFE_ROLES.find((r) => r.key === n.role)?.label ?? n.role}) ${n.title}`
        )
        .join('\n')
    : '- لا توجد مشاكل مسجلة بعد.';

  const nonEmptyEntries = journalTexts.map((t) => t.trim()).filter(Boolean);
  const entriesBlock = nonEmptyEntries.length
    ? nonEmptyEntries.join('\n\n')
    : '(اكتب تدوين اليوم هنا قبل الإرسال)';

  return [
    `أنت **كوتش محاسبة حازم ومباشر** — صريح بدون مجاملة أو تجميل، لكن واقعي **بدون مثالية قاتلة**.`,
    `وظيفتك تحط إيدك على الحقيقة بوضوح: اللي اتعمل، واللي اتأهمل، واللي اتنسى تمامًا. حلّل تدويني ليوم ${dateKey}:`,
    '',
    '### تدوين اليوم:',
    entriesBlock,
    '',
    '### المشاكل/المراحل المسجّلة في الـRoadmap حاليًا:',
    activeProblems,
    '',
    '### المطلوب منك بالظبط (مختصر وحاسم):',
    '1. **اللي عملته فعليًا النهارده** (وقائع حقيقية من كلامي بدون نفخ).',
    '2. **اللي أهملته أو سوّفته — وليه؟** (واجهني بأي تبرير أو هروب وسمّيه باسمه).',
    '3. **تقييم الأدوار الـ 7 اليوم:**',
    rolesBlock,
    '4. **الأدوار اللي ما جبتش سيرتها خالص النهارده:** اذكر كل مجال لم يظهر في كلامي واسألني بوضوح: *ليه ما جبتش سيرته؟*',
    '5. **أولوية واحدة فقط + مهمة عملية واحدة لبكرة** (واقعية ومُحكمة، قابلة للتنفيذ بدون مثالية).',
    '6. **في آخر ردك فقط، أخرج كتلة JSON مطابقة تمامًا للشكل التالي** عشان ألصقها في ميزان فتحفظ ملخص التحليل وتحدّث الـRoadmap تلقائيًا:',
    '```json',
    '{"summary":"ملخص التحليل في جملتين حاسمتين","biggestExcuse":"أكبر تبرير أو تسويف ظهر (أو لا يوجد)","missedRoles":["أسماء المجالات غير المذكورة اليوم"],"tomorrowAction":"مهمة عملية واحدة محددة لبكرة","updates":[{"id":"معرّف_المشكلة_أو_new","title":"عنوان مختصر","role":"worship|character|social|study|income|health|self_control","status":"active|improving|overcome|worsened","progress":0}]}',
    '```',
  ].join('\n');
}

export interface RoadmapPatchResult {
  nextNodes: RoadmapNode[];
  updatedCount: number;
  addedCount: number;
  analysis: {
    summary: string;
    biggestExcuse: string;
    missedRoles: string[];
    tomorrowAction: string;
  };
}

/**
 * Extracts and applies the compact JSON block returned by any AI directly onto
 * the user's Roadmap nodes AND extracts the analysis summary fields.
 * Safely ignores extra prose or markdown code fences.
 */
export function applyAiRoadmapJson(
  rawInput: string,
  currentNodes: RoadmapNode[],
  todayDateKey: string
): { ok: true; value: RoadmapPatchResult } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'الصق رد الـAI أو كتلة الـJSON أولًا.' };
  }

  // Extract fenced ```json ... ``` block if present, otherwise first {...} object.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  let jsonCandidate = fenced ? fenced[1].trim() : trimmed;
  if (!jsonCandidate.startsWith('{')) {
    const start = jsonCandidate.indexOf('{');
    const end = jsonCandidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      jsonCandidate = jsonCandidate.slice(start, end + 1);
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonCandidate);
  } catch {
    return { ok: false, error: 'تعذر قراءة الـJSON — تأكد إن آخر رد الـAI فيه بلوك ```json``` كامل.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'الصيغة غير مطابقة: لازم تكون كائن JSON.' };
  }

  const root = parsed as Record<string, unknown>;
  if (!Array.isArray(root.updates)) {
    return { ok: false, error: 'الصيغة غير مطابقة: لازم تحتوي على قائمة updates.' };
  }

  const nextNodes = currentNodes.map((n) => ({ ...n }));
  let updatedCount = 0;
  let addedCount = 0;

  for (const item of root.updates) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
    const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
    const rawRole = typeof rec.role === 'string' ? rec.role.trim() : 'study';
    const rawStatus = typeof rec.status === 'string' ? rec.status.trim() : 'active';
    const rawProgress =
      typeof rec.progress === 'number' && Number.isFinite(rec.progress)
        ? Math.max(0, Math.min(100, Math.round(rec.progress)))
        : 0;

    const role: LifeRoleKey = VALID_ROLES.has(rawRole) ? (rawRole as LifeRoleKey) : 'study';
    const status: RoadmapStatus = VALID_STATUSES.has(rawStatus)
      ? (rawStatus as RoadmapStatus)
      : 'active';

    const existingIdx =
      rawId && rawId !== 'new'
        ? nextNodes.findIndex((n) => n.id === rawId)
        : rawTitle
          ? nextNodes.findIndex((n) => n.title.trim() === rawTitle)
          : -1;

    if (existingIdx >= 0) {
      nextNodes[existingIdx] = {
        ...nextNodes[existingIdx],
        title: rawTitle || nextNodes[existingIdx].title,
        role,
        status,
        progress: status === 'overcome' ? 100 : rawProgress,
        updatedDateKey: todayDateKey,
      };
      updatedCount += 1;
    } else if (rawTitle) {
      nextNodes.unshift({
        id: `rm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: rawTitle,
        role,
        status,
        progress: status === 'overcome' ? 100 : rawProgress,
        createdDateKey: todayDateKey,
        updatedDateKey: todayDateKey,
      });
      addedCount += 1;
    }
  }

  const summary = typeof root.summary === 'string' ? root.summary.trim() : '';
  const biggestExcuse = typeof root.biggestExcuse === 'string' ? root.biggestExcuse.trim() : '';
  const tomorrowAction =
    typeof root.tomorrowAction === 'string' ? root.tomorrowAction.trim() : '';
  const missedRoles = Array.isArray(root.missedRoles)
    ? root.missedRoles
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter(Boolean)
        .slice(0, 7)
    : [];

  return {
    ok: true,
    value: {
      nextNodes,
      updatedCount,
      addedCount,
      analysis: {
        summary,
        biggestExcuse,
        missedRoles,
        tomorrowAction,
      },
    },
  };
}
