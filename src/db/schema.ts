import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const calendarBlockKindEnum = pgEnum('calendar_block_kind', [
  'study_plan',
  'lesson',
  'other',
  'workout',
  'focus',
  'sleep',
]);

export type BlockingMode = 'auto' | 'none' | 'remind_only' | 'focus' | 'hard_block';
export type WorkoutType = 'gym' | 'boxing' | 'running' | 'home' | 'mobility' | 'custom';
export type WorkoutIntensity = 'low' | 'medium' | 'high';
export type XpSourceType =
  | 'study_minute'
  | 'study_target_bonus'
  | 'milestone'
  | 'habit'
  | 'top_task'
  | 'workout'
  | 'sleep_target'
  | 'mobile_discipline';
export type ApprovalStatus = 'ACTIVE' | 'USED' | 'LOCKED' | 'EXPIRED';

export const studySessionSourceEnum = pgEnum('study_session_source', [
  'stopwatch',
  'manual',
]);

export const habitCategoryEnum = pgEnum('habit_category', [
  'prayer',
  'worship',
  'wellness',
  'custom',
]);

export type PrayerName = 'Fajr' | 'Sunrise' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha';
export type PrayerOffsetsMap = Record<PrayerName, number>;
export type BlockCode = 'block_1' | 'block_2' | 'block_3' | 'block_4' | 'block_5';

export interface WhatsAppFriendContact {
  id: string;
  name: string;
  phone: string;
}

export const DEFAULT_PRAYER_OFFSETS: PrayerOffsetsMap = {
  Fajr: 0,
  Sunrise: 0,
  Dhuhr: 0,
  Asr: 0,
  Maghrib: 0,
  Isha: 0,
};

/** Global single-user configuration (singleton row id = 1). */
export const appSettings = pgTable('app_settings', {
  id: integer('id').primaryKey().default(1),
  cityName: text('city_name').notNull().default('المحمودية، البحيرة، مصر'),
  lat: doublePrecision('lat').notNull().default(31.1839),
  lng: doublePrecision('lng').notNull().default(30.5242),
  prayerMethod: integer('prayer_method').notNull().default(5),
  globalOffsetMin: integer('global_offset_min').notNull().default(0),
  prayerOffsetsJson: jsonb('prayer_offsets_json')
    .$type<PrayerOffsetsMap>()
    .notNull()
    .default(DEFAULT_PRAYER_OFFSETS),
  wakeOffsetMin: integer('wake_offset_min').notNull().default(20),
  sleepTargetMin: integer('sleep_target_min').notNull().default(450),
  morningGraceMin: integer('morning_grace_min').notNull().default(50),
  dailyXpTargetMin: integer('daily_xp_target_min').notNull().default(360),
  reportMode: text('report_mode').$type<'before_sleep' | 'fixed'>().notNull().default('before_sleep'),
  reportFixedTime: text('report_fixed_time').notNull().default('21:00'),
  theme: text('theme').$type<'dark' | 'light'>().notNull().default('dark'),
  userTelegramChatId: text('user_telegram_chat_id'),
  friendTelegramChatId: text('friend_telegram_chat_id'),
  ownerTelegramUserId: text('owner_telegram_user_id'),
  friendTelegramUserId: text('friend_telegram_user_id'),
  /** Persistent friend-consent state (not reset per day like monitoring_state). */
  friendConsentStatus: text('friend_consent_status')
    .$type<'none' | 'pending_consent' | 'consented' | 'stopped'>()
    .notNull()
    .default('none'),
  friendConsentAt: timestamp('friend_consent_at', { withTimezone: true }),
  pairTokenUser: text('pair_token_user'),
  pairTokenFriend: text('pair_token_friend'),
  /** Logical day started via «ابدأ من الآن»: dateKey, real start, and the Fajr that ends it. */
  shiftedDayDate: text('shifted_day_date'),
  shiftedDayStartedAt: timestamp('shifted_day_started_at', { withTimezone: true }),
  shiftedDayEndsAt: timestamp('shifted_day_ends_at', { withTimezone: true }),
  whatsappFriendsJson: jsonb('whatsapp_friends_json')
    .$type<WhatsAppFriendContact[]>()
    .notNull()
    .default([]),
});

