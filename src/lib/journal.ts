export type JournalTag = 'mood' | 'focus' | 'idea' | 'struggle';
export type JournalPromptKey = 'win' | 'distraction' | 'tomorrow';
export type JournalMood = 1 | 2 | 3 | 4 | 5;

export interface JournalEntry {
  id: string;
  dateKey: string;
  createdAt: string; // ISO-8601
  kind: 'guided' | 'free';
  promptKey?: JournalPromptKey;
  tag: JournalTag;
  mood: JournalMood;
  text: string;
}

export const JOURNAL_STORAGE_KEY = 'mizan:journal:v1';

export const JOURNAL_TAGS: ReadonlyArray<{
  key: JournalTag;
  label: string;
  tone: 'emerald' | 'blue' | 'amber' | 'clay';
}> = [
  { key: 'focus', label: 'تركيز', tone: 'emerald' },
  { key: 'mood', label: 'مزاج', tone: 'blue' },
  { key: 'idea', label: 'فكرة', tone: 'amber' },
  { key: 'struggle', label: 'صراع نفسي', tone: 'clay' },
];

export const JOURNAL_PROMPTS: ReadonlyArray<{
  key: JournalPromptKey;
  label: string;
  placeholder: string;
  defaultTag: JournalTag;
}> = [
  {
    key: 'win',
    label: 'إيه اللي نجح النهارده؟',
    placeholder: 'إنجاز صغير أو عادة حافظت عليها أو لحظة تركيز...',
    defaultTag: 'focus',
  },
  {
    key: 'distraction',
    label: 'إيه اللي شتّتني أو تعبني؟',
    placeholder: 'موقف، شعور، أو تطبيق/عادة سحبت تركيزك...',
    defaultTag: 'struggle',
  },
  {
    key: 'tomorrow',
    label: 'خطتي الصغيرة لبكرة؟',
    placeholder: 'خطوة واحدة واضحة وقابلة للتنفيذ بسهولة...',
    defaultTag: 'idea',
  },
];

export const MOOD_LABELS: Record<JournalMood, { label: string; emoji: string }> = {
  1: { label: 'مرهق جدًا', emoji: '😔' },
  2: { label: 'متشتت', emoji: '😕' },
  3: { label: 'عادي', emoji: '😐' },
  4: { label: 'مرتاح', emoji: '🙂' },
  5: { label: 'ممتاز', emoji: '😄' },
};

const STOPWORDS = new Set([
  'في', 'من', 'علي', 'على', 'الي', 'إلى', 'عن', 'ان', 'أن', 'إن', 'كان', 'كانت',
  'ده', 'دي', 'دا', 'مش', 'بس', 'او', 'أو', 'و', 'يا', 'لو', 'ما', 'مع', 'كل',
  'اللي', 'إلي', 'هذا', 'هذه', 'هنا', 'هناك', 'بعد', 'قبل', 'عشان', 'علشان',
  'لازم', 'ممكن', 'جدا', 'جداً', 'شويه', 'شوية', 'اليوم', 'بكرة', 'النهارده',
  'the', 'and', 'for', 'that', 'this', 'with', 'have', 'from', 'but', 'not',
  'was', 'were', 'are', 'you', 'your', 'just', 'very', 'about', 'into',
]);

export interface JournalAnalysis {
  totalEntries: number;
  todayEntries: number;
  avgMood: number | null;
  tagCounts: Record<JournalTag, number>;
  topTag: JournalTag | null;
  topKeywords: Array<{ word: string; count: number }>;
  peakBucket: 'morning' | 'afternoon' | 'evening' | 'night' | null;
  moodByDay: Array<{ dateKey: string; avgMood: number; count: number }>;
  insight: string;
}

export function loadJournalEntries(): JournalEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is JournalEntry =>
        Boolean(e) &&
        typeof e.id === 'string' &&
        typeof e.dateKey === 'string' &&
        typeof e.createdAt === 'string' &&
        typeof e.text === 'string' &&
        e.text.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function saveJournalEntries(entries: JournalEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries.slice(0, 500)));
  } catch {
    // Storage quota or private mode fallback; keep in-memory state working.
  }
}

function timeBucket(iso: string): 'morning' | 'afternoon' | 'evening' | 'night' {
  const d = new Date(iso);
  const hour = Number.isNaN(d.getTime()) ? 12 : d.getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

export function bucketLabelArabic(bucket: 'morning' | 'afternoon' | 'evening' | 'night'): string {
  switch (bucket) {
    case 'morning':
      return 'الصباح';
    case 'afternoon':
      return 'بعد الظهر';
    case 'evening':
      return 'المساء';
    case 'night':
      return 'آخر الليل';
  }
}

function extractKeywords(entries: JournalEntry[]): Array<{ word: string; count: number }> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const normalized = entry.text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/[إأآ]/g, 'ا')
      .replace(/ة/g, 'ه');
    for (let token of normalized.split(/\s+/)) {
      if (token.startsWith('ال') && token.length > 4) {
        token = token.slice(2);
      }
      if (token.length < 3 || STOPWORDS.has(token)) continue;
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([word, count]) => ({ word, count }));
}

