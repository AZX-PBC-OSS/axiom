import { describe, expect, it } from 'vitest';
import { IDENTIFIER_PATTERN } from '@azx-pbc/axiom-runtime';
import { seededIdFactory } from '../store/ids.js';

/**
 * A minted row id is a wire identifier.
 *
 * `[IDENT-2.1.2]` makes the manifest the authority for row order, and the manifest's entries
 * are identifiers. A deterministic factory that emitted `device-a-1` produced ids the wire
 * refuses, so a form could render and then fail at submission; the factory now normalises its
 * seed before minting.
 */
describe('the deterministic id factory', () => {
  const seeds = [
    'device-a',
    'device a',
    'Device_A',
    'draft-7',
    '9-lives',
    'tenant/visit/42',
    'ημερολόγιο',
    '',
  ];

  it('mints a wire identifier for every hostile seed', () => {
    for (const seed of seeds) {
      const mint = seededIdFactory(seed);
      for (let index = 0; index < 3; index += 1) {
        const id = mint();
        expect(IDENTIFIER_PATTERN.test(id), `${JSON.stringify(seed)} produced ${id}`).toBe(true);
      }
    }
  });

  it('stays deterministic for one seed and distinct across seeds that normalise differently', () => {
    const first = seededIdFactory('session-a');
    const second = seededIdFactory('session-a');
    expect([first(), first(), first()]).toEqual([second(), second(), second()]);

    const other = seededIdFactory('session-b');
    expect(other()).not.toBe(seededIdFactory('session-a')());
  });

  it('keeps the ordinal stable under the normalised stem', () => {
    const mint = seededIdFactory('draft-7');
    expect([mint(), mint()]).toEqual(['draft_7_1', 'draft_7_2']);
  });
});
