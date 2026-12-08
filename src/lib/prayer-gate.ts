const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
const LABELS = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };

export interface PendingPrayer<H> {
  label: string;
  habit: H;
}

/** The most recent adhan that has passed and is still not ticked, if any. */
export function findPendingPrayer<H extends { key: string; completed: boolean }>(
  prayers: Record<(typeof PRAYERS)[number], number>,
  habits: readonly H[],
  nowMin: number
): PendingPrayer<H> | null {
  const current = [...PRAYERS].reverse().find((name) => nowMin >= prayers[name]);
  if (!current) return null;
  const habit = habits.find((h) => h.key === `prayer_${current}`);
  return habit && !habit.completed ? { label: LABELS[current], habit } : null;
}
