import { eq } from 'drizzle-orm';
import {
  getDb,
  mobileDailyTelemetry,
  shieldDailyTelemetry,
  type Database,
} from '@/db';
import { computeAndPersistDai, tierLabelArabic } from '@/lib/achievement';
import {
  buildFriendUnifiedTelegramCaption,
  buildOwnerUnifiedTelegramCaption,
  type PlatformUsageSummary,
  type UnifiedReportInput,
} from './unified-report';

export interface UnifiedReportBundle {
  input: UnifiedReportInput;
  ownerCaption: string;
  friendCaption: string;
  daiScore: number;
  daiTier: string;
  debtBalanceAfter: number;
}

/**
 * Loads aggregate Android + Laptop shield telemetry alongside DAI v1 and builds
 * both the owner's rich caption and the strictly aggregate-only friend caption.
 */
export async function assembleUnifiedReportBundle(
  dateKey: string,
  options: { db?: Database; now?: Date; lockDay?: boolean } = {},
): Promise<UnifiedReportBundle> {
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();

  const [daiResult, mobileTelRows, shieldTelRows] = await Promise.all([
    computeAndPersistDai(dateKey, {
      db,
      now,
      lockDay: options.lockDay,
      actor: 'system',
      reason: options.lockDay ? 'unified_report_lock' : 'unified_report_preview',
    }),
    db.select().from(mobileDailyTelemetry).where(eq(mobileDailyTelemetry.date, dateKey)),
    db.select().from(shieldDailyTelemetry).where(eq(shieldDailyTelemetry.date, dateKey)),
  ]);

  let android: PlatformUsageSummary | null = null;
  if (mobileTelRows.length > 0) {
    android = {
      platform: 'android',
      focusMinutes: mobileTelRows.reduce((acc, r) => acc + Math.max(0, r.usefulMin), 0),
      distractionMinutes: mobileTelRows.reduce((acc, r) => acc + Math.max(0, r.distractingMin), 0),
      shieldBlocks: mobileTelRows.reduce((acc, r) => acc + Math.max(0, r.selfControlSavesCount), 0),
      tamperAttempts: mobileTelRows.reduce((acc, r) => acc + Math.max(0, r.tamperCount), 0),
    };
  }

  let laptop: PlatformUsageSummary | null = null;
  if (shieldTelRows.length > 0) {
    laptop = {
      platform: 'windows',
      focusMinutes: shieldTelRows.reduce((acc, r) => acc + Math.max(0, r.focusMin), 0),
      distractionMinutes: shieldTelRows.reduce((acc, r) => acc + Math.max(0, r.distractionMin), 0),
      shieldBlocks: shieldTelRows.reduce(
        (acc, r) => acc + Math.max(0, r.keywordBlocks) + Math.max(0, r.mediaBlocks),
        0,
      ),
      tamperAttempts: shieldTelRows.reduce((acc, r) => acc + Math.max(0, r.tamperAttempts), 0),
    };
  }

  const prayerDetail = daiResult.dai.categories.prayers.detail;
  const studyDetail = daiResult.dai.categories.study.detail;

  const input: UnifiedReportInput = {
    dateKey,
    webStudyMinutes: Number(studyDetail.minutes ?? 0),
    webTargetMinutes: Number(studyDetail.targetMin ?? daiResult.config.studyTargetMin),
    prayersDone: Number(prayerDetail.done ?? 0),
    prayersTotal: Number(prayerDetail.total ?? 5),
    daiScore: daiResult.dai.score,
    daiTierLabel: tierLabelArabic(daiResult.dai.tier),
    debtBalanceMin: daiResult.debt.debtBalanceAfter,
    laptop,
    android,
  };

  return {
    input,
    ownerCaption: buildOwnerUnifiedTelegramCaption(input),
    friendCaption: buildFriendUnifiedTelegramCaption(input),
    daiScore: daiResult.dai.score,
    daiTier: daiResult.dai.tier,
    debtBalanceAfter: daiResult.debt.debtBalanceAfter,
  };
}
