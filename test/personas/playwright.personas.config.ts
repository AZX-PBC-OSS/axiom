import { defineConfig, devices } from '@playwright/test';

/**
 * The persona acceptance lane: two served applications and the people who use them.
 *
 * This is deliberately separate from the per-example `examples/*\/e2e` lanes. Those prove the
 * runtime against one fixture at a time; this lane proves the product an adopter's respondent,
 * field technician and administrator actually meet. It starts both servers over their built
 * `dist`, so a journey drives the bytes a contributor built rather than a dev server's memory.
 *
 * Ports are environment-overridable so a concurrent lane does not steal a server. Both health
 * checks are the applications' own: a server that answers is a server Playwright can wait on,
 * never a sleep.
 *
 * Run with `pnpm personas`, which builds both examples first. A bare
 * `playwright test -c test/personas/playwright.personas.config.ts` serves whatever `dist` holds.
 */
const webPort = process.env['PERSONAS_WEB_PORT'] ?? '4173';
const studioPort = process.env['PERSONAS_STUDIO_PORT'] ?? '4174';

export default defineConfig({
  testDir: './suites',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: '../../playwright-report/personas', open: 'never' }],
  ],
  outputDir: '../../test-results/personas',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    locale: 'en-AU',
    timezoneId: 'Australia/Sydney',
    colorScheme: 'light',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'personas',
      // Each suite states its own viewport: the two respondent journeys are phone-first, the
      // administrator's is the authoring desk. This is only the fallback.
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      command: `node_modules/.bin/tsx test/personas/support/serve.ts examples/web ${webPort}`,
      cwd: '../..',
      url: `http://127.0.0.1:${webPort}/api/health`,
      reuseExistingServer: process.env['PERSONAS_REUSE'] === 'true',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 60_000,
      env: { PORT: webPort },
    },
    {
      command: `node_modules/.bin/tsx test/personas/support/serve.ts examples/studio ${studioPort}`,
      cwd: '../..',
      url: `http://127.0.0.1:${studioPort}/api/health`,
      reuseExistingServer: process.env['PERSONAS_REUSE'] === 'true',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 60_000,
      env: { PORT: studioPort },
    },
  ],
});
