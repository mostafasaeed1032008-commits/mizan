import { formatPersonalJournalSummary, type JournalEntry } from './journal';

export interface PlatformUsageSummary {
  platform: 'windows' | 'android';
  focusMinutes: number;
  distractionMinutes: number;
  shieldBlocks?: number;
  tamperAttempts?: number;
}

export interface UnifiedReportInput {
  dateKey: string;
  webStudyMinutes: number;
  webTargetMinutes: number;
  prayersDone?: number;
  prayersTotal?: number;
  daiScore?: number | null;
  daiTierLabel?: string | null;
  debtBalanceMin?: number | null;
  laptop?: PlatformUsageSummary | null;
  android?: PlatformUsageSummary | null;
  /** Private owner journal entries. STRICTLY omitted from friend reports. */
  ownerJournalEntries?: JournalEntry[];
}

function fmtHours(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m} د`;
  if (m === 0) return `${h} س`;
  return `${h} س ${m} د`;
}

function computeReflectionLine(input: UnifiedReportInput): string {
  const totalFocus =
    Math.max(0, input.webStudyMinutes) +
    Math.max(0, input.laptop?.focusMinutes ?? 0) +
    Math.max(0, input.android?.focusMinutes ?? 0);
  const totalDistract =
    Math.max(0, input.laptop?.distractionMinutes ?? 0) +
    Math.max(0, input.android?.distractionMinutes ?? 0);
  const target = Math.max(1, input.webTargetMinutes);
  const pct = Math.min(100, Math.round((input.webStudyMinutes / target) * 100));

  if (pct >= 90 && totalDistract <= 45) {
    return 'يوم يرفع الراس بحق — همة عالية وانضباط هادئ على كل الأجهزة.';
  }
  if (pct >= 60) {
    return 'خطوة ثابتة ومشرفة؛ ما تبقّى من يومك فرصة لختام يرضيك.';
  }
  if (totalFocus > totalDistract && totalFocus > 0) {
    return 'النية حاضرة والتركيز غلب التشتت — واصل بثبات وتدرّج.';
  }
  return 'كل يوم صفحة جديدة؛ ابدأ غدًا بأصغر خطوة تركيز، فالاستمرار أحبّ إلى القلوب.';
}

/**
 * Eloquent unified Telegram caption for the OWNER's private chat.
 * Designed to pair with the server-rendered PNG report card (`sendTelegramPhoto`).
 */
export function buildOwnerUnifiedTelegramCaption(input: UnifiedReportInput): string {
  const target = Math.max(1, input.webTargetMinutes);
  const pct = Math.min(100, Math.round((input.webStudyMinutes / target) * 100));

  const lines: string[] = [
    `⚖️ ميزان اليوم — ${input.dateKey}`,
    computeReflectionLine(input),
    '',
    `🌐 ميزان الويب: ${fmtHours(input.webStudyMinutes)} من ${fmtHours(input.webTargetMinutes)} (${pct}%)`,
  ];

  if (typeof input.prayersDone === 'number' && typeof input.prayersTotal === 'number') {
    lines.push(`🕌 الصلوات: ${input.prayersDone} / ${input.prayersTotal}`);
  }

  if (typeof input.daiScore === 'number') {
    const label = input.daiTierLabel ? ` (${input.daiTierLabel})` : '';
    const debt =
      typeof input.debtBalanceMin === 'number' && input.debtBalanceMin > 0
        ? ` • دين: ${input.debtBalanceMin} د`
        : '';
    lines.push(`🎯 مؤشر الإنجاز: ${input.daiScore}/100${label}${debt}`);
  }

  if (input.laptop) {
    const blocks = input.laptop.shieldBlocks ?? 0;
    const tamper = input.laptop.tamperAttempts ?? 0;
    const extra = blocks > 0 || tamper > 0 ? ` | صدّ: ${blocks}` : '';
    lines.push(
      `💻 اللابتوب: تركيز ${fmtHours(input.laptop.focusMinutes)} • مشتتات ${fmtHours(input.laptop.distractionMinutes)}${extra}`
    );
  }

  if (input.android) {
    const blocks = input.android.shieldBlocks ?? 0;
    const extra = blocks > 0 ? ` | صدّ: ${blocks}` : '';
    lines.push(
      `📱 الموبايل: تركيز ${fmtHours(input.android.focusMinutes)} • مشتتات ${fmtHours(input.android.distractionMinutes)}${extra}`
    );
  }

  if (input.ownerJournalEntries && input.ownerJournalEntries.length > 0) {
    lines.push('');
    lines.push(formatPersonalJournalSummary(input.ownerJournalEntries, input.dateKey));
  }

  // Telegram photo captions must stay <= 1024 characters.
  return lines.join('\n').slice(0, 1000);
}

/**
 * Privacy-safe accountability caption for the FRIEND's Telegram chat.
 * NEVER includes private journal text, mood reflections, URLs, or app titles.
 */
export function buildFriendUnifiedTelegramCaption(input: UnifiedReportInput): string {
  const target = Math.max(1, input.webTargetMinutes);
  const pct = Math.min(100, Math.round((input.webStudyMinutes / target) * 100));

  const lines: string[] = [
    `📊 متابعة ميزان — ${input.dateKey}`,
    `🌐 المذاكرة: ${fmtHours(input.webStudyMinutes)} من ${fmtHours(input.webTargetMinutes)} (${pct}%)`,
  ];

  if (typeof input.prayersDone === 'number' && typeof input.prayersTotal === 'number') {
    lines.push(`🕌 الصلوات: ${input.prayersDone} / ${input.prayersTotal}`);
  }

  if (typeof input.daiScore === 'number') {
    const label = input.daiTierLabel ? ` (${input.daiTierLabel})` : '';
    lines.push(`🎯 الإنجاز اليومي: ${input.daiScore}/100${label}`);
  }

  const totalShieldBlocks =
    (input.laptop?.shieldBlocks ?? 0) + (input.android?.shieldBlocks ?? 0);
  const totalTamper =
    (input.laptop?.tamperAttempts ?? 0) + (input.android?.tamperAttempts ?? 0);

  if (input.laptop || input.android) {
    lines.push(
      `🛡️ الدرع (لابتوب + موبايل): صدّ ${totalShieldBlocks} • محاولات تعطيل ${totalTamper}`
    );
  }

  return lines.join('\n').slice(0, 1000);
}
