export interface TelegramInlineButton {
  text: string;
  callback_data: string;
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

async function callTelegramApi<T>(
  method: string,
  payload: Record<string, unknown>,
  options: TelegramCallOptions = {}
): Promise<{ ok: boolean; result: T | null }> {
  const token = options.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn(`Telegram skipped (${method}): TELEGRAM_BOT_TOKEN is not configured`);
    return { ok: false, result: null };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error(`Telegram ${method} HTTP ${response.status}: ${errorText}`);
      return { ok: false, result: null };
    }

    const body = (await response.json()) as { ok?: boolean; result?: T; description?: string };
    if (!body.ok) {
      console.error(`Telegram ${method} API error: ${body.description ?? 'unknown error'}`);
      return { ok: false, result: null };
    }

    return { ok: true, result: body.result ?? null };
  } catch (error) {
    console.error(`Telegram ${method} request failed:`, error);
    return { ok: false, result: null };
  }
}

/** Sends a UTF-8 Telegram message and returns whether delivery succeeded plus its message ID. */
export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  options: SendTelegramMessageOptions = {}
): Promise<SendTelegramMessageResult> {
  if (!chatId && chatId !== 0) {
    return { ok: false, messageId: null };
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
  return { ok: res.ok, messageId };
}

/** Sends a PNG report screenshot via Telegram Bot API `sendPhoto` multipart upload. */
export async function sendTelegramPhoto(
  chatId: string | number,
  photoBuffer: Buffer | Uint8Array,
  options: SendTelegramPhotoOptions = {}
): Promise<SendTelegramMessageResult> {
  if (!chatId && chatId !== 0) {
    return { ok: false, messageId: null };
  }

  const token = options.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn('Telegram skipped (sendPhoto): TELEGRAM_BOT_TOKEN is not configured');
    return { ok: false, messageId: null };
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
    const response = await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error(`Telegram sendPhoto HTTP ${response.status}: ${errorText}`);
      return { ok: false, messageId: null };
    }

    const body = (await response.json()) as {
      ok?: boolean;
      result?: { message_id?: number };
      description?: string;
    };
    if (!body.ok) {
      console.error(`Telegram sendPhoto API error: ${body.description ?? 'unknown error'}`);
      return { ok: false, messageId: null };
    }

    const messageId =
      body.result && typeof body.result.message_id === 'number' ? body.result.message_id : null;
    return { ok: true, messageId };
  } catch (error) {
    console.error('Telegram sendPhoto request failed:', error);
    return { ok: false, messageId: null };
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
