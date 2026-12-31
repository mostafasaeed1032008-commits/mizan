export type UrgeTriggerKey =
  | 'bedtime'
  | 'boredom'
  | 'study_escape'
  | 'stress'
  | 'screen_habit'
  | 'other';

export interface UrgeTriggerOption {
  key: UrgeTriggerKey;
  label: string;
}

export const URGE_TRIGGER_OPTIONS: ReadonlyArray<UrgeTriggerOption> = [
  { key: 'bedtime', label: 'سرير وسهر' },
  { key: 'boredom', label: 'فراغ أو ملل' },
  { key: 'study_escape', label: 'هروب من مذاكرة' },
  { key: 'stress', label: 'ضغط أو توتر' },
  { key: 'screen_habit', label: 'عادة تصفح' },
  { key: 'other', label: 'سبب تاني' },
];

export interface UrgeMission {
  id: string;
  title: string;
  triggers: ReadonlyArray<UrgeTriggerKey>;
  nightFriendly: boolean;
  estimatedMin: number;
  steps: ReadonlyArray<string>;
}

const URGE_MISSIONS: ReadonlyArray<UrgeMission> = [
  {
    id: 'cold_water_hall',
    title: 'اطلع من الأوضة + مية ساقعة',
    triggers: ['bedtime', 'boredom', 'stress', 'screen_habit', 'other'],
    nightFriendly: true,
    estimatedMin: 3,
    steps: [
      'اقفل الشاشة واقلب الموبايل وشه لتحت فورًا.',
      'اطلع بره الأوضة (المطبخ أو الحمّام) والنور مفتوح.',
      'اغسل وشك ومعصميك بمية ساقعة أو اتوضّى واشرب كوباية مية.',
    ],
  },
  {
    id: 'phone_away_5m',
    title: 'عزل الموبايل 5 دقايق',
    triggers: ['bedtime', 'screen_habit', 'boredom'],
    nightFriendly: true,
    estimatedMin: 5,
    steps: [
      'حط الموبايل على الشاحن بره متناول إيدك (ترابيزة/صالة).',
      'اقعد في مكان مفتوح أو امشي دقيقة في الشقة بهدوء.',
      'ممنوع تناقش الفكرة — عدّ 30 نفس بطيء (4 شهيق / 6 زفير).',
    ],
  },
  {
    id: 'two_rakaat_reset',
    title: 'ركعتين هادئتين لإعادة الضبط',
    triggers: ['bedtime', 'stress', 'other', 'boredom'],
    nightFriendly: true,
    estimatedMin: 4,
    steps: [
      'قوم اتوضّى دلوقتي من غير تفكير.',
      'صلّي ركعتين خفيفتين وادعِ ربنا يثبتك ويصرف عنك السوء.',
      'بعد السلام ارجع لمكان مذاكرتك أو نام والموبايل بعيد.',
    ],
  },
  {
    id: 'twenty_pushups',
    title: 'تفريغ طاقة جسدية سريع',
    triggers: ['boredom', 'stress', 'study_escape', 'screen_habit'],
    nightFriendly: false,
    estimatedMin: 3,
    steps: [
      'ارمي الموبايل بعيد وابدأ فورًا 15–20 ضغط أو 25 اسكوات.',
      'اشرب كوباية مية وإنت واقف.',
      'اغسل وشك وارجع على الكرسي مش على السرير.',
    ],
  },
  {
    id: 'study_unblock',
    title: 'فك عقدة الهروب من المذاكرة',
    triggers: ['study_escape', 'stress'],
    nightFriendly: true,
    estimatedMin: 3,
    steps: [
      'اكتب في ورقة سطر واحد: «إيه الحتة اللي مضايقاني دلوقتي؟»',
      'اختار أصغر خطوة تاخد 5 دقايق بس (سؤال واحد أو نص صفحة).',
      'اقفل السوشيال وابدأها فورًا قبل ما ترجع تفكّر.',
    ],
  },
  {
    id: 'quran_aloud_page',
    title: 'قراءة نص صفحة بصوت مسموع',
    triggers: ['bedtime', 'boredom', 'stress', 'other'],
    nightFriendly: true,
    estimatedMin: 3,
    steps: [
      'سيب الموبايل وافتح مصحف ورقي (أو اطلع في مكان منوّر).',
      'اقرأ نص صفحة بصوت مسموع واضح يكسر صمت الدماغ.',
      'اقف لحظة واختار خطوة واحدة واضحة لباقي ساعتك.',
    ],
  },
];

export function pickUrgeMission(input: {
  triggerTag?: UrgeTriggerKey | null;
  cairoHour: number;
  excludeIds?: ReadonlyArray<string>;
}): UrgeMission {
  const isNight = input.cairoHour >= 22 || input.cairoHour < 5;
  const excluded = new Set(input.excludeIds ?? []);

  const candidates = URGE_MISSIONS.filter((m) => {
    if (isNight && !m.nightFriendly) return false;
    return true;
  });

  const matching = input.triggerTag
    ? candidates.filter((m) => m.triggers.includes(input.triggerTag!))
    : candidates;

  const pool = matching.length > 0 ? matching : candidates;
  const fresh = pool.filter((m) => !excluded.has(m.id));
  const finalPool = fresh.length > 0 ? fresh : pool;
  return finalPool[0] ?? URGE_MISSIONS[0];
}
