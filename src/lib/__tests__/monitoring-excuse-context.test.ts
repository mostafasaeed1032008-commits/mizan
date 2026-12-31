import { describe, expect, it, vi } from 'vitest';
import { ExcuseLockedError } from '../habits-service';
import { createTestMonitoringDeps, handleTelegramUpdate } from '../monitoring-engine';

describe('monitoring excuse prompt context key & error replies', () => {
  it('forwards the context dateKey (including shifted day after midnight) to startExcusePrompt', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      userChatId: '1001',
      dateKey: '2026-12-31',
    });
    const now = new Date('2026-12-31T23:00:00Z'); // 01:00 Cairo Jan 1 inside shifted day

    await handleTelegramUpdate(
      {
        update_id: 501,
        callback_query: {
          id: 'cb-excuse-prompt',
          from: { id: 1001 },
          message: { message_id: 1, chat: { id: 1001 } },
          data: 'excuse_prompt',
        },
      },
      deps,
      now
    );

    expect(spies.startExcusePrompt).toHaveBeenCalledTimes(1);
    expect(spies.startExcusePrompt).toHaveBeenCalledWith(now, '2026-12-31');
  });

  it('does not claim the report was sent when excuse fails for a non-today key', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      userChatId: '1001',
      awaitingExcuseReason: true,
      excusePromptSentAt: new Date('2026-11-29T18:55:00Z'),
    });
    deps.confirmExcuseFromBot = vi.fn(async () => {
      throw new ExcuseLockedError('Excuse day can only be updated for today', 'not_today');
    });

    await handleTelegramUpdate(
      {
        update_id: 502,
        message: { message_id: 2, chat: { id: 1001 }, text: 'تعب شديد' },
      },
      deps,
      new Date('2026-11-29T18:59:00Z')
    );

    const messages = spies.sendUser.mock.calls.map(([text]) => String(text));
    expect(messages.some((text) => text.includes('مش ممكن نسجّل عذر'))).toBe(true);
    expect(messages.some((text) => text.includes('تم إرسال التقرير الليلي بالفعل'))).toBe(false);
  });

  it('still reports the day as locked when the excuse failed because the report was sent', async () => {
    const { deps, spies } = createTestMonitoringDeps({
      userChatId: '1001',
      awaitingExcuseReason: true,
      excusePromptSentAt: new Date('2026-11-29T18:55:00Z'),
    });
    deps.confirmExcuseFromBot = vi.fn(async () => {
      throw new ExcuseLockedError(
        'Day is locked after the nightly report was sent',
        'report_sent'
      );
    });

    await handleTelegramUpdate(
      {
        update_id: 503,
        message: { message_id: 3, chat: { id: 1001 }, text: 'تعب شديد' },
      },
      deps,
      new Date('2026-11-29T18:59:00Z')
    );

    expect(spies.sendUser).toHaveBeenCalledWith(
      expect.stringContaining('تم إرسال التقرير الليلي بالفعل')
    );
  });
});
