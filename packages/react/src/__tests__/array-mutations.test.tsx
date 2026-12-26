// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AxiomError, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, EngineOutcome, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  PreviewFormProvider,
  seededIdFactory,
  useFieldArray,
} from '@azx-pbc/axiom-react';
import type { FieldArray, FieldArrayMutations, FormHandle } from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';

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

/** A list whose container refuses every user write. */
const READ_ONLY_ROWS: readonly AccessEntry[] = WRITABLE.map((entry) =>
  entry.fieldId === 'f_rows' ? { fieldId: 'f_rows', access: 'read_only' } : entry,
);

function row(rowKey: string, value: string): WireValue {
  return { f_row_key: rowKey, f_row_value: value };
}

function rows(count: number): readonly WireValue[] {
  return Array.from({ length: count }, (_, index) => row(`r${String(index)}`, `v${String(index)}`));
}

function values(rowCount: number, gate: boolean): Readonly<Record<string, WireValue>> {
  return { f_gate: gate, f_rows: [...rows(rowCount)] };
}

interface ArrayLog {
  current: FieldArray | undefined;
  publishes: number;
  handle: FormHandle | undefined;
}

/** Mounts one array binding over `rowCount` rows and gates its enabled rule with `gate`. */
function mount(options: {
  readonly access: readonly AccessEntry[];
  readonly rowCount: number;
  readonly gate?: boolean;
  readonly preview?: boolean;
}): ArrayLog {
  const log: ArrayLog = { current: undefined, publishes: 0, handle: undefined };
  function ArrayReader(): ReactElement {
    const array = useFieldArray('f_rows');
    log.current = array;
    return (
      <span data-testid="order">{array.rows.map((entry) => String(entry.rowKey)).join(',')}</span>
    );
  }
  const session = {
    initialValues: values(options.rowCount, options.gate ?? true),
    access: options.access,
    handleRef: (handle: FormHandle | null): void => {
      if (handle !== null) log.handle = handle;
    },
    onPublish: (): void => {
      log.publishes += 1;
    },
  };
  render(
    options.preview === true ? (
      <PreviewFormProvider preview={previewSource(SCHEMA)} {...session}>
        <ArrayReader />
      </PreviewFormProvider>
    ) : (
      <FormProvider compiled={SCHEMA} {...session}>
        <ArrayReader />
      </FormProvider>
    ),
  );
  return log;
}

function arrayOf(log: ArrayLog): FieldArray {
  if (log.current === undefined) throw new Error('the array bound after its first render');
  return log.current;
}

