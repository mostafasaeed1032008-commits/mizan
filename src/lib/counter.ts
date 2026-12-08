/**
 * «عدّاد الميزان»: the on-screen study score.
 * It starts at 4 gifted hours so the day never begins at zero, and after
 * 10 real hours every extra hour counts double (10h→14, 11h→16, 12h→18).
 * Reports and stored sessions always keep the real studied time.
 */
export const GIFT_SECONDS = 4 * 3600;
export const OVERDRIVE_AFTER_SECONDS = 10 * 3600;

export function toScoreSeconds(realSeconds: number): number {
  const real = Math.max(0, Math.floor(realSeconds));
  return GIFT_SECONDS + real + Math.max(0, real - OVERDRIVE_AFTER_SECONDS);
}
