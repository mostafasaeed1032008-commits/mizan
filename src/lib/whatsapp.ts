export interface WhatsAppFriendContact {
  id: string;
  name: string;
  phone: string;
}

export const MAX_WHATSAPP_FRIENDS = 20;
export const MAX_WHATSAPP_TEXT_LENGTH = 1800;

/** Error thrown when a WhatsApp friend phone or contact payload is invalid. */
export class WhatsAppPhoneValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhatsAppPhoneValidationError';
  }
}

/**
 * Normalizes a WhatsApp phone string to bare digits suitable for `https://wa.me/<digits>`.
 * Automatically converts Egyptian local mobiles (`010/011/012/015...`) to `20...`.
 */
export function normalizeWhatsAppPhone(raw: string): string {
  if (typeof raw !== 'string') {
    throw new WhatsAppPhoneValidationError('رقم الواتساب غير صالح');
  }

  let cleaned = raw.trim().replace(/[\s\-().+]/g, '');
  if (cleaned.startsWith('00')) {
    cleaned = cleaned.slice(2);
  }

  if (/^01[0125]\d{8}$/.test(cleaned)) {
    cleaned = `20${cleaned.slice(1)}`;
  }

  if (!/^[1-9]\d{7,14}$/.test(cleaned)) {
    throw new WhatsAppPhoneValidationError(
      'أدخل رقم واتساب صحيحاً (مثل 01012345678 أو برمز الدولة 2010...)'
    );
  }

  return cleaned;
}

/** Returns true when `raw` can be normalized into a valid WhatsApp digit sequence. */
export function isValidWhatsAppPhone(raw: string): boolean {
  try {
    normalizeWhatsAppPhone(raw);
    return true;
  } catch {
    return false;
  }
}

/** Validates and normalizes an array of saved WhatsApp friend contacts for app settings. */
export function parseWhatsAppFriendsList(raw: unknown): WhatsAppFriendContact[] {
  if (!Array.isArray(raw)) {
    throw new WhatsAppPhoneValidationError('whatsappFriendsJson must be an array');
  }
  if (raw.length > MAX_WHATSAPP_FRIENDS) {
    throw new WhatsAppPhoneValidationError(
      `لا يمكن حفظ أكثر من ${MAX_WHATSAPP_FRIENDS} أصدقاء على واتساب`
    );
  }

  const normalized: WhatsAppFriendContact[] = [];
  const seenPhones = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new WhatsAppPhoneValidationError('بيانات جهة اتصال واتساب غير صالحة');
    }
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim().length > 0 ? obj.id.trim().slice(0, 64) : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const phoneRaw = typeof obj.phone === 'string' ? obj.phone : '';

    if (!id) {
      throw new WhatsAppPhoneValidationError('معرّف جهة اتصال واتساب مطلوب');
    }
    if (name.length === 0 || name.length > 60) {
      throw new WhatsAppPhoneValidationError('اسم الصديق مطلوب (بحد أقصى 60 حرفاً)');
    }

    const phone = normalizeWhatsAppPhone(phoneRaw);
    if (seenPhones.has(phone)) {
      throw new WhatsAppPhoneValidationError('هذا الرقم مضاف بالفعل في قائمة صحابك');
    }
    seenPhones.add(phone);
    normalized.push({ id, name, phone });
  }

  return normalized;
}

/**
 * Builds a `https://wa.me` share link carrying pre-encoded report text.
 * When `phone` is omitted, opens WhatsApp's recipient/group picker cleanly in 1 click.
 */
export function buildWhatsAppShareUrl(reportText: string, phone?: string | null): string {
  const safeText =
    reportText.length > MAX_WHATSAPP_TEXT_LENGTH
      ? `${reportText.slice(0, MAX_WHATSAPP_TEXT_LENGTH - 1)}…`
      : reportText;
  const encodedText = encodeURIComponent(safeText);
  if (phone && phone.trim().length > 0) {
    const normalized = normalizeWhatsAppPhone(phone);
    return `https://wa.me/${normalized}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}