/** Cached daily prayer times, computed 5-block schedule, and excuse-day state. */
export const prayerDays = pgTable('prayer_days', {
  date: text('date').primaryKey(),
  fajrMin: integer('fajr_min').notNull(),
  sunriseMin: integer('sunrise_min').notNull(),
  dhuhrMin: integer('dhuhr_min').notNull(),
  asrMin: integer('asr_min').notNull(),
  maghribMin: integer('maghrib_min').notNull(),
  ishaMin: integer('isha_min').notNull(),
  wakeMin: integer('wake_min').notNull(),
  sleepMin: integer('sleep_min').notNull(),
  blocksJson: jsonb('blocks_json').$type<unknown>().notNull(),
  isExcused: boolean('is_excused').notNull().default(false),
  excuseReason: text('excuse_reason'),
  excusedAt: timestamp('excused_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Study subjects shown in the calendar and stopwatch selector. */
export const subjects = pgTable('subjects', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').unique(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isArchived: boolean('is_archived').notNull().default(false),
});

/** One-off study/focus/workout/sleep plan blocks and recurring weekly lesson blocks. */
export const calendarBlocks = pgTable(
  'calendar_blocks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date'),
    recurrenceDays: integer('recurrence_days').array(),
    title: text('title').notNull(),
    kind: calendarBlockKindEnum('kind').notNull().default('study_plan'),
    subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'set null' }),
    startMin: integer('start_min').notNull(),
    endMin: integer('end_min').notNull(),
    endDayOffset: integer('end_day_offset').notNull().default(0),
    blockingMode: text('blocking_mode').$type<BlockingMode>().notNull().default('auto'),
    suppressesMonitoring: boolean('suppresses_monitoring').notNull().default(false),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('calendar_blocks_date_idx').on(table.date)],
);

/** Cloud-synced study sessions and manual XP adjustments; max one open row globally. */
export const studySessions = pgTable(
  'study_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'set null' }),
    calendarBlockId: uuid('calendar_block_id').references(() => calendarBlocks.id, {
      onDelete: 'set null',
    }),
    blockCode: text('block_code').$type<BlockCode>().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    source: studySessionSourceEnum('source').notNull().default('stopwatch'),
    manualReason: text('manual_reason'),
    notes: text('notes'),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('study_sessions_single_open_idx')
      .on(sql`(1)`)
      .where(sql`${table.endedAt} IS NULL`),
    index('study_sessions_date_idx').on(table.date),
  ],
);

/** Private worship, prayer, wellness, and custom daily habits (excluded from friend report). */
export const habits = pgTable('habits', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  title: text('title').notNull(),
  category: habitCategoryEnum('category').notNull(),
  targetLabel: text('target_label'),
  tracksCount: boolean('tracks_count').notNull().default(false),
  tracksMosque: boolean('tracks_mosque').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** Daily completion state for private habits. */
export const habitLogs = pgTable(
  'habit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    habitId: uuid('habit_id')
      .notNull()
      .references(() => habits.id, { onDelete: 'cascade' }),
    completed: boolean('completed').notNull().default(false),
    countValue: integer('count_value').notNull().default(0),
    inMosque: boolean('in_mosque').notNull().default(false),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('habit_logs_date_habit_uidx').on(table.date, table.habitId)],
);

/** Top 3 priority study tasks planned for a given date (excluded from friend report). */
export const dailyTopTasks = pgTable(
  'daily_top_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    forDate: text('for_date').notNull(),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    completed: boolean('completed').notNull().default(false),
  },
  (table) => [uniqueIndex('daily_top_tasks_date_pos_uidx').on(table.forDate, table.position)],
);

/** Per-day state machine checkpoints for the 5-minute Telegram monitoring cron. */
export const monitoringState = pgTable('monitoring_state', {
  date: text('date').primaryKey(),
  pingSentAt: timestamp('ping_sent_at', { withTimezone: true }),
  pingBlockCode: text('ping_block_code').$type<BlockCode>(),
  pingTelegramMsgId: integer('ping_telegram_msg_id'),
  awaitingExcuseReason: boolean('awaiting_excuse_reason').notNull().default(false),
  excusePromptSentAt: timestamp('excuse_prompt_sent_at', { withTimezone: true }),
  cooldownUntil: timestamp('cooldown_until', { withTimezone: true }),
  breakUntil: timestamp('break_until', { withTimezone: true }),
  lastRunawayPingAt: timestamp('last_runaway_ping_at', { withTimezone: true }),
  awaitingMuhasabaJournal: boolean('awaiting_muhasaba_journal').notNull().default(false),
  muhasabaPromptSentAt: timestamp('muhasaba_prompt_sent_at', { withTimezone: true }),
  lastFriendDeliveryError: text('last_friend_delivery_error'),
  lastFriendDeliveryAt: timestamp('last_friend_delivery_at', { withTimezone: true }),
  friendConsentStatus: text('friend_consent_status')
    .$type<'none' | 'pending_consent' | 'consented' | 'stopped'>()
    .notNull()
    .default('none'),
});

