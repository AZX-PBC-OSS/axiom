import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Standalone Vitest configuration for running `test/gaps/**` on its own.
 *
 * The root `pnpm test` suite already collects `test/gaps/**`. This config exists for ad-hoc
 * inventory runs (`pnpm exec vitest run test/gaps --config test/gaps/vitest.config.mts`) when a
 * package build is in flight: the inventory test reads `spec/` and the committed corpus directly
 * and imports no workspace package, so it does not require a built `dist`. It is never a
 * substitute for `pnpm test`.
 */
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    environment: 'node',
    restoreMocks: true,
    include: ['test/gaps/**/*.test.ts'],
  },
});
