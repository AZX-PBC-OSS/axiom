import { describe, expect, it } from 'vitest';
import { closedShapeErrors, compile, inspectSchemaDocument } from '@azx-pbc/axiom-compiler';
import { expectCompiled, flatScaleDocument } from './fixtures.js';

/**
 * The closed-metaschema walks' share of a compile, at the floor a loaded run once tempted us to
 * lower.
 *
 * The floor is **0.5**, not the 0.35 a red run under the default suite's parallelism was
 * softened to. That run measured 0.46 because these are wall clocks in a saturated process; the
 * fix is this isolated lane, not a lower bar. The share is a ratio taken inside one pass — the
 * walk, then the compile, back to back — so a runner slower for the whole run divides out.
 *
 * Measured on 2026-11-24 in this lane: stage 1 30–33% plus the emission walk 45–59% = 75–91% of
 * one compile at 500/300, and 28–41% + 53–68% = 86–109% at 1,000/600. The exact
 * `metaschemaValidations === 2` count in `structure.test.ts` is the assertion that actually
 * bites; this ratio catches a walk that has grown into a different shape, including one that
 * disappeared.
 *
 * This file runs in the isolated performance project via `pnpm perf:all` (an explicit observation
 * lane, distinct from the manual `pnpm perf` cliff lane) and is excluded from the default suite
 * and from coverage.
 */

const COMPILE_SHARE_FLOOR = 0.5;
const SHAPE_CEILING = 1.4;

/** The nearest-rank percentile of a sample set, which needs no interpolation to be honest. */
function percentile(samples: readonly number[], fraction: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
}

/** The median share of `whole` that `part` accounts for, measured back to back. */
function medianShare(part: () => void, whole: () => void, samples: number): number {
  const shares: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    const partStarted = performance.now();
    part();
    const partMillis = performance.now() - partStarted;
    const wholeStarted = performance.now();
    whole();
    const wholeMillis = performance.now() - wholeStarted;
    if (wholeMillis > 0) shares.push(partMillis / wholeMillis);
  }
  return percentile(shares, 0.5);
}

describe('the closed-metaschema walks dominate a compile', { timeout: 300_000 }, () => {
  it.each([
    [500, 300],
    [1_000, 600],
  ])('keeps stage 1 plus the emission walk above 0.5 at %i fields / %i rules', (fields, rules) => {
    const label = `${String(fields)} fields / ${String(rules)} rules`;
    const source = JSON.stringify(flatScaleDocument(fields, rules));
    const artifact = expectCompiled(compile(source), label);
    const whole = (): void => {
      const result = compile(source);
      if (!result.ok) throw new Error(`${label} did not compile`);
    };
    const inspectShare = medianShare(() => void inspectSchemaDocument(source), whole, 7);
    const artifactShare = medianShare(() => void closedShapeErrors(artifact), whole, 7);
    process.stdout.write(
      `\ncompile-share ${label}: stage 1 ${(inspectShare * 100).toFixed(0)}% + ` +
        `emission walk ${(artifactShare * 100).toFixed(0)}% = ` +
        `${((inspectShare + artifactShare) * 100).toFixed(0)}%\n`,
    );
    expect(
      inspectShare + artifactShare,
      `${label} stage 1 ${(inspectShare * 100).toFixed(0)}% plus the emission walk ` +
        `${(artifactShare * 100).toFixed(0)}% of one compile`,
    ).toBeGreaterThan(COMPILE_SHARE_FLOOR);
    expect(inspectShare + artifactShare).toBeLessThan(SHAPE_CEILING);
  });
});
