/* Read-only current-UI audit shooter. Lives OUTSIDE the repo.
 * - Uses a forged legacy session cookie (test AUTH_SECRET) -> no login mutation.
 * - Blocks ALL non-GET /api requests except /api/auth/login -> zero writes/Telegram.
 * - Captures screenshots, API timings, console/page errors, and horizontal overflow.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const REPO = 'C:/Users/win10/Desktop/Productivity Station/مذاكرة/accountability-app';
const OUT = 'C:/Users/win10/AppData/Local/Temp/opencode/mizan-audit/current-shots';
fs.mkdirSync(OUT, { recursive: true });

const { chromium } = require(path.join(REPO, 'node_modules', '@playwright', 'test'));
const EXE_CANDIDATES = [
  'C:/Users/win10/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe',
];
const EXE = EXE_CANDIDATES.find((p) => fs.existsSync(p));

const SECRET = 'playwright-test-secret-32-chars-minimum!';
const BASE = 'http://localhost:3100';
const exp = Date.now() + 30 * 24 * 3600 * 1000;
const expStr = String(exp);
const sig = crypto.createHmac('sha256', SECRET).update(expStr).digest('base64url');
const token = `${expStr}.${sig}`;

const TABS = [
  ['today', 'اليوم'],
  ['habits', 'العادات'],
  ['journal', 'المحاسبة'],
  ['reports', 'التقارير'],
  ['achievements', 'الإنجازات'],
  ['calendar', 'الكالندر'],
];

const report = {
  startedAt: new Date().toISOString(),
  server: BASE,
  executable: EXE || 'bundled',
  tabs: [],
  apiCalls: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  overflow: {},
  performance: null,
  notes: [],
};

function log(...a) {
  console.log('[shoot]', ...a);
}

async function clickTab(page, label) {
  const handles = await page.$$('button, [role="tab"], a');
  for (const h of handles) {
    try {
      if (!(await h.isVisible())) continue;
      const txt = (await h.innerText()).replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      if (txt === label || (txt.includes(label) && txt.length <= 26)) {
        await h.scrollIntoViewIfNeeded().catch(() => {});
        await h.click({ timeout: 6000 });
        return txt;
      }
    } catch (_) {}
  }
  return null;
}

async function measureOverflow(page, key) {
  try {
    const data = await page.evaluate(() => {
      const docW = document.documentElement.clientWidth;
      const bad = [];
      document.querySelectorAll('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (r.right > docW + 2 || r.left < -2) {
          let sel = el.tagName.toLowerCase();
          if (el.id) sel += '#' + el.id;
          else if (typeof el.className === 'string' && el.className.trim())
            sel += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.');
          bad.push({ sel, right: Math.round(r.right), left: Math.round(r.left), w: Math.round(r.width) });
        }
      });
      const seen = new Set();
      const top = [];
      for (const b of bad) {
        if (seen.has(b.sel)) continue;
        seen.add(b.sel);
        top.push(b);
        if (top.length >= 18) break;
      }
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: docW,
        bodyScrollWidth: document.body.scrollWidth,
        horizontalPageOverflow: document.documentElement.scrollWidth > docW + 1,
        offenders: top,
      };
    });
    report.overflow[key] = data;
    return data;
  } catch (e) {
    report.overflow[key] = { error: String(e) };
    return null;
  }
}

async function collectPerf(page) {
  try {
    return await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const paints = performance.getEntriesByType('paint').map((p) => ({ name: p.name, ms: Math.round(p.startTime) }));
      const resources = performance
        .getEntriesByType('resource')
        .map((r) => ({
          name: r.name.replace(/^https?:\/\/[^/]+/, '').slice(0, 90),
          ms: Math.round(r.duration),
          kb: Math.round((r.transferSize || 0) / 1024),
          type: r.initiatorType,
        }))
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 25);
      return {
        ttfb: Math.round(nav.responseStart || 0),
        domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
        load: Math.round(nav.loadEventEnd || 0),
        paints,
        resourceCount: performance.getEntriesByType('resource').length,
        topResources: resources,
      };
    });
  } catch (e) {
    return { error: String(e) };
  }
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(EXE ? { executablePath: EXE } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    colorScheme: 'dark',
    deviceScaleFactor: 1,
  });

  await context.addCookies([
    {
      name: 'mizan_session',
      value: token,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
      expires: Math.floor(exp / 1000),
    },
  ]);

  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('mizan:prayer-gate', 'off');
    } catch (_) {}
  });

  // SAFETY: read-only. GET passes; every mutation is short-circuited.
  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const method = req.method();
    let pathname = '/';
    try {
      pathname = new URL(req.url()).pathname;
    } catch (_) {}
    if (method === 'GET') return route.continue();
    if (pathname === '/api/auth/login' && method === 'POST') return route.continue();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, auditBlocked: true }),
    });
  });
  await context.route('**/sw.js', (r) => r.abort());

  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const t = msg.text().replace(/\s+/g, ' ').slice(0, 320);
      if (!report.consoleErrors.includes(t)) report.consoleErrors.push(t);
    }
  });
  page.on('pageerror', (err) => report.pageErrors.push(String(err.message || err).slice(0, 320)));
  page.on('requestfailed', (req) =>
    report.failedRequests.push(`${req.method()} ${req.url().replace(BASE, '')} :: ${req.failure()?.errorText}`)
  );
  page.on('response', (resp) => {
    try {
      const u = new URL(resp.url());
      if (!u.pathname.startsWith('/api')) return;
      const t = resp.request().timing();
      const ms = Math.round((t.responseEnd || 0) - (t.startTime || 0));
      report.apiCalls.push({
        m: resp.request().method(),
        p: u.pathname,
        s: resp.status(),
        ms: Number.isFinite(ms) && ms >= 0 ? ms : null,
      });
    } catch (_) {}
  });

  log('goto /');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Fallback: if cookie auth did not hold, log in via the form (login POST allowed).
  if (page.url().includes('/login')) {
    report.notes.push('redirected-to-login; attempted form login');
    try {
      await page.waitForSelector('#passcode', { timeout: 15000 });
      await page.fill('#passcode', '1234');
      await page.click('button[type="submit"]');
      await page.waitForURL('**/', { timeout: 25000 }).catch(() => {});
    } catch (e) {
      report.notes.push('form-login-failed: ' + String(e).slice(0, 160));
    }
  }

  await page.waitForTimeout(7000);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(800);

  // ---- Desktop dark: default tab ----
  log('desktop default');
  await page.screenshot({ path: path.join(OUT, 'd-00-default.png') });
  report.performance = await collectPerf(page);
  await measureOverflow(page, 'desktop-default');

  for (const [key, label] of TABS) {
    try {
      const clicked = await clickTab(page, label);
      if (!clicked) {
        report.tabs.push({ key, label, found: false });
        continue;
      }
      await page.waitForTimeout(2600);
      await page.keyboard.press('Escape').catch(() => {});
      const file = `d-${key}.png`;
      await page.screenshot({ path: path.join(OUT, file), fullPage: false });
      let full = null;
      if (['reports', 'habits', 'journal'].includes(key)) {
        full = `d-${key}-full.png`;
        await page.screenshot({ path: path.join(OUT, full), fullPage: true });
      }
      const ov = await measureOverflow(page, `desktop-${key}`);
      report.tabs.push({ key, label, found: true, clicked, file, full, overflow: ov?.horizontalPageOverflow });
      log('tab', key, '->', clicked);
    } catch (e) {
      report.tabs.push({ key, label, error: String(e).slice(0, 200) });
    }
  }

  // ---- Light theme on today + reports ----
  try {
    await clickTab(page, 'اليوم');
    await page.waitForTimeout(1500);
    const btn = page.locator('[data-testid="theme-toggle-button"]');
    if (await btn.count()) await btn.first().click();
    else await page.evaluate(() => document.querySelector('[aria-label*="theme" i],[aria-label*="وضع"],button:has(svg)')?.click());
    await page.waitForTimeout(1600);
    await page.screenshot({ path: path.join(OUT, 'd-light-today.png') });
    await clickTab(page, 'التقارير');
    await page.waitForTimeout(2200);
    await page.screenshot({ path: path.join(OUT, 'd-light-reports.png'), fullPage: true });
    report.notes.push('light theme captured');
  } catch (e) {
    report.notes.push('light-theme-failed: ' + String(e).slice(0, 160));
  }

  // ---- Mobile 390x844 ----
  log('mobile');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7000);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'm-00-today.png') });
  await measureOverflow(page, 'mobile-today');

  for (const [key, label] of TABS) {
    try {
      const clicked = await clickTab(page, label);
      if (!clicked) {
        report.tabs.push({ key: 'm-' + key, label, found: false });
        continue;
      }
      await page.waitForTimeout(2400);
      await page.keyboard.press('Escape').catch(() => {});
      const file = `m-${key}.png`;
      await page.screenshot({ path: path.join(OUT, file), fullPage: false });
      const ov = await measureOverflow(page, `mobile-${key}`);
      report.tabs.push({ key: 'm-' + key, label, found: true, clicked, file, overflow: ov?.horizontalPageOverflow });
      log('mtab', key);
    } catch (e) {
      report.tabs.push({ key: 'm-' + key, label, error: String(e).slice(0, 200) });
    }
  }

  // Summarise API timings (slow + errors)
  report.slowApi = report.apiCalls
    .filter((c) => c.ms != null && c.ms > 700)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 20);
  report.errorApi = report.apiCalls.filter((c) => c.s >= 400);

  fs.writeFileSync(path.join(OUT, 'audit-report.json'), JSON.stringify(report, null, 2), 'utf8');
  log('DONE. tabs=', report.tabs.length, 'api=', report.apiCalls.length, 'errApi=', report.errorApi.length, 'consoleErr=', report.consoleErrors.length);
  console.log(JSON.stringify({
    tabs: report.tabs.map((t) => ({ key: t.key, found: t.found, overflow: t.overflow, error: t.error })),
    errorApi: report.errorApi,
    slowApi: report.slowApi,
    consoleErrors: report.consoleErrors.slice(0, 12),
    pageErrors: report.pageErrors.slice(0, 8),
    failedRequests: report.failedRequests.slice(0, 10),
    mobileOverflow: report.overflow['mobile-today'] && {
      horizontal: report.overflow['mobile-today'].horizontalPageOverflow,
      scrollWidth: report.overflow['mobile-today'].scrollWidth,
      clientWidth: report.overflow['mobile-today'].clientWidth,
      offenders: report.overflow['mobile-today'].offenders?.slice(0, 8),
    },
    perf: report.performance && {
      ttfb: report.performance.ttfb,
      dcl: report.performance.domContentLoaded,
      load: report.performance.load,
      paints: report.performance.paints,
      resourceCount: report.performance.resourceCount,
      top: report.performance.topResources?.slice(0, 10),
    },
  }, null, 2));

  await browser.close();
  process.exit(0);
})().catch((e) => {
  console.error('SHOOT_FAILED', e);
  try {
    fs.writeFileSync(path.join(OUT, 'audit-report.json'), JSON.stringify(report, null, 2), 'utf8');
  } catch (_) {}
  process.exit(1);
});
