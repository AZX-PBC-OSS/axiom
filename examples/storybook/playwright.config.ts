import { defineConfig, devices } from '@playwright/test';

/**
 * The Storybook review gates: one Chromium, over the built storybook's story iframes.
 *
 * Both specs read `storybook-static/index.json` rather than a hand-written story list, so a
 * story added to the surface is swept by the a11y gate and captured by the screenshot gate
 * without an edit here. The server is the package's own tiny static reader; CI runs
 * `storybook build` before this lane.
 */
const port = process.env['PORT'] ?? '6007';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 300_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    colorScheme: 'light',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'tsx e2e/serve.ts',
    url: `${baseURL}/index.json`,
    // A long session may serve the build once and run both specs; a lone run must not test
    // someone else's bytes.
    reuseExistingServer: process.env['E2E_REUSE_SERVER'] === 'true',
    timeout: 60_000,
    env: { PORT: port },
  },
});
