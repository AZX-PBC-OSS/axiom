import { describe, expect, it } from 'vitest';
import {
  createAccessWindow,
  createEngine,
  describeFormState,
  evaluate,
  fieldKey,
  projectSubmission,
  tryProjectSubmission,
} from '@azx-pbc/axiom-runtime';
import { isRecord } from '../model/values.js';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  Engine,
  EvaluationInput,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Row addressing is one fact, `spec/semantics/identity-v1.md`.
 *
 * The session identity that moves rows and the derived form state that reports them must answer
 * the same keys for an array, in every identity mode and wherever the array is declared. An array
 * declared inside another array addresses no row of its own: the compiler refuses an item rule
 * over it, and it must never answer with the row keys of the array that encloses it.
 */

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

type Mode = 'natural' | 'value' | 'assigned';
type Location = 'top-level' | 'record';

/** One array declaration in the mode and location the matrix names. */
interface Fixture {
  readonly mode: Mode;
  readonly location: Location;
  readonly fieldId: string;
  readonly fields: readonly CompiledField[];
  readonly values: Readonly<Record<string, WireValue>>;
  /** The element an append or insert adds, unique under the mode's identity. */
  readonly appended: WireValue;
  /** The key open derives for the appended element. */
  readonly appendedKey: string | number;
  /** The key hydrate restores for an assigned array; unused by the other modes. */
  readonly manifest?: Readonly<Record<string, readonly string[]>>;
}

/** The array declaration: a natural record array, a value list, or a host-assigned rank. */
function arrayFieldOf(mode: Mode): CompiledField {
  switch (mode) {
    case 'natural':
      return {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_val', primitive: 'integer', control: 'integer' },
        ],
      };
    case 'value':
      return {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
      };
    case 'assigned':
      return {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'string' },
        rowKey: { mode: 'assigned' },
      };
  }
}

/** The record a fixture holds at open, and the element it appends. */
function fixtureOf(mode: Mode, location: Location): Fixture {
  const array = arrayFieldOf(mode);
  const fields: readonly CompiledField[] =
    location === 'record' ? [{ fieldId: 'f_rec', primitive: 'record', fields: [array] }] : [array];
  const rows: readonly WireValue[] =
    mode === 'natural'
      ? [
          { f_key: 'k1', f_val: 1 },
          { f_key: 'k2', f_val: 2 },
        ]
      : ['a', 'b'];
  const appended: WireValue = mode === 'natural' ? { f_key: 'k3', f_val: 3 } : 'c';
  const values: Readonly<Record<string, WireValue>> =
    location === 'record' ? { f_rec: { f_rows: rows } } : { f_rows: rows };
  return {
    mode,
    location,
    fieldId: 'f_rows',
    fields,
    values,
    appended,
    appendedKey: mode === 'natural' ? 'k3' : mode === 'value' ? 'c' : 'id3',
    ...(mode === 'assigned' ? { manifest: { f_rows: ['id1', 'id2'] } } : {}),
  };
}

