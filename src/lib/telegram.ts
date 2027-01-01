export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export interface TelegramUser {
  id: number;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type?: string;
}

export interface TelegramMessage {
  message_id: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  date?: number;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramCallOptions {
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TELEGRAM_TIMEOUT_MS = 10_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number = DEFAULT_TELEGRAM_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface SendTelegramMessageOptions extends TelegramCallOptions {
  replyMarkup?: TelegramInlineKeyboardMarkup;
}

export interface SendTelegramPhotoOptions extends TelegramCallOptions {
  caption?: string;
  filename?: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
}

export interface SendTelegramMessageResult {
  ok: boolean;
  messageId: number | null;
  httpStatus?: number | null;
  errorCode?: number | null;
  description?: string | null;
}

export interface FriendAlertKeyboardIds {
  alertId: string;
}

/**
 * Builds the neutral Level-1 Dead-Man friend alert keyboard (<=64-byte callback_data).
 * Zero sensitive wording or internal score data.
 */
export function buildFriendAlertKeyboard(alertId: string): TelegramInlineKeyboardMarkup {
  const shortId = alertId.trim().slice(0, 36);
  return {
    inline_keyboard: [
      [
        { text: '📞 كلمته', callback_data: `fr_ok:${shortId}` },
        { text: '📵 ما ردّش', callback_data: `fr_nr:${shortId}` },
      ],
      [{ text: '❓ اسكريبت 3 دقايق', callback_data: `fr_sc:${shortId}` }],
    ],
  };
}

/** Builds the explicit partner consent keyboard shown once upon friend pairing. */
export function buildFriendConsentKeyboard(alertId: string): TelegramInlineKeyboardMarkup {
  const shortId = alertId.trim().slice(0, 36);
  return {
    inline_keyboard: [
      [{ text: '✅ موافق أكون شريك التزام', callback_data: `fr_ac:${shortId}` }],
    ],
  };
}

export type MinimalPrayerValue = 'done' | 'partial' | 'missed';
export type MinimalWorkValue = 'done' | 'little' | 'no';

export interface MinimalCheckinSelection {
  prayers?: MinimalPrayerValue;
  workOrStudy?: MinimalWorkValue;
}

const MINIMAL_PRAYER_VALUES = ['done', 'partial', 'missed'] as const;
const MINIMAL_WORK_VALUES = ['done', 'little', 'no'] as const;

function encodeOther(value: string | undefined): string {
  return value ?? '-';
}

function mark(selected: string | undefined, value: string): string {
  return selected === value ? '● ' : '';
}

/**
 * Builds the private 3-tap «يوم حد أدنى 30 ثانية» keyboard (owner chat only).
 * The current two-dimension selection is encoded into every button's
 * callback_data so the stateless webhook handler can re-render the keyboard
 * and finally persist the REAL choices instead of fabricating `done/done`.
 */
export function buildMinimalCheckinKeyboard(
  selection: MinimalCheckinSelection = {}
): TelegramInlineKeyboardMarkup {
  const { prayers, workOrStudy } = selection;
  const ready = Boolean(prayers && workOrStudy);
  return {
    inline_keyboard: [
      [
        { text: `${mark(prayers, 'done')}صلاة: تمام`, callback_data: `mu_mp:done|${encodeOther(workOrStudy)}` },
        { text: `${mark(prayers, 'partial')}صلاة: نص`, callback_data: `mu_mp:partial|${encodeOther(workOrStudy)}` },
        { text: `${mark(prayers, 'missed')}صلاة: قصّرت`, callback_data: `mu_mp:missed|${encodeOther(workOrStudy)}` },
      ],
      [
        { text: `${mark(workOrStudy, 'done')}شغل: أنجزت`, callback_data: `mu_mw:done|${encodeOther(prayers)}` },
        { text: `${mark(workOrStudy, 'little')}شغل: قليل`, callback_data: `mu_mw:little|${encodeOther(prayers)}` },
        { text: `${mark(workOrStudy, 'no')}شغل: لأ`, callback_data: `mu_mw:no|${encodeOther(prayers)}` },
      ],
      [
        {
          text: ready ? '✅ حفظ الحد الأدنى' : '✅ حفظ الحد الأدنى (اختر البندين)',
          callback_data: ready ? `mu_min_save|${prayers}|${workOrStudy}` : 'mu_min_save',
        },
      ],
    ],
  };
}

export type ParsedMinimalCallback =
  | { kind: 'prayer'; value: MinimalPrayerValue; workOrStudy?: MinimalWorkValue }
  | { kind: 'work'; value: MinimalWorkValue; prayers?: MinimalPrayerValue }
  | { kind: 'save'; prayers?: MinimalPrayerValue; workOrStudy?: MinimalWorkValue };

function asPrayer(value: string | undefined): MinimalPrayerValue | undefined {
  return value && (MINIMAL_PRAYER_VALUES as readonly string[]).includes(value)
    ? (value as MinimalPrayerValue)
    : undefined;
}

function asWork(value: string | undefined): MinimalWorkValue | undefined {
  return value && (MINIMAL_WORK_VALUES as readonly string[]).includes(value)
    ? (value as MinimalWorkValue)
    : undefined;
}

/**
 * Parses minimal-check-in callbacks. Accepts both the legacy single-value
 * buttons (`mu_mp:done`) and the state-carrying forms
 * (`mu_mp:partial|little`, `mu_min_save|partial|little`).
 */
export function parseMinimalCheckinCallback(action: string): ParsedMinimalCallback | null {
  if (action === 'mu_min_save') return { kind: 'save' };
  if (action.startsWith('mu_min_save|')) {
    const [, prayerRaw, workRaw] = action.split('|');
    return { kind: 'save', prayers: asPrayer(prayerRaw), workOrStudy: asWork(workRaw) };
  }
  if (action.startsWith('mu_mp:')) {
    const [value, workRaw] = action.slice('mu_mp:'.length).split('|');
    const prayer = asPrayer(value);
    if (!prayer) return null;
    return { kind: 'prayer', value: prayer, workOrStudy: asWork(workRaw) };
  }
  if (action.startsWith('mu_mw:')) {
    const [value, prayerRaw] = action.slice('mu_mw:'.length).split('|');
    const work = asWork(value);
    if (!work) return null;
    return { kind: 'work', value: work, prayers: asPrayer(prayerRaw) };
  }
  return null;
}

/** Builds the inline action keyboard attached to 10-minute idle accountability pings. */
export function buildStrictPingKeyboard(): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: '▶ بدأت أذاكر الآن', callback_data: 'start_study' },
        { text: '☕ استراحة 15 دقيقة', callback_data: 'break_15' },
      ],
      [
        { text: '📚 في درس الآن (60د)', callback_data: 'lesson_60' },
        { text: '🤒 يوم عذر / تعبان', callback_data: 'excuse_prompt' },
      ],
    ],
  };
}

