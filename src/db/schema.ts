import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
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
  },
  (table) => [index('neglect_logs_date_idx').on(table.date)],
);

/** Idempotent nightly accountability reports sent to the friend; existence locks study edits. */
export const dailyReports = pgTable('daily_reports', {
  id: uuid('id').defaultRandom().primaryKey(),
  date: text('date').notNull().unique(),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
  telegramMessageId: integer('telegram_message_id'),
});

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

/** Paired Android / companion devices authenticated via hashed Bearer tokens. */
export const mobileDevices = pgTable('mobile_devices', {
  id: uuid('id').defaultRandom().primaryKey(),
  label: text('label').notNull(),
  platform: text('platform').notNull().default('android'),
  tokenHash: text('token_hash').notNull().unique(),
  appVersion: text('app_version'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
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

/** Aggregate-only daily mobile screen-time summary; never stores app or package identifiers. */
export const mobileDailyTelemetry = pgTable('mobile_daily_telemetry', {
  date: text('date').primaryKey(),
  deviceId: uuid('device_id').references(() => mobileDevices.id, { onDelete: 'set null' }),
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
});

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
