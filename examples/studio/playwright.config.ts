import { defineConfig, devices } from '@playwright/test';

/**
 * The studio's browser lane: one Chromium project over the built client.
 *
 * Everything is fixed — locale, time zone, colour scheme, viewport — so a journey observes the
 * application rather than the runner's host, and a trace is kept when a test fails. The server is
 * the studio's own `server.ts` over `dist`, never a dev server: what the browser runs is what was
 * built.
 *
 * 1280×800 is the authoring viewport every journey runs at. The primary authoring journey is
 * repeated at 390×844 by its own spec, because an adopter's staff open the studio on a phone and
 * "usable at that width" is an acceptance criterion rather than a preference.
 *
 * `pnpm run e2e` builds before it starts this server; `pnpm exec playwright test` on its own
 * serves whatever `dist` currently holds. The command is this package's own process rather than
 * `vite preview` behind `pnpm`: Playwright stops the process it started, and a wrapper would leave
 * the server holding the port after the run.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:4174',
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    colorScheme: 'light',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // The device preset states its own viewport, so the authoring viewport is repeated here
      // rather than left to whatever the preset happens to carry.
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: 'tsx server.ts',
    url: 'http://127.0.0.1:4174/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
    env: { PORT: '4174' },
  },
});
