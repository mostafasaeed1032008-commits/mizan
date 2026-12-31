export type StickerRarity = 'common' | 'trending' | 'legendary';

export type StickerScene =
  | 'flex_cat'
  | 'tea_cup'
  | 'detective_cat'
  | 'cool_frog'
  | 'shocked_cat'
  | 'brain_glow'
  | 'cozy_king'
  | 'chef_kiss'
  | 'flame_rocket'
  | 'thug_cat'
  | 'sigma_moai'
  | 'trophy_crown';

export interface MemeStickerDef {
  key: string;
  title: string;
  subtitle: string;
  rarity: StickerRarity;
  scene: StickerScene;
  bgHex: string;
  accentHex: string;
  tiltDeg: number;
  minStage?: 1 | 2 | 3 | 4;
}

export const RARITY_ARABIC_LABELS: Record<StickerRarity, string> = {
  common: 'تريند خفيف',
  trending: 'تريند تيك توك 🔥',
  legendary: 'أسطوري 100% 👑',
};

/**
 * Curated pack of 32 TikTok / WhatsApp-style Egyptian student meme stickers
 * with die-cut sticker styling, funny reactions, and stage progression tiers.
 */
export const MEME_STICKER_CATALOG: readonly MemeStickerDef[] = [
  // Stage 1 — Warm-up Common Memes (10)
  {
    key: 'warm_01',
    title: 'سخّنّا الموتور يا ريس',
    subtitle: 'أول مرحلة في الجيب',
    rarity: 'common',
    scene: 'flex_cat',
    bgHex: '#10b981',
    accentHex: '#6ee7b7',
    tiltDeg: -2,
  },
  {
    key: 'warm_02',
    title: 'كوباية الشاي التمام',
    subtitle: 'الدماغ بدأت تفوق',
    rarity: 'common',
    scene: 'tea_cup',
    bgHex: '#d97706',
    accentHex: '#fde68a',
    tiltDeg: 2,
  },
  {
    key: 'warm_03',
    title: 'المسألة دي شفتها فين؟',
    subtitle: 'أيوة خلاص جبت الفكرة!',
    rarity: 'common',
    scene: 'detective_cat',
    bgHex: '#3b82f6',
    accentHex: '#93c5fd',
    tiltDeg: -1,
  },
  {
    key: 'warm_04',
    title: 'إحنا قدّها يا زميلي',
    subtitle: 'بداية رايقة ومنظمة',
    rarity: 'common',
    scene: 'cool_frog',
    bgHex: '#059669',
    accentHex: '#a7f3d0',
    tiltDeg: 2,
  },
  {
    key: 'warm_05',
    title: 'صدمة الحل من أول مرة',
    subtitle: 'هو أنا بقيت جامد كده؟',
    rarity: 'common',
    scene: 'shocked_cat',
    bgHex: '#8b5cf6',
    accentHex: '#ddd6fe',
    tiltDeg: -3,
  },
  {
    key: 'warm_06',
    title: 'قلم وورقة والدنيا تمام',
    subtitle: 'المذاكرة ماشية بسلاسة',
    rarity: 'common',
    scene: 'brain_glow',
    bgHex: '#0284c7',
    accentHex: '#7dd3fc',
    tiltDeg: 1,
  },
  {
    key: 'warm_07',
    title: 'على الهادي يا زبادي',
    subtitle: 'خطوة أولى بدون توتر',
    rarity: 'common',
    scene: 'cozy_king',
    bgHex: '#0d9488',
    accentHex: '#99f6e4',
    tiltDeg: -2,
  },
  {
    key: 'warm_08',
    title: 'أول الغيث يا بطل',
    subtitle: 'لسه التقيل والجميل جاي',
    rarity: 'common',
    scene: 'tea_cup',
    bgHex: '#b45309',
    accentHex: '#fcd34d',
    tiltDeg: 2,
  },
  {
    key: 'warm_09',
    title: 'يا مسهّل الحال يا رب',
    subtitle: 'عدّينا أول مطب بنجاح',
    rarity: 'common',
    scene: 'chef_kiss',
    bgHex: '#db2777',
    accentHex: '#fbcfe8',
    tiltDeg: -1,
  },
  {
    key: 'warm_10',
    title: 'الموتور دار ومكملين',
    subtitle: 'اللي بعده عالطول!',
    rarity: 'common',
    scene: 'flame_rocket',
    bgHex: '#ea580c',
    accentHex: '#fed7aa',
    tiltDeg: 3,
  },

  // Stage 2 & 3 — Momentum Trending Memes (11)
  {
    key: 'trend_01',
    title: 'أنا جامد أوي النهاردة!',
    subtitle: 'محدش عارف يوقفني',
    rarity: 'trending',
    scene: 'thug_cat',
    bgHex: '#1d4ed8',
    accentHex: '#93c5fd',
    tiltDeg: -2,
  },
  {
    key: 'trend_02',
    title: 'ثبات انفعالي يا جماعة',
    subtitle: 'كل المسائل تحت السيطرة',
    rarity: 'trending',
    scene: 'cool_frog',
    bgHex: '#047857',
    accentHex: '#6ee7b7',
    tiltDeg: 2,
  },
  {
    key: 'trend_03',
    title: 'إيه العظمة دي كلها!',
    subtitle: 'شغل أساتذة بالصلاة عالنبي',
    rarity: 'trending',
    scene: 'chef_kiss',
    bgHex: '#be185d',
    accentHex: '#f9a8d4',
    tiltDeg: -2,
  },
  {
    key: 'trend_04',
    title: 'فهمتها من غير فيديو!',
    subtitle: 'لحظة التنوير الأسطورية',
    rarity: 'trending',
    scene: 'brain_glow',
    bgHex: '#7c3aed',
    accentHex: '#c4b5fd',
    tiltDeg: 2,
  },
  {
    key: 'trend_05',
    title: 'الأسئلة بتترعش دلوقتي',
    subtitle: 'كمل قربنا من الـ 100%',
    rarity: 'trending',
    scene: 'flex_cat',
    bgHex: '#0f766e',
    accentHex: '#5eead4',
    tiltDeg: -3,
  },
  {
    key: 'trend_06',
    title: 'أوبااا على التركيز!',
    subtitle: 'الدماغ شغالة بالليزر',
    rarity: 'trending',
    scene: 'shocked_cat',
    bgHex: '#6d28d9',
    accentHex: '#ddd6fe',
    tiltDeg: 1,
  },
  {
    key: 'trend_07',
    title: 'كده إحنا في السليم أوي',
    subtitle: 'فاضل تكّة وتقفل الجلسة',
    rarity: 'trending',
    scene: 'detective_cat',
    bgHex: '#2563eb',
    accentHex: '#bfdbfe',
    tiltDeg: -1,
  },
  {
    key: 'trend_08',
    title: 'سيجما المذاكرة وصل',
    subtitle: 'هدوء حديد وتركيز صافي',
    rarity: 'trending',
    scene: 'sigma_moai',
    bgHex: '#334155',
    accentHex: '#cbd5e1',
    tiltDeg: 2,
  },
  {
    key: 'trend_09',
    title: 'أداء تريند تيك توك',
    subtitle: 'المرحلة اتنسفت حرفياً',
    rarity: 'trending',
    scene: 'flame_rocket',
    bgHex: '#dc2626',
    accentHex: '#fca5a5',
    tiltDeg: -2,
  },
  {
    key: 'trend_10',
    title: 'شاي بالنعناع للملوك',
    subtitle: 'تستاهل راحة نص الطريق',
    rarity: 'trending',
    scene: 'tea_cup',
    bgHex: '#c2410c',
    accentHex: '#fdba74',
    tiltDeg: 2,
  },
  {
    key: 'trend_11',
    title: 'إيه الحلاوة والروقان ده؟',
    subtitle: 'حلّ نضيف من غير تسرع',
    rarity: 'trending',
    scene: 'cozy_king',
    bgHex: '#0369a1',
    accentHex: '#bae6fd',
    tiltDeg: -2,
  },

  // Stage 3 Completion & Stage 4 Bonus 100%+ Exclusive Legendary Memes (11)
  {
    key: 'legend_01',
    title: 'تم التقفيل بالشياكة',
    subtitle: 'أداء فاخر 10/10 يا باشا',
    rarity: 'legendary',
    scene: 'thug_cat',
    bgHex: '#b45309',
    accentHex: '#fde047',
    tiltDeg: -2,
  },
  {
    key: 'legend_02',
    title: 'بطل الجمهورية وصل 👑',
    subtitle: 'التاج اتثبّت رسمي',
    rarity: 'legendary',
    scene: 'trophy_crown',
    bgHex: '#d97706',
    accentHex: '#fef08a',
    tiltDeg: 2,
  },
  {
    key: 'legend_03',
    title: 'الامتحان اللي يخاف مني!',
    subtitle: 'مكافأة البونص للأساطير',
    rarity: 'legendary',
    scene: 'sigma_moai',
    bgHex: '#4338ca',
    accentHex: '#fde047',
    tiltDeg: -1,
    minStage: 4,
  },
  {
    key: 'legend_04',
    title: 'فوق الـ 100% يا كينج!',
    subtitle: 'فتحت وقفلت البونص الأسطوري',
    rarity: 'legendary',
    scene: 'flame_rocket',
    bgHex: '#c026d3',
    accentHex: '#fde047',
    tiltDeg: 2,
    minStage: 4,
  },
  {
    key: 'legend_05',
    title: 'مقفل اللعبة رسمي',
    subtitle: 'الدرس ده في الجيب الصغير',
    rarity: 'legendary',
    scene: 'trophy_crown',
    bgHex: '#059669',
    accentHex: '#fef08a',
    tiltDeg: -2,
  },
  {
    key: 'legend_06',
    title: 'عالمي يا أبني والله',
    subtitle: 'ثبات وانضباط يحسدوك عليه',
    rarity: 'legendary',
    scene: 'chef_kiss',
    bgHex: '#9333ea',
    accentHex: '#fde68a',
    tiltDeg: 2,
  },
  {
    key: 'legend_07',
    title: 'كسرنا الأرقام القياسية',
    subtitle: 'نجم المرحلة الرابعة بونص',
    rarity: 'legendary',
    scene: 'brain_glow',
    bgHex: '#e11d48',
    accentHex: '#fef08a',
    tiltDeg: -2,
    minStage: 4,
  },
  {
    key: 'legend_08',
    title: 'المنهج تحت السيطرة التامة',
    subtitle: 'كل الأسئلة سلمت رايتها',
    rarity: 'legendary',
    scene: 'cool_frog',
    bgHex: '#0f766e',
    accentHex: '#fde047',
    tiltDeg: 1,
  },
  {
    key: 'legend_09',
    title: 'القط مصدوم من عظمتك',
    subtitle: 'هو في حد بيحل بالحلاوة دي؟',
    rarity: 'legendary',
    scene: 'shocked_cat',
    bgHex: '#7e22ce',
    accentHex: '#fef08a',
    tiltDeg: -3,
  },
  {
    key: 'legend_10',
    title: 'تحية عسكرية للبطل 🫡',
    subtitle: '100% + بونص في التاريخ',
    rarity: 'legendary',
    scene: 'flex_cat',
    bgHex: '#0284c7',
    accentHex: '#fde047',
    tiltDeg: 2,
    minStage: 4,
  },
  {
    key: 'legend_11',
    title: 'أحلى قفلة للمرحلة الرابعة',
    subtitle: 'تستاهل تدلع نفسك دلوقتي',
    rarity: 'legendary',
    scene: 'cozy_king',
    bgHex: '#b91c1c',
    accentHex: '#fef08a',
    tiltDeg: -1,
    minStage: 4,
  },
  // Extra Egyptian Meme Pack (+12 -> 44 total stickers)
  { key: 'eg_01', title: 'إيه العظمة دي يا فندم', subtitle: 'تركيزك النهارده غير طبيعي', rarity: 'common', scene: 'chef_kiss', bgHex: '#0f766e', accentHex: '#99f6e4', tiltDeg: -2 },
  { key: 'eg_02', title: 'مفيش وقت للقلق', subtitle: 'كله هيتحل بالهدوء', rarity: 'common', scene: 'cool_frog', bgHex: '#15803d', accentHex: '#bbf7d0', tiltDeg: 2 },
  { key: 'eg_03', title: 'الوضع تحت السيطرة تمام', subtitle: 'خطوة ورا خطوة بثبات', rarity: 'common', scene: 'cozy_king', bgHex: '#1d4ed8', accentHex: '#bfdbfe', tiltDeg: -1 },
  { key: 'eg_04', title: 'دماغ شغالة على نضيف', subtitle: 'مفيش تشتت ولا دوشة', rarity: 'trending', scene: 'brain_glow', bgHex: '#7c3aed', accentHex: '#ddd6fe', tiltDeg: 2 },
  { key: 'eg_05', title: 'خلاص قفلنا الموضوع', subtitle: 'خلصت اللي ورايا بشياكة', rarity: 'trending', scene: 'thug_cat', bgHex: '#be123c', accentHex: '#fecdd3', tiltDeg: -2 },
  { key: 'eg_06', title: 'جبتها من آخرها يا وحش', subtitle: 'ولا غلطة في التركيز', rarity: 'trending', scene: 'sigma_moai', bgHex: '#334155', accentHex: '#e2e8f0', tiltDeg: 1 },
  { key: 'eg_07', title: 'المزاج في السما 🚀', subtitle: 'يوم من أيام التاريخ', rarity: 'trending', scene: 'flame_rocket', bgHex: '#c2410c', accentHex: '#fed7aa', tiltDeg: -3 },
  { key: 'eg_08', title: 'ثقة في الله نجاح', subtitle: 'استمرارك هو السر', rarity: 'legendary', scene: 'trophy_crown', bgHex: '#a16207', accentHex: '#fef08a', tiltDeg: 2 },
  { key: 'eg_09', title: 'هدوء ما قبل الإنجاز', subtitle: 'ركزت وسيبت الكلام', rarity: 'common', scene: 'tea_cup', bgHex: '#92400e', accentHex: '#fde68a', tiltDeg: -2 },
  { key: 'eg_10', title: 'أنا كنت فين وإنت فين؟', subtitle: 'نسخة النهارده أقوى بكتير', rarity: 'trending', scene: 'shocked_cat', bgHex: '#6d28d9', accentHex: '#ddd6fe', tiltDeg: 2 },
  { key: 'eg_11', title: 'رايق ومسيطر يا صاحبي', subtitle: 'ولا موبايل يوقعك', rarity: 'legendary', scene: 'flex_cat', bgHex: '#047857', accentHex: '#a7f3d0', tiltDeg: -1 },
  { key: 'eg_12', title: 'ختام مسك للبطل', subtitle: 'تستاهل راحة حقيقية', rarity: 'legendary', scene: 'cozy_king', bgHex: '#9f1239', accentHex: '#fde047', tiltDeg: 2 },
] as const;

