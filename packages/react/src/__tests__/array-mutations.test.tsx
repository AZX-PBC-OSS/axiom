// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useFieldArray } from '@azx-pbc/axiom-react';
import type { FieldArray, FieldArrayMutations } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * One array whose enabled rule a boolean sibling decides, and whose natural key names each row.
 *
 * The rule is the whole point: a container disabled by it must advertise no structural write,
 * and the engine must refuse one with the same answer the advertisement states.
 */
const SCHEMA: CompiledSchema = {
  schemaId: 'react_array_mutations_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_gate', primitive: 'boolean', control: 'checkbox' },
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
  rules: [
    {
      ruleId: 'r_rows_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_rows',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_gate' },
    },
  ],
};

const WRITABLE: readonly AccessEntry[] = [
  { fieldId: 'f_gate', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

/** An append-only list: the runtime's `permitsUserWrite` admits a structural write here. */
const WRITE_ONLY: readonly AccessEntry[] = WRITABLE.map((entry) =>
  entry.fieldId === 'f_rows' ? { fieldId: 'f_rows', access: 'write_only' } : entry,
);

function rows(count: number): readonly WireValue[] {
  return Array.from({ length: count }, (_, index) => ({
    f_row_key: `r${String(index)}`,
    f_row_value: `v${String(index)}`,
  }));
}

function values(rowCount: number, gate: boolean): Readonly<Record<string, WireValue>> {
  return { f_gate: gate, f_rows: [...rows(rowCount)] };
}

interface ArrayLog {
  current: FieldArray | undefined;
}

/** Mounts one array binding over `rowCount` rows and gates its enabled rule with `gate`. */
function mount(options: {
  readonly access: readonly AccessEntry[];
  readonly rowCount: number;
  readonly gate?: boolean;
}): ArrayLog {
  const log: ArrayLog = { current: undefined };
  function ArrayReader(): ReactElement {
    const array = useFieldArray('f_rows');
    log.current = array;
    return <span data-testid="order">{array.rows.map((row) => String(row.rowKey)).join(',')}</span>;
  }
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={values(options.rowCount, options.gate ?? true)}
      access={options.access}
    >
      <ArrayReader />
    </FormProvider>,
  );
  return log;
}

function arrayOf(log: ArrayLog): FieldArray {
  if (log.current === undefined) throw new Error('the array bound after its first render');
  return log.current;
}

function order(): string {
  return document.querySelector('[data-testid="order"]')?.textContent ?? '';
}

/** Runs `action` and returns the refusal it threw, so a test can name the structured code. */
function refusalOf(action: () => void): WriteRefusedError {
  try {
    action();
  } catch (error) {
    if (error instanceof WriteRefusedError) return error;
    throw error;
  }
  throw new Error('the engine accepted a structural write the binding did not advertise');
}

interface MutationCase {
  readonly rowCount: number;
  readonly expected: FieldArrayMutations;
}

/**
 * The exact advertisement at each boundary. Zero rows has nothing to remove or move; one row
 * has something to remove but no move; two rows have both.
 */
const MUTATION_CASES: readonly MutationCase[] = [
  {
    rowCount: 0,
    expected: { append: true, insert: true, remove: false, move: false, replace: true },
  },
  {
    rowCount: 1,
    expected: { append: true, insert: true, remove: true, move: false, replace: true },
  },
  {
    rowCount: 2,
    expected: { append: true, insert: true, remove: true, move: true, replace: true },
  },
];

describe('the structural mutations an array advertises', () => {
  it.each(MUTATION_CASES)(
    'offers exactly the operations $rowCount rows permit',
    ({ rowCount, expected }) => {
      const log = mount({ access: WRITABLE, rowCount });
      expect(arrayOf(log).mutations).toEqual(expected);
    },
  );

  it('offers a write_only container no write that has to name a row', () => {
    const log = mount({ access: WRITE_ONLY, rowCount: 2 });
    // A stored `write_only` container is not delivered (`[ACCESS-1.3.4]`), so its rows are not
    // addressable (`[IDENT-3.1.4]`'s sibling rule for a withheld container): no key is
    // advertised, and a removal or a move has no row to name.
    expect(arrayOf(log).mutations).toEqual({
      append: true,
      insert: true,
      remove: false,
      move: false,
      replace: true,
    });
    expect(order()).toBe('');

    // The advertisement is not a promise the engine contradicts: the one structural write that
    // needs no row key lands, and the row it adds is not named back.
    act(() => {
      arrayOf(log).append({ f_row_key: 'r2', f_row_value: 'v2' });
    });
    expect(order()).toBe('');
  });

  it('keeps DISABLED ahead of row addressing for a disabled write_only container', () => {
    const log = mount({ access: WRITE_ONLY, rowCount: 2, gate: false });

    const refusal = refusalOf(() => {
      arrayOf(log).move(0, 1);
    });

    expect(refusal.code).toBe('DISABLED');
    expect(order()).toBe('');
  });

  it('offers a disabled container nothing, and the engine refuses with DISABLED', () => {
    const log = mount({ access: WRITABLE, rowCount: 2, gate: false });
    expect(arrayOf(log).mutations).toEqual({
      append: false,
      insert: false,
      remove: false,
      move: false,
      replace: false,
    });

    const refusal = refusalOf(() => {
      act(() => {
        arrayOf(log).remove('r1');
      });
    });
    expect(refusal.code).toBe('DISABLED');
    expect(order()).toBe('r0,r1');
  });
});
