import { getDb, type Database } from './index';
import { muhasabaBranches, muhasabaStandards, muhasabaStrategies } from './schema';

export interface SeedMuhasabaBranch {
  slug: string;
  title: string;
  description: string;
  sortOrder: number;
}

export interface SeedMuhasabaStandard {
  slug: string;
  title: string;
  description: string;
  colorToken: string;
  sortOrder: number;
  branches: readonly SeedMuhasabaBranch[];
}

export const PRESEEDED_MUHASABA_STANDARDS: readonly SeedMuhasabaStandard[] = [
  {
    slug: 'worship',
    title: 'العبادات',
    description: 'الصلاة، القرآن، الأذكار، الصلة بالله',
    colorToken: 'emerald',
    sortOrder: 1,
    branches: [
      { slug: 'prayer', title: 'الصلاة', description: 'المحافظة على الفرائض في وقتها', sortOrder: 1 },
      {
        slug: 'quran',
        title: 'القرآن والورد اليومي',
        description: 'ورد ثابت مع تدبّر وحفظ/مراجعة',
        sortOrder: 2,
      },
      {
        slug: 'adhkar',
        title: 'أذكار الصباح والمساء',
        description: 'تحصين اليوم والالتزام بالأذكار',
        sortOrder: 3,
      },
      {
        slug: 'nawafil',
        title: 'صلاة النوافل',
        description: 'السنن الرواتب والوتر وقيام الليل',
        sortOrder: 4,
      },
      {
        slug: 'connection_with_allah',
        title: 'الصلة بالله',
        description: 'الدعاء والخشوع وحضور القلب',
        sortOrder: 5,
      },
    ],
  },
  {
    slug: 'character',
    title: 'المعاملات',
    description: 'الأخلاق، الصدق، الأمانة، ضبط الانفعال',
    colorToken: 'blue',
    sortOrder: 2,
    branches: [
      { slug: 'ethics', title: 'الأخلاق', description: 'حسن الخلق واللين في التعامل', sortOrder: 1 },
      { slug: 'honesty', title: 'الصدق', description: 'صدق القول والوضوح بلا تجميل', sortOrder: 2 },
      {
        slug: 'trustworthiness',
        title: 'الأمانة',
        description: 'أداء الحقوق والوفاء بالعهود',
        sortOrder: 3,
      },
      {
        slug: 'anger_control',
        title: 'ضبط الانفعال',
        description: 'تمالك النفس عند الغضب أو الاستفزاز',
        sortOrder: 4,
      },
    ],
  },
  {
    slug: 'social',
    title: 'الاجتماعية',
    description: 'بر الوالدين، الأهل، الصحاب، الحدود الصحية',
    colorToken: 'indigo',
    sortOrder: 3,
    branches: [
      {
        slug: 'parents',
        title: 'بر الوالدين',
        description: 'الإحسان وطلب الرضا وحسن الكلام',
        sortOrder: 1,
      },
      { slug: 'family', title: 'الأهل', description: 'صلة الرحم والود مع الإخوة والأقارب', sortOrder: 2 },
      {
        slug: 'friends',
        title: 'الصحاب',
        description: 'الصحبة الصالحة والتواصل المتوازن',
        sortOrder: 3,
      },
      {
        slug: 'boundaries',
        title: 'الحدود الصحية',
        description: 'قول لا عند الحاجة وحماية الوقت والطاقة',
        sortOrder: 4,
      },
    ],
  },
  {
    slug: 'study',
    title: 'المذاكرة والإنجاز',
    description: 'تقدم حقيقي واقعي بدون مثالية مفرطة',
    colorToken: 'gold',
    sortOrder: 4,
    branches: [
      { slug: 'studying', title: 'المذاكرة', description: 'الفهم والمراجعة المركّزة اليومية', sortOrder: 1 },
      {
        slug: 'practice_solving',
        title: 'الحل والتطبيق',
        description: 'حل الأسئلة والتمارين وتثبيت المعلومة',
        sortOrder: 2,
      },
      {
        slug: 'plan_adherence',
        title: 'الالتزام بالخطة',
        description: 'تنفيذ الأولويات الواقعية لليوم',
        sortOrder: 3,
      },
    ],
  },
  {
    slug: 'income',
    title: 'الرزق والسعي',
    description: 'شغل، بناء مهارة تدر دخل، تدبير مادي',
    colorToken: 'amber',
    sortOrder: 5,
    branches: [
      { slug: 'work', title: 'الشغل', description: 'إنجاز المهام العملية بجدية وإتقان', sortOrder: 1 },
      {
        slug: 'income_skill',
        title: 'بناء مهارة تدر دخل',
        description: 'تطوير مهارة نافعة ومربحة باستمرار',
        sortOrder: 2,
      },
      {
        slug: 'budgeting',
        title: 'التدبير المادي',
        description: 'الاعتدال في الصرف وتتبع الالتزامات',
        sortOrder: 3,
      },
    ],
  },
  {
    slug: 'health',
    title: 'الصحة والنوم',
    description: 'نوم كافي، أكل متوازن، طاقة وحركة بسيطة',
    colorToken: 'teal',
    sortOrder: 6,
    branches: [
      { slug: 'sleep', title: 'نوم كافي', description: 'ميعاد نوم وصحيان مستقر وكافٍ', sortOrder: 1 },
      {
        slug: 'nutrition',
        title: 'أكل متوازن',
        description: 'وجبات منتظمة وشرب ماء كافٍ',
        sortOrder: 2,
      },
      {
        slug: 'movement',
        title: 'طاقة وحركة بسيطة',
        description: 'تمرين خفيف أو مشي يحفظ النشاط',
        sortOrder: 3,
      },
    ],
  },
  {
    slug: 'self_control',
    title: 'ضبط النفس والنفسية',
    description: 'مقاومة التشتت، العفة، صفاء الذهن',
    colorToken: 'purple',
    sortOrder: 7,
    branches: [
      {
        slug: 'distraction_resistance',
        title: 'مقاومة التشتت',
        description: 'ضبط الهاتف والابتعاد عن السكرول العشوائي',
        sortOrder: 1,
      },
      {
        slug: 'chastity',
        title: 'العفة',
        description: 'غض البصر وحماية النفس وقطع الاسترسال',
        sortOrder: 2,
      },
      {
        slug: 'mental_clarity',
        title: 'صفاء الذهن',
        description: 'الهدوء النفسي وتفريغ الأفكار والضغوط',
        sortOrder: 3,
      },
    ],
  },
] as const;