export const STICKER_BY_KEY = new Map<string, MemeStickerDef>(
  MEME_STICKER_CATALOG.map((s) => [s.key, s])
);

export function getStickerDef(key: string): MemeStickerDef {
  return STICKER_BY_KEY.get(key) ?? MEME_STICKER_CATALOG[0];
}

/**
 * Selects the best reward meme sticker for `stage` (`1..4`), preferring stickers
 * not yet owned for this subject, then globally unowned stickers in tier.
 */
export function pickRewardSticker(
  stage: 1 | 2 | 3 | 4,
  subjectOwnedKeys: ReadonlySet<string>,
  allOwnedKeys: ReadonlySet<string>,
  randomFn: () => number = Math.random
): MemeStickerDef {
  const allowedRarities: ReadonlySet<StickerRarity> =
    stage === 1
      ? new Set(['common'])
      : stage === 2
        ? new Set(['trending'])
        : stage === 3
          ? new Set(['trending', 'legendary'])
          : new Set(['legendary']);

  let pool = MEME_STICKER_CATALOG.filter(
    (s) =>
      allowedRarities.has(s.rarity) &&
      (stage === 4 || !s.minStage || s.minStage <= stage)
  );
  if (stage === 4) {
    const bonusExclusive = pool.filter((s) => s.minStage === 4);
    if (bonusExclusive.length > 0) {
      pool = bonusExclusive;
    }
  }

  const unownedInSubject = pool.filter((s) => !subjectOwnedKeys.has(s.key));
  const candidates =
    unownedInSubject.length > 0
      ? unownedInSubject
      : pool.filter((s) => !allOwnedKeys.has(s.key)).length > 0
        ? pool.filter((s) => !allOwnedKeys.has(s.key))
        : pool;

  const idx = Math.min(
    candidates.length - 1,
    Math.max(0, Math.floor(randomFn() * candidates.length))
  );
  return candidates[idx] ?? MEME_STICKER_CATALOG[0];
}
