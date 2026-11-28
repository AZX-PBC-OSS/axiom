import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * The packed lane's browser configuration.
 *
 * It is the served configuration with one substitution: the web server it starts is the packed
 * consumer's copy of the application, installed from the seven tarballs rather than linked from
 * the workspace. Everything else — one Chromium project, a fixed locale and time zone, a trace
 * on failure, the built `dist` and never a dev server — is the served lane's.
 */
const app = process.env['PACKED_APP'];
if (app === undefined) {
  throw new Error('PACKED_APP is not set; run `pnpm e2e:packed`');
}
const port = process.env['PACKED_PORT'] ?? '4183';

export default defineConfig({
  testDir: fileURLToPath(new URL('.', import.meta.url)),
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    colorScheme: 'light',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec tsx server.ts',
    cwd: app,
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { PORT: port },
  },
});
