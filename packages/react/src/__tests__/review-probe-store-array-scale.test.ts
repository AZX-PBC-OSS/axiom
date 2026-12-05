import { createEngine } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, FormState, WireValue } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { fieldFacts } from '../store/fields.js';
import { heldValuesOf } from '../store/view.js';

/**
 * The session's dirty baseline costs one row-key lookup per row, not one walk of the key list.
 *
 * `FormStore` captures this baseline when the session opens and again on every `reset()`, and it
 * is the only thing `dirty` compares a binding against. The case counts the numeric reads of the
 * array's `addressableRows` through a `Proxy`, so the measurement is an operation count rather
 * than a wall clock: a linear baseline reads each key once, and the numbers below are what say
 * this one does not.
 *
 * Measured on one machine at this commit: the baseline alone took 742 ms over an eight-thousand
 * row array, and 173 ms over a thousand rows once the JIT had warmed on a previous case.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_baseline_scale_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

function valuesOf(count: number): Readonly<Record<string, WireValue>> {
  return {
    f_rows: Array.from({ length: count }, (_, index) => ({
      f_row_key: `r${String(index)}`,
      f_row_value: `v${String(index)}`,
    })),
  };
}

/** The engine's form state with every numeric read of the array's row keys counted. */
function countingForm(form: FormState): { readonly form: FormState; readonly reads: () => number } {
  let reads = 0;
  const fields = form.fields.map((field) => {
    const keys = field.addressableRows;
    if (keys === undefined) return field;
    const counted = new Proxy(keys, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    return { ...field, addressableRows: counted };
  });
  return { form: { ...form, fields }, reads: () => reads };
}

/** How many row-key reads one baseline capture over `count` rows performs. */
function readsFor(count: number): number {
  const engine = createEngine(SCHEMA, { input: { values: valuesOf(count), access: ACCESS } });
  const counted = countingForm(engine.getFormState());
  heldValuesOf(engine.values(), counted.form, fieldFacts(SCHEMA.fields));
  return counted.reads();
}

describe('the dirty baseline over an array', () => {
  it.each([8, 16, 32])('reads %i rows without walking the key list once per row', (count) => {
    // The container and its two members each locate their rows by `indexOf` over the same key
    // list, so a capture reads 3 * (n + (n - 1) + … + 1) keys: quadratic in the row count.
    expect(readsFor(count)).toBeLessThanOrEqual(count * 3);
  });
});
