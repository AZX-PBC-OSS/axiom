import { describe, expect, it } from 'vitest';
import { describeFormState } from '../index.js';
import type { CompiledSchema } from '../index.js';

/**
 * A nested array has no field-level entry count.
 *
 * An array declared inside another array's row lives once per parent row. Reading its field-level
 * value found the absent path, counted a decided zero, and a nested `minItems` then became a
 * false blocker on every record. The field-level `media` and `decimalScale` already take the
 * same guard; the count and the `rowsFrom` state now take it too. The compiler refuses both
 * declarations on a nested array, so this artifact is hand-built, as the regression needs.
 */

const NESTED: CompiledSchema = {
  schemaId: 'nested_array_cardinality',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_groups',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_items',
          primitive: 'array',
          items: { primitive: 'string' },
          minItems: 1,
          maxItems: 2,
          rowsFrom: { kind: 'literal', domain: 'integer', value: 1 },
          rowsFromSource: '1',
        },
      ],
    },
  ],
};

describe('a nested array declaration', () => {
  it('states no field-level cardinality or row count, so no count blocks the record', () => {
    const form = describeFormState(NESTED, { values: { f_groups: [{ f_key: 'r1' }] } });
    const items = form.fields.find((field) => field.fieldId === 'f_items');

    expect(items?.cardinality).toBeUndefined();
    expect(items?.rowCount).toBeUndefined();
    expect(form.blockers.filter((blocker) => blocker.kind === 'cardinality')).toEqual([]);
    expect(form.blockers.filter((blocker) => blocker.kind === 'rowCount')).toEqual([]);
    expect(form.verdict).toBe('SUBMIT');
  });
});
