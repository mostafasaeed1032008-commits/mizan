import { describe, expect, it } from 'vitest';
import {
  buildFriendUnifiedTelegramCaption,
  buildOwnerUnifiedTelegramCaption,
} from '../unified-report';

describe('unified Telegram report captions (owner vs friend privacy boundary)', () => {
  const sample = {
    dateKey: '2026-12-25',
    webStudyMinutes: 210,
    webTargetMinutes: 240,
    prayersDone: 5,
    prayersTotal: 5,
    laptop: { platform: 'windows' as const, focusMinutes: 150, distractionMinutes: 20, shieldBlocks: 3, tamperAttempts: 0 },
    android: { platform: 'android' as const, focusMinutes: 60, distractionMinutes: 15, shieldBlocks: 1, tamperAttempts: 0 },
    ownerJournalEntries: [
      {
        id: 'j1',
        dateKey: '2026-12-25',
        createdAt: '2026-12-25T20:00:00.000Z',
        kind: 'free' as const,
        tag: 'struggle' as const,
        mood: 4 as const,
        text: 'سر خاص جداً لا أريد إرساله للصديق',
      },
    ],
  };

  it('builds an eloquent unified caption with private journal summary for the owner', () => {
    const msg = buildOwnerUnifiedTelegramCaption(sample);
    expect(msg).toContain('ميزان الويب');
    expect(msg).toContain('اللابتوب');
    expect(msg).toContain('الموبايل');
    expect(msg).toContain('ملخص تدوينك الخاص');
    expect(msg.length).toBeLessThanOrEqual(1000);
  });

  it('never leaks private journal text or mood to the friend caption', () => {
    const msg = buildFriendUnifiedTelegramCaption(sample);
    expect(msg).toContain('المذاكرة');
    expect(msg).toContain('الصلوات: 5 / 5');
    expect(msg).toContain('صدّ 4');
    expect(msg).not.toContain('ملخص تدوينك الخاص');
    expect(msg).not.toContain('سر خاص');
    expect(msg).not.toContain('المزاج');
  });
});
