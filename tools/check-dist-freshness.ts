import path from 'node:path';
import { checkDistFreshness, discoverBuildSurfaces, formatStaleBuilds } from './dist-freshness.js';

/**
 * `pnpm dist:check`: standalone freshness gate over `tools/dist-freshness.ts`.
 *
 * `pretest` rebuilds packages before `pnpm test`, and `test/packaging/dist-freshness.test.ts` runs
 * this check inside the Vitest suite (as a normal failing case, not a global setup abort). This
 * script is for a reviewer, a direct `vitest` run, or a CI step that wants the verdict before a
 * test process starts, and for pipelines that cache `dist` between jobs.
 */

const root = path.resolve(import.meta.dirname, '..');
const surfaces = discoverBuildSurfaces(root);
const problems = checkDistFreshness(root);

if (problems.length > 0) {
  console.error(formatStaleBuilds(problems));
  process.exitCode = 1;
} else {
  console.log(
    `dist-freshness: every built package matches its sources (${surfaces
      .map((surface) => surface.packageName)
      .join(', ')})`,
  );
}
