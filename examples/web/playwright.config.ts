import { defineConfig, devices } from '@playwright/test';

/**
 * The served browser lane: one Chromium project over the built client and its Node API.
 *
 * Everything is fixed — locale, time zone, colour scheme, viewport — so a journey observes the
 * application rather than the runner's host, and a trace is kept when a test fails. The web
 * server is this repository's own: it serves `dist` (never a Vite dev server) and the fixture API
 * the journeys drive.
 *
 * The port is fixed at 4173 by default, and `PORT` may name another one so a second lane (or a
 * concurrent run) does not take the first lane's server away from it.
 */
const port = process.env['PORT'] ?? '4173';
const baseURL = `http://127.0.0.1:${port}`;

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
    baseURL,
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    colorScheme: 'light',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // A headless Chromium has no camera; these two switches give the capture journeys a
        // fake device and keep the permission prompt out of the way. A denial journey replaces
        // `getUserMedia` in its own context, so the fake UI cannot turn that into a grant.
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
  ],
  webServer: {
    command: 'tsx server.ts',
    url: `${baseURL}/api/health`,
    // A lane may point at a server it already started, so a long session can serve once and run
    // many specs. The default stays "start it here": a lone run must never test someone else's
    // bytes.
    reuseExistingServer: process.env['E2E_REUSE_SERVER'] === 'true',
    timeout: 60_000,
    env: { PORT: port },
  },
});
