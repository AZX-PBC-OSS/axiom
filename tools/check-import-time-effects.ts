import path from 'node:path';
import {
  checkImportTimeEffects,
  describeBinExemption,
  formatImportTimeEffects,
} from './import-time-effects.js';

/**
 * `pnpm side-effects:check`: the `sideEffects` claim each published manifest makes, proven against
 * the modules the build emitted.
 *
 * A separate script rather than part of `pnpm architecture:check` on purpose: the layer gate reads
 * manifests and emitted stylesheets and runs on the `pnpm lint` path, while this one parses every
 * emitted module and belongs to the packaging lane that already has a build. CI runs it beside the
 * layer gate in static-checks and again before publishing.
 */

const root = path.resolve(import.meta.dirname, '..');
const report = checkImportTimeEffects(root);

if (report.findings.length > 0) {
  console.error(formatImportTimeEffects(report));
  process.exitCode = 1;
} else {
  console.log(
    `side-effects: ${report.modules} emitted modules in ${report.packages.length} packages reach no host binding at import (${describeBinExemption(report.programs)})`,
  );
}