export function analyzeJournal(entries: JournalEntry[], todayDateKey: string): JournalAnalysis {
  const tagCounts: Record<JournalTag, number> = {
    focus: 0,
    mood: 0,
    idea: 0,
    struggle: 0,
  };
  const bucketCounts = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  const byDay = new Map<string, { sum: number; count: number }>();

  let moodSum = 0;
  let todayEntries = 0;

  for (const entry of entries) {
    tagCounts[entry.tag] = (tagCounts[entry.tag] ?? 0) + 1;
    bucketCounts[timeBucket(entry.createdAt)] += 1;
    moodSum += entry.mood;
    if (entry.dateKey === todayDateKey) todayEntries += 1;

    const existing = byDay.get(entry.dateKey) ?? { sum: 0, count: 0 };
    existing.sum += entry.mood;
    existing.count += 1;
    byDay.set(entry.dateKey, existing);
  }

  const totalEntries = entries.length;
  const avgMood = totalEntries > 0 ? Math.round((moodSum / totalEntries) * 10) / 10 : null;

  let topTag: JournalTag | null = null;
  let topTagCount = 0;
  for (const key of ['focus', 'mood', 'idea', 'struggle'] as JournalTag[]) {
    if (tagCounts[key] > topTagCount) {
      topTagCount = tagCounts[key];
      topTag = key;
    }
  }

  let peakBucket: JournalAnalysis['peakBucket'] = null;
  let peakCount = 0;
  for (const key of ['morning', 'afternoon', 'evening', 'night'] as const) {
    if (bucketCounts[key] > peakCount) {
      peakCount = bucketCounts[key];
      peakBucket = key;
    }
  }

  const moodByDay = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-7)
    .map(([dateKey, v]) => ({
      dateKey,
      avgMood: Math.round((v.sum / v.count) * 10) / 10,
      count: v.count,
    }));

  const topKeywords = extractKeywords(entries);

  let insight = 'ابدأ بتدوينة واحدة النهارده — كل ما تكتب أكتر، ميزان يوضحلك أنماطك بهدوء.';
  if (totalEntries > 0 && avgMood !== null) {
    const tagLabel = JOURNAL_TAGS.find((t) => t.key === topTag)?.label ?? 'عام';
    const moodText =
      avgMood >= 4
        ? 'مزاجك العام مستقر وممتاز — حافظ على الروتين اللي مريحك.'
        : avgMood >= 3
          ? 'حالتك متوازنة بين التركيز والتعب — خد استراحة قصيرة قبل أي ضغط.'
          : 'واضح إن الفترة فيها ضغط نفسي أو تشتت — خفّف الأهداف لبكرة وابدأ بخطوة صغيرة واحدة.';
    insight = `${moodText} أكتر تصنيف بتكتبه: «${tagLabel}»${peakBucket ? `، وغالبًا بتكتب في ${bucketLabelArabic(peakBucket)}` : ''}.`;
  }

  return {
    totalEntries,
    todayEntries,
    avgMood,
    tagCounts,
    topTag,
    topKeywords,
    peakBucket,
    moodByDay,
    insight,
  };
}

/**
 * Formats a concise private summary meant ONLY for the owner's own Telegram chat
 * (`userTelegramChatId`). Never send this payload to a friend's chat ID.
 */
export function formatPersonalJournalSummary(
  entries: JournalEntry[],
  dateKey: string
): string {
  const dayEntries = entries.filter((e) => e.dateKey === dateKey);
  if (dayEntries.length === 0) {
    return `📓 ملخص تدوينك الخاص (${dateKey}): لم تضف تدوينات اليوم بعد.`;
  }
  const analysis = analyzeJournal(dayEntries, dateKey);
  const moodLine =
    analysis.avgMood !== null ? `متوسط المزاج: ${analysis.avgMood}/5` : 'متوسط المزاج: —';
  const lines = [
    `📓 ملخص تدوينك الخاص (${dateKey})`,
    `• عدد التدوينات: ${dayEntries.length} | ${moodLine}`,
    `• قراءة سريعة: ${analysis.insight}`,
  ];
  if (analysis.topKeywords.length > 0) {
    lines.push(
      `• كلمات متكررة: ${analysis.topKeywords
        .slice(0, 4)
        .map((k) => k.word)
        .join('، ')}`
    );
  }
  return lines.join('\n');
}