/** Append-only log of missed study windows and friend escalations. */
export const neglectLogs = pgTable(
  'neglect_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    blockCode: text('block_code').$type<BlockCode>().notNull(),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
    minutesMissed: integer('minutes_missed').notNull(),
    reason: text('reason').notNull(),
    friendAlerted: boolean('friend_alerted').notNull().default(false),
    /** Idempotency key such as `date:block:bucket15m`; null for legacy rows. */
    dedupKey: text('dedup_key'),
  },
  (table) => [
    index('neglect_logs_date_idx').on(table.date),
    uniqueIndex('neglect_logs_dedup_key_uidx')
      .on(table.dedupKey)
      .where(sql`${table.dedupKey} IS NOT NULL`),
  ],
);

/** Idempotent nightly accountability reports sent to the friend; existence locks study edits. */
export const dailyReports = pgTable(
  'daily_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull().unique(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
    telegramMessageId: integer('telegram_message_id'),
    deliveryStatus: text('delivery_status')
      .$type<'pending' | 'sent' | 'failed'>()
      .notNull()
      .default('pending'),
    deliveryAttempts: integer('delivery_attempts').notNull().default(0),
    lastDeliveryError: text('last_delivery_error'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    lastDeliveryAttemptAt: timestamp('last_delivery_attempt_at', { withTimezone: true }),
  },
  (table) => [index('daily_reports_delivery_status_idx').on(table.deliveryStatus)],
);

/** Web Push VAPID browser subscriptions for user accountability alerts. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Per-subject manual problem-solving milestone progress (3 core stages + 100% Bonus). */
export const milestoneRuns = pgTable(
  'milestone_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'set null' }),
    stage1Done: boolean('stage1_done').notNull().default(false),
    stage2Done: boolean('stage2_done').notNull().default(false),
    stage3Done: boolean('stage3_done').notNull().default(false),
    bonusDone: boolean('bonus_done').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('milestone_runs_active_subject_idx').on(table.isActive, table.subjectId),
    uniqueIndex('milestone_runs_active_subject_uidx')
      .on(table.subjectId)
      .where(sql`${table.isActive} = true AND ${table.subjectId} IS NOT NULL`),
  ],
);

/** Persistent TikTok/WhatsApp-style meme stickers unlocked by completing solve milestones. */
export const earnedStickers = pgTable(
  'earned_stickers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id').references(() => milestoneRuns.id, { onDelete: 'set null' }),
    subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'set null' }),
    stickerKey: text('sticker_key').notNull(),
    stage: integer('stage').notNull(),
    rarity: text('rarity').$type<'common' | 'trending' | 'legendary'>().notNull(),
    date: text('date').notNull(),
    unlockedAt: timestamp('unlocked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('earned_stickers_subject_idx').on(table.subjectId),
    index('earned_stickers_unlocked_idx').on(table.unlockedAt),
    uniqueIndex('earned_stickers_run_stage_uidx')
      .on(table.runId, table.stage)
      .where(sql`${table.runId} IS NOT NULL`),
  ],
);

export const subjectsRelations = relations(subjects, ({ many }) => ({
  calendarBlocks: many(calendarBlocks),
  studySessions: many(studySessions),
  milestoneRuns: many(milestoneRuns),
  earnedStickers: many(earnedStickers),
}));

export const milestoneRunsRelations = relations(milestoneRuns, ({ one, many }) => ({
  subject: one(subjects, {
    fields: [milestoneRuns.subjectId],
    references: [subjects.id],
  }),
  earnedStickers: many(earnedStickers),
}));

export const earnedStickersRelations = relations(earnedStickers, ({ one }) => ({
  run: one(milestoneRuns, {
    fields: [earnedStickers.runId],
    references: [milestoneRuns.id],
  }),
  subject: one(subjects, {
    fields: [earnedStickers.subjectId],
    references: [subjects.id],
  }),
}));