/** Builds the inline action keyboard attached to 180-minute runaway stopwatch check-ins. */
export function buildRunawayPingKeyboard(): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: '✅ لسه بذاكر', callback_data: 'runaway_ok' },
        { text: '⏸ وقفه دلوقتي', callback_data: 'runaway_stop' },
      ],
    ],
  };
}

/**
 * Builds the friendly interactive companion menu keyboard.
 * When a valid HTTPS `webAppUrl` is provided, adds a native Telegram Mini App button.
 */
export function buildCompanionMenuKeyboard(
  webAppUrl?: string | null
): TelegramInlineKeyboardMarkup {
  const rows: TelegramInlineButton[][] = [
    [
      { text: '📊 حالة اليوم', callback_data: 'menu_status' },
      { text: '🖼 اسكرين التقرير', callback_data: 'menu_report' },
    ],
    [
      { text: '▶ ابدأ مذاكرة', callback_data: 'start_study' },
      { text: '⏸ وقّف العداد', callback_data: 'runaway_stop' },
    ],
    [
      { text: '☕ استراحة 15د', callback_data: 'break_15' },
      { text: '📚 في درس (60د)', callback_data: 'lesson_60' },
    ],
  ];

  const cleanUrl = (webAppUrl ?? '').trim();
  if (cleanUrl.startsWith('https://')) {
    rows.push([{ text: '📱 افتح لوحة ميزان (داشبورد)', web_app: { url: cleanUrl } }]);
  }

  rows.push([
    { text: '⚠️ بدأت أسرح', callback_data: 'mu_urge' },
    { text: '⚖️ محاسبة اليوم', callback_data: 'mu_journal' },
  ]);
  rows.push([
    { text: '🌙 وضع النوم', callback_data: 'mu_sleep' },
    { text: '⚡ يوم حد أدنى 30ث', callback_data: 'mu_minimal' },
  ]);
  rows.push([
    { text: '💪 كلمة تشجيع', callback_data: 'menu_motivate' },
    { text: '🤒 يوم عذر', callback_data: 'excuse_prompt' },
  ]);

  return { inline_keyboard: rows };
}

