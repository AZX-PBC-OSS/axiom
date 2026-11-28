import { describe, expect, it } from 'vitest';
import { seededIdFactory } from '@azx-pbc/axiom-react';

/**
 * Review probe: the scope `seededIdFactory` states, against the scope it delivers.
 *
 * The helper's own documentation makes two promises a host builds on:
 *
 * - the seed is the identity scope, so "two sessions over records that mean different things
 *   must not share one, or their rows collide when the records are merged" (`store/ids.ts`);
 * - a seed that cannot pass `IDENTIFIER_PATTERN` is normalised, and "a leading non-letter
 *   replaced by `p`" (`store/ids.ts`), which is `p` + the rest, not the rest alone.
 *
 * Both cases below are seeds a host reaches for first: a record id, and a UUID. Neither may
 * collapse onto another seed's scope.
 */

const first = (seed: string): string => seededIdFactory(seed)();

describe('seededIdFactory keeps the seed as the identity scope', () => {
  it('mints different ids for two numeric seeds', () => {
    expect(first('123')).not.toBe(first('456'));
  });

  it('mints different ids for two seeds that differ only in a leading digit', () => {
    expect(first('7draft')).not.toBe(first('9draft'));
  });

  it('mints different ids for two UUIDs that differ only in a leading digit', () => {
    expect(first('3f2a8c1e-0000-4000-8000-000000000000')).not.toBe(
      first('4f2a8c1e-0000-4000-8000-000000000000'),
    );
  });

  it('replaces a leading non-letter rather than dropping it', () => {
    // The documented normalisation: `123` cannot lead a row id, so `p` takes its place and the
    // rest of the seed survives. Dropping the prefix instead discard the only part of a numeric
    // seed that tells two records apart.
    expect(first('123')).toBe('p123_1');
  });
});
