import { describe, expect, it } from 'vitest';
import { referenceIndex, resolveTokensInSource } from '@azx-pbc/axiom-form-builder';
import { FIELDS } from '../rules/fixtures.js';

/**
 * `resolveTokensInSource` turns the short tokens a picker inserts into the declared ids an
 * expression stores. It reads a source, not a text field, so a token that already sits inside a
 * string literal is part of a value the author wrote and must survive unchanged.
 */
describe('resolving reference tokens in a source', () => {
  const index = referenceIndex(FIELDS);

  it('leaves a token inside a string literal alone', () => {
    expect(resolveTokensInSource('f_name == "$F1"', index)).toBe('f_name == "$F1"');
  });

  it('still resolves a bare token at an identifier boundary', () => {
    expect(resolveTokensInSource('$F1 == "x"', index)).toBe('f_name == "x"');
  });
});
