import fs from 'node:fs';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

function resolveChromiumExecutablePath(): string | undefined {
  const defaultExe = chromium.executablePath();
  if (defaultExe && fs.existsSync(defaultExe)) {
    return undefined;
  }

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const cacheDir = path.join(localAppData, 'ms-playwright');
    if (fs.existsSync(cacheDir)) {
      const candidates = fs
        .readdirSync(cacheDir)
        .filter((name) => name.startsWith('chromium-'))
        .sort()
        .reverse();

      for (const dirName of candidates) {
        const winExe = path.join(cacheDir, dirName, 'chrome-win64', 'chrome.exe');
        if (fs.existsSync(winExe)) {
          return winExe;
        }
        const linuxBin = path.join(cacheDir, dirName, 'chrome-linux', 'chrome');
        if (fs.existsSync(linuxBin)) {
          return linuxBin;
        }
      }
    }
  }

  return undefined;
}

const resolvedExecutablePath = resolveChromiumExecutablePath();

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3100',
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    trace: 'on-first-retry',
    launchOptions: resolvedExecutablePath
      ? { executablePath: resolvedExecutablePath }
      : undefined,
  },
  webServer: {
    command: 'npx next start -p 3100',
    url: 'http://localhost:3100/login',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      APP_PASSCODE_HASH: '',
      APP_PASSCODE: '1234',
      AUTH_SECRET: 'playwright-test-secret-32-chars-minimum!',
      NODE_ENV: 'production',
    },
  },
});