const MOTIVATION_MESSAGES = [
  'عاش يا بطل! ربع ساعة تركيز حقيقي دلوقتي أحسن من ساعتين سرحان. ابدأ وأنا معاك خطوة بخطوة 💪',
  'كل دقيقة بتحافظ فيها على وقتك وحمايتك بتقربك من هدفك. استمر وثبت على المبدأ يا صديقي ✨',
  'لو حاسس بكسل أو تشتت، اقفل كل التابات وافتح العداد 25 دقيقة بس — هتلاقي نفسك اندمجت لوحدك 🔥',
  'يوم جديد وفرصة جديدة تتفوق على نفسك بتاعة إمبارح. أنا هنا أفكرك وأشجعك — يلا بينا! 🚀',
];

export function pickMotivationMessage(seed = Date.now()): string {
  const idx = Math.abs(Math.floor(seed)) % MOTIVATION_MESSAGES.length;
  return MOTIVATION_MESSAGES[idx]!;
}

/** Registers the persistent Telegram slash-command menu for the bot. */
export async function setTelegramBotCommands(options: TelegramCallOptions = {}): Promise<boolean> {
  const res = await callTelegramApi(
    'setMyCommands',
    {
      commands: [
        { command: 'menu', description: 'القائمة التفاعلية وداشبورد ميزان' },
        { command: 'status', description: 'ملخص ساعات وحالة اليوم' },
        { command: 'today', description: 'اسكرين وتقرير اليوم' },
        { command: 'yesterday', description: 'اسكرين وتقرير الأمس' },
        { command: 'motivate', description: 'رسالة تشجيع سريعة' },
      ],
    },
    options
  );
  return res.ok;
}

/** Configures Telegram's native chat Menu button to open Mizan as a Mini App dashboard. */
export async function setTelegramChatMenuButton(
  webAppUrl: string,
  options: TelegramCallOptions = {}
): Promise<boolean> {
  const cleanUrl = webAppUrl.trim();
  if (!cleanUrl.startsWith('https://')) {
    return false;
  }
  const res = await callTelegramApi(
    'setChatMenuButton',
    {
      menu_button: {
        type: 'web_app',
        text: 'لوحة ميزان',
        web_app: { url: cleanUrl },
      },
    },
    options
  );
  return res.ok;
}

async function callTelegramApi<T>(
  method: string,
  payload: Record<string, unknown>,
  options: TelegramCallOptions = {}
): Promise<{
  ok: boolean;
  result: T | null;
  httpStatus: number | null;
  errorCode: number | null;
  description: string | null;
}> {
  const token = options.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn(`Telegram skipped (${method}): TELEGRAM_BOT_TOKEN is not configured`);
    return { ok: false, result: null, httpStatus: null, errorCode: null, description: 'missing_token' };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchWithTimeout(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      fetchImpl,
      options.timeoutMs
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error(`Telegram ${method} HTTP ${response.status}: ${errorText}`);
      return {
        ok: false,
        result: null,
        httpStatus: response.status,
        errorCode: response.status,
        description: errorText || `HTTP ${response.status}`,
      };
    }

    const body = (await response.json()) as {
      ok?: boolean;
      result?: T;
      error_code?: number;
      description?: string;
    };
    if (!body.ok) {
      console.error(`Telegram ${method} API error: ${body.description ?? 'unknown error'}`);
      return {
        ok: false,
        result: null,
        httpStatus: response.status ?? null,
        errorCode: typeof body.error_code === 'number' ? body.error_code : null,
        description: body.description ?? 'unknown error',
      };
    }

    return { ok: true, result: body.result ?? null, httpStatus: response.status ?? 200, errorCode: null, description: null };
  } catch (error) {
    console.error(`Telegram ${method} request failed:`, error);
    return {
      ok: false,
      result: null,
      httpStatus: null,
      errorCode: null,
      description: error instanceof Error ? error.message : 'network_error',
    };
  }
}