function schemaOf(fixture: Fixture): CompiledSchema {
  return {
    schemaId: `test_row_addressing_${fixture.mode}_${fixture.location}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: fixture.fields,
    rules: [],
  };
}

/** A deterministic factory, so an assigned manifest mints the ids this test can model. */
function factory(): () => string {
  let next = 0;
  return () => `id${String((next += 1))}`;
}

function openEngine(fixture: Fixture): Engine {
  return createEngine(schemaOf(fixture), {
    input: { values: fixture.values, overlay: OPEN },
    ports: { idFactory: factory() },
  });
}

function keysOf(engine: Engine, fieldId: string): readonly (string | number)[] {
  return engine.getField(fieldId).addressableRows ?? [];
}

/** The array's committed rows at its declared path, so a record container is compared too. */
function rowsAt(fixture: Fixture, record: Readonly<Record<string, unknown>>): readonly WireValue[] {
  const held =
    fixture.location === 'top-level'
      ? record['f_rows']
      : isRecord(record['f_rec'])
        ? record['f_rec']['f_rows']
        : undefined;
  return Array.isArray(held) ? held : [];
}

const MODES = ['natural', 'value', 'assigned'] as const;
const LOCATIONS = ['top-level', 'record'] as const;

describe('one row addressing authority across every identity mode and location', () => {
  it.each(MODES.flatMap((mode) => LOCATIONS.map((location) => ({ mode, location }))))(
    'addresses, moves and exports $mode rows in a $location array',
    ({ mode, location }) => {
      const fixture = fixtureOf(mode, location);
      const engine = openEngine(fixture);
      const opened =
        mode === 'assigned' ? ['id1', 'id2'] : mode === 'natural' ? ['k1', 'k2'] : ['a', 'b'];

      // Open, and the stateless derivation of the same record, name the same rows. An assigned
      // array's manifest is the session's, so the stateless call is handed the ids it minted.
      expect(keysOf(engine, fixture.fieldId)).toEqual(opened);
      const knownIdentity = mode === 'assigned' ? { identity: new Map([['f_rows', opened]]) } : {};
      const stateless = describeFormState(
        schemaOf(fixture),
        { values: fixture.values, overlay: OPEN },
        {},
        knownIdentity,
      );
      const described = stateless.fields.find((field) => field.fieldId === fixture.fieldId);
      expect(described?.rowAddressing).toBe(mode);
      expect(described?.addressableRows).toEqual(opened);

      // Append: the new row is addressable, exported in committed order, and the stateless
      // derivation of the committed record agrees with the session about it.
      expect(engine.append(fixture.fieldId, fixture.appended, 'user').outcome).toBe('committed');
      expect(keysOf(engine, fixture.fieldId)).toEqual([...opened, fixture.appendedKey]);
      expect(rowsAt(fixture, engine.exportSubmission())).toEqual([
        ...rowsAt(fixture, fixture.values),
        fixture.appended,
      ]);
      const afterAppend = describeFormState(
        schemaOf(fixture),
        { values: engine.values(), overlay: OPEN },
        {},
        mode === 'assigned'
          ? { identity: new Map([['f_rows', keysOf(engine, fixture.fieldId)]]) }
          : {},
      );
      expect(
        afterAppend.fields.find((field) => field.fieldId === fixture.fieldId)?.addressableRows,
      ).toEqual(keysOf(engine, fixture.fieldId));

      // Insert at the head, remove the row that is now second, and move the tail to the head.
      const inserted: WireValue = mode === 'natural' ? { f_key: 'k0', f_val: 0 } : 'z';
      const insertedKey = mode === 'natural' ? 'k0' : mode === 'value' ? 'z' : 'id4';
      expect(engine.insert(fixture.fieldId, 0, inserted, 'user').outcome).toBe('committed');
      expect(keysOf(engine, fixture.fieldId)[0]).toBe(insertedKey);
      const doomed = keysOf(engine, fixture.fieldId)[1];
      expect(engine.remove(fixture.fieldId, doomed ?? '', 'user').outcome).toBe('committed');
      expect(keysOf(engine, fixture.fieldId)).not.toContain(doomed);
      const last = keysOf(engine, fixture.fieldId).at(-1);
      expect(engine.moveRow(fixture.fieldId, last ?? '', 0, 'user').outcome).toBe('committed');
      expect(keysOf(engine, fixture.fieldId)[0]).toBe(last);
      // The export states the rows in the order the identity addresses them: a natural key is a
      // member of its row and a value key is the row itself; an assigned key is the manifest's,
      // so only the row count can be compared there.
      const exported = rowsAt(fixture, engine.exportSubmission());
      const exportedKeys = exported.map((row) =>
        mode === 'natural' ? (isRecord(row) ? row['f_key'] : undefined) : row,
      );
      expect(mode === 'assigned' ? exported.length : exportedKeys).toEqual(
        mode === 'assigned'
          ? keysOf(engine, fixture.fieldId).length
          : keysOf(engine, fixture.fieldId),
      );
    },
  );

  it('refuses a duplicate assigned identity in the stateless derivation', () => {
    const fixture = fixtureOf('assigned', 'top-level');
    const state = describeFormState(
      schemaOf(fixture),
      { values: fixture.values, overlay: OPEN },
      {},
      { identity: new Map([['f_rows', ['same', 'same']]]) },
    );
    const described = state.fields.find((field) => field.fieldId === 'f_rows');

    // IDENT-2.1.6 makes identities unique within their array. The stateless authority must not
    // publish two rows under one binding that the session itself refuses at hydrate.
    expect(described?.rowAddressing).toBe('unsupported');
    expect(described?.addressableRows).toEqual([]);
    expect(described?.rows).toEqual([]);
    expect(openEngine(fixture).hydrate(fixture.values, { f_rows: ['same', 'same'] })).toMatchObject(
      {
        outcome: 'refused',
        code: 'ROW_KEY_DUPLICATE',
        fieldId: 'f_rows',
        rowKey: 'same',
      },
    );
  });

  it.each(['', Number.NaN])(
    'refuses invalid assigned row key %s in the stateless derivation',
    (id) => {
      const fixture = fixtureOf('assigned', 'top-level');
      const state = describeFormState(
        schemaOf(fixture),
        { values: fixture.values, overlay: OPEN },
        {},
        { identity: new Map([['f_rows', [id, 'valid']]]) },
      );
      const described = state.fields.find((field) => field.fieldId === 'f_rows');

      // A key the wire contract cannot spell is not an identity. Hydrate applies the same
      // boundary to the empty host id rather than publishing a binding no reference can name.
      expect(described?.rowAddressing).toBe('unsupported');
      expect(described?.addressableRows).toEqual([]);
      expect(described?.rows).toEqual([]);
    },
  );

  it.each(MODES.flatMap((mode) => LOCATIONS.map((location) => ({ mode, location }))))(
    'restores the same $mode keys when a $location array is hydrated',
    ({ mode, location }) => {
      const fixture = fixtureOf(mode, location);
      const engine = openEngine(fixture);
      const before = keysOf(engine, fixture.fieldId);
      expect(engine.hydrate(fixture.values, fixture.manifest).outcome).toBe('committed');
      expect(keysOf(engine, fixture.fieldId)).toEqual(before);
    },
  );
});

describe('an array inside another array addresses no row of its own', () => {
  /**
   * A nested array's own row addressing used to be derived by reading the enclosing array's value,
   * so the inner declaration answered with the outer row keys: the natural-key fixture below names
   * the same key member the outer row carries, which is the shape that spelled them.
   */
  const CONTAINER_KEYS = ['o1', 'o2'];
  /** A top-level natural array, for the answer a value the declaration refuses gets. */
  const COMPILED_OF_NATURAL: CompiledSchema = {
    schemaId: 'test_natural_row_addressing',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [arrayFieldOf('natural')],
    rules: [],
  };

  /** The two outer rows' cells for the inner list, per mode. */
  function innerRowsOf(mode: Mode): readonly [WireValue, WireValue] {
    switch (mode) {
      case 'natural':
        return [
          [
            { f_key: 'i1', f_amount: 1 },
            { f_key: 'i2', f_amount: 2 },
          ],
          [{ f_key: 'i3', f_amount: 3 }],
        ];
      case 'value':
        return [['a', 'b'], ['c']];
      case 'assigned':
        return [['a', 'b'], ['c']];
    }
  }

  /** The inner array declaration in the mode the matrix names. */
  function innerFieldOf(mode: Mode): CompiledField {
    switch (mode) {
      case 'natural':
        return {
          fieldId: 'f_inner',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
          ],
        };
      case 'value':
        return {
          fieldId: 'f_inner',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
        };
      case 'assigned':
        return {
          fieldId: 'f_inner',
          primitive: 'array',
          control: 'rank',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
        };
    }
  }

  function compiledOf(mode: Mode): CompiledSchema {
    const outer: CompiledField = {
      fieldId: 'f_outer',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_label', primitive: 'string', control: 'text' },
        innerFieldOf(mode),
      ],
    };
    return {
      schemaId: `test_nested_row_addressing_${mode}`,
      schemaVersion: 1,
      exprVersion: 1,
      fields: [outer],
      rules: [],
    };
  }

  function valuesOf(mode: Mode): Readonly<Record<string, WireValue>> {
    const [first, second] = innerRowsOf(mode);
    return {
      f_outer: [
        { f_key: 'o1', f_label: 'first', f_inner: first },
        { f_key: 'o2', f_label: 'second', f_inner: second },
      ],
    };
  }

  function openNested(mode: Mode): Engine {
    return createEngine(compiledOf(mode), {
      input: { values: valuesOf(mode), overlay: OPEN },
      ports: { idFactory: factory() },
    });
  }

  it.each(MODES)('states the same unaddressable answer for a %s inner array', (mode) => {
    const stateless = describeFormState(compiledOf(mode), {
      values: valuesOf(mode),
      overlay: OPEN,
    });
    const described = stateless.fields.find((field) => field.fieldId === 'f_inner');
    expect(described?.rowAddressing).toBe('unsupported');
    expect(described?.addressableRows).toEqual([]);

    const engine = openNested(mode);
    const bound = engine.getField('f_inner');
    expect(bound.rowAddressing).toBe('unsupported');
    expect(bound.addressableRows).toEqual([]);
    // The enclosing array is untouched: its own rows are addressed exactly as before.
    expect(engine.getField('f_outer').addressableRows).toEqual(CONTAINER_KEYS);
  });

  it.each(MODES)('never answers with the enclosing rows of a %s inner array', (mode) => {
    const engine = openNested(mode);
    const inner = engine.getField('f_inner').addressableRows ?? [];
    for (const key of CONTAINER_KEYS) expect(inner).not.toContain(key);
    // A structural operation on the inner array is refused rather than applied to any row.
    const appended: WireValue = mode === 'natural' ? { f_key: 'i9', f_amount: 9 } : 'z';
    expect(engine.append('f_inner', appended, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_inner',
    });
    expect(engine.values()).toEqual(valuesOf(mode));
  });

  it.each(MODES)('still states each enclosing row’s own %s cell', (mode) => {
    // The contract `[IDENT-3.1.4]` states: the prohibition is on the nested array's *own*
    // addressing — `rowAddressing`/`addressableRows` never answer with the enclosing array's
    // keys. `rows` is a different fact: the nested array is a member of each enclosing row, so
    // its per-row cells are that row's list, the fact a per-row rendering and a same-row option
    // source read (`[MODEL-3.1.8]`).
    const engine = openNested(mode);
    const outerRows = engine.getField('f_inner').rows ?? [];
    const [first, second] = innerRowsOf(mode);
    expect(outerRows.map((row) => row.rowKey)).toEqual(CONTAINER_KEYS);
    expect(outerRows.map((row) => row.value)).toEqual([
      { kind: 'value', value: first },
      { kind: 'value', value: second },
    ]);
    expect(engine.getField('f_inner', 'o2').value).toEqual(outerRows[1]?.value);
  });

  it('leaves an array whose stored value is not a list unaddressable', () => {
    // A record whose array member holds something the declaration refuses has no rows: an empty
    // list is the authored empty value, but a value the wire boundary refuses is not one, and
    // reporting its declared mode would claim rows the record never held.
    const stateless = describeFormState(COMPILED_OF_NATURAL, {
      values: { f_rows: 'not-a-list' },
      overlay: OPEN,
    });
    const described = stateless.fields.find((field) => field.fieldId === 'f_rows');
    expect(described?.rowAddressing).toBe('unsupported');
    expect(described?.addressableRows).toEqual([]);
    expect(described?.value).toEqual({ kind: 'absent' });
  });

  it('keeps an array inside a record addressable at its declared path', () => {
    // A record container is part of an array's value path, not an enclosing array, so this array
    // keeps its own identity and its rows are its own.
    const contained: CompiledField = {
      fieldId: 'f_rec',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const compiled: CompiledSchema = {
      schemaId: 'test_record_container_addressing',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [contained],
      rules: [],
    };
    const values = { f_rec: { f_rows: [{ f_key: 'a' }, { f_key: 'b' }] } };
    const engine = createEngine(compiled, {
      input: { values, overlay: OPEN },
      ports: { idFactory: factory() },
    });
    expect(engine.getField('f_rows').rowAddressing).toBe('natural');
    expect(engine.getField('f_rows').addressableRows).toEqual(['a', 'b']);
    expect(engine.append('f_rows', { f_key: 'c' }, 'user').outcome).toBe('committed');
    expect(engine.getField('f_rows').addressableRows).toEqual(['a', 'b', 'c']);
    expect(engine.exportSubmission()).toEqual({
      f_rec: { f_rows: [{ f_key: 'a' }, { f_key: 'b' }, { f_key: 'c' }] },
    });
  });
});

describe('the derived state addresses the rows the report keys', () => {
  const fieldPath = (path: string): ExprNode => ({ kind: 'path', path });

  /** The declaration whose rows are copies of another array's. */
  function rowsField(fieldId: string): CompiledField {
    return {
      fieldId,
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    };
  }

  const SOURCE_VALUES = {
    f_source: [
      { f_row_key: 'r1', f_qty: 1 },
      { f_row_key: 'r2', f_qty: 0 },
    ],
  };

  /** A writer owns `f_rows` outright: the report and the derived state must read one value. */
  const COPY_ROWS: CompiledRule = {
    ruleId: 'r_copy_rows',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_rows',
    evaluateOn: 'client',
    expr: { kind: 'path', path: 'f_source' },
  };

  /** One check per row, so the report states a rowKey the derived state must agree with. */
  const QTY_POSITIVE: CompiledRule = {
    ruleId: 'r_qty',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: {
      kind: 'compare',
      op: '>',
      args: [fieldPath('$it.f_qty'), { kind: 'literal', domain: 'integer', value: 0 }],
    },
  };

  const COMPILED: CompiledSchema = {
    schemaId: 'test_computed_row_addressing',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [rowsField('f_source'), rowsField('f_rows')],
    rules: [COPY_ROWS, QTY_POSITIVE],
  };

  it('derives a computed array’s rows from the value the writer produced', () => {
    const input = { values: SOURCE_VALUES, overlay: OPEN };
    const state = describeFormState(COMPILED, input);
    // The report speaks about rows the writer produced…
    expect(
      state.report.rules
        .filter((result) => result.ruleId === 'r_qty')
        .map((result) => [result.rowKey, result.status]),
    ).toEqual([
      ['r1', 'PASS'],
      ['r2', 'FAIL'],
    ]);
    // …so the derived state must address exactly those rows, not the empty submitted record.
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rowAddressing).toBe('natural');
    expect(rows?.addressableRows).toEqual(['r1', 'r2']);
    expect(rows?.rows?.map((row) => row.rowKey)).toEqual(['r1', 'r2']);
    expect(rows?.rows?.map((row) => row.value)).toEqual([
      { kind: 'value', value: { f_row_key: 'r1', f_qty: 1 } },
      { kind: 'value', value: { f_row_key: 'r2', f_qty: 0 } },
    ]);
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    expect(qty?.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'value', value: 1 }],
      ['r2', { kind: 'value', value: 0 }],
    ]);
    // A per-row read resolves the same row, so `getField(row)` never throws for a keyed row.
    const engine = createEngine(COMPILED, { input, ports: {} });
    expect(engine.getField('f_rows', 'r1').value).toEqual({
      kind: 'value',
      value: { f_row_key: 'r1', f_qty: 1 },
    });
    expect(engine.getField('f_qty', 'r2').value).toEqual({ kind: 'value', value: 0 });
    expect(engine.getFormState()).toEqual(describeFormState(COMPILED, input));
  });

  it('states no mode for a computed array whose value the writer left undecided', () => {
    // A deferred writer produces no rows anywhere: the report states one row-less result, and
    // the derived state must not claim the declared mode over zero rows.
    // the derived state must not claim the declared mode over zero rows.
    const deferred: CompiledRule = { ...COPY_ROWS, evaluateOn: 'server' };
    const compiled: CompiledSchema = { ...COMPILED, rules: [deferred, QTY_POSITIVE] };
    const state = describeFormState(compiled, { values: SOURCE_VALUES, overlay: OPEN });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rowAddressing).toBe('unsupported');
    expect(rows?.addressableRows).toEqual([]);
    expect(rows?.rows).toEqual([]);
    expect(rows?.value).toEqual({ kind: 'absent' });
    expect(state.report.rules.every((result) => result.rowKey === undefined)).toBe(true);
  });

  it('states no mode for a computed array whose key member a writer owns', () => {
    // The report keys the rows from the merged values; the derivation would read the submitted
    // ones. Two answers to one question is the contradiction, so no addressable row is claimed.
    const rewriteKeys: CompiledRule = {
      ruleId: 'r_rewrite_key',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_source',
      targetFieldId: 'f_row_key',
      evaluateOn: 'client',
      expr: { kind: 'path', path: '$it.f_row_key' },
    };
    const check: CompiledRule = { ...QTY_POSITIVE, fieldId: 'f_source' };
    const compiled: CompiledSchema = { ...COMPILED, rules: [rewriteKeys, check] };
    const state = describeFormState(compiled, { values: SOURCE_VALUES, overlay: OPEN });
    const rows = state.fields.find((field) => field.fieldId === 'f_source');
    expect(rows?.rowAddressing).toBe('unsupported');
    expect(rows?.addressableRows).toEqual([]);
    expect(state.fields.find((field) => field.fieldId === 'f_row_key')?.rows).toEqual([]);
  });

  it('states no mode for a computed array its own declaration withholds', () => {
    const masked = {
      ...OPEN,
      rules: [{ kind: 'exact' as const, match: 'f_rows', access: 'masked' as const }],
    };
    const state = describeFormState(COMPILED, { values: SOURCE_VALUES, overlay: masked });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rowAddressing).toBe('unsupported');
    expect(rows?.addressableRows).toEqual([]);
    expect(rows?.rows).toEqual([]);
  });
});

describe('a value-identified array names its rows by the item itself', () => {
  const TAGS: CompiledField = {
    fieldId: 'f_tags',
    primitive: 'array',
    control: 'text',
    items: { primitive: 'string' },
  };
  const ROW_WIDE: CompiledRule = {
    ruleId: 'r_row',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_tags',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr: {
      kind: 'compare',
      op: '!=',
      args: [
        { kind: 'path', path: '$it' },
        { kind: 'literal', domain: 'string', value: 'bad' },
      ],
    },
  };
  const COMPILED: CompiledSchema = {
    schemaId: 'test_value_row_addressing',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [TAGS],
    rules: [ROW_WIDE],
  };

  it('keys one report result per item and states the same rows', () => {
    // `[IDENT-2.1.5]`: a value-identified row's key is the item, so a row-scoped rule can
    // address it and the derived state must answer the same keys.
    const input = { values: { f_tags: ['a', 'bad'] }, overlay: OPEN };
    const state = describeFormState(COMPILED, input);
    expect(state.report.rules.map((result) => [result.rowKey, result.status])).toEqual([
      ['a', 'PASS'],
      ['bad', 'FAIL'],
    ]);
    const container = state.fields.find((field) => field.fieldId === 'f_tags');
    expect(container?.rowAddressing).toBe('value');
    expect(container?.addressableRows).toEqual(['a', 'bad']);
    expect(container?.rows?.map((row) => row.rowKey)).toEqual(['a', 'bad']);
    const engine = createEngine(COMPILED, { input, ports: {} });
    expect(engine.getField('f_tags', 'a').value).toEqual({ kind: 'value', value: 'a' });
  });

  it('keeps a numeric item an item-shaped row key', () => {
    const numbers: CompiledField = {
      fieldId: 'f_nums',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'integer' },
    };
    const state = describeFormState(
      { ...COMPILED, fields: [numbers], rules: [] },
      { values: { f_nums: [1, 2] }, overlay: OPEN },
    );
    const container = state.fields.find((field) => field.fieldId === 'f_nums');
    expect(container?.rowAddressing).toBe('value');
    expect(container?.addressableRows).toEqual([1, 2]);
  });
});

describe('the assigned manifest and the session share one id predicate', () => {
  it('refuses a numeric assigned id in the stateless derivation', () => {
    const fixture = fixtureOf('assigned', 'top-level');
    // `validateManifest` names an assigned row only by a non-empty string, so the stateless
    // authority must refuse the same id rather than publish `5` as a row key.
    const state = describeFormState(
      schemaOf(fixture),
      { values: fixture.values, overlay: OPEN },
      {},
      { identity: new Map([['f_rows', [5, 'valid']]]) },
    );
    const described = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(described?.rowAddressing).toBe('unsupported');
    expect(described?.addressableRows).toEqual([]);
    expect(described?.rows).toEqual([]);
  });

  it('opens a nested assigned array without demanding an id factory it cannot use', () => {
    // A nested array addresses no row of its own, so it never mints an id: requiring a factory
    // for it refused a whole session over an identity no operation can reach.
    const compiled = nestedAssignedCompiled();
    const values = nestedAssignedValues();
    const engine = createEngine(compiled, { input: { values, overlay: OPEN }, ports: {} });
    expect(engine.getField('f_inner').rowAddressing).toBe('unsupported');
    expect(engine.values()).toEqual(values);
  });

  it('still reads an integer natural key as the row key', () => {
    // The shared predicate narrows assigned ids to strings; a natural key is the record's own
    // data, so an integer key stays an integer key (`[IDENT-3.1.3]`).
    const fixture = fixtureOf('natural', 'top-level');
    const integerKeyed: CompiledSchema = {
      ...schemaOf(fixture),
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
    };
    const state = describeFormState(integerKeyed, {
      values: {
        f_rows: [
          { f_row_key: 7, f_qty: 1 },
          { f_row_key: 8, f_qty: 2 },
        ],
      },
      overlay: OPEN,
    });
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([
      7, 8,
    ]);
  });
});

/** A natural outer array whose rows hold a host-assigned inner list. */
function nestedAssignedCompiled(): CompiledSchema {
  return {
    schemaId: 'test_nested_assigned_addressing',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_inner',
            primitive: 'array',
            control: 'rank',
            items: { primitive: 'string' },
            rowKey: { mode: 'assigned' },
          },
        ],
      },
    ],
    rules: [],
  };
}

function nestedAssignedValues(): Readonly<Record<string, WireValue>> {
  return { f_outer: [{ f_key: 'o1', f_inner: ['a', 'b'] }] };
}

describe('one addressing authority projects the submission', () => {
  it('names no row from a manifest that does not reconcile with the record', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_assigned_projection',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rank',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_rank_item', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [],
    };
    const input = {
      values: { f_rank: [{ f_rank_item: 'a' }, { f_rank_item: 'b' }] },
      // A flat projection, because a per-row answer for one member is a reference rather than
      // an overlay level. The field-wide answer withholds the member; one row's answer delivers
      // it, and a manifest that names one id for two rows names no row at all.
      access: [
        { fieldId: 'f_rank', access: 'read_write' as const },
        { fieldId: 'f_rank_item', access: 'masked' as const },
        { fieldId: 'f_rank_item', rowKey: 'only-one', access: 'read_only' as const },
      ],
    };
    const report = evaluate(compiled, input, {});
    const access = createAccessWindow(compiled.fields, input, {}).snapshotAccess();
    const projected = projectSubmission(compiled, input, {
      report,
      access,
      assignedRowKeys: () => ['only-one'],
    });
    // The manifest names one id for two rows, so it names neither: no member is exported under
    // an identity the record does not have.
    expect(projected).toEqual({ f_rank: [{}, {}] });
  });

  it.each([
    { label: 'duplicate ids', manifest: ['same', 'same'] as readonly (string | number)[] },
    { label: 'reserved current id', manifest: ['current', 'ok'] as readonly (string | number)[] },
    { label: 'empty string id', manifest: ['', 'ok'] as readonly (string | number)[] },
    { label: 'lone surrogate id', manifest: ['\uD800', 'ok'] as readonly (string | number)[] },
    { label: 'numeric id', manifest: [5, 'ok'] as readonly (string | number)[] },
  ])(
    'publishes no rowManifest entry for reconciled-length assigned arrays with $label',
    ({ manifest }) => {
      const recordCompiled: CompiledSchema = {
        schemaId: 'test_assigned_manifest_guard_record',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rank',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [{ fieldId: 'f_rank_item', primitive: 'string', control: 'text' }],
          },
        ],
        rules: [],
      };
      const recordInput = {
        values: { f_rank: [{ f_rank_item: 'a' }, { f_rank_item: 'b' }] },
        overlay: OPEN,
      };
      const recordReport = evaluate(recordCompiled, recordInput, {});
      const recordWindow = createAccessWindow(recordCompiled.fields, recordInput, {});
      const recordProjected = tryProjectSubmission(recordCompiled, recordInput, {
        report: recordReport,
        access: recordWindow.snapshotAccess(),
        window: recordWindow,
        assignedRowKeys: () => manifest,
      });
      expect(recordProjected).toEqual({
        ok: true,
        values: { f_rank: [{ f_rank_item: 'a' }, { f_rank_item: 'b' }] },
        rowManifest: {},
        rowIdentity: {},
        withheld: [],
      });

      const scalarCompiled: CompiledSchema = {
        schemaId: 'test_assigned_manifest_guard_scalar',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_tags',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            items: { primitive: 'string' },
          },
        ],
        rules: [],
      };
      const scalarInput = { values: { f_tags: ['a', 'b'] }, overlay: OPEN };
      const scalarReport = evaluate(scalarCompiled, scalarInput, {});
      const scalarWindow = createAccessWindow(scalarCompiled.fields, scalarInput, {});
      const scalarProjected = tryProjectSubmission(scalarCompiled, scalarInput, {
        report: scalarReport,
        access: scalarWindow.snapshotAccess(),
        window: scalarWindow,
        assignedRowKeys: () => manifest,
      });
      expect(scalarProjected).toEqual({
        ok: true,
        values: { f_tags: ['a', 'b'] },
        rowManifest: {},
        rowIdentity: {},
        withheld: [],
      });
    },
  );

  it('publishes rowManifest for reconciled-length assigned arrays when all ids are valid and unique', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_assigned_manifest_valid',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rank',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_rank_item', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_tags',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
      ],
      rules: [],
    };
    const input = {
      values: {
        f_rank: [{ f_rank_item: 'a' }, { f_rank_item: 'b' }],
        f_tags: ['x', 'y'],
      },
      overlay: OPEN,
    };
    const report = evaluate(compiled, input, {});
    const window = createAccessWindow(compiled.fields, input, {});
    const projected = tryProjectSubmission(compiled, input, {
      report,
      access: window.snapshotAccess(),
      window,
      assignedRowKeys: (fieldId) => (fieldId === 'f_rank' ? ['r1', 'r2'] : ['t1', 't2']),
    });
    expect(projected).toEqual({
      ok: true,
      values: input.values,
      rowManifest: { f_rank: ['r1', 'r2'], f_tags: ['t1', 't2'] },
      rowIdentity: {
        f_rank: { mode: 'assigned', keys: ['r1', 'r2'] },
        f_tags: { mode: 'assigned', keys: ['t1', 't2'] },
      },
      withheld: [],
    });
  });

  it('aligns every exported row of a natural array with the key the export carries', () => {
    const compiled = naturalRowsSchema();
    const input = {
      values: {
        f_rows: [
          { f_key: 'third', f_val: 3 },
          { f_key: 'first', f_val: 1 },
          { f_key: 'second', f_val: 2 },
        ],
      },
      overlay: OPEN,
    };
    const projected = tryProjectSubmission(compiled, input, snapshotOf(compiled, input));
    // The map follows the exported order, not the input's list positions: a host that reorders
    // rows reads the same key per row it reads in the values.
    expect(projected).toEqual({
      ok: true,
      values: input.values,
      rowManifest: {},
      rowIdentity: {
        f_rows: {
          mode: 'natural',
          rows: [
            { kind: 'key', rowKey: 'third' },
            { kind: 'key', rowKey: 'first' },
            { kind: 'key', rowKey: 'second' },
          ],
        },
      },
      withheld: [],
    });
  });

  it.each([
    { label: 'no key member is named', rowKey: { mode: 'natural' } },
    {
      label: 'the named key member is undeclared',
      rowKey: { mode: 'natural', fieldId: 'f_missing' },
    },
  ] satisfies readonly {
    readonly label: string;
    readonly rowKey: NonNullable<CompiledField['rowKey']>;
  }[])('states unresolved rows when $label', ({ rowKey }) => {
    const compiled: CompiledSchema = {
      schemaId: 'test_natural_key_unresolved_declaration',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey,
          fields: [{ fieldId: 'f_val', primitive: 'integer', control: 'integer' }],
        },
      ],
      rules: [],
    };
    const input = {
      values: { f_rows: [{ f_val: 1 }, { f_val: 2 }] },
      overlay: OPEN,
    };
    expect(tryProjectSubmission(compiled, input, snapshotOf(compiled, input))).toEqual({
      ok: true,
      values: input.values,
      rowManifest: {},
      rowIdentity: {
        f_rows: { mode: 'natural', rows: [{ kind: 'unresolved' }, { kind: 'unresolved' }] },
      },
      withheld: [],
    });
  });

  it('states a text key and an integer key with the wire type each carries', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_natural_key_wire_type',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_int_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [{ fieldId: 'f_code', primitive: 'integer', control: 'integer' }],
        },
      ],
      rules: [],
    };
    const input = {
      values: {
        f_rows: [{ f_key: '1' }],
        f_int_rows: [{ f_code: 1 }],
      },
      overlay: OPEN,
    };
    const projected = tryProjectSubmission(compiled, input, snapshotOf(compiled, input));
    // The digits are equal and the keys are not: one row's identity is text and the other's is an
    // integer, and each is stated as the wire value the export carries.
    expect(projected).toEqual({
      ok: true,
      values: input.values,
      rowManifest: {},
      rowIdentity: {
        f_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: '1' }] },
        f_int_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 1 }] },
      },
      withheld: [],
    });
  });

  it('collapses exported rows that state one key to unresolved rather than naming either', () => {
    const compiled = naturalRowsSchema();
    const input = {
      values: {
        f_rows: [
          { f_key: 'same', f_val: 1 },
          { f_key: 'other', f_val: 2 },
          { f_key: 'same', f_val: 3 },
        ],
      },
      overlay: OPEN,
    };
    const projected = tryProjectSubmission(compiled, input, snapshotOf(compiled, input));
    expect(projected).toEqual({
      ok: true,
      values: input.values,
      rowManifest: {},
      rowIdentity: {
        f_rows: {
          mode: 'natural',
          rows: [{ kind: 'unresolved' }, { kind: 'key', rowKey: 'other' }, { kind: 'unresolved' }],
        },
      },
      withheld: [],
    });
  });

  it('states an empty row list for an exported array that holds or exports no rows', () => {
    const compiled = naturalRowsSchema();
    const empty = { values: { f_rows: [] }, overlay: OPEN };
    expect(tryProjectSubmission(compiled, empty, snapshotOf(compiled, empty))).toEqual({
      ok: true,
      values: { f_rows: [] },
      rowManifest: {},
      rowIdentity: { f_rows: { mode: 'natural', rows: [] } },
      withheld: [],
    });

    const held: EvaluationInput = {
      values: { f_rows: [{ f_key: 'k1', f_val: 1 }] },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          {
            kind: 'exact',
            match: fieldKey({ fieldId: 'f_rows', rowKey: 'k1' }),
            access: 'read_only',
          },
        ],
      },
    };
    const snapshot = snapshotOf(compiled, held);
    // The record this process stores still carries the held row, and still names it.
    expect(tryProjectSubmission(compiled, held, snapshot)).toEqual({
      ok: true,
      values: held.values,
      rowManifest: {},
      rowIdentity: { f_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 'k1' }] } },
      withheld: [],
    });
    // A row the client may not write is the server's row, so the writable body carries the list
    // and none of its rows: the identity map states the same empty list, not the held row.
    expect(tryProjectSubmission(compiled, held, snapshot, { writableOnly: true })).toEqual({
      ok: true,
      values: { f_rows: [] },
      rowManifest: {},
      rowIdentity: { f_rows: { mode: 'natural', rows: [] } },
      withheld: [],
    });
  });

  it('states no manifest or identity for an assigned scalar array inside an unkeyed row', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_nested_assigned_scalar_identity_scope',
      exprVersion: 1,
      schemaVersion: 1,
      fields: [
        {
          fieldId: 'f_outer',
          primitive: 'array',
          fields: [
            {
              fieldId: 'f_inner',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              items: { primitive: 'string' },
            },
          ],
        },
      ],
      rules: [],
    };
    const input: EvaluationInput = {
      values: { f_outer: [{ f_inner: ['a', 'b'] }] },
      overlay: OPEN,
    };
    const projected = tryProjectSubmission(compiled, input, {
      ...snapshotOf(compiled, input),
      assignedRowKeys: () => ['nested-1', 'nested-2'],
    });

    // An unkeyed outer row has no rowKey, but it is still an enclosing array. The inner list has
    // no v1 composite identity, so neither export map may claim its elements as top-level rows.
    expect(projected).toEqual({
      ok: true,
      values: input.values,
      rowManifest: {},
      rowIdentity: {},
      withheld: [],
    });
  });

  it('states no identity for a value list and an array inside an array', () => {
    const compiled: CompiledSchema = {
      schemaId: 'test_identity_scope',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_tags', primitive: 'array', items: { primitive: 'string' } },
        {
          fieldId: 'f_outer',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_outer_key' },
          fields: [
            { fieldId: 'f_outer_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_inner',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
              fields: [{ fieldId: 'f_inner_key', primitive: 'string', control: 'text' }],
            },
          ],
        },
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_nested_rows',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_nested_key' },
              fields: [{ fieldId: 'f_nested_key', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
      rules: [],
    };
    const input = {
      values: {
        f_tags: ['a', 'b'],
        f_outer: [{ f_outer_key: 'o1', f_inner: [{ f_inner_key: 'i1' }] }],
        f_box: { f_nested_rows: [{ f_nested_key: 'n1' }] },
      },
      overlay: OPEN,
    };
    const projected = tryProjectSubmission(compiled, input, snapshotOf(compiled, input));
    // A value list carries no row identity, a row of an inner array is named by its enclosing
    // row, and an array declared inside a record is still a top-level list.
    expect(projected).toEqual({
      ok: true,
      values: input.values,
      rowManifest: {},
      rowIdentity: {
        f_outer: { mode: 'natural', rows: [{ kind: 'key', rowKey: 'o1' }] },
        f_nested_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 'n1' }] },
      },
      withheld: [],
    });
  });
});

/** A natural-key record array of `f_key` rows with an integer cell. */
function naturalRowsSchema(): CompiledSchema {
  return {
    schemaId: 'test_natural_row_identity',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_val', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [],
  };
}

/** The evaluated snapshot and access projection one stateless projection of `input` reads. */
function snapshotOf(
  compiled: CompiledSchema,
  input: EvaluationInput,
): Parameters<typeof tryProjectSubmission>[2] {
  return {
    report: evaluate(compiled, input, {}),
    access: createAccessWindow(compiled.fields, input, {}).snapshotAccess(),
  };
}
