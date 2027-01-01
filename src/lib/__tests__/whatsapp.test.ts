import { describe, expect, it } from 'vitest';
import {
  buildWhatsAppShareUrl,
  isValidWhatsAppPhone,
  MAX_WHATSAPP_TEXT_LENGTH,
  normalizeWhatsAppPhone,
  parseWhatsAppFriendsList,
  WhatsAppPhoneValidationError,
} from '../whatsapp';

describe('whatsapp report share helpers', () => {
  it('normalizes Egyptian local mobile and international phone formats cleanly', () => {
    expect(normalizeWhatsAppPhone('01012345678')).toBe('201012345678');
    expect(normalizeWhatsAppPhone('011-2345-6789')).toBe('201123456789');
    expect(normalizeWhatsAppPhone('012 3456 7890')).toBe('201234567890');
    expect(normalizeWhatsAppPhone('01555555555')).toBe('201555555555');
    expect(normalizeWhatsAppPhone('+20 10 1234 5678')).toBe('201012345678');
    expect(normalizeWhatsAppPhone('00201012345678')).toBe('201012345678');
    expect(normalizeWhatsAppPhone('+966 (50) 123-4567')).toBe('966501234567');
  });

  it('rejects empty, malformed, leading-zero non-Egyptian, or out-of-range WhatsApp phone numbers', () => {
    expect(isValidWhatsAppPhone('')).toBe(false);
    expect(isValidWhatsAppPhone('12345')).toBe(false);
    expect(isValidWhatsAppPhone('1234567890123456')).toBe(false);
    expect(isValidWhatsAppPhone('abc1234567')).toBe(false);
    expect(isValidWhatsAppPhone('01312345678')).toBe(false);
    expect(isValidWhatsAppPhone('0000000000')).toBe(false);
    expect(isValidWhatsAppPhone('0223456789')).toBe(false);
    expect(() => normalizeWhatsAppPhone('01312345678')).toThrow(WhatsAppPhoneValidationError);
    expect(() => normalizeWhatsAppPhone('123')).toThrow(WhatsAppPhoneValidationError);
  });

  it('builds encoded wa.me URLs for picker sharing and saved friend phones', () => {
    const sampleReport = '📊 تقرير الميزان الليلي — 2026-11-30\n⏱️ Solo XP: 04:30';
    const pickerUrl = buildWhatsAppShareUrl(sampleReport);
    expect(pickerUrl.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(pickerUrl.split('text=')[1] ?? '')).toBe(sampleReport);

    const directUrl = buildWhatsAppShareUrl(sampleReport, '01012345678');
    expect(directUrl.startsWith('https://wa.me/201012345678?text=')).toBe(true);
    expect(decodeURIComponent(directUrl.split('text=')[1] ?? '')).toBe(sampleReport);
  });

  it('validates and deduplicates WhatsApp friend contacts lists for settings storage', () => {
    const valid = parseWhatsAppFriendsList([
      { id: 'f1', name: '  أحمد   ', phone: '01012345678' },
      { id: 'f2', name: 'كريم', phone: '+20 11 9876 5432' },
    ]);
    expect(valid).toEqual([
      { id: 'f1', name: 'أحمد', phone: '201012345678' },
      { id: 'f2', name: 'كريم', phone: '201198765432' },
    ]);

    expect(() =>
      parseWhatsAppFriendsList([
        { id: 'f1', name: 'أحمد', phone: '01012345678' },
        { id: 'f2', name: 'نفس الرقم', phone: '+201012345678' },
      ])
    ).toThrow(WhatsAppPhoneValidationError);

    expect(() =>
      parseWhatsAppFriendsList([{ id: 'f1', name: '', phone: '01012345678' }])
    ).toThrow(WhatsAppPhoneValidationError);
  });

  it('truncates oversized report text safely before building wa.me URL', () => {
    const huge = 'أ'.repeat(MAX_WHATSAPP_TEXT_LENGTH + 500);
    const url = buildWhatsAppShareUrl(huge);
    const decoded = decodeURIComponent(url.split('text=')[1] ?? '');
    expect(decoded.length).toBe(MAX_WHATSAPP_TEXT_LENGTH);
    expect(decoded.endsWith('…')).toBe(true);
  });
});
