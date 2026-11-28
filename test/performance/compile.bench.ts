/**
 * The compile-side scale benchmark, run by `pnpm bench` (`vitest bench`).
 *
 * Compilation sits on two paths a person waits on — an authoring store checking a draft as it is
 * edited, and a publish step turning an approved draft into the artifact a host ships — so its
 * cost is felt by an admin and by CI, not only by the device. The module-level compile below is an
 * assertion that both documents still compile; the benches then measure them.
 *
 * The two sizes are the ones an adopter's acceptance criteria and this repository's growth table
 * name. The growth curve's lower points are the same document family, and `structure.test.ts`
 * pins their node counts and artifact bytes, which are machine-independent; this file measures the
 * two shapes a person actually waits for.
 */
import { test } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { reportBench } from './bench-report.js';
import { expectCompiled, flatScaleDocument } from './fixtures.js';

// Bind the imported function once: Vite's module runner wraps every imported binding in a getter,
// and a tight loop of thousands of calls would otherwise measure the getter as well.
const compileSource = compile;

const fiveHundred = JSON.stringify(flatScaleDocument(500, 300));
const oneThousand = JSON.stringify(flatScaleDocument(1_000, 600));
expectCompiled(compileSource(fiveHundred), '500 fields / 300 rules');
expectCompiled(compileSource(oneThousand), '1,000 fields / 600 rules');

test('compile 500 fields / 300 rules', { timeout: 300_000 }, async ({ bench }) => {
  // A fixed sample count rather than a time window: a compile is slow enough that a window whose
  // budget is a few seconds still admits only a handful of samples, and the count is what makes
  // the p75 a percentile instead of one observation. The timeout is a hang guard under a loaded
  // runner, not a performance claim.
  const result = await bench('500 fields / 300 rules', () => {
    compileSource(fiveHundred);
  }).run({ iterations: 20 });
  reportBench('compile 500/300', result);
});

test('compile 1,000 fields / 600 rules', { timeout: 300_000 }, async ({ bench }) => {
  const result = await bench('1,000 fields / 600 rules', () => {
    compileSource(oneThousand);
  }).run({ iterations: 10 });
  reportBench('compile 1,000/600', result);
});
