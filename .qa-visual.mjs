import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const outDir = 'C:/Users/win10/AppData/Local/Temp/opencode/mizan-shots-v2';
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  executablePath: 'C:/Users/win10/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe',
});
const context = await browser.newContext({
  locale: 'ar-EG',
  timezoneId: 'Africa/Cairo',
  viewport: { width: 1440, height: 1000 },
  colorScheme: 'dark',
});
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));

await page.goto('http://localhost:3100/login', { waitUntil: 'networkidle' });
await page.locator('#passcode').fill('1234');
await page.locator('button[type="submit"]').click();
await page.waitForURL('http://localhost:3100/', { timeout: 20000 });
await page.waitForTimeout(1800);
const prayer = page.getByRole('button', { name: 'صلّيت الحمد لله' });
if (await prayer.isVisible().catch(() => false)) await prayer.click();
await page.waitForTimeout(700);

async function ensureTheme(target) {
  const current = await page.evaluate(() => document.documentElement.dataset.theme);
  if (current !== target) {
    await page.getByTestId('theme-toggle-button').click();
    await page.waitForTimeout(900);
  }
}

await ensureTheme('dark');
await page.screenshot({ path: path.join(outDir, 'd-dark.png'), fullPage: false });
await page.screenshot({ path: path.join(outDir, 'd-dark-full.png'), fullPage: true });
await page.locator('.mz-mihrab').first().screenshot({ path: path.join(outDir, 'd-mihrab.png') });
const mihrabBox = await page.locator('.mz-mihrab').first().boundingBox();

// Header measurements
const header = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const rect = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
  const date = q('.mz-brand-date');
  const next = q('.mz-next');
  const tally = q('.mz-tally');
  return {
    dateText: date?.textContent?.trim(),
    dateScroll: date ? { w: date.scrollWidth, c: date.clientWidth } : null,
    dateRect: rect(date),
    nextRect: rect(next),
    nextScrollW: next?.scrollWidth,
    nextClientW: next?.clientWidth,
    tallyRect: rect(tally),
    actionsWidth:
      q('.mz-brand-date')?.closest('.mz-bar')?.querySelectorAll('button').length ?? null,
    tabsRect: rect(q('.mz-arch-tabs')),
    headerHeight: q('.mz-header')?.getBoundingClientRect().height,
  };
});

// Story tab
await page.locator('.mz-arch-tabs button', { hasText: 'الحكاية' }).click();
await page.waitForTimeout(1800);
await page.screenshot({ path: path.join(outDir, 'd-story.png') });
await page.locator('.mz-arch-tabs').screenshot({ path: path.join(outDir, 'd-tabs-story.png') });
await page.mouse.move(10, 800);
await page.waitForTimeout(500);
await page.locator('.mz-arch-tabs').screenshot({ path: path.join(outDir, 'd-tabs-story2.png') });
const storyBoxes = await page.evaluate(() => {
  const g = document.querySelector('.mz-dialogue');
  const scene = document.querySelector('.mz-scene');
  return {
    dialogue: g ? g.getBoundingClientRect().toJSON() : null,
    dialogueScrollH: g?.scrollHeight,
    scene: scene ? scene.getBoundingClientRect().toJSON() : null,
  };
});

// Back to calendar + light mode
await page.locator('.mz-arch-tabs button', { hasText: 'الكالندر' }).click();
await page.waitForTimeout(1000);
await ensureTheme('light');
await page.screenshot({ path: path.join(outDir, 'd-light.png') });
await ensureTheme('dark');

// Mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(900);
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: path.join(outDir, 'm-dark.png') });
const mobile = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const date = q('.mz-brand-date');
  const next = q('.mz-next');
  const thread = q('.mz-thread');
  return {
    dateText: date?.textContent?.trim(),
    dateDisplay: date ? getComputedStyle(date).display : null,
    hijriDisplay: q('.mz-brand-hijri') ? getComputedStyle(q('.mz-brand-hijri')).display : null,
    next: next ? next.getBoundingClientRect().toJSON() : null,
    nextScrollW: next?.scrollWidth,
    nextClientW: next?.clientWidth,
    thread: thread ? thread.getBoundingClientRect().toJSON() : null,
    threadScrollW: thread?.scrollWidth,
    threadClientW: thread?.clientWidth,
    bodyScrollW: document.body.scrollWidth,
    innerW: window.innerWidth,
  };
});
await page.screenshot({ path: path.join(outDir, 'm-dark-header.png'), clip: { x: 0, y: 0, width: 390, height: 260 } });

// Mobile story
await page.locator('.mz-dock button', { hasText: 'الحكاية' }).click();
await page.waitForTimeout(1700);
await page.screenshot({ path: path.join(outDir, 'm-story.png'), fullPage: true });

// Mobile light
await page.locator('.mz-dock button', { hasText: 'الكالندر' }).click();
await page.waitForTimeout(500);
await ensureTheme('light');
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, 'm-light.png') });

console.log(JSON.stringify({ errors, mihrabBox, header, storyBoxes, mobile }, null, 2));
await browser.close();
