import { expect, test, type Page } from '@playwright/test';

const PRESERVED_DUA_TEXT =
  '«اللهم بارك لي في وقتي، وأعنّي على ذكرك وشكرك وحسن عبادتك، ووفّقني لما تحب وترضى، وانفعني بما علّمتني وعلّمني ما ينفعني، وارزقني الإخلاص والقبول، واجعل علمي نافعًا وعملي صالحًا»';

function getCairoDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

function addDays(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function formatSecondsHHMM(seconds: number): string {
  const mins = Math.max(0, Math.floor(seconds / 60));
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

interface MockStateOptions {
  isLocked?: boolean;
  needsNapWarning?: boolean;
  isBlock4Protected?: boolean;
  archivedActiveSubject?: boolean;
  prayerGate?: boolean;
}

async function installStatefulApiMocks(page: Page, opts: MockStateOptions = {}) {
  await page.addInitScript((off) => {
    if (off) window.localStorage.setItem('mizan:prayer-gate', 'off');
  }, !opts.prayerGate);
  const todayKey = getCairoDateKey();
  const tomorrowKey = addDays(todayKey, 1);

  const subjects = [
    { id: '11111111-1111-4111-8111-111111111111', key: 'chemistry', name: 'كيمياء', color: '#10b981', sortOrder: 1, isArchived: false },
    { id: '22222222-2222-4222-8222-222222222222', key: 'physics', name: 'فيزياء', color: '#3b82f6', sortOrder: 2, isArchived: false },
    { id: '33333333-3333-4333-8333-333333333333', key: 'biology', name: 'أحياء', color: '#8b5cf6', sortOrder: 3, isArchived: false },
  ];
  if (opts.archivedActiveSubject) {
    subjects.push({
      id: '44444444-4444-4444-8444-444444444444',
      key: 'french',
      name: 'فرنساوي قديم',
      color: '#f59e0b',
      sortOrder: 4,
      isArchived: true,
    });
  }

  let settings = {
    id: 1,
    cityName: 'المحمودية، البحيرة، مصر',
    lat: 31.1839,
    lng: 30.5242,
    prayerMethod: 5,
    globalOffsetMin: 0,
    prayerOffsetsJson: { Fajr: 0, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
    wakeOffsetMin: 20,
    sleepTargetMin: 450,
    morningGraceMin: 50,
    dailyXpTargetMin: 360,
    reportMode: 'before_sleep' as 'before_sleep' | 'fixed',
    reportFixedTime: '21:00',
    theme: 'dark' as 'dark' | 'light',
    userTelegramChatId: null as string | null,
    friendTelegramChatId: null as string | null,
    pairTokenUser: 'usr-token-123',
    pairTokenFriend: 'frd-token-456',
    whatsappFriendsJson: [] as Array<{ id: string; name: string; phone: string }>,
  };

  let isExcused = false;
  let excuseReason: string | null = null;
  let excusedAt: string | null = null;
  const isLocked = Boolean(opts.isLocked);

  interface MockCalendarBlock {
    id: string;
    date: string | null;
    recurrenceDays: number[] | null;
    title: string;
    kind: 'study_plan' | 'lesson' | 'other';
    subjectId: string | null;
    startMin: number;
    endMin: number;
    suppressesMonitoring: boolean;
    notes: string | null;
  }

  let calendarBlocks: MockCalendarBlock[] = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      date: todayKey,
      recurrenceDays: null,
      title: 'مراجعة الكيمياء العضوية',
      kind: 'study_plan',
      subjectId: subjects[0].id,
      startMin: 540,
      endMin: 660,
      suppressesMonitoring: false,
      notes: null,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      date: null,
      recurrenceDays: [0, 1, 2, 3, 4, 5, 6],
      title: 'درس الفيزياء الأسبوعي',
      kind: 'lesson',
      subjectId: subjects[1].id,
      startMin: 960,
      endMin: 1050,
      suppressesMonitoring: true,
      notes: null,
    },
  ];

  interface SessionState {
    id: string;
    date: string;
    subjectId: string | null;
    calendarBlockId: string | null;
    subjectName: string | null;
    subjectColor: string | null;
    blockCode: 'block_1' | 'block_2' | 'block_3' | 'block_4' | 'block_5';
    startedAt: string;
    endedAt: string | null;
    durationSeconds: number;
    source: 'stopwatch' | 'manual';
    manualReason: string | null;
    notes: string | null;
    lastHeartbeatAt: string;
    isActive: boolean;
  }

  const sessions: SessionState[] = isLocked
    ? [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          date: todayKey,
          subjectId: subjects[0].id,
          calendarBlockId: null,
          subjectName: subjects[0].name,
          subjectColor: subjects[0].color,
          blockCode: 'block_1',
          startedAt: new Date(Date.now() - 3600_000).toISOString(),
          endedAt: new Date(Date.now() - 1800_000).toISOString(),
          durationSeconds: 1800,
          source: 'stopwatch',
          manualReason: null,
          notes: null,
          lastHeartbeatAt: new Date(Date.now() - 1800_000).toISOString(),
          isActive: false,
        },
      ]
    : opts.archivedActiveSubject
      ? [
          {
            id: 'cccccccc-cccc-4ccc-8ccc-dddddddddddd',
            date: todayKey,
            subjectId: subjects[3].id,
            calendarBlockId: null,
            subjectName: subjects[3].name,
            subjectColor: subjects[3].color,
            blockCode: 'block_1',
            startedAt: new Date(Date.now() - 120_000).toISOString(),
            endedAt: null,
            durationSeconds: 120,
            source: 'stopwatch',
            manualReason: null,
            notes: null,
            lastHeartbeatAt: new Date(Date.now() - 120_000).toISOString(),
            isActive: true,
          },
        ]
      : [];

  let sessionSeq = 1;
  let excuseRequestCount = 0;
  let stopwatchGetCount = 0;
  let heartbeatCount = 0;
  let nextHabitLogFailureStatus: number | null = null;
  let milestoneRunSeq = 1;
  let earnedStickerSeq = 1;
  let milestoneRuns: Array<{
    id: string;
    date: string;
    subjectId: string | null;
    stage1Done: boolean;
    stage2Done: boolean;
    stage3Done: boolean;
    bonusDone: boolean;
    isActive: boolean;
    updatedAt: string;
  }> = [];
  const earnedStickers: Array<{
    id: string;
    runId: string | null;
    subjectId: string | null;
    subjectName: string;
    subjectColor: string;
    stickerKey: string;
    stage: 1 | 2 | 3 | 4;
    rarity: 'common' | 'trending' | 'legendary';
    date: string;
    unlockedAt: string;
  }> = [];

  function buildMilestonesState() {
    return {
      activeRuns: milestoneRuns.filter((r) => r.isActive),
      earnedStickers: [...earnedStickers].reverse(),
      catalogTotal: 32,
      uniqueUnlockedCount: new Set(earnedStickers.map((s) => s.stickerKey)).size,
    };
  }

  const habits = [
    {
      id: 'h1111111-1111-4111-8111-111111111111',
      key: 'prayer_fajr',
      title: 'الفجر',
      category: 'prayer' as const,
      targetLabel: null,
      tracksCount: false,
      tracksMosque: true,
      isActive: true,
      sortOrder: 1,
      completed: false,
      countValue: 0,
      inMosque: false,
      completedAt: null as string | null,
    },
    {
      id: 'h1111111-1111-4111-8111-111111111115',
      key: 'prayer_isha',
      title: 'العشاء',
      category: 'prayer' as const,
      targetLabel: null,
      tracksCount: false,
      tracksMosque: true,
      isActive: true,
      sortOrder: 5,
      completed: false,
      countValue: 0,
      inMosque: false,
      completedAt: null as string | null,
    },
    {
      id: 'h2222222-2222-4222-8222-222222222222',
      key: 'adhkar_morning',
      title: 'أذكار الصباح',
      category: 'worship' as const,
      targetLabel: null,
      tracksCount: false,
      tracksMosque: false,
      isActive: true,
      sortOrder: 7,
      completed: false,
      countValue: 0,
      inMosque: false,
      completedAt: null as string | null,
    },
    {
      id: 'h3333333-3333-4333-8333-333333333333',
      key: 'quran_daily',
      title: 'ورد القرآن اليومي',
      category: 'worship' as const,
      targetLabel: 'صفحة واحدة يوميًا على الأقل',
      tracksCount: true,
      tracksMosque: false,
      isActive: true,
      sortOrder: 8,
      completed: false,
      countValue: 0,
      inMosque: false,
      completedAt: null as string | null,
    },
    {
      id: 'h4444444-4444-4444-8444-444444444444',
      key: 'dua_barakah',
      title: 'دعاء البركة والتوفيق والنفع',
      category: 'worship' as const,
      targetLabel: PRESERVED_DUA_TEXT,
      tracksCount: false,
      tracksMosque: false,
      isActive: true,
      sortOrder: 9,
      completed: false,
      countValue: 0,
      inMosque: false,
      completedAt: null as string | null,
    },
    {
      id: 'h5555555-5555-4555-8555-555555555555',
      key: 'light_exercise',
      title: 'الرياضة الخفيفة',
      category: 'wellness' as const,
      targetLabel: null,
      tracksCount: false,
      tracksMosque: false,
      isActive: true,
      sortOrder: 12,
      completed: false,
      countValue: 0,
      inMosque: false,
      completedAt: null as string | null,
    },
  ];

  let tomorrowTasks: Array<{ id: string; forDate: string; position: number; title: string; completed: boolean }> = [];

  function buildPrayerDay(dateKey: string) {
    return {
      date: dateKey,
      prayers: { fajr: 0, sunrise: 375, dhuhr: 715, asr: 910, maghrib: 1085, isha: 1439 },
      wakeMin: 265,
      sleepMin: 1335,
      overnightSleepMin: opts.needsNapWarning ? 390 : 450,
      needsNapWarning: Boolean(opts.needsNapWarning),
      blocks: [
        { code: 'block_1', title: 'الاستيقاظ والعبادة والمذاكرة العميقة', startMin: 265, endMin: 700, priority: 'critical', accountability: 'strict' },
        { code: 'block_2', title: 'الظهر والغداء والقيلولة والمراجعة', startMin: 715, endMin: 895, priority: 'normal', accountability: 'subblock_only' },
        { code: 'block_3', title: 'العصر والمذاكرة والمساء', startMin: 910, endMin: 1165, priority: 'high', accountability: 'strict' },
        { code: 'block_4', title: 'الأسرة والترفيه والراحة', startMin: 1170, endMin: 1320, priority: 'rest', accountability: 'none' },
        { code: 'block_5', title: 'النوم والاستشفاء', startMin: 1335, endMin: 1705, priority: 'sleep', accountability: 'none' },
      ],
      prayerBuffers: [
        { name: 'fajr', startMin: 0, endMin: 15 },
        { name: 'dhuhr', startMin: 715, endMin: 730 },
        { name: 'asr', startMin: 910, endMin: 925 },
        { name: 'maghrib', startMin: 1085, endMin: 1100 },
        { name: 'isha', startMin: 1439, endMin: 1440 },
      ],
      isExcused: dateKey === todayKey ? isExcused : false,
      excuseReason: dateKey === todayKey ? excuseReason : null,
      excusedAt: dateKey === todayKey ? excusedAt : null,
    };
  }

  function computeXpSeconds() {
    const nowMs = Date.now();
    return sessions.reduce((acc, s) => {
      const startMs = Date.parse(s.startedAt);
      const endMs = s.endedAt ? Date.parse(s.endedAt) : nowMs;
      return acc + Math.max(0, Math.floor((endMs - startMs) / 1000));
    }, 0);
  }

  function buildStopwatchSnapshot() {
    const nowMs = Date.now();
    const mapped = sessions.map((s) => {
      const startMs = Date.parse(s.startedAt);
      const endMs = s.endedAt ? Date.parse(s.endedAt) : nowMs;
      return {
        ...s,
        durationSeconds: Math.max(0, Math.floor((endMs - startMs) / 1000)),
      };
    });
    const activeSession = mapped.find((s) => s.isActive) ?? null;
    return {
      dateKey: todayKey,
      isLocked,
      dailyXpTargetMin: settings.dailyXpTargetMin,
      todayXpSeconds: computeXpSeconds(),
      currentBlockCode: opts.isBlock4Protected ? 'block_4' : 'block_1',
      isBlock4Protected: Boolean(opts.isBlock4Protected),
      activeSession,
      sessions: mapped,
    };
  }

  await page.route(
    /\/api\/(calendar|schedule|stopwatch|habits|tasks|day|reports|settings|subjects|push|milestones|xp)(\/|$|\?)/,
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const pathname = url.pathname;
      const method = req.method();

      if (pathname === '/api/milestones') {
        return route.fulfill({ json: buildMilestonesState() });
      }

      if (pathname === '/api/milestones/complete') {
        const body = (req.postDataJSON() ?? {}) as { subjectId?: string | null; stage?: 1 | 2 | 3 | 4 };
        const subjectId = body.subjectId ?? null;
        const stage = Number(body.stage) as 1 | 2 | 3 | 4;
        let run = milestoneRuns.find((r) => r.isActive && (r.subjectId ?? null) === subjectId);
        if (!run) {
          run = {
            id: `mmmmmmmm-mmmm-4mmm-8mmm-${String(milestoneRunSeq++).padStart(12, '0')}`,
            date: todayKey,
            subjectId,
            stage1Done: false,
            stage2Done: false,
            stage3Done: false,
            bonusDone: false,
            isActive: true,
            updatedAt: new Date().toISOString(),
          };
          milestoneRuns.push(run);
        }
        if (stage === 1) run.stage1Done = true;
        if (stage === 2) run.stage2Done = true;
        if (stage === 3) run.stage3Done = true;
        if (stage === 4) run.bonusDone = true;
        run.updatedAt = new Date().toISOString();

        const subj = subjects.find((s) => s.id === subjectId) ?? null;
        const stickerKeys: Record<number, { key: string; rarity: 'common' | 'trending' | 'legendary' }> = {
          1: { key: 'warm_01', rarity: 'common' },
          2: { key: 'warm_02', rarity: 'common' },
          3: { key: 'trend_03', rarity: 'trending' },
          4: { key: 'legend_02', rarity: 'legendary' },
        };
        const chosen = stickerKeys[stage] ?? stickerKeys[1];
        const unlockedSticker = {
          id: `ssssssss-ssss-4sss-8sss-${String(earnedStickerSeq++).padStart(12, '0')}`,
          runId: run.id,
          subjectId,
          subjectName: subj?.name ?? 'مذاكرة عامة',
          subjectColor: subj?.color ?? '#10b981',
          stickerKey: chosen.key,
          stage,
          rarity: chosen.rarity,
          date: todayKey,
          unlockedAt: new Date().toISOString(),
        };
        earnedStickers.push(unlockedSticker);
        return route.fulfill({ json: { state: buildMilestonesState(), run, unlockedSticker } });
      }

      if (pathname === '/api/milestones/reset') {
        const body = (req.postDataJSON() ?? {}) as { subjectId?: string | null };
        const subjectId = body.subjectId ?? null;
        milestoneRuns = milestoneRuns.map((r) =>
          (r.subjectId ?? null) === subjectId ? { ...r, isActive: false } : r
        );
        milestoneRuns.push({
          id: `mmmmmmmm-mmmm-4mmm-8mmm-${String(milestoneRunSeq++).padStart(12, '0')}`,
          date: todayKey,
          subjectId,
          stage1Done: false,
          stage2Done: false,
          stage3Done: false,
          bonusDone: false,
          isActive: true,
          updatedAt: new Date().toISOString(),
        });
        return route.fulfill({ json: { state: buildMilestonesState() } });
      }

      if (pathname === '/api/settings') {
        if (method === 'PATCH') {
          const patch = (req.postDataJSON() ?? {}) as Record<string, unknown>;
          const { regeneratePairToken, ...rest } = patch;
          settings = { ...settings, ...rest };
          if (regeneratePairToken === 'user' || regeneratePairToken === 'both') {
            settings.pairTokenUser = `usr-token-${Date.now()}`;
          }
          if (regeneratePairToken === 'friend' || regeneratePairToken === 'both') {
            settings.pairTokenFriend = `frd-token-${Date.now()}`;
          }
        }
        return route.fulfill({ json: settings });
      }

      if (pathname === '/api/subjects') {
        return route.fulfill({ json: { subjects } });
      }

      if (pathname === '/api/push/subscribe') {
        return route.fulfill({
          json: { configured: false, publicKey: null, subscriptionCount: 0 },
        });
      }

      if (pathname === '/api/schedule/day') {
        const d = url.searchParams.get('date') ?? todayKey;
        return route.fulfill({ json: buildPrayerDay(d) });
      }

      if (pathname === '/api/calendar') {
        if (method === 'GET') {
          const start = url.searchParams.get('start') ?? todayKey;
          const end = url.searchParams.get('end') ?? start;
          const days = [];
          let cur = start;
          while (cur <= end && days.length < 14) {
            const dow = new Date(`${cur}T12:00:00Z`).getUTCDay();
            const dayBlocks = calendarBlocks.filter(
              (b) => b.date === cur || (b.date === null && b.recurrenceDays?.includes(dow))
            );
            const daySessions =
              cur === todayKey
                ? sessions.map((s) => ({
                    id: s.id,
                    date: s.date,
                    subjectId: s.subjectId,
                    calendarBlockId: s.calendarBlockId,
                    blockCode: s.blockCode,
                    startedAt: s.startedAt,
                    endedAt: s.endedAt,
                    source: s.source,
                    manualReason: s.manualReason,
                    notes: s.notes,
                    startMin: 540,
                    endMin: 545,
                    durationMin: Math.max(1, Math.round(s.durationSeconds / 60)),
                    isActive: s.isActive,
                  }))
                : [];
            days.push({
              date: cur,
              prayerDay: buildPrayerDay(cur),
              blocks: dayBlocks,
              sessions: daySessions,
            });
            cur = addDays(cur, 1);
          }
          return route.fulfill({
            json: {
              startDate: start,
              endDate: end,
              subjects,
              calendarBlocks,
              days,
            },
          });
        }

        if (method === 'POST') {
          const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
          const created = {
            id: `dddddddd-dddd-4ddd-8ddd-${String(calendarBlocks.length + 1).padStart(12, '0')}`,
            date: (body.date as string | null) ?? null,
            recurrenceDays: (body.recurrenceDays as number[] | null) ?? null,
            title: String(body.title ?? ''),
            kind: (body.kind as 'study_plan' | 'lesson' | 'other') ?? 'study_plan',
            subjectId: (body.subjectId as string | null) ?? null,
            startMin: Number(body.startMin ?? 540),
            endMin: Number(body.endMin ?? 600),
            suppressesMonitoring: body.kind === 'lesson',
            notes: (body.notes as string | null) ?? null,
          };
          calendarBlocks = [...calendarBlocks, created];
          return route.fulfill({ status: 201, json: created });
        }
      }

      if (pathname === '/api/stopwatch') {
        stopwatchGetCount++;
        return route.fulfill({ json: buildStopwatchSnapshot() });
      }

      if (pathname === '/api/stopwatch/start') {
        if (isLocked) {
          return route.fulfill({ status: 403, json: { error: 'Day is locked' } });
        }
        const body = (req.postDataJSON() ?? {}) as {
          subjectId?: string | null;
          calendarBlockId?: string | null;
        };
        const existingOpen = sessions.find((s) => s.isActive);
        if (!existingOpen) {
          const subj = subjects.find((s) => s.id === body.subjectId) ?? null;
          const nowIso = new Date().toISOString();
          sessions.push({
            id: `eeeeeeee-eeee-4eee-8eee-${String(sessionSeq++).padStart(12, '0')}`,
            date: todayKey,
            subjectId: subj?.id ?? null,
            calendarBlockId: body.calendarBlockId ?? null,
            subjectName: subj?.name ?? null,
            subjectColor: subj?.color ?? null,
            blockCode: 'block_1',
            startedAt: nowIso,
            endedAt: null,
            durationSeconds: 0,
            source: 'stopwatch',
            manualReason: null,
            notes: null,
            lastHeartbeatAt: nowIso,
            isActive: true,
          });
        }
        return route.fulfill({ json: buildStopwatchSnapshot() });
      }

      if (pathname === '/api/stopwatch/lap') {
        if (isLocked) {
          return route.fulfill({ status: 403, json: { error: 'Day is locked' } });
        }
        const body = (req.postDataJSON() ?? {}) as {
          subjectId?: string | null;
          calendarBlockId?: string | null;
        };
        const open = sessions.find((s) => s.isActive);
        if (open) {
          const nowIso = new Date().toISOString();
          open.endedAt = nowIso;
          open.isActive = false;
          open.durationSeconds = Math.max(1, Math.floor((Date.now() - Date.parse(open.startedAt)) / 1000));
          const subj = subjects.find((s) => s.id === (body.subjectId ?? open.subjectId)) ?? null;
          sessions.push({
            id: `eeeeeeee-eeee-4eee-8eee-${String(sessionSeq++).padStart(12, '0')}`,
            date: todayKey,
            subjectId: subj?.id ?? null,
            calendarBlockId:
              body.calendarBlockId !== undefined ? body.calendarBlockId : open.calendarBlockId,
            subjectName: subj?.name ?? null,
            subjectColor: subj?.color ?? null,
            blockCode: 'block_1',
            startedAt: nowIso,
            endedAt: null,
            durationSeconds: 0,
            source: 'stopwatch',
            manualReason: null,
            notes: null,
            lastHeartbeatAt: nowIso,
            isActive: true,
          });
        }
        return route.fulfill({ json: buildStopwatchSnapshot() });
      }

      if (pathname === '/api/stopwatch/pause') {
        if (isLocked) {
          return route.fulfill({ status: 403, json: { error: 'Day is locked' } });
        }
        const open = sessions.find((s) => s.isActive);
        if (open) {
          const nowIso = new Date().toISOString();
          open.endedAt = nowIso;
          open.isActive = false;
          open.durationSeconds = Math.max(1, Math.floor((Date.now() - Date.parse(open.startedAt)) / 1000));
        }
        return route.fulfill({ json: buildStopwatchSnapshot() });
      }

      if (pathname === '/api/stopwatch/heartbeat') {
        heartbeatCount++;
        return route.fulfill({ json: buildStopwatchSnapshot() });
      }

      if (pathname === '/api/xp') {
        return route.fulfill({
          status: 200,
          json: { totalXp: 450, level: 4, levelTitle: 'مجتهد', currentLevelXp: 100, nextLevelXp: 250, currentStreakDays: 3, bestStreakDays: 5, todayEarnedXp: 35 },
        });
      }

      if (pathname === '/api/stopwatch/manual') {
        if (isLocked) {
          return route.fulfill({ status: 403, json: { error: 'Day is locked' } });
        }
        const body = (req.postDataJSON() ?? {}) as {
          subjectId?: string | null;
          startMin?: number;
          endMin?: number;
          reason?: string;
        };
        if (!body.reason || body.reason.trim().length === 0) {
          return route.fulfill({ status: 400, json: { error: 'Manual adjustment reason is required' } });
        }
        const durationSeconds = Math.max(60, ((body.endMin ?? 570) - (body.startMin ?? 540)) * 60);
        const subj = subjects.find((s) => s.id === body.subjectId) ?? null;
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        sessions.push({
          id: `eeeeeeee-eeee-4eee-8eee-${String(sessionSeq++).padStart(12, '0')}`,
          date: todayKey,
          subjectId: subj?.id ?? null,
          calendarBlockId: null,
          subjectName: subj?.name ?? null,
          subjectColor: subj?.color ?? null,
          blockCode: 'block_1',
          startedAt: new Date(nowMs - durationSeconds * 1000).toISOString(),
          endedAt: nowIso,
          durationSeconds,
          source: 'manual',
          manualReason: body.reason.trim(),
          notes: null,
          lastHeartbeatAt: nowIso,
          isActive: false,
        });
        return route.fulfill({ status: 201, json: buildStopwatchSnapshot() });
      }

      if (pathname === '/api/day/excuse') {
        excuseRequestCount++;
        const body = (req.postDataJSON() ?? {}) as { isExcused?: boolean; reason?: string };
        if (body.isExcused && (!body.reason || body.reason.trim().length === 0)) {
          return route.fulfill({ status: 400, json: { error: 'Excuse reason is required' } });
        }
        isExcused = Boolean(body.isExcused);
        excuseReason = isExcused ? body.reason!.trim() : null;
        excusedAt = isExcused ? new Date().toISOString() : null;
        return route.fulfill({
          json: { dateKey: todayKey, isExcused, excuseReason, excusedAt },
        });
      }

      if (pathname === '/api/habits') {
        return route.fulfill({
          json: {
            dateKey: todayKey,
            tomorrowDateKey: tomorrowKey,
            preservedDuaText: PRESERVED_DUA_TEXT,
            habits,
            allHabits: habits,
            todayTasks: [],
            tomorrowTasks,
          },
        });
      }

      if (pathname === '/api/habits/log') {
        if (nextHabitLogFailureStatus !== null) {
          const status = nextHabitLogFailureStatus;
          nextHabitLogFailureStatus = null;
          return route.fulfill({
            status,
            json: { error: status === 401 ? 'Unauthorized' : 'Simulated server error' },
          });
        }
        const body = (req.postDataJSON() ?? {}) as {
          habitId: string;
          completed: boolean;
          countValue?: number;
          inMosque?: boolean;
        };
        const target = habits.find((h) => h.id === body.habitId);
        if (target) {
          target.completed = body.completed;
          target.countValue = target.tracksCount
            ? body.completed
              ? Math.max(1, Math.floor(body.countValue ?? 1))
              : 0
            : 0;
          target.inMosque = target.tracksMosque && body.completed ? Boolean(body.inMosque) : false;
          target.completedAt = body.completed ? new Date().toISOString() : null;
        }
        return route.fulfill({ json: { date: todayKey, ...(target ?? {}) } });
      }

      if (pathname === '/api/tasks/top3') {
        const body = (req.postDataJSON() ?? {}) as { forDate: string; titles: string[] };
        tomorrowTasks = (body.titles ?? [])
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 3)
          .map((title, idx) => ({
            id: `tttttttt-tttt-4ttt-8ttt-${String(idx + 1).padStart(12, '0')}`,
            forDate: body.forDate,
            position: idx + 1,
            title,
            completed: false,
          }));
        return route.fulfill({ json: { forDate: body.forDate, tasks: tomorrowTasks } });
      }

      if (pathname === '/api/reports/archive') {
        const yesterdayKey = addDays(todayKey, -1);
        const xpSecs = computeXpSeconds();
        return route.fulfill({
          json: {
            items: [
              {
                dateKey: todayKey,
                soloXpSeconds: xpSecs,
                targetMinutes: settings.dailyXpTargetMin,
                percentage: Math.round((xpSecs / (settings.dailyXpTargetMin * 60)) * 100),
                sessionsCount: sessions.length,
                neglectCount: 0,
                isExcused,
                reportSent: isLocked,
                sentAt: isLocked ? new Date().toISOString() : null,
                telegramDelivered: false,
              },
              {
                dateKey: yesterdayKey,
                soloXpSeconds: 28280,
                targetMinutes: settings.dailyXpTargetMin,
                percentage: Math.round((28280 / (settings.dailyXpTargetMin * 60)) * 100),
                sessionsCount: 6,
                neglectCount: 0,
                isExcused: false,
                reportSent: true,
                sentAt: new Date().toISOString(),
                telegramDelivered: true,
              },
            ],
          },
        });
      }

      if (pathname === '/api/reports/send-telegram') {
        if ((req.headers()['content-type'] ?? '').includes('application/json')) {
          const json = (req.postDataJSON() ?? {}) as { mode?: string; dateKey?: string };
          if (json.mode === 'auto_check') {
            return route.fulfill({
              json: { ok: true, mode: 'auto_check', caughtUpYesterday: false, sentToday: false },
            });
          }
        }
        return route.fulfill({
          json: {
            ok: true,
            dateKey: todayKey,
            sentToUser: true,
            sentToFriend: false,
            photoSent: true,
            userPaired: true,
            friendPaired: false,
          },
        });
      }

      if (pathname === '/api/reports/image') {
        const tinyPng = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          'base64'
        );
        return route.fulfill({ status: 200, contentType: 'image/png', body: tinyPng });
      }

      if (pathname === '/api/reports/preview') {
        const reqDate = url.searchParams.get('date') ?? todayKey;
        const yesterdayKey = addDays(todayKey, -1);
        if (reqDate === yesterdayKey) {
          const yText = [
            `📊 تقرير الميزان الليلي — ${yesterdayKey}`,
            `⏱️ صافي المذاكرة الفردية (Solo XP): 07:51 / 06:00 (131%)`,
            `🗓️ مواعيد اليوم: الاستيقاظ 04:46 | النوم 21:16`,
            '✅ حالة اليوم: يوم التزام عادي',
            '',
            '📚 توزيع البلوكات:',
            '• البلوك 1 (الصباحي): 0 دقيقة',
            '• البلوك 2 (منتصف اليوم): 122 دقيقة',
            '• البلوك 3 (المسائي): 171 دقيقة',
            '• وقت إضافي (خارج البلوكات 1–3): 177 دقيقة',
            '',
            '✅ صفر حالات إهمال',
            '',
            '📝 التعديلات اليدوية: لا يوجد',
          ].join('\n');
          return route.fulfill({
            json: {
              dateKey: yesterdayKey,
              data: {
                dateKey: yesterdayKey,
                soloXpSeconds: 28280,
                targetMinutes: settings.dailyXpTargetMin,
                wakeLabel: '04:46',
                sleepLabel: '21:16',
                isExcused: false,
                excuseReason: null,
                autoPausedAtReport: false,
                blockMinutes: { block_1: 0, block_2: 122, block_3: 171 },
                extraMinutes: 177,
                neglectLogs: [],
                manualAdjustments: [],
              },
              percentage: Math.round((28280 / (settings.dailyXpTargetMin * 60)) * 100),
              previewText: yText,
              isLocked: true,
              reportSent: true,
              sentAt: new Date().toISOString(),
              resolvedReportTime: '21:01',
              neglectLogs: [],
              subjectBreakdown: [
                {
                  subjectId: subjects[0].id,
                  name: subjects[0].name,
                  color: subjects[0].color,
                  seconds: 28280,
                  timeLabel: '07:51',
                  sharePct: 100,
                },
              ],
              weeklyDays: Array.from({ length: 7 }, (_, i) => ({
                dateKey: addDays(yesterdayKey, i - 6),
                soloXpSeconds: i === 6 ? 28280 : 0,
                targetMinutes: settings.dailyXpTargetMin,
                isExcused: false,
                neglectCount: 0,
              })),
            },
          });
        }

        const xpSecs = computeXpSeconds();
        const xpLabel = formatSecondsHHMM(xpSecs);
        const previewText = [
          `📊 تقرير الميزان الليلي — ${todayKey}`,
          `⏱️ صافي المذاكرة الفردية (Solo XP): ${xpLabel} / 06:00 (0%)`,
          `🗓️ مواعيد اليوم: الاستيقاظ 04:25 | النوم 22:15`,
          isExcused ? `🤒 اليوم: يوم عذر — السبب: ${excuseReason}` : '✅ حالة اليوم: يوم التزام عادي',
          '',
          '📚 توزيع البلوكات:',
          '• البلوك 1 (الصباحي): 0 دقيقة',
          '• البلوك 2 (منتصف اليوم): 0 دقيقة',
          '• البلوك 3 (المسائي): 0 دقيقة',
          '',
          '✅ صفر حالات إهمال',
          '',
          '📝 التعديلات اليدوية: لا يوجد',
        ].join('\n');

        return route.fulfill({
          json: {
            dateKey: todayKey,
            data: {
              dateKey: todayKey,
              soloXpSeconds: xpSecs,
              targetMinutes: settings.dailyXpTargetMin,
              wakeLabel: '04:25',
              sleepLabel: '22:15',
              isExcused,
              excuseReason,
              autoPausedAtReport: false,
              blockMinutes: { block_1: 0, block_2: 0, block_3: 0 },
              neglectLogs: [],
              manualAdjustments: [],
            },
            percentage: Math.round((xpSecs / (settings.dailyXpTargetMin * 60)) * 100),
            previewText,
            isLocked,
            reportSent: isLocked,
            sentAt: isLocked ? new Date().toISOString() : null,
            resolvedReportTime: '22:00',
            neglectLogs: [],
            weeklyDays: Array.from({ length: 7 }, (_, i) => ({
              dateKey: addDays(todayKey, i - 6),
              soloXpSeconds: i === 6 ? xpSecs : 0,
              targetMinutes: settings.dailyXpTargetMin,
              isExcused: i === 6 ? isExcused : false,
              neglectCount: 0,
            })),
          },
        });
      }

      return route.fulfill({ status: 404, json: { error: `Unmocked API route: ${pathname}` } });
    }
  );

  return {
    getExcuseRequestCount: () => excuseRequestCount,
    getStopwatchGetCount: () => stopwatchGetCount,
    getHeartbeatCount: () => heartbeatCount,
    setNextHabitLogFailure: (status: number | null) => {
      nextHabitLogFailureStatus = status;
    },
  };
}

