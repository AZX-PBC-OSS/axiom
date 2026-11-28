import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTROLS } from '@azx-pbc/axiom-runtime';

/**
 * The control count is stated once.
 *
 * `CONTROLS` in `packages/runtime/src/model/types.ts` is the owner of the control set: the
 * renderer plans one control per member, the metaschema enumerates them, and `layers.md` states
 * how many a level-4 renderer paints. That sentence is hand-written, so it can drift, and a
 * reader deciding whether the renderer covers their form is the person it misleads. This gate
 * reads the tuple through the package's public door and refuses a page that states another
 * number, in the same shape as `primitive-count.test.ts` and for the same reason.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const LAYERS = join(ROOT, 'docs', 'architecture', 'layers.md');

/**
 * A control-count claim: the parenthetical `(31 in this checkout, …)` the level-4 row carries.
 *
 * The pattern is narrow on purpose. `31 controls` also appears in measurement sentences ("at
 * 500 controls"), where the number is a shape under test rather than the size of the tuple, and a
 * scanner that cannot tell those apart would fail on a true sentence.
 */
const CLAIM = /\((\d+) in this checkout[^)]*\)/u;

/** The count a page states, or `undefined` when it states none. */
function statedCount(text: string): number | undefined {
  const match = CLAIM.exec(text);
  const digits = match?.[1];
  return digits === undefined ? undefined : Number(digits);
}

describe('the control count', () => {
  it('states the length of the tuple on the level-4 row', () => {
    const text = readFileSync(LAYERS, 'utf8');
    const row = text
      .split('\n')
      .find((line) => line.includes('`CONTROLS`') && line.includes('in this checkout'));

    // A row that moved is a failure with its own name rather than a silent pass: the gate reads
    // one sentence, and a sentence it cannot find checks nothing.
    expect(row, `${LAYERS} has no level-4 row that states a control count`).toBeDefined();
    expect(statedCount(row ?? '')).toBe(CONTROLS.length);
  });

  it('refuses a stated count that disagrees with the tuple', () => {
    const planted = 'A renderer for every control in `CONTROLS` (12 in this checkout).';

    expect(statedCount(planted)).toBe(12);
    expect(statedCount(planted)).not.toBe(CONTROLS.length);
  });

  it('reads no count from a measurement that names a shape under test', () => {
    // The perf pages state keystroke cost at 500 and 1,000 controls. Those numbers are not this
    // fact, and the scanner must not treat them as a claim about the released set.
    expect(statedCount('keystroke medians 0.64/1.25 ms at 500/1,000 controls')).toBeUndefined();
  });
});