export const calendarBlocksRelations = relations(calendarBlocks, ({ one, many }) => ({
  subject: one(subjects, {
    fields: [calendarBlocks.subjectId],
    references: [subjects.id],
  }),
  studySessions: many(studySessions),
}));

export const studySessionsRelations = relations(studySessions, ({ one }) => ({
  subject: one(subjects, {
    fields: [studySessions.subjectId],
    references: [subjects.id],
  }),
  calendarBlock: one(calendarBlocks, {
    fields: [studySessions.calendarBlockId],
    references: [calendarBlocks.id],
  }),
}));

export const habitsRelations = relations(habits, ({ many }) => ({
  logs: many(habitLogs),
}));

export const habitLogsRelations = relations(habitLogs, ({ one }) => ({
  habit: one(habits, {
    fields: [habitLogs.habitId],
    references: [habits.id],
  }),
}));

/** Paired Android / companion (Windows shield) devices authenticated via hashed Bearer tokens. */
export const mobileDevices = pgTable('mobile_devices', {
  id: uuid('id').defaultRandom().primaryKey(),
  label: text('label').notNull(),
  platform: text('platform').notNull().default('android'),
  tokenHash: text('token_hash').notNull().unique(),
  appVersion: text('app_version'),
  policyVersion: text('policy_version'),
  shieldVersion: text('shield_version'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  protectionStatus: text('protection_status').notNull().default('unknown'),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Ephemeral one-time pairing codes generated from Web Settings for pairing the APK. */
export const mobilePairingCodes = pgTable('mobile_pairing_codes', {
  codeHash: text('code_hash').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Aggregate-only daily mobile screen-time summary; composite PK `(date, device_id)`. */
export const mobileDailyTelemetry = pgTable(
  'mobile_daily_telemetry',
  {
    date: text('date').notNull(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => mobileDevices.id, { onDelete: 'cascade' }),
    totalScreenMin: integer('total_screen_min').notNull().default(0),
    distractingMin: integer('distracting_min').notNull().default(0),
    usefulMin: integer('useful_min').notNull().default(0),
    budgetLimitMin: integer('budget_limit_min').notNull().default(60),
    pickupsCount: integer('pickups_count').notNull().default(0),
    selfControlSavesCount: integer('self_control_saves_count').notNull().default(0),
    tamperCount: integer('tamper_count').notNull().default(0),
    armed: boolean('armed').notNull().default(false),
    protectionOk: boolean('protection_ok').notNull().default(false),
    categoryTotalsJson: jsonb('category_totals_json')
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.date, table.deviceId] }),
    index('mobile_daily_telemetry_date_idx').on(table.date),
  ],
);

/** Deduplication log for offline-first mobile sync operations. */
export const mobileAppliedOps = pgTable('mobile_applied_ops', {
  opId: uuid('op_id').primaryKey(),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => mobileDevices.id, { onDelete: 'cascade' }),
  opType: text('op_type').notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Private daily sleep logs (never sent in friend reports). */
export const sleepLogs = pgTable('sleep_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  date: text('date').notNull().unique(),
  bedtimeAt: timestamp('bedtime_at', { withTimezone: true }).notNull(),
  wakeAt: timestamp('wake_at', { withTimezone: true }).notNull(),
  durationMin: integer('duration_min').notNull(),
  qualityRating: integer('quality_rating').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** General fitness and workout sessions optionally linked to a calendar block. */
export const workoutSessions = pgTable(
  'workout_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    workoutType: text('workout_type').$type<WorkoutType>().notNull().default('custom'),
    title: text('title').notNull(),
    durationMin: integer('duration_min').notNull(),
    intensity: text('intensity').$type<WorkoutIntensity>().notNull().default('medium'),
    calendarBlockId: uuid('calendar_block_id').references(() => calendarBlocks.id, {
      onDelete: 'set null',
    }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('workout_sessions_date_idx').on(table.date)],
);

/** Server-authoritative append-only XP ledger deduplicated by idempotency_key. */
export const xpLedger = pgTable(
  'xp_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    date: text('date').notNull(),
    sourceType: text('source_type').$type<XpSourceType>().notNull(),
    sourceId: text('source_id'),
    deltaXp: integer('delta_xp').notNull(),
    reasonAr: text('reason_ar').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('xp_ledger_date_idx').on(table.date)],
);

/** Materialized owner XP, level, and streak summary (singleton id = 1). */
export const xpState = pgTable('xp_state', {
  id: integer('id').primaryKey().default(1),
  totalXp: integer('total_xp').notNull().default(0),
  level: integer('level').notNull().default(1),
  currentLevelXp: integer('current_level_xp').notNull().default(0),
  nextLevelXp: integer('next_level_xp').notNull().default(100),
  currentStreakDays: integer('current_streak_days').notNull().default(0),
  bestStreakDays: integer('best_streak_days').notNull().default(0),
  lastActiveDate: text('last_active_date'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Server-mediated one-time friend approval challenges bound to payload hash. */
export const friendApprovalRequests = pgTable('friend_approval_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  deviceId: uuid('device_id').references(() => mobileDevices.id, { onDelete: 'set null' }),
  changeType: text('change_type').notNull(),
  descriptionAr: text('description_ar').notNull(),
  reasonAr: text('reason_ar').notNull(),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
  payloadHash: text('payload_hash').notNull(),
  otpHash: text('otp_hash').notNull(),
  telegramMessageId: integer('telegram_message_id'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  status: text('status').$type<ApprovalStatus>().notNull().default('ACTIVE'),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Editable top-level Muhasaba life standards (Phase 1; immutable slug preserves history). */
export const muhasabaStandards = pgTable('muhasaba_standards', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  colorToken: text('color_token').notNull().default('emerald'),
  sortOrder: integer('sort_order').notNull().default(0),
  isArchived: boolean('is_archived').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Editable sub-branches orbiting each Muhasaba standard (immutable slug preserves scores). */
export const muhasabaBranches = pgTable(
  'muhasaba_branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    standardId: uuid('standard_id')
      .notNull()
      .references(() => muhasabaStandards.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('muhasaba_branches_standard_idx').on(table.standardId)],
);

/** One persisted Muhasaba report per logical Fajr-to-Fajr day. */
export const dailyMuhasabaReports = pgTable('daily_muhasaba_reports', {
  id: uuid('id').defaultRandom().primaryKey(),
  date: text('date').notNull().unique(),
  entryMode: text('entry_mode').$type<'full_ai' | 'minimal'>().notNull().default('full_ai'),
  minimalCheckinJson: jsonb('minimal_checkin_json').$type<{
    prayers: 'done' | 'partial' | 'missed';
    workOrStudy: 'done' | 'little' | 'no';
    selfControl?: 'clean' | 'struggled' | 'skip';
  } | null>(),
  journalText: text('journal_text').notNull().default(''),
  aiSummary: text('ai_summary'),
  whatWorked: text('what_worked'),
  biggestExcuse: text('biggest_excuse'),
  tomorrowAction: text('tomorrow_action'),
  priorityStandardId: uuid('priority_standard_id').references(() => muhasabaStandards.id, {
    onDelete: 'set null',
  }),
  followUpQuestionsJson: jsonb('follow_up_questions_json').$type<string[]>().notNull().default([]),
  rawAiJson: jsonb('raw_ai_json').$type<Record<string, unknown> | null>(),
  status: text('status').$type<'draft' | 'evaluated' | 'minimal'>().notNull().default('draft'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Independent per-branch evaluation row; unmentioned/not_applicable never carry numeric 0. */
export const muhasabaBranchScores = pgTable(
  'muhasaba_branch_scores',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => dailyMuhasabaReports.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => muhasabaBranches.id, { onDelete: 'cascade' }),
    state: text('state')
      .$type<'scored' | 'unmentioned' | 'not_applicable'>()
      .notNull()
      .default('unmentioned'),
    score: integer('score'),
    note: text('note'),
    aiQuestion: text('ai_question'),
  },
  (table) => [
    uniqueIndex('muhasaba_branch_scores_report_branch_idx').on(table.reportId, table.branchId),
    index('muhasaba_branch_scores_date_idx').on(table.date),
  ],
);

/** Emergent sub-problems tracked independently and auto-archived when resolved. */
export const muhasabaSubProblems = pgTable(
  'muhasaba_sub_problems',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    standardId: uuid('standard_id').references(() => muhasabaStandards.id, {
      onDelete: 'set null',
    }),
    status: text('status')
      .$type<'active' | 'improving' | 'worsened' | 'resolved'>()
      .notNull()
      .default('active'),
    progress: integer('progress').notNull().default(0),
    openedDate: text('opened_date').notNull(),
    resolvedDate: text('resolved_date'),
    isArchived: boolean('is_archived').notNull().default(false),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('muhasaba_sub_problems_archived_idx').on(table.isArchived, table.status)],
);

export const muhasabaStandardsRelations = relations(muhasabaStandards, ({ many }) => ({
  branches: many(muhasabaBranches),
  subProblems: many(muhasabaSubProblems),
  priorityReports: many(dailyMuhasabaReports),
}));

export const muhasabaBranchesRelations = relations(muhasabaBranches, ({ one, many }) => ({
  standard: one(muhasabaStandards, {
    fields: [muhasabaBranches.standardId],
    references: [muhasabaStandards.id],
  }),
  scores: many(muhasabaBranchScores),
}));

export const dailyMuhasabaReportsRelations = relations(dailyMuhasabaReports, ({ one, many }) => ({
  priorityStandard: one(muhasabaStandards, {
    fields: [dailyMuhasabaReports.priorityStandardId],
    references: [muhasabaStandards.id],
  }),
  branchScores: many(muhasabaBranchScores),
}));

export const muhasabaBranchScoresRelations = relations(muhasabaBranchScores, ({ one }) => ({
  report: one(dailyMuhasabaReports, {
    fields: [muhasabaBranchScores.reportId],
    references: [dailyMuhasabaReports.id],
  }),
  branch: one(muhasabaBranches, {
    fields: [muhasabaBranchScores.branchId],
    references: [muhasabaBranches.id],
  }),
}));

export const muhasabaSubProblemsRelations = relations(muhasabaSubProblems, ({ one }) => ({
  standard: one(muhasabaStandards, {
    fields: [muhasabaSubProblems.standardId],
    references: [muhasabaStandards.id],
  }),
}));

export type UrgeEventKind = 'rumination' | 'telegram_search' | 'browser_urge' | 'other';
export type UrgeEventOutcome = 'resisted' | 'slipped';
export type StrategyAdoptionStage = 'idea' | 'trying' | 'forming' | 'adopted';
export type FriendAlertType = 'level1_missed' | 'level2_followup' | 'disarm_notice';
export type FriendAlertStatus = 'sent' | 'called' | 'no_reply' | 'followup_sent' | 'superseded';

export interface StrategyStep {
  id: string;
  text: string;
  done: boolean;
}

export interface PendingKaffara {
  id: string;
  tasks: Array<{ id: string; label: string; done: boolean }>;
  createdAt: string;
}

export interface PendingRuleChange {
  id: string;
  changes: Record<string, unknown>;
  requestedAt: string;
  effectiveAt: string;
  notifiedFriend: boolean;
}

/** Private urge/rumination cutting events (100% owner-only; never leaves to friend). */
export const urgeEvents = pgTable(
  'urge_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    kind: text('kind').$type<UrgeEventKind>().notNull().default('rumination'),
    outcome: text('outcome').$type<UrgeEventOutcome>().notNull(),
    rewarded: boolean('rewarded').notNull().default(false),
    rewardedMinutes: integer('rewarded_minutes').notNull().default(0),
    triggerTag: text('trigger_tag'),
    minutesToRecover: integer('minutes_to_recover'),
    note: text('note'),
  },
  (table) => [index('urge_events_date_idx').on(table.date)],
);

/** Singleton consequence, Dead-Man, and 72h Anti-Disarm cooling-off state (`id = 1`). */
export const consequenceState = pgTable('consequence_state', {
  id: integer('id').primaryKey().default(1),
  leisureBalanceMin: integer('leisure_balance_min').notNull().default(0),
  debtBalanceMin: integer('debt_balance_min').notNull().default(0),
  strictLockUntil: timestamp('strict_lock_until', { withTimezone: true }),
  pendingKaffaraJson: jsonb('pending_kaffara_json').$type<PendingKaffara | null>(),
  futureSelfPledge: text('future_self_pledge')
    .notNull()
    .default('قوم فورًا من مكانك — 5 دقايق بعيد عن الشاشة تساوي أيام ندم.'),
  deadManEnabled: boolean('dead_man_enabled').notNull().default(true),
  deadManThresholdDays: integer('dead_man_threshold_days').notNull().default(2),
  passThresholdPct: integer('pass_threshold_pct').notNull().default(60),
  minStandardsCovered: integer('min_standards_covered').notNull().default(4),
  excuseDeadManMonthlyCap: integer('excuse_dead_man_monthly_cap').notNull().default(3),
  minDayCapPerWeek: integer('min_day_cap_per_week').notNull().default(2),
  maxRewardedResistsPerDay: integer('max_rewarded_resists_per_day').notNull().default(2),
  deadManLastAlertDate: text('dead_man_last_alert_date'),
  nightCurfewOffsetMin: integer('night_curfew_offset_min').notNull().default(30),
  pendingRuleChangesJson: jsonb('pending_rule_changes_json')
    .$type<PendingRuleChange[]>()
    .notNull()
    .default([]),
  friendDeliveryFailCount: integer('friend_delivery_fail_count').notNull().default(0),
  friendLastDeliveryError: text('friend_last_delivery_error'),
  friendLastDeliveryErrorAt: timestamp('friend_last_delivery_error_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Process-only friend alert log supporting compact `<=64 byte` idempotent Telegram callbacks. */
export const friendAlertEvents = pgTable(
  'friend_alert_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shortId: text('short_id').notNull().unique(),
    alertType: text('alert_type').$type<FriendAlertType>().notNull(),
    dateRangeKey: text('date_range_key').notNull(),
    telegramMessageId: integer('telegram_message_id'),
    status: text('status').$type<FriendAlertStatus>().notNull().default('sent'),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('friend_alert_events_type_range_uidx').on(
      table.alertType,
      table.dateRangeKey
    ),
  ]
);

/** Single-row atomic lease preventing concurrent monitoring ticks/reports. */
export const monitorTickLock = pgTable('monitor_tick_lock', {
  id: integer('id').primaryKey().default(1),
  lockedAt: timestamp('locked_at', { withTimezone: true }).notNull().defaultNow(),
  lockedBy: text('locked_by'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** Deduplication ledger for Telegram webhook `update_id` retries. */
export const telegramProcessedUpdates = pgTable('telegram_processed_updates', {
  updateId: bigint('update_id', { mode: 'number' }).primaryKey(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Phase 3 Notion-lite strategies decoupled from daily standard scores. */
export const muhasabaStrategies = pgTable('muhasaba_strategies', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  adoptionStage: text('adoption_stage').$type<StrategyAdoptionStage>().notNull().default('idea'),
  linkedStandardId: uuid('linked_standard_id').references(() => muhasabaStandards.id, {
    onDelete: 'set null',
  }),
  stepsJson: jsonb('steps_json').$type<StrategyStep[]>().notNull().default([]),
  sortOrder: integer('sort_order').notNull().default(0),
  isArchived: boolean('is_archived').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Phase 3 Obsidian-lite Markdown notes with `[[wikilink]]` extraction and backlinks. */
export const muhasabaStrategyNotes = pgTable(
  'muhasaba_strategy_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    strategyId: uuid('strategy_id').references(() => muhasabaStrategies.id, {
      onDelete: 'set null',
    }),
    standardId: uuid('standard_id').references(() => muhasabaStandards.id, {
      onDelete: 'set null',
    }),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    sourceLabel: text('source_label'),
    bodyMd: text('body_md').notNull().default(''),
    tagsJson: jsonb('tags_json').$type<string[]>().notNull().default([]),
    linkedSlugsJson: jsonb('linked_slugs_json').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('muhasaba_strategy_notes_strategy_idx').on(table.strategyId),
    index('muhasaba_strategy_notes_standard_idx').on(table.standardId),
  ],
);

export type AchievementTier = 'excellent' | 'good' | 'pass' | 'weak' | 'failing';
export type AchievementStatus = 'provisional' | 'locked';
export type ShieldEventType =
  | 'block'
  | 'tamper'
  | 'heartbeat'
  | 'policy_ack'
  | 'focus'
  | 'false_positive';

export interface ScoreWeights {
  prayers: number;
  study: number;
  habits: number;
  topTasks: number;
  muhasaba: number;
  discipline: number;
}

export interface CurfewTierOffsets {
  standard: number;
  weak: number;
  failing: number;
}

export interface BlocklistTierRules {
  allowDomains: string[];
  focusBlockDomains: string[];
}

/** Singleton DAI v1 scoring & adaptive shield policy configuration (`id = 1`). */
export const scoreConfig = pgTable('score_config', {
  id: integer('id').primaryKey().default(1),
  weightsJson: jsonb('weights_json')
    .$type<ScoreWeights>()
    .notNull()
    .default({
      prayers: 25,
      study: 30,
      habits: 15,
      topTasks: 10,
      muhasaba: 10,
      discipline: 10,
    }),
  studyTargetMin: integer('study_target_min').notNull().default(360),
  passThreshold: integer('pass_threshold').notNull().default(60),
  debtPerPoint: doublePrecision('debt_per_point').notNull().default(1),
  maxDailyRepay: integer('max_daily_repay').notNull().default(30),
  baseLeisureCapMin: integer('base_leisure_cap_min').notNull().default(60),
  floorLeisureCapMin: integer('floor_leisure_cap_min').notNull().default(10),
  bonusCapMin: integer('bonus_cap_min').notNull().default(15),
  curfewOffsetsJson: jsonb('curfew_offsets_json')
    .$type<CurfewTierOffsets>()
    .notNull()
    .default({ standard: 0, weak: 30, failing: 60 }),
  blocklistTierRulesJson: jsonb('blocklist_tier_rules_json')
    .$type<BlocklistTierRules>()
    .notNull()
    .default({
      allowDomains: [],
      focusBlockDomains: [
        'youtube.com/shorts',
        'instagram.com',
        'tiktok.com',
        'facebook.com',
        'x.com',
        'twitter.com',
        'reddit.com',
      ],
    }),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Daily Achievement Index (DAI v1) snapshots and debt settlement per logical Fajr day. */
export const achievementDaily = pgTable('achievement_daily', {
  date: text('date').primaryKey(),
  score: integer('score').notNull().default(0),
  tier: text('tier').$type<AchievementTier>().notNull().default('weak'),
  breakdownJson: jsonb('breakdown_json').$type<Record<string, unknown>>().notNull().default({}),
  shortfallPts: integer('shortfall_pts').notNull().default(0),
  debtAddedMin: integer('debt_added_min').notNull().default(0),
  debtRepaidMin: integer('debt_repaid_min').notNull().default(0),
  debtForgivenMin: integer('debt_forgiven_min').notNull().default(0),
  debtBalanceAfter: integer('debt_balance_after').notNull().default(0),
  policyVersion: text('policy_version'),
  status: text('status').$type<AchievementStatus>().notNull().default('provisional'),
  version: integer('version').notNull().default(1),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  lockedAt: timestamp('locked_at', { withTimezone: true }),
});

/** Append-only audit log for DAI computations, corrections, locks, and rule changes. */
export const achievementAudit = pgTable(
  'achievement_audit',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason').notNull().default(''),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    actor: text('actor').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('achievement_audit_date_idx').on(table.date)],
);

/** Append-only discipline debt ledger. */
export const disciplineDebtLedger = pgTable(
  'discipline_debt_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    deltaMin: integer('delta_min').notNull(),
    reason: text('reason').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('discipline_debt_ledger_date_idx').on(table.date)],
);

/** Idempotent shield events (tamper, heartbeat, policy_ack, false_positive). */
export const shieldEvents = pgTable(
  'shield_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => mobileDevices.id, { onDelete: 'cascade' }),
    opId: uuid('op_id').notNull().unique(),
    eventType: text('event_type').$type<ShieldEventType>().notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('shield_events_device_occurred_idx').on(table.deviceId, table.occurredAt)],
);

/** Aggregate-only daily shield telemetry for Windows/companion agents; composite PK `(date, device_id)`. */
export const shieldDailyTelemetry = pgTable(
  'shield_daily_telemetry',
  {
    date: text('date').notNull(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => mobileDevices.id, { onDelete: 'cascade' }),
    focusMin: integer('focus_min').notNull().default(0),
    distractionMin: integer('distraction_min').notNull().default(0),
    communicationMin: integer('communication_min').notNull().default(0),
    gamesMin: integer('games_min').notNull().default(0),
    otherMin: integer('other_min').notNull().default(0),
    keywordBlocks: integer('keyword_blocks').notNull().default(0),
    mediaBlocks: integer('media_blocks').notNull().default(0),
    tabCloses: integer('tab_closes').notNull().default(0),
    tamperAttempts: integer('tamper_attempts').notNull().default(0),
    hostsActive: boolean('hosts_active'),
    extensionActive: boolean('extension_active'),
    agentVersion: text('agent_version'),
    rulesVersion: text('rules_version'),
    policyVersionAcked: text('policy_version_acked'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.date, table.deviceId] }),
    index('shield_daily_telemetry_date_idx').on(table.date),
  ],
);
