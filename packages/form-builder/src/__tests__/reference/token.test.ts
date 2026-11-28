import { describe, expect, it } from 'vitest';
import {
  insertReferenceAtCaret,
  referenceIndex,
  referenceTokenOf,
  resolveReferenceField,
  resolveReferenceToken,
  resolveTokensInSource,
} from '../../reference/token.js';
import { FIELDS } from '../rules/fixtures.js';

describe('reference tokens', () => {
  it('numbers tokens by position, not by id', () => {
    expect(referenceTokenOf(FIELDS[0] ?? { fieldId: 'f', label: 'F' }, 0)).toBe('$F1');
    expect(referenceTokenOf(FIELDS[10] ?? { fieldId: 'f', label: 'F' }, 10)).toBe('$F11');
  });

  it('maps a token back to the declared id and the label', () => {
    const index = referenceIndex(FIELDS);
    const reference = resolveReferenceToken(index, '$F11');
    expect(reference?.fieldId).toBe('f_min_area');
    expect(reference?.label).toBe('Minimum area');
    expect(resolveReferenceField(index, 'f_total_area_sqm')?.token).toBe('$F12');
    expect(resolveReferenceToken(index, '$F999')).toBeUndefined();
  });

  it('inserts the declared id at the caret, not the token', () => {
    const inserted = insertReferenceAtCaret('f_count > ', 10, 10, 'f_total_area_sqm');
    expect(inserted).toEqual({ value: 'f_count > f_total_area_sqm', caret: 26 });
    expect(inserted.value.includes('$F')).toBe(false);
  });

  it('replaces a selection', () => {
    const inserted = insertReferenceAtCaret('a > b', 4, 5, 'f_amount');
    expect(inserted).toEqual({ value: 'a > f_amount', caret: 12 });
  });

  it('resolves tokens in a token-aware draft longest-first', () => {
    const index = referenceIndex(FIELDS);
    expect(resolveTokensInSource('$F11 > $F1', index)).toBe('f_min_area > f_name');
    expect(resolveTokensInSource('$F12 + $F11', index)).toBe('f_total_area_sqm + f_min_area');
  });
});