function handleOf(log: ArrayLog): FormHandle {
  if (log.handle === undefined) throw new Error('the form handle never bound');
  return log.handle;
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

const PROVIDERS = [
  { name: 'FormProvider', preview: false },
  { name: 'PreviewFormProvider', preview: true },
] as const;

interface MethodCase {
  readonly name: string;
  readonly tryCall: (array: FieldArray) => EngineOutcome;
  readonly twin: (array: FieldArray) => void;
}

const ALL_METHODS: readonly MethodCase[] = [
  {
    name: 'tryAppend',
    tryCall: (array) => array.tryAppend(row('r2', 'v2')),
    twin: (array) => {
      array.append(row('r2', 'v2'));
    },
  },
  {
    name: 'tryInsert',
    tryCall: (array) => array.tryInsert(1, row('rx', 'vx')),
    twin: (array) => {
      array.insert(1, row('rx', 'vx'));
    },
  },
  {
    name: 'tryRemove',
    tryCall: (array) => array.tryRemove('r1'),
    twin: (array) => {
      array.remove('r1');
    },
  },
  {
    name: 'tryMove',
    tryCall: (array) => array.tryMove(0, 1),
    twin: (array) => {
      array.move(0, 1);
    },
  },
  {
    name: 'tryMoveRow',
    tryCall: (array) => array.tryMoveRow('r1', 0),
    twin: (array) => {
      array.moveRow('r1', 0);
    },
  },
  {
    name: 'tryReplace',
    tryCall: (array) => array.tryReplace([row('a', 'va'), row('b', 'vb')]),
    twin: (array) => {
      array.replace([row('a', 'va'), row('b', 'vb')]);
    },
  },
];

function thrownByTwin(twin: () => void): Error {
  try {
    twin();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error('the throwing twin accepted a refused structural write');
}

/** The try outcome and its throwing twin must state the same refusal facts. */
function expectRefusalParity(outcome: EngineOutcome, twin: () => void): void {
  if (outcome.outcome !== 'refused') {
    throw new Error(`the try door returned ${outcome.outcome} instead of a refusal`);
  }
  const error = thrownByTwin(twin);
  if (error instanceof WriteRefusedError) {
    expect(error.code).toBe(outcome.code);
    expect(error.fieldId).toBe(outcome.fieldId);
    expect(error.refusal.origin).toBe(outcome.origin ?? 'user');
    if (outcome.rowKey !== undefined) expect(error.refusal.rowKey).toBe(outcome.rowKey);
    return;
  }
  if (error instanceof AxiomError) {
    expect(error.message).toContain(outcome.code);
    if (outcome.fieldId !== undefined) expect(error.path).toBe(outcome.fieldId);
    return;
  }
  throw new Error(`the throwing twin raised ${error.name} instead of a refusal error`);
}

interface SuccessCase {
  readonly name: string;
  readonly run: (array: FieldArray) => EngineOutcome;
  readonly expectedOrder: string;
  readonly expectedValues: readonly WireValue[];
}

const SUCCESS_CASES: readonly SuccessCase[] = [
  {
    name: 'tryAppend',
    run: (array) => array.tryAppend(row('r2', 'v2')),
    expectedOrder: 'r0,r1,r2',
    expectedValues: [row('r0', 'v0'), row('r1', 'v1'), row('r2', 'v2')],
  },
  {
    name: 'tryInsert',
    run: (array) => array.tryInsert(1, row('rx', 'vx')),
    expectedOrder: 'r0,rx,r1',
    expectedValues: [row('r0', 'v0'), row('rx', 'vx'), row('r1', 'v1')],
  },
  {
    name: 'tryRemove',
    run: (array) => array.tryRemove('r1'),
    expectedOrder: 'r0',
    expectedValues: [row('r0', 'v0')],
  },
  {
    name: 'tryMove',
    run: (array) => array.tryMove(0, 1),
    expectedOrder: 'r1,r0',
    expectedValues: [row('r1', 'v1'), row('r0', 'v0')],
  },
  {
    name: 'tryMoveRow',
    run: (array) => array.tryMoveRow('r1', 0),
    expectedOrder: 'r1,r0',
    expectedValues: [row('r1', 'v1'), row('r0', 'v0')],
  },
  {
    name: 'tryReplace',
    run: (array) => array.tryReplace([row('a', 'va'), row('b', 'vb')]),
    expectedOrder: 'a,b',
    expectedValues: [row('a', 'va'), row('b', 'vb')],
  },
];

const ASSIGNED_SCHEMA: CompiledSchema = {
  schemaId: 'react_array_assigned_rows_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_scores',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'integer' },
      rowKey: { mode: 'assigned' },
    },
  ],
  rules: [],
};

const ASSIGNED_ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_scores', access: 'read_write' }];
const WRITE_ONLY_ASSIGNED: readonly AccessEntry[] = [{ fieldId: 'f_scores', access: 'write_only' }];

function mountAssigned(options?: {
  readonly access?: readonly AccessEntry[];
  readonly initialValues?: readonly WireValue[];
  readonly rowManifest?: Readonly<Record<string, readonly string[]>>;
}): ArrayLog {
  const log: ArrayLog = { current: undefined, publishes: 0, handle: undefined };
  function AssignedReader(): ReactElement {
    const array = useFieldArray('f_scores');
    log.current = array;
    return (
      <span data-testid="assigned-order">
        {array.rows.map((entry) => String(entry.rowKey)).join(',')}
      </span>
    );
  }
  render(
    <FormProvider
      compiled={ASSIGNED_SCHEMA}
      initialValues={{ f_scores: options?.initialValues ?? [] }}
      access={options?.access ?? ASSIGNED_ACCESS}
      idFactory={seededIdFactory('rows')}
      {...(options?.rowManifest === undefined ? {} : { rowManifest: options.rowManifest })}
      handleRef={(handle): void => {
        if (handle !== null) log.handle = handle;
      }}
      onPublish={(): void => {
        log.publishes += 1;
      }}
    >
      <AssignedReader />
    </FormProvider>,
  );
  return log;
}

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

