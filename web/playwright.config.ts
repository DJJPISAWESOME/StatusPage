// Browser tests for the new UI: small spec files per area, run in parallel on Chromium, Firefox
// and WebKit against the built app (vite preview, with the deployed CSP) and the synthetic API
// (scripts/preview.mjs). Traces are off by default; pass --trace on to record them.
import { defineConfig, devices } from '@playwright/test';

const API_PORT = Number(process.env.SIGNAL_API_PORT || 4183);
const WEB_PORT = Number(process.env.SIGNAL_WEB_PORT || 4184);
// Some machines provide their own Chrome (CHROME_PATH); Firefox and WebKit always use
// Playwright's own builds.
const chrome = process.env.CHROME_PATH;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'off',
    viewport: { width: 1440, height: 1100 },
    colorScheme: 'dark'
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1100 },
        launchOptions: {
          executablePath: chrome || undefined,
          args: [
            '--mute-audio',
            '--autoplay-policy=no-user-gesture-required',
            ...(chrome ? ['--no-sandbox', '--disable-dev-shm-usage'] : [])
          ]
        }
      }
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 1440, height: 1100 },
        launchOptions: { firefoxUserPrefs: { 'media.autoplay.default': 0 } }
      }
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 1100 } } }
  ],
  webServer: [
    {
      command: 'node web/tests/api-server.mjs',
      cwd: '..',
      env: { PORT: String(API_PORT) },
      url: `http://127.0.0.1:${API_PORT}/api/ping`,
      reuseExistingServer: !process.env.CI,
      stdout: 'ignore'
    },
    {
      command: `npx vite build --logLevel warn && npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}/`,
      // Always build afresh: a stale preview would test old code.
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'ignore',
      // The synthetic API has no WebSocket, so the proxy logs every reconnect attempt. In CI the
      // output is kept, so a server that fails to start says why.
      stderr: process.env.CI ? 'pipe' : 'ignore'
    }
  ]
});
