import { DEFAULT_PRAYER_OFFSETS, appSettings, habits, subjects } from './schema';
import type { Database } from './index';

export const PRESERVED_DUA_TEXT =
  '«اللهم بارك لي في وقتي، وأعنّي على ذكرك وشكرك وحسن عبادتك، ووفّقني لما تحب وترضى، وانفعني بما علّمتني وعلّمني ما ينفعني، وارزقني الإخلاص والقبول، واجعل علمي نافعًا وعملي صالحًا»';

export interface SeedSubject {
  key: string;
  name: string;
  color: string;
  sortOrder: number;
}

export const PRESEEDED_SUBJECTS: readonly SeedSubject[] = [
  { key: 'chemistry', name: 'كيمياء', color: '#10b981', sortOrder: 1 },
  { key: 'physics', name: 'فيزياء', color: '#3b82f6', sortOrder: 2 },
  { key: 'biology', name: 'أحياء', color: '#8b5cf6', sortOrder: 3 },
  { key: 'arabic', name: 'لغة عربية', color: '#f59e0b', sortOrder: 4 },
  { key: 'english', name: 'لغة إنجليزية', color: '#ec4899', sortOrder: 5 },
] as const;

export interface SeedHabit {
  key: string;
  title: string;
  category: 'prayer' | 'worship' | 'wellness';
  targetLabel: string | null;
  tracksCount: boolean;
  tracksMosque: boolean;
  sortOrder: number;
}

export const PRESEEDED_HABITS: readonly SeedHabit[] = [
  {
    key: 'prayer_fajr',
    title: 'الفجر',
    category: 'prayer',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: true,
    sortOrder: 1,
  },
  {
    key: 'prayer_dhuhr',
    title: 'الظهر',
    category: 'prayer',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: true,
    sortOrder: 2,
  },
  {
    key: 'prayer_asr',
    title: 'العصر',
    category: 'prayer',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: true,
    sortOrder: 3,
  },
  {
    key: 'prayer_maghrib',
    title: 'المغرب',
    category: 'prayer',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: true,
    sortOrder: 4,
  },
  {
    key: 'prayer_isha',
    title: 'العشاء',
    category: 'prayer',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: true,
    sortOrder: 5,
  },
  {
    key: 'qiyam_witr',
    title: 'قيام الليل / صلاة الوتر',
    category: 'worship',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 6,
  },
  {
    key: 'adhkar_morning',
    title: 'أذكار الصباح',
    category: 'worship',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 7,
  },
  {
    key: 'quran_daily',
    title: 'ورد القرآن اليومي',
    category: 'worship',
    targetLabel: 'صفحة واحدة يوميًا على الأقل',
    tracksCount: true,
    tracksMosque: false,
    sortOrder: 8,
  },
  {
    key: 'dua_barakah',
    title: 'دعاء البركة والتوفيق والنفع',
    category: 'worship',
    targetLabel: PRESERVED_DUA_TEXT,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 9,
  },
  {
    key: 'adhkar_evening',
    title: 'أذكار المساء',
    category: 'worship',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 10,
  },
  {
    key: 'adhkar_sleep',
    title: 'أذكار النوم',
    category: 'worship',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 11,
  },
  {
    key: 'light_exercise',
    title: 'الرياضة الخفيفة',
    category: 'wellness',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 12,
  },
  {
    key: 'reduce_phone',
    title: 'تقليل الهاتف / تجنب Brain Rot',
    category: 'wellness',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 13,
  },
  {
    key: 'meal_breakfast',
    title: 'وجبة الفطار',
    category: 'wellness',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    // Far above the old 1..13 range so meals never collide with existing custom habits.
    sortOrder: 101,
  },
  {
    key: 'meal_lunch',
    title: 'وجبة الغدا',
    category: 'wellness',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 102,
  },
  {
    key: 'meal_dinner',
    title: 'وجبة العشا',
    category: 'wellness',
    targetLabel: null,
    tracksCount: false,
    tracksMosque: false,
    sortOrder: 103,
  },
] as const;

const seededByDb = new WeakMap<Database, Promise<void>>();

/**
 * Idempotently inserts the singleton El Mahmoudia app settings row (id = 1),
 * the 5 initial study subjects, and the 16 default private daily habits.
 * Cached per Database instance so warm requests incur zero repeated seeding roundtrips.
 */
export async function ensureSeeded(db: Database): Promise<void> {
  const existing = seededByDb.get(db);
  if (existing) {
    return existing;
  }

  const runSeed = Promise.all([
    db
      .insert(appSettings)
      .values({
        id: 1,
        cityName: 'المحمودية، البحيرة، مصر',
        lat: 31.1839,
        lng: 30.5242,
        prayerMethod: 5,
        globalOffsetMin: 0,
        prayerOffsetsJson: { ...DEFAULT_PRAYER_OFFSETS },
        wakeOffsetMin: 20,
        sleepTargetMin: 450,
        morningGraceMin: 50,
        dailyXpTargetMin: 360,
        reportMode: 'before_sleep',
        reportFixedTime: '21:00',
        theme: 'dark',
      })
      .onConflictDoNothing({ target: appSettings.id }),
    db
      .insert(subjects)
      .values([...PRESEEDED_SUBJECTS])
      .onConflictDoNothing({ target: subjects.key }),
    db
      .insert(habits)
      .values([...PRESEEDED_HABITS])
      .onConflictDoNothing({ target: habits.key }),
  ])
    .then(() => undefined)
    .catch((err) => {
      seededByDb.delete(db);
      throw err;
    });

  seededByDb.set(db, runSeed);
  return runSeed;
}