const TOTAL_PRESEEDED_BRANCHES = PRESEEDED_MUHASABA_STANDARDS.reduce(
  (sum, standard) => sum + standard.branches.length,
  0,
);

const seededMuhasabaByDb = new WeakMap<Database, Promise<void>>();

/**
 * Idempotently seeds the 7 approved Muhasaba standards and 25 branches using
 * `onConflictDoNothing({ target: slug })`. Safe to invoke from read entry points
 * and cached per Database instance (cleared on transient error or partial result).
 */
export async function ensureMuhasabaSeeded(db?: Database): Promise<void> {
  const resolvedDb = db ?? getDb();
  const existing = seededMuhasabaByDb.get(resolvedDb);
  if (existing) {
    return existing;
  }

  const runSeed = (async () => {
    await resolvedDb
      .insert(muhasabaStandards)
      .values(
        PRESEEDED_MUHASABA_STANDARDS.map((std) => ({
          slug: std.slug,
          title: std.title,
          description: std.description,
          colorToken: std.colorToken,
          sortOrder: std.sortOrder,
        })),
      )
      .onConflictDoNothing({ target: muhasabaStandards.slug });

    const existingStandards = await resolvedDb
      .select({ id: muhasabaStandards.id, slug: muhasabaStandards.slug })
      .from(muhasabaStandards);

    const standardIdBySlug = new Map<string, string>();
    for (const row of existingStandards) {
      standardIdBySlug.set(row.slug, row.id);
    }

    const branchRows = PRESEEDED_MUHASABA_STANDARDS.flatMap((std) => {
      const standardId = standardIdBySlug.get(std.slug);
      if (!standardId) return [];
      return std.branches.map((branch) => ({
        standardId,
        slug: branch.slug,
        title: branch.title,
        description: branch.description,
        sortOrder: branch.sortOrder,
      }));
    });

    if (branchRows.length > 0) {
      await resolvedDb
        .insert(muhasabaBranches)
        .values(branchRows)
        .onConflictDoNothing({ target: muhasabaBranches.slug });
    }

    if (branchRows.length < TOTAL_PRESEEDED_BRANCHES) {
      seededMuhasabaByDb.delete(resolvedDb);
    }
  })().catch((err) => {
    seededMuhasabaByDb.delete(resolvedDb);
    throw err;
  });

  seededMuhasabaByDb.set(resolvedDb, runSeed);
  return runSeed;
}

export interface SeedMuhasabaStrategy {
  slug: string;
  title: string;
  summary: string;
  sortOrder: number;
}

export const PRESEEDED_MUHASABA_STRATEGIES: readonly SeedMuhasabaStrategy[] = [
  { slug: 'planning', title: 'التخطيط', summary: 'تحديد أولويات اليوم والأسبوع بوضوح بدون مثالية مفرطة.', sortOrder: 1 },
  { slug: 'habits_routine', title: 'العادات والروتين', summary: 'بناء حلقات روتين يومية ثابتة تحمي الطاقة والوقت.', sortOrder: 2 },
  { slug: 'adaptation', title: 'التكيف', summary: 'التعامل المرن مع الضغوط والامتحانات وأيام الطوارئ.', sortOrder: 3 },
  { slug: 'knowledge_culture', title: 'المعرفة والثقافة', summary: 'التعلم المستمر وتلخيص الأفكار العملية في ملاحظات مترابطة.', sortOrder: 4 },
  { slug: 'money_business', title: 'المال والبيزنس', summary: 'تطوير مهارات مدرة للدخل والوعي المالي العملي.', sortOrder: 5 },
  { slug: 'productivity', title: 'الإنتاجية', summary: 'إنجاز المهم الحقيقي بأقل تشتت وبخطوات قصيرة قابلة للقياس.', sortOrder: 6 },
  { slug: 'commitment', title: 'الالتزام', summary: 'الاستمرارية بعد التعثر والرجوع الهادئ بدون جلد ذات.', sortOrder: 7 },
] as const;

const seededStrategiesByDb = new WeakMap<Database, Promise<void>>();

/** Idempotently seeds the 7 approved Phase 3 Muhasaba strategies. */
export async function ensureMuhasabaStrategiesSeeded(db?: Database): Promise<void> {
  const resolvedDb = db ?? getDb();
  const existing = seededStrategiesByDb.get(resolvedDb);
  if (existing) return existing;

  const runSeed = resolvedDb
    .insert(muhasabaStrategies)
    .values(
      PRESEEDED_MUHASABA_STRATEGIES.map((st) => ({
        slug: st.slug,
        title: st.title,
        summary: st.summary,
        sortOrder: st.sortOrder,
        adoptionStage: 'idea' as const,
        stepsJson: [],
      })),
    )
    .onConflictDoNothing({ target: muhasabaStrategies.slug })
    .then(() => undefined)
    .catch((err) => {
      seededStrategiesByDb.delete(resolvedDb);
      throw err;
    });

  seededStrategiesByDb.set(resolvedDb, runSeed);
  return runSeed;
}