/** Sends a UTF-8 Telegram message and returns whether delivery succeeded plus its message ID and HTTP/API status. */
export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  options: SendTelegramMessageOptions = {}
): Promise<SendTelegramMessageResult> {
  if (!chatId && chatId !== 0) {
    return { ok: false, messageId: null, httpStatus: null, errorCode: null, description: 'missing_chat_id' };
  }

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
  };
  if (options.replyMarkup) {
    payload.reply_markup = options.replyMarkup;
  }

  const res = await callTelegramApi<{ message_id?: number }>('sendMessage', payload, options);
  const messageId =
    res.result && typeof res.result.message_id === 'number' ? res.result.message_id : null;
  if (res.ok) {
    return { ok: true, messageId };
  }
  return {
    ok: false,
    messageId: null,
    httpStatus: res.httpStatus,
    errorCode: res.errorCode,
    description: res.description,
  };
}

/** Replaces or removes the inline keyboard on an existing Telegram message. */
export async function editMessageReplyMarkup(
  chatId: string | number,
  messageId: number,
  replyMarkup?: TelegramInlineKeyboardMarkup | null,
  options: TelegramCallOptions = {}
): Promise<boolean> {
  if ((!chatId && chatId !== 0) || !Number.isInteger(messageId)) {
    return false;
  }
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: replyMarkup ?? { inline_keyboard: [] },
  };
  const res = await callTelegramApi('editMessageReplyMarkup', payload, options);
  return res.ok;
}

/** Sends a PNG report screenshot via Telegram Bot API `sendPhoto` multipart upload. */
export async function sendTelegramPhoto(
  chatId: string | number,
  photoBuffer: Buffer | Uint8Array,
  options: SendTelegramPhotoOptions = {}
): Promise<SendTelegramMessageResult> {
  if (!chatId && chatId !== 0) {
    return {
      ok: false,
      messageId: null,
      httpStatus: null,
      errorCode: null,
      description: 'missing_chat_id',
    };
  }

  const token = options.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn('Telegram skipped (sendPhoto): TELEGRAM_BOT_TOKEN is not configured');
    return {
      ok: false,
      messageId: null,
      httpStatus: null,
      errorCode: null,
      description: 'missing_token',
    };
  }

  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (options.caption) {
    // Telegram rejects photo captions exceeding 1024 characters
    form.append('caption', options.caption.slice(0, 1024));
  }
  if (options.replyMarkup) {
    form.append('reply_markup', JSON.stringify(options.replyMarkup));
  }
  const pngBytes = new Uint8Array(photoBuffer);
  const blob = new Blob([pngBytes], { type: 'image/png' });
  form.append('photo', blob, options.filename ?? 'mizan-report.png');

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchWithTimeout(
      `https://api.telegram.org/bot${token}/sendPhoto`,
      {
        method: 'POST',
        body: form,
      },
      fetchImpl,
      options.timeoutMs
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error(`Telegram sendPhoto HTTP ${response.status}: ${errorText}`);
      return {
        ok: false,
        messageId: null,
        httpStatus: response.status,
        errorCode: response.status,
        description: errorText || `HTTP ${response.status}`,
      };
    }

    const body = (await response.json()) as {
      ok?: boolean;
      result?: { message_id?: number };
      error_code?: number;
      description?: string;
    };
    if (!body.ok) {
      console.error(`Telegram sendPhoto API error: ${body.description ?? 'unknown error'}`);
      return {
        ok: false,
        messageId: null,
        httpStatus: response.status ?? null,
        errorCode: typeof body.error_code === 'number' ? body.error_code : null,
        description: body.description ?? 'unknown error',
      };
    }

    const messageId =
      body.result && typeof body.result.message_id === 'number' ? body.result.message_id : null;
    return { ok: true, messageId };
  } catch (error) {
    console.error('Telegram sendPhoto request failed:', error);
    return {
      ok: false,
      messageId: null,
      httpStatus: null,
      errorCode: null,
      description: error instanceof Error ? error.message : 'network_error',
    };
  }
}

/** Acknowledges an inline keyboard callback query so Telegram clears its loading indicator. */
export async function answerTelegramCallbackQuery(
  callbackQueryId: string,
  text?: string,
  options: TelegramCallOptions & { showAlert?: boolean } = {}
): Promise<boolean> {
  if (!callbackQueryId) {
    return false;
  }
  const payload: Record<string, unknown> = {
    callback_query_id: callbackQueryId,
  };
  if (text) {
    payload.text = text;
  }
  if (options.showAlert) {
    payload.show_alert = true;
  }

  const res = await callTelegramApi('answerCallbackQuery', payload, options);
  return res.ok;
}
