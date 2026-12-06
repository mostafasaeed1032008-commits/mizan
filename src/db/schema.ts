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
]);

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
export type ActivityKind = 'meal' | 'prayer' | 'side_task' | 'break' | 'lesson';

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
  maxDailyMeals: integer('max_daily_meals').notNull().default(3),
  idlePingMinutes: integer('idle_ping_minutes').notNull().default(5),
  friendAlertAllBlocks: boolean('friend_alert_all_blocks').notNull().default(true),
  monitorBlock2Always: boolean('monitor_block2_always').notNull().default(true),
  reportMode: text('report_mode').$type<'before_sleep' | 'fixed'>().notNull().default('before_sleep'),
  reportFixedTime: text('report_fixed_time').notNull().default('21:00'),
  theme: text('theme').$type<'dark' | 'light'>().notNull().default('dark'),
  userTelegramChatId: text('user_telegram_chat_id'),
  friendTelegramChatId: text('friend_telegram_chat_id'),
  pairTokenUser: text('pair_token_user'),
  pairTokenFriend: text('pair_token_friend'),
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

/** One-off study plan blocks and recurring weekly lesson blocks. */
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
    suppressesMonitoring: boolean('suppresses_monitoring').notNull().default(false),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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

/** Tracked legitimate non-study activities (up to 3 meals/day, prayers, family/side tasks, breaks). */
export const dailyActivities = pgTable(
  'daily_activities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    date: text('date').notNull(),
    kind: text('kind').$type<ActivityKind>().notNull(),
    title: text('title').notNull(),
    note: text('note'),
    durationMin: integer('duration_min').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    plannedEndAt: timestamp('planned_end_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    source: text('source').$type<'web' | 'telegram'>().notNull().default('web'),
  },
  (table) => [
    index('daily_activities_date_idx').on(table.date),
    index('daily_activities_open_idx').on(table.endedAt),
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