async function loginWithPasscode(page: Page, passcode: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
  await page.locator('#passcode').fill(passcode);
  await page.getByRole('button', { name: 'دخول' }).click();
}

test.describe('Mizan Layout C E2E Smoke Suite', () => {
  test('redirects unauthenticated visitors, performs real login, and renders Arabic RTL Layout C + stopwatch + excuse + habits + privacy report', async ({
    page,
  }) => {
    const mockHandle = await installStatefulApiMocks(page);

    // 1. Unauthenticated redirect & invalid passcode feedback
    await loginWithPasscode(page, '9999');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText('رمز الدخول غير صحيح')).toBeVisible();

    // 2. Real passcode login (1234) against production Next.js server
    await page.locator('#passcode').fill('1234');
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page).toHaveURL(/\/$/);

    // Assert Arabic RTL + default dark theme
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Desktop floating navigation bar must stay fixed at the bottom center of the viewport.
    const desktopNav = page.getByRole('navigation', { name: 'التنقل الرئيسي' });
    await expect(desktopNav).toBeVisible();
    const navPos = await desktopNav.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        position: getComputedStyle(el).position,
        top: rect.top,
        bottom: rect.bottom,
        viewportHeight: window.innerHeight,
      };
    });
    expect(navPos.position).toBe('fixed');
    expect(navPos.bottom).toBeLessThanOrEqual(navPos.viewportHeight);
    expect(navPos.top).toBeGreaterThan(navPos.viewportHeight - 100);

    // 3. El Mahmoudia Prayer Strip + 5 Blocks + Day/Week switcher
    const prayerStrip = page.getByTestId('prayer-pills-strip');
    await expect(prayerStrip).toContainText('الفجر');
    await expect(prayerStrip).toContainText('الظهر');
    await expect(prayerStrip).toContainText('العصر');
    await expect(prayerStrip).toContainText('المغرب');
    await expect(prayerStrip).toContainText('العشاء');
    await expect(page.getByTestId('next-prayer-countdown')).toBeVisible();

    // Simple anti-procrastination view leads the today tab: one next step,
    // big focus CTA, resist mission, and today's checklist.
    await expect(page.getByTestId('simple-today-view')).toBeVisible();
    await expect(page.getByTestId('simple-primary-action-btn')).toBeVisible();
    await expect(page.getByTestId('simple-resist-btn')).toBeVisible();
    await expect(page.getByTestId('simple-open-focus-btn')).toBeVisible();

    await page.getByTestId('open-focus-tab-btn').click();
    const todayLane = page.getByTestId(`calendar-day-lane-${getCairoDateKey()}`);
    await expect(todayLane.getByTestId('dynamic-block-block_1')).toBeVisible();
    await expect(todayLane.getByTestId('dynamic-block-block_4')).toBeVisible();
    await expect(page.getByTestId('calendar-now-line')).toBeVisible();
    // Complete 24-hour calendar timeline includes midnight hour 00:00
    await expect(page.locator('section[aria-label="التقويم التفاعلي"]').getByText('00:00', { exact: true }).first()).toBeAttached();

    // Switch Day -> Week -> Day
    await page.getByRole('button', { name: 'أسبوع', exact: true }).click();
    await expect(page.locator('[data-testid^="calendar-day-lane-"]')).toHaveCount(7);
    await page.getByRole('button', { name: 'يوم', exact: true }).click();
    await expect(page.locator('[data-testid^="calendar-day-lane-"]')).toHaveCount(1);
    // Day view is not compact, so the protected rest band shows its label.
    await expect(
      page.getByTestId(`calendar-day-lane-${getCairoDateKey()}`).getByTestId('dynamic-block-block_4')
    ).toContainText('محمي للراحة والأسرة');

    // 4. Live Stopwatch synced directly with planned block -> stays synced across date browsing -> Lap -> Pause + Focus Overlay
    const sidebarCard = page.getByTestId('stopwatch-card');
    const timerDisplay = sidebarCard.getByTestId('stopwatch-display');
    await expect(timerDisplay).toHaveText('04:00:00');
    await page.getByTestId('calendar-block-play-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa').click();
    await expect(sidebarCard.getByTestId('stopwatch-pause-btn')).toBeVisible();
    await expect(sidebarCard.getByTestId('stopwatch-block-sync-card')).toContainText('مراجعة الكيمياء العضوية');
    await expect(page.getByTestId('calendar-block-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toContainText('متزامن');

    // Navigating calendar to tomorrow preserves today's live synced block card in sidebar
    await page.getByRole('button', { name: 'الفترة التالية' }).click();
    await expect(sidebarCard.getByTestId('stopwatch-block-sync-card')).toContainText('مراجعة الكيمياء العضوية');
    await page.getByRole('button', { name: 'اليوم', exact: true }).click();

    // Wait briefly so timer advances and increments XP
    await page.waitForTimeout(1300);
    await sidebarCard.getByTestId('stopwatch-lap-btn').click();
    await expect(sidebarCard).toContainText('جلسات اليوم (2)');

    // Focus Overlay stays open across >1.5s timer ticks without exiting fullscreen
    await page.evaluate(() => {
      const w = window as unknown as {
        __mizanExitFullscreenCount?: number;
        __mizanFakeFsActive?: boolean;
      };
      w.__mizanExitFullscreenCount = 0;
      w.__mizanFakeFsActive = false;
      document.documentElement.requestFullscreen = async () => {
        w.__mizanFakeFsActive = true;
      };
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        get: () => (w.__mizanFakeFsActive ? document.documentElement : null),
      });
      document.exitFullscreen = async () => {
        w.__mizanExitFullscreenCount = (w.__mizanExitFullscreenCount ?? 0) + 1;
        w.__mizanFakeFsActive = false;
      };
    });
    await sidebarCard.getByTestId('focus-fullscreen-btn').click();
    await expect(page.getByTestId('focus-overlay')).toBeVisible();
    await page.waitForTimeout(1600);
    await expect(page.getByTestId('focus-overlay')).toBeVisible();
    const exitCallsWhileOpen = await page.evaluate(
      () =>
        (window as unknown as { __mizanExitFullscreenCount?: number }).__mizanExitFullscreenCount ??
        0
    );
    expect(exitCallsWhileOpen).toBe(0);
    await page.getByRole('button', { name: 'إغلاق ملء الشاشة' }).click();
    await expect(page.getByTestId('focus-overlay')).toBeHidden();

    // Pause stopwatch
    await sidebarCard.getByTestId('stopwatch-pause-btn').click();
    await expect(sidebarCard.getByTestId('stopwatch-start-btn')).toBeVisible();
    await expect(timerDisplay).not.toHaveText('04:00:00');

    // 5. Excuse Modal Validation (empty blocked, valid saved)
    await page.getByTestId('excuse-day-button').click();
    await page.getByRole('button', { name: 'حفظ سبب العذر' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('يرجى كتابة سبب واضح');
    expect(mockHandle.getExcuseRequestCount()).toBe(0);

    await page.locator('#excuse-reason-input').fill('إرهاق شديد وحرارة');
    await page.getByRole('button', { name: 'حفظ سبب العذر' }).click();
    expect(mockHandle.getExcuseRequestCount()).toBe(1);
    await expect(page.getByTestId('excuse-active-banner')).toContainText('إرهاق شديد وحرارة');

    // 6. Habits View: Verbatim Dua + Quran Pages Stepper + Top 3 Tomorrow Tasks
    await page.getByRole('button', { name: /العادات والمهام/ }).click();
    await expect(page.getByTestId('preserved-dua-card')).toContainText(PRESERVED_DUA_TEXT);

    const quranInput = page.getByTestId('quran-pages-input');
    await expect(quranInput).toHaveValue('0');
    await page.getByTestId('quran-increment-btn').click();
    await expect(quranInput).toHaveValue('1');
    await page.getByTestId('quran-increment-btn').click();
    await expect(quranInput).toHaveValue('2');

    await page.getByLabel('مهمة الغد رقم 1').fill('حل 30 سؤال كيمياء عضوية');
    await page.getByRole('button', { name: 'حفظ مهام الغد' }).click();
    await expect(page.getByText('تم حفظ أهم 3 مهام لغدٍ بنجاح')).toBeVisible();

    // 7. Nightly Report Preview free of worship terms + Light Theme Toggle
    await page.getByRole('button', { name: /التقارير والإعدادات/ }).click();
    const reportPreview = page.getByTestId('nightly-report-preview');
    await expect(reportPreview).toContainText('تقرير الميزان الليلي');
    await expect(reportPreview).toContainText('إرهاق شديد وحرارة');

    const reportText = (await reportPreview.textContent()) ?? '';
    for (const forbidden of ['الفجر', 'أذكار', 'القرآن', 'قيام الليل', 'اللهم بارك', 'في المسجد']) {
      expect(reportText).not.toContain(forbidden);
    }

    // Visual minimal screenshot card checks + Canvas PNG download + modal trigger
    const visualCard = page.getByTestId('report-screenshot-card');
    await expect(visualCard).toBeVisible();
    await expect(visualCard).toContainText('ميزان • التقرير اليومي');
    await expect(visualCard).toContainText('يوم عذر');
    const visualCardText = (await visualCard.textContent()) ?? '';
    for (const forbidden of ['الفجر', 'أذكار', 'القرآن', 'قيام الليل', 'اللهم بارك', 'في المسجد']) {
      expect(visualCardText).not.toContain(forbidden);
    }

    await page.getByTestId('report-card-theme-light').click();
    await expect(visualCard).toHaveAttribute('data-card-theme', 'light');
    await page.getByTestId('report-card-theme-dark').click();
    await expect(visualCard).toHaveAttribute('data-card-theme', 'dark');

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('report-download-image-btn').click(),
    ]);
    expect(pngDownload.suggestedFilename()).toBe(`mizan-report-${getCairoDateKey()}.png`);
    await expect(page.getByTestId('report-image-feedback')).toContainText('تم تحميل صورة التقرير PNG');

    // One-click Telegram screenshot send + Archive Vault browsing back & forth to yesterday
    await page.getByTestId('report-send-telegram-btn').click();
    await expect(page.getByTestId('report-image-feedback')).toContainText('لحسابك على تيليجرام');

    await page.getByTestId('reports-archive-vault').locator('summary').click();
    await expect(page.getByTestId('reports-archive-vault')).toContainText('07:51');
    await page.locator('summary').filter({ hasText: 'تفاصيل الأسبوع وتصفّح الأيام' }).click();
    await page.getByTestId('report-jump-yesterday-btn').click();
    await expect(page.getByTestId('historical-report-banner')).toBeVisible();
    await expect(visualCard).toContainText('07:51');
    await expect(reportPreview).toContainText('07:51');
    // TopStatusBar WhatsApp remains anchored to TODAY's live report even while browsing yesterday!
    const topWaHrefDuringHistory = await page.getByTestId('topbar-whatsapp-report-btn').getAttribute('href');
    expect(decodeURIComponent(topWaHrefDuringHistory ?? '')).toContain(getCairoDateKey());
    await page.getByTestId('report-back-today-btn').click();
    await expect(page.getByTestId('historical-report-banner')).toBeHidden();

    await page.getByTestId('topbar-screenshot-report-btn').click();
    await expect(page.getByTestId('report-screenshot-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('report-screenshot-modal')).toBeHidden();

    // One-click WhatsApp Share (picker + TopStatusBar + saved friend quick-send) without private worship terms
    const pickerHref = await page.getByTestId('whatsapp-share-picker-btn').getAttribute('href');
    expect(pickerHref?.startsWith('https://wa.me/?text=')).toBe(true);
    const decodedWaText = decodeURIComponent((pickerHref ?? '').split('text=')[1] ?? '');
    expect(decodedWaText).toContain('تقرير الميزان الليلي');
    for (const forbidden of ['الفجر', 'أذكار', 'القرآن', 'قيام الليل', 'اللهم بارك', 'في المسجد']) {
      expect(decodedWaText).not.toContain(forbidden);
    }
    const topWaHref = await page.getByTestId('topbar-whatsapp-report-btn').getAttribute('href');
    expect(topWaHref?.startsWith('https://wa.me/?text=')).toBe(true);

    // Saved WhatsApp friends form lives inside nested collapsed <details> panels.
    await page.locator('summary').filter({ hasText: 'ربط تيليجرام وتنبيهات هذا الجهاز' }).click();
    await page.locator('summary').filter({ hasText: 'أصدقاء واتساب السريعون' }).click();
    await page.locator('#wa-friend-name').fill('أحمد');
    await page.locator('#wa-friend-phone').fill('01012345678');
    await page.getByTestId('whatsapp-add-friend-btn').click();
    const directWaBtn = page.locator('[data-testid^="whatsapp-friend-send-"]').first();
    await expect(directWaBtn).toContainText('واتساب: أحمد');
    const directHref = await directWaBtn.getAttribute('href');
    expect(directHref?.startsWith('https://wa.me/201012345678?text=')).toBe(true);

    await page.getByTestId('theme-toggle-button').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // Settings save persists and keeps confirmation banner visible; pair token regeneration keeps unsaved edits
    // Settings editor is a collapsed <details> panel; open it before editing.
    await page
      .locator('summary')
      .filter({ hasText: 'إعدادات الموقع، الصلاة، النوم والتقرير الليلي' })
      .click();
    await page.locator('#cfg-city').fill('القاهرة، مصر');
    await page.locator('summary').filter({ hasText: 'الربط عبر كود /start' }).click();
    await page.getByRole('button', { name: 'كود حسابي' }).click();
    await expect(page.locator('#cfg-city')).toHaveValue('القاهرة، مصر');
    await page.getByRole('button', { name: 'حفظ الإعدادات' }).click();
    await expect(page.getByTestId('settings-saved-banner')).toContainText(
      'تم حفظ الإعدادات وإعادة حساب جدول الصلوات بنجاح'
    );

    // Light Mode contrast verification on Dua card & Calendar Block 4
    await page.getByRole('button', { name: /العادات والمهام/ }).click();
    const duaTitleRgb = await page.getByTestId('preserved-dua-card').evaluate((el) => {
      const header = el.querySelector('div');
      return header ? getComputedStyle(header).color : '';
    });
    const rgbMatch = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(duaTitleRgb);
    expect(rgbMatch).not.toBeNull();
    if (rgbMatch) {
      const luminance =
        0.2126 * Number(rgbMatch[1]) +
        0.7152 * Number(rgbMatch[2]) +
        0.0722 * Number(rgbMatch[3]);
      expect(luminance).toBeLessThan(130);
    }

    // Error banner displays cleanly on 500 and 401 redirects to /login with no unhandled rejections
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    mockHandle.setNextHabitLogFailure(500);
    await page.getByTestId('prayer-toggle-prayer_fajr').click();
    await expect(page.getByTestId('global-error-banner')).toBeVisible();
    await page.getByTestId('global-error-banner').getByRole('button', { name: 'إغلاق' }).click();

    mockHandle.setNextHabitLogFailure(401);
    await page.getByTestId('prayer-toggle-prayer_fajr').click();
    await expect(page).toHaveURL(/\/login/);
    expect(pageErrors).toEqual([]);
  });

  test('toggles Document Picture-in-Picture Play/Pause cleanly across repeated clicks', async ({
    page,
  }) => {
    await installStatefulApiMocks(page);
    await page.addInitScript(() => {
      Object.defineProperty(window, 'documentPictureInPicture', {
        configurable: true,
        value: {
          requestWindow: async () => {
            const iframe = document.createElement('iframe');
            iframe.id = 'mizan-pip-test-frame';
            iframe.style.cssText =
              'position:fixed;left:10px;bottom:10px;width:340px;height:210px;z-index:9999;';
            document.body.appendChild(iframe);
            return iframe.contentWindow as Window;
          },
        },
      });
    });

    await loginWithPasscode(page, '1234');
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId('open-focus-tab-btn').click();

    const sidebarCard = page.getByTestId('stopwatch-card');
    await sidebarCard.getByRole('button', { name: 'نافذة عائمة' }).click();
    const pipFrame = page.frameLocator('#mizan-pip-test-frame');
    const pipToggle = pipFrame.locator('#mizan-pip-toggle');
    await expect(pipToggle).toHaveText('▶ ابدأ');

    // First click starts stopwatch
    await pipToggle.click();
    await expect(pipToggle).toHaveText('⏸ إيقاف');
    await expect(sidebarCard.getByTestId('stopwatch-pause-btn')).toBeVisible();

    // Second click pauses stopwatch (verifies no stale closure)
    await pipToggle.click();
    await expect(pipToggle).toHaveText('▶ ابدأ');
    await expect(sidebarCard.getByTestId('stopwatch-start-btn')).toBeVisible();
  });

  test('disables stopwatch controls and manual adjustments when day is locked after report', async ({
    page,
  }) => {
    await installStatefulApiMocks(page, { isLocked: true });
    await loginWithPasscode(page, '1234');
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId('open-focus-tab-btn').click();

    const sidebarCard = page.getByTestId('stopwatch-card');
    await expect(sidebarCard.getByTestId('stopwatch-locked-badge')).toBeVisible();
    await expect(sidebarCard.getByTestId('stopwatch-start-btn')).toBeDisabled();
    await expect(sidebarCard.getByTestId('manual-adjust-btn')).toBeDisabled();
    await expect(page.getByTestId('calendar-block-play-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toHaveCount(0);
  });

  test('supports calendar block creation, manual XP adjustment, summer nap + Block 4 warnings, and mobile Layout C', async ({
    page,
  }) => {
    await installStatefulApiMocks(page, {
      needsNapWarning: true,
      isBlock4Protected: true,
    });
    await loginWithPasscode(page, '1234');
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId('open-focus-tab-btn').click();

    // Summer nap warning & Block 4 gentle rest warning
    const sidebarCard = page.getByTestId('stopwatch-card');
    await expect(page.getByTestId('summer-nap-banner')).toBeVisible();
    await expect(sidebarCard.getByTestId('block4-gentle-warning')).toBeVisible();

    // Create new calendar block via BlockModal using Notion-style quick duration button
    await page.getByRole('button', { name: 'إضافة بلوك أو درس' }).click();
    await page.locator('#block-title').fill('حل نماذج أحياء');
    await page.getByRole('button', { name: '90د', exact: true }).click();
    await expect(page.locator('#block-end')).toHaveValue('10:30');
    await page.getByRole('button', { name: 'حفظ' }).click();
    await expect(page.getByText('حل نماذج أحياء')).toBeVisible();

    // Manual XP adjustment modal validation & save + Session Inspector popover
    await sidebarCard.getByTestId('manual-adjust-btn').click();
    await page.getByRole('button', { name: 'حفظ التعديل اليدوي' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('سبب التعديل اليدوي إلزامي');
    await page.locator('#manual-reason').fill('مذاكرة ورقية بدون إنترنت');
    await page.getByRole('button', { name: 'حفظ التعديل اليدوي' }).click();
    await expect(sidebarCard.getByTestId('stopwatch-display')).toHaveText('04:30:00');

    // Click actual session bar on 1:1 lane -> inspects manual reason cleanly
    await page.locator('[data-testid^="actual-session-"]').first().click();
    await expect(page.getByTestId('session-inspector-modal')).toContainText('مذاكرة ورقية بدون إنترنت');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('session-inspector-modal')).toBeHidden();

    // Mobile viewport (< 1024px): mobile focus stopwatch card + 5 bottom dock tabs
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileCard = page.getByTestId('mobile-stopwatch-card');
    await expect(mobileCard).toBeVisible();
    await expect(mobileCard.getByTestId('stopwatch-display')).toBeVisible();

    const mobileNav = page.getByRole('navigation', { name: 'التنقل السفلي للهاتف' });
    await expect(mobileNav).toContainText('اليوم');
    await expect(mobileNav).toContainText('العادات');
    await expect(mobileNav).toContainText('المحاسبة');
    await expect(mobileNav).toContainText('التقارير');
    await expect(mobileNav).toContainText('الإنجازات');

    await mobileNav.getByRole('button', { name: 'الإنجازات والستيكرز' }).click();
    await expect(page.locator('section[aria-label="الإنجازات والستيكرز"]')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'إنجازاتك' })).toBeVisible();
  });

  test('preserves pending lap subject selection, retains archived running subject, and gates hidden-tab heartbeat', async ({
    page,
  }) => {
    const mockHandle = await installStatefulApiMocks(page, { archivedActiveSubject: true });
    await page.addInitScript(() => {
      const origSetInterval = window.setInterval.bind(window);
      const origClearInterval = window.clearInterval.bind(window);
      const intervalMap = new Map<number, () => void>();
      const w = window as unknown as {
        __mizanRunIntervals?: () => void;
        __mizanVisibilityState?: DocumentVisibilityState;
      };
      w.__mizanVisibilityState = 'visible';
      w.__mizanRunIntervals = () => {
        for (const fn of intervalMap.values()) {
          fn();
        }
      };

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => w.__mizanVisibilityState ?? 'visible',
      });

      window.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
        const id = origSetInterval(fn, ms, ...args);
        if (typeof fn === 'function' && ms === 30_000) {
          intervalMap.set(id, () => fn(...args));
        }
        return id;
      }) as typeof window.setInterval;

      window.clearInterval = ((id?: number) => {
        if (typeof id === 'number') {
          intervalMap.delete(id);
        }
        return origClearInterval(id);
      }) as typeof window.clearInterval;
    });

    await loginWithPasscode(page, '1234');
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId('open-focus-tab-btn').click();

    // Archived running subject stays visible in select with (مؤرشفة)
    const subjectSelect = page.locator('#stopwatch-subject-select-sidebar');
    await expect(subjectSelect).toHaveValue('44444444-4444-4444-8444-444444444444');
    await expect(subjectSelect.locator('option:checked')).toContainText('فرنساوي قديم (مؤرشفة)');

    // Choose a pending subject for the next Lap
    await subjectSelect.selectOption('22222222-2222-4222-8222-222222222222');
    await expect(subjectSelect).toHaveValue('22222222-2222-4222-8222-222222222222');

    // Visible 30s sync sends heartbeat AND preserves pending Lap selection
    const hbBeforeVisibleSync = mockHandle.getHeartbeatCount();
    const visibleHeartbeatDone = page.waitForResponse(
      (res) => res.url().includes('/api/stopwatch/heartbeat') && res.status() === 200
    );
    await page.evaluate(() => {
      (window as unknown as { __mizanRunIntervals?: () => void }).__mizanRunIntervals?.();
    });
    await visibleHeartbeatDone;
    expect(mockHandle.getHeartbeatCount()).toBe(hbBeforeVisibleSync + 1);
    await expect(subjectSelect).toHaveValue('22222222-2222-4222-8222-222222222222');

    // Hidden 30s sync fetches GET /api/stopwatch WITHOUT bumping heartbeat, and preserves selection
    const getBeforeHidden = mockHandle.getStopwatchGetCount();
    const hbBeforeHidden = mockHandle.getHeartbeatCount();
    const hiddenGetDone = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/stopwatch' && res.status() === 200
    );
    await page.evaluate(() => {
      const w = window as unknown as {
        __mizanRunIntervals?: () => void;
        __mizanVisibilityState?: DocumentVisibilityState;
      };
      w.__mizanVisibilityState = 'hidden';
      w.__mizanRunIntervals?.();
    });
    await hiddenGetDone;
    expect(mockHandle.getStopwatchGetCount()).toBeGreaterThan(getBeforeHidden);
    expect(mockHandle.getHeartbeatCount()).toBe(hbBeforeHidden);
    await expect(subjectSelect).toHaveValue('22222222-2222-4222-8222-222222222222');

    // Returning to visible triggers heartbeat and STILL preserves pending Lap selection
    const resumeHeartbeatDone = page.waitForResponse(
      (res) => res.url().includes('/api/stopwatch/heartbeat') && res.status() === 200
    );
    await page.evaluate(() => {
      const w = window as unknown as {
        __mizanVisibilityState?: DocumentVisibilityState;
      };
      w.__mizanVisibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await resumeHeartbeatDone;
    expect(mockHandle.getHeartbeatCount()).toBe(hbBeforeHidden + 1);
    await expect(subjectSelect).toHaveValue('22222222-2222-4222-8222-222222222222');

    // Reset simulated visibility to hidden before Playwright tears down route mocks
    await page.evaluate(() => {
      (window as unknown as { __mizanVisibilityState?: DocumentVisibilityState }).__mizanVisibilityState =
        'hidden';
    });
  });

  test('Solve Milestones 3+Bonus rewards organized Sticker Album + Pre-Adhan Prayer Lock & Tomorrow Planning UI', async ({
    page,
  }) => {
    await installStatefulApiMocks(page);
    await loginWithPasscode(page, '1234');
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId('open-focus-tab-btn').click();

    // 1. Slim Solve Milestones Strip inside Stopwatch sidebar (الشكل 1)
    const sidebarCard = page.getByTestId('stopwatch-card');
    const strip = sidebarCard.getByTestId('solve-milestones-strip');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('كيمياء');

    const btn1 = sidebarCard.getByTestId('milestone-btn-1');
    const btn2 = sidebarCard.getByTestId('milestone-btn-2');
    const btn3 = sidebarCard.getByTestId('milestone-btn-3');
    const btn4 = sidebarCard.getByTestId('milestone-btn-4');

    // Stage 1 enabled, 2/3/Bonus locked initially
    await expect(btn1).toBeEnabled();
    await expect(btn2).toBeDisabled();
    await expect(btn3).toBeDisabled();
    await expect(btn4).toBeDisabled();

    // Complete stages 1 -> 2 -> 3 without any pre-configuration -> unlocks Bonus!
    await btn1.click();
    await expect(page.getByTestId('sticker-reward-toast')).toContainText('المرحلة 1 من 3');
    await expect(btn2).toBeEnabled();

    await btn2.click();
    await expect(btn3).toBeEnabled();

    await btn3.click();
    await expect(strip).toContainText('100%');
    await expect(btn4).toBeEnabled();

    await btn4.click();
    await expect(page.getByTestId('sticker-reward-toast')).toContainText('المرحلة الرابعة (بونص 100%+)');
    await expect(strip).toContainText('100%+');

    // Open organized Meme Sticker Album Modal
    await sidebarCard.getByTestId('open-sticker-album-btn').click();
    const albumModal = page.getByTestId('sticker-album-modal');
    await expect(albumModal).toBeVisible();
    await expect(albumModal).toContainText('كيمياء');
    await expect(albumModal).toContainText('ألبوم ستيكرز الحل والتريندات');
    await expect(albumModal).toContainText('مفتوح لديك 4 من أصل 32 ستيكر مميز');
    await expect(albumModal).toContainText('بطل الجمهورية وصل');
    await page.keyboard.press('Escape');
    await expect(albumModal).toBeHidden();

    // Start a fresh round for same subject while preserving all 4 earned stickers
    await sidebarCard.getByTestId('milestone-reset-btn').click();
    await expect(btn1).toBeEnabled();
    await expect(btn4).toBeDisabled();
    await expect(sidebarCard.getByTestId('open-sticker-album-btn')).toContainText('4');

    // 2. Pre-Adhan Prayer Lock & Tomorrow Top 3 Planning clarity on Habits view
    await page.getByRole('button', { name: /العادات والمهام/ }).click();
    await expect(page.getByTestId('tomorrow-tasks-plan-badge')).toContainText(
      'للتخطيط فقط — التحديد يفتح غداً'
    );
    await expect(page.getByTestId('prayer-toggle-prayer_fajr')).toBeEnabled();
    const ishaToggle = page.getByTestId('prayer-toggle-prayer_isha');
    await expect(ishaToggle).toBeDisabled();
    await expect(ishaToggle).toHaveAttribute('title', /23:59/);
  });
});

test('prayer lock stays until the prayer is confirmed, then the day strip counts it', async ({ page }) => {
  await page.clock.setFixedTime(new Date(`${getCairoDateKey()}T08:00:00Z`));
  await installStatefulApiMocks(page, { prayerGate: true });
  await loginWithPasscode(page, '1234');

  const gate = page.getByTestId('prayer-gate');
  await expect(gate).toContainText('الفجر');
  await gate.getByRole('button', { name: 'صلّيت الحمد لله' }).click();
  await expect(gate).toBeHidden();
  await page.getByTestId('open-focus-tab-btn').click();
  await expect(page.getByTestId('day-strip')).toContainText('1/');
  await expect(page.getByTestId('xp-chip')).toContainText('مستوى 4');
});