describe('the non-throwing structural mutations', () => {
  it.each(SUCCESS_CASES)(
    '$name commits its change with one publish',
    ({ run, expectedOrder, expectedValues }) => {
      const log = mount({ access: WRITABLE, rowCount: 2 });
      const before = log.publishes;
      let outcome: EngineOutcome | undefined;
      act(() => {
        outcome = run(arrayOf(log));
      });
      expect(outcome?.outcome).toBe('committed');
      expect(order()).toBe(expectedOrder);
      expect(handleOf(log).getValues()['f_rows']).toEqual(expectedValues);
      expect(log.publishes - before).toBe(1);
    },
  );

  it('keeps every try callback stable across a reorder and render', () => {
    const log = mount({ access: WRITABLE, rowCount: 2 });
    const before = arrayOf(log);
    act(() => {
      expect(before.tryMove(0, 1).outcome).toBe('committed');
    });
    const after = arrayOf(log);
    expect(after).not.toBe(before);
    expect(after.tryAppend).toBe(before.tryAppend);
    expect(after.tryInsert).toBe(before.tryInsert);
    expect(after.tryRemove).toBe(before.tryRemove);
    expect(after.tryMove).toBe(before.tryMove);
    expect(after.tryMoveRow).toBe(before.tryMoveRow);
    expect(after.tryReplace).toBe(before.tryReplace);
  });

  it.each(ALL_METHODS)(
    '$name refuses a read_only container and matches its twin',
    ({ tryCall, twin }) => {
      const log = mount({ access: READ_ONLY_ROWS, rowCount: 2 });
      const beforePublishes = log.publishes;
      const outcome = tryCall(arrayOf(log));
      expect(outcome).toMatchObject({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        origin: 'user',
        fieldId: 'f_rows',
      });
      expectRefusalParity(outcome, () => {
        twin(arrayOf(log));
      });
      expect(order()).toBe('r0,r1');
      expect(log.publishes).toBe(beforePublishes);
    },
  );

  it.each(ALL_METHODS)(
    '$name refuses a disabled container and matches its twin',
    ({ tryCall, twin }) => {
      const log = mount({ access: WRITABLE, rowCount: 2, gate: false });
      const beforePublishes = log.publishes;
      const outcome = tryCall(arrayOf(log));
      expect(outcome).toMatchObject({
        outcome: 'refused',
        code: 'DISABLED',
        origin: 'user',
        fieldId: 'f_rows',
      });
      expectRefusalParity(outcome, () => {
        twin(arrayOf(log));
      });
      expect(order()).toBe('r0,r1');
      expect(log.publishes).toBe(beforePublishes);
    },
  );

  it.each([
    {
      name: 'tryRemove',
      tryCall: (array: FieldArray) => array.tryRemove('missing'),
      twin: (array: FieldArray) => {
        array.remove('missing');
      },
    },
    {
      name: 'tryMoveRow',
      tryCall: (array: FieldArray) => array.tryMoveRow('missing', 0),
      twin: (array: FieldArray) => {
        array.moveRow('missing', 0);
      },
    },
  ])('$name returns the engine ROW_KEY_NOT_FOUND refusal', ({ tryCall, twin }) => {
    const log = mount({ access: WRITABLE, rowCount: 2 });
    const outcome = tryCall(arrayOf(log));
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_NOT_FOUND',
      fieldId: 'f_rows',
      rowKey: 'missing',
    });
    expectRefusalParity(outcome, () => {
      twin(arrayOf(log));
    });
    expect(order()).toBe('r0,r1');
  });

  it.each([
    {
      name: 'tryAppend',
      tryCall: (array: FieldArray) => array.tryAppend(row('r0', 'duplicate')),
      twin: (array: FieldArray) => {
        array.append(row('r0', 'duplicate'));
      },
    },
    {
      name: 'tryInsert',
      tryCall: (array: FieldArray) => array.tryInsert(1, row('r0', 'duplicate')),
      twin: (array: FieldArray) => {
        array.insert(1, row('r0', 'duplicate'));
      },
    },
    {
      name: 'tryReplace',
      tryCall: (array: FieldArray) => array.tryReplace([row('r0', 'one'), row('r0', 'two')]),
      twin: (array: FieldArray) => {
        array.replace([row('r0', 'one'), row('r0', 'two')]);
      },
    },
  ])('$name returns duplicate natural key refusal data', ({ tryCall, twin }) => {
    const log = mount({ access: WRITABLE, rowCount: 2 });
    const outcome = tryCall(arrayOf(log));
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_DUPLICATE',
      fieldId: 'f_rows',
      rowKey: 'r0',
    });
    expectRefusalParity(outcome, () => {
      twin(arrayOf(log));
    });
    expect(order()).toBe('r0,r1');
  });

  it.each([
    {
      name: 'tryAppend',
      tryCall: (array: FieldArray) => array.tryAppend({ f_row_value: 'v2' }),
      twin: (array: FieldArray) => {
        array.append({ f_row_value: 'v2' });
      },
    },
    {
      name: 'tryInsert',
      tryCall: (array: FieldArray) => array.tryInsert(1, { f_row_value: 'vx' }),
      twin: (array: FieldArray) => {
        array.insert(1, { f_row_value: 'vx' });
      },
    },
  ])('$name returns the engine IDENTITY_UNSUPPORTED refusal', ({ tryCall, twin }) => {
    const log = mount({ access: WRITABLE, rowCount: 2 });
    const outcome = tryCall(arrayOf(log));
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    expectRefusalParity(outcome, () => {
      twin(arrayOf(log));
    });
    expect(order()).toBe('r0,r1');
  });

  it('returns the engine index refusal for a positional tryMove out of range', () => {
    const log = mount({ access: WRITABLE, rowCount: 2 });
    const beforePublishes = log.publishes;
    const fromOut = arrayOf(log).tryMove(5, 0);
    expect(fromOut).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      fieldId: 'f_rows',
    });
    expectRefusalParity(fromOut, () => {
      arrayOf(log).move(5, 0);
    });
    const toOut = arrayOf(log).tryMove(0, 5);
    expect(toOut).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      fieldId: 'f_rows',
    });
    expectRefusalParity(toOut, () => {
      arrayOf(log).move(0, 5);
    });
    const rowOut = arrayOf(log).tryMoveRow('r0', 5);
    expect(rowOut).toMatchObject({
      outcome: 'refused',
      code: 'ROW_INDEX_OUT_OF_RANGE',
      fieldId: 'f_rows',
    });
    expectRefusalParity(rowOut, () => {
      arrayOf(log).moveRow('r0', 5);
    });
    expect(order()).toBe('r0,r1');
    expect(log.publishes).toBe(beforePublishes);
  });

  it.each([
    {
      name: 'tryAppend',
      tryCall: (array: FieldArray) =>
        array.tryAppend({ f_row_key: 'r2', f_row_value: 1 as unknown as WireValue }),
      twin: (array: FieldArray) => {
        array.append({ f_row_key: 'r2', f_row_value: 1 as unknown as WireValue });
      },
    },
    {
      name: 'tryInsert',
      tryCall: (array: FieldArray) =>
        array.tryInsert(1, { f_row_key: 'rx', f_row_value: 1 as unknown as WireValue }),
      twin: (array: FieldArray) => {
        array.insert(1, { f_row_key: 'rx', f_row_value: 1 as unknown as WireValue });
      },
    },
    {
      name: 'tryReplace',
      tryCall: (array: FieldArray) =>
        array.tryReplace([{ f_row_key: 'r2', f_row_value: 1 as unknown as WireValue }]),
      twin: (array: FieldArray) => {
        array.replace([{ f_row_key: 'r2', f_row_value: 1 as unknown as WireValue }]);
      },
    },
  ])('$name returns INVALID_VALUE for an item outside the declaration', ({ tryCall, twin }) => {
    const log = mount({ access: WRITABLE, rowCount: 2 });
    const beforePublishes = log.publishes;
    const outcome = tryCall(arrayOf(log));
    expect(outcome).toEqual({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      origin: 'user',
      fieldId: 'f_rows',
    });
    expectRefusalParity(outcome, () => {
      twin(arrayOf(log));
    });
    expect(order()).toBe('r0,r1');
    expect(log.publishes).toBe(beforePublishes);
  });

  it.each(PROVIDERS)(
    'exposes every try* method through $name with the same results',
    ({ preview }) => {
      const log = mount({ access: WRITABLE, rowCount: 2, preview });
      const before = log.publishes;
      const array = arrayOf(log);
      act(() => {
        expect(array.tryAppend(row('r2', 'v2')).outcome).toBe('committed');
        expect(array.tryInsert(1, row('rx', 'vx')).outcome).toBe('committed');
        expect(array.tryMove(0, 2).outcome).toBe('committed');
        expect(array.tryMoveRow('r0', 1).outcome).toBe('committed');
        expect(array.tryRemove('r1').outcome).toBe('committed');
        expect(array.tryReplace([row('a', 'va'), row('b', 'vb')]).outcome).toBe('committed');
      });
      expect(order()).toBe('a,b');
      expect(handleOf(log).getValues()['f_rows']).toEqual([row('a', 'va'), row('b', 'vb')]);
      expect(log.publishes - before).toBe(6);
      const invalid = array.tryAppend({ f_row_key: 'r9', f_row_value: 1 as unknown as WireValue });
      expect(invalid).toEqual({
        outcome: 'refused',
        code: 'INVALID_VALUE',
        origin: 'user',
        fieldId: 'f_rows',
      });
    },
  );

  it('mints assigned row ids through idFactory on tryAppend and tryReplace', () => {
    const log = mountAssigned();
    const array = arrayOf(log);
    let appended: EngineOutcome | undefined;
    act(() => {
      appended = array.tryAppend(7);
    });
    expect(appended?.outcome).toBe('committed');
    expect(arrayOf(log).rows.map((entry) => entry.rowKey)).toEqual(['rows_1']);
    expect(log.publishes).toBe(1);

    let replaced: EngineOutcome | undefined;
    act(() => {
      replaced = array.tryReplace([8, 9]);
    });
    expect(replaced?.outcome).toBe('committed');
    expect(arrayOf(log).rows.map((entry) => entry.rowKey)).toEqual(['rows_2', 'rows_3']);
    expect(log.publishes).toBe(2);
  });

  it('does not append a replacement behind rows a write_only assigned array withholds', () => {
    const log = mountAssigned({ access: WRITE_ONLY_ASSIGNED, initialValues: [1] });
    const before = handleOf(log).getValues();
    expect(handleOf(log).getField('f_scores').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });

    const outcome = arrayOf(log).tryReplace([2, 3]);

    expect(handleOf(log).getValues()).toEqual(before);
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_scores',
    });
    expect(handleOf(log).getRowManifest()).toEqual({ f_scores: ['rows_1'] });
    expect(log.publishes).toBe(0);
  });

  it('replaces withheld assigned values when the row count stays aligned', () => {
    const log = mountAssigned({ access: WRITE_ONLY_ASSIGNED, initialValues: [1] });

    const outcome = arrayOf(log).tryReplace([2]);

    expect(outcome.outcome).toBe('committed');
    expect(handleOf(log).getValues()).toEqual({ f_scores: [2] });
    expect(handleOf(log).getRowManifest()).toEqual({ f_scores: ['rows_1'] });
    expect(log.publishes).toBe(1);
  });

  it('refuses a non-empty replacement when assigned row identity is unreconciled', () => {
    const log = mountAssigned({ initialValues: [1, 2], rowManifest: {} });
    const before = handleOf(log).getValues();
    expect(handleOf(log).getField('f_scores').rowAddressing).toBe('unsupported');

    const outcome = arrayOf(log).tryReplace([3, 4, 5]);

    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_scores',
    });
    expectRefusalParity(outcome, () => {
      arrayOf(log).replace([3, 4, 5]);
    });
    expect(handleOf(log).getValues()).toEqual(before);
    expect(handleOf(log).getRowManifest()).toEqual({});
    expect(log.publishes).toBe(0);
  });

  it('refuses a withheld non-empty replacement when assigned row identity is unreconciled', () => {
    const log = mountAssigned({
      access: WRITE_ONLY_ASSIGNED,
      initialValues: [1, 2],
      rowManifest: {},
    });
    const before = handleOf(log).getValues();
    expect(handleOf(log).getField('f_scores').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(handleOf(log).getField('f_scores').rowAddressing).toBe('unsupported');

    const outcome = arrayOf(log).tryReplace([3, 4, 5]);

    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_scores',
    });
    expectRefusalParity(outcome, () => {
      arrayOf(log).replace([3, 4, 5]);
    });
    expect(handleOf(log).getValues()).toEqual(before);
    expect(handleOf(log).getRowManifest()).toEqual({});
    expect(log.publishes).toBe(0);
  });

  it('does not replace only the visible slice of an assigned array with a hidden row', () => {
    const log = mountAssigned({
      access: [
        { fieldId: 'f_scores', access: 'read_write' },
        { fieldId: 'f_scores', rowKey: 'rows_2', access: 'hidden' },
      ],
      initialValues: [1, 2],
    });
    const before = handleOf(log).getValues();

    const outcome = arrayOf(log).tryReplace([3, 4, 5]);

    expect(handleOf(log).getValues()).toEqual(before);
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_scores',
    });
    expect(handleOf(log).getRowManifest()).toEqual({ f_scores: ['rows_1', 'rows_2'] });
  });

  it.each([
    { fieldId: 'f_missing', pattern: /is not a field of schema/u },
    { fieldId: 'f_gate', pattern: /holds no rows, so it has no array binding/u },
  ])('still throws for a hook bound to $fieldId', ({ fieldId, pattern }) => {
    function Misuse(): ReactElement {
      useFieldArray(fieldId);
      return <span />;
    }
    expect(() =>
      render(
        <FormProvider compiled={SCHEMA} initialValues={values(0, true)} access={WRITABLE}>
          <Misuse />
        </FormProvider>,
      ),
    ).toThrow(pattern);
  });
});
