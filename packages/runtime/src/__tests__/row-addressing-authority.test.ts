import { describe, expect, it } from 'vitest';
import { createEngine, describeFormState } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  addressingOf,
  addressingOfItems,
  addressingOfReadRows,
  arrayDeclarations,
  rowKeyOfItem,
} from '../../dist/eval/addressing.js';

/**
 * One row-addressing authority, `spec/semantics/identity-v1.md`.
 *
 * `addressingOf`/`addressingOfItems` state which rows an array has and what names each one. The
 * session identity, the reader, the submission projection and the derived form state each ask
 * that authority rather than deriving a key again, and this file pins the agreement by comparing
 * the derived answer to the authority's for every identity mode, a record container, a computed
 * array and the required fold. A second addressing authority left behind by a change to the
 * host-owned assigned identity (`e55be79`) would answer one of these rows differently.
 */

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const itPath = (value: string): ExprNode => ({ kind: 'path', path: `$it.${value}` });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });

type Mode = 'natural' | 'value' | 'assigned';

function arrayFieldOf(mode: Mode): CompiledField {
  switch (mode) {
    case 'natural':
      return {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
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

function schemaOf(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: 'row_addressing_authority', schemaVersion: 1, exprVersion: 1, fields, rules };
}

function rowsOf(mode: Mode): readonly WireValue[] {
  return mode === 'natural'
    ? [
        { f_key: 'k1', f_qty: 1 },
        { f_key: 'k2', f_qty: 2 },
      ]
    : ['a', 'b'];
}

function manifestFor(mode: Mode): ReadonlyMap<string, readonly (string | number)[]> | undefined {
  return mode === 'assigned' ? new Map([['f_rows', ['id1', 'id2']]]) : undefined;
}

const MODES = ['natural', 'value', 'assigned'] as const;

describe('the derived rows are the addressing authority’s rows', () => {
  it.each(MODES)('states the %s keys the authority states', (mode) => {
    const fields = [arrayFieldOf(mode)];
    const compiled = schemaOf(fields);
    const values = { f_rows: rowsOf(mode) };
    const identity = manifestFor(mode);
    const expected = addressingOf(compiled, 'f_rows', values, identity);
    expect(expected.outcome).toBe('addressed');
    if (expected.outcome !== 'addressed') return;

    const state = describeFormState(
      compiled,
      { values, overlay: OPEN },
      {},
      identity === undefined ? {} : { identity },
    );
    const derived = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(derived?.rowAddressing).toBe(expected.mode);
    expect(derived?.addressableRows).toEqual(expected.rows.map((row) => row.rowKey));
    expect(derived?.rows?.map((row) => row.rowKey)).toEqual(expected.rows.map((row) => row.rowKey));

    // The per-row question and the list question are one answer, not two readings. An
    // assigned manifest is one flat list per array, which is what `rowKeyOfItem` reads.
    const manifest = identity?.get('f_rows');
    for (const [index, row] of expected.rows.entries()) {
      expect(rowKeyOfItem(arrayFieldOf(mode), rowsOf(mode), index, manifest)).toBe(row.rowKey);
    }

    // The session agrees with the stateless derivation about the same record.
    const engine = createEngine(compiled, {
      input: { values, overlay: OPEN },
      ports: mode === 'assigned' ? { idFactory: idFactory() } : {},
      ...(mode === 'assigned' ? { identity: { f_rows: ['id1', 'id2'] } } : {}),
    });
    expect(engine.getField('f_rows').addressableRows).toEqual(
      expected.rows.map((row) => row.rowKey),
    );
    if (mode === 'assigned') {
      expect(engine.rowManifest()).toEqual({ f_rows: ['id1', 'id2'] });
      // The stateless derivation handed the same manifest states the whole engine answer: the
      // evaluation keys its rows from it too, so its report and its fields agree.
      expect(state).toEqual(engine.getFormState());
    }
  });

  it('states the whole engine answer for an assigned array with item rules', () => {
    // The report and the fields must agree about the host's rows: an evaluation that never
    // received the manifest states one row-less result per rule, while the derivation handed the
    // manifest states one entry per row. Both halves of `describeFormState` read one manifest.
    const assignedRows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
    };
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_validate',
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
          args: [itPath('f_qty'), integer(0)],
        },
      },
    ];
    const compiled = schemaOf([assignedRows], rules);
    const values = { f_rows: [{ f_qty: 1 }, { f_qty: 0 }] };
    const identity = ['id1', 'id2'];
    const engine = createEngine(compiled, {
      input: { values, overlay: OPEN },
      ports: { idFactory: idFactory() },
      identity: { f_rows: identity },
    });
    const stateless = describeFormState(
      compiled,
      { values, overlay: OPEN },
      {},
      { identity: new Map([['f_rows', identity]]) },
    );
    expect(stateless.report.rules.map((result) => [result.ruleId, result.rowKey])).toEqual([
      ['r_validate', 'id1'],
      ['r_validate', 'id2'],
    ]);
    expect(stateless).toEqual(engine.getFormState());
  });

  it('states the keys an assigned manifest names after a host replay', () => {
    const fields = [arrayFieldOf('assigned')];
    const compiled = schemaOf(fields);
    const values = { f_rows: ['a', 'b'] };
    const engine = createEngine(compiled, {
      input: { values, overlay: OPEN },
      ports: { idFactory: idFactory() },
      identity: { f_rows: ['seed-9', 'seed-4'] },
    });
    const manifest = engine.rowManifest();
    expect(manifest).toEqual({ f_rows: ['seed-9', 'seed-4'] });
    const identity = new Map([['f_rows', manifest['f_rows'] ?? []]]);
    const expected = addressingOf(compiled, 'f_rows', values, identity);
    expect(expected.outcome).toBe('addressed');
    if (expected.outcome !== 'addressed') return;
    expect(engine.getField('f_rows').addressableRows).toEqual(['seed-9', 'seed-4']);
    const state = describeFormState(
      compiled,
      { values, overlay: OPEN },
      {},
      identity === undefined ? {} : { identity },
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([
      'seed-9',
      'seed-4',
    ]);
  });

  it('refuses the rows a manifest that does not reconcile names', () => {
    const fields = [arrayFieldOf('assigned')];
    const compiled = schemaOf(fields);
    const identity = new Map([['f_rows', ['only-one']]]);
    const expected = addressingOf(compiled, 'f_rows', { f_rows: ['a', 'b'] }, identity);
    expect(expected).toEqual({ outcome: 'unsupported', reason: 'unreconciled' });
    const state = describeFormState(
      compiled,
      { values: { f_rows: ['a', 'b'] }, overlay: OPEN },
      {},
      { identity },
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.rowAddressing).toBe(
      'unsupported',
    );
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([]);
  });

  it('addresses an array declared in a record at the declaration’s path', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_rec', primitive: 'record', fields: [arrayFieldOf('natural')] },
    ];
    const compiled = schemaOf(fields);
    const declaration = arrayDeclarations(compiled).find(
      (entry) => entry.field.fieldId === 'f_rows',
    );
    expect(declaration?.path).toEqual(['f_rec', 'f_rows']);
    const values = { f_rec: { f_rows: rowsOf('natural') } };
    const expected = addressingOf(compiled, 'f_rows', values, undefined);
    expect(expected.outcome).toBe('addressed');
    if (expected.outcome !== 'addressed') return;
    const state = describeFormState(compiled, { values, overlay: OPEN });
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([
      'k1',
      'k2',
    ]);
  });
});

describe('a computed array addresses the value its writer produced', () => {
  const SOURCE_VALUES = {
    f_source: [
      { f_key: 'r1', f_qty: 1 },
      { f_key: 'r2', f_qty: 0 },
    ],
  };
  const COPY: CompiledRule = {
    ruleId: 'r_copy',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_rows',
    evaluateOn: 'client',
    expr: path('f_source'),
  };
  const CHECK: CompiledRule = {
    ruleId: 'r_check',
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
      args: [itPath('f_qty'), integer(0)],
    },
  };
  const FIELDS: readonly CompiledField[] = [arrayFieldOf('natural'), arrayFieldOf('natural')];

  it('states the keys addressingOfItems states for the written list', () => {
    const fields: readonly CompiledField[] = [
      { ...arrayFieldOf('natural'), fieldId: 'f_source' },
      arrayFieldOf('natural'),
    ];
    const compiled = schemaOf(fields, [COPY, CHECK]);
    const input = { values: SOURCE_VALUES, overlay: OPEN };
    const state = describeFormState(compiled, input);

    // The report keys the rows from the merged value…
    const reportRows = state.report.rules
      .filter((result) => result.ruleId === 'r_check')
      .map((result) => result.rowKey);
    expect(reportRows).toEqual(['r1', 'r2']);

    // …and the derivation asks the authority about that same list, not the empty submission.
    const field = arrayFieldOf('natural');
    const expected = addressingOfItems(field, SOURCE_VALUES.f_source, undefined);
    expect(expected).toEqual({
      outcome: 'addressed',
      mode: 'natural',
      identityFieldId: 'f_key',
      rows: [
        { rowKey: 'r1', item: { f_key: 'r1', f_qty: 1 } },
        { rowKey: 'r2', item: { f_key: 'r2', f_qty: 0 } },
      ],
    });
    const derived = state.fields.find((entry) => entry.fieldId === 'f_rows');
    expect(derived?.addressableRows).toEqual(reportRows);
    expect(derived?.rows?.map((row) => row.rowKey)).toEqual(reportRows);
    // The member's cells are the same rows, not the submission's absent list.
    expect(
      state.fields.find((entry) => entry.fieldId === 'f_qty')?.rows?.map((row) => row.rowKey),
    ).toEqual(reportRows);
    expect(FIELDS).toHaveLength(2);
  });
});

describe('a record nested in a row keys its cell by the enclosing array’s rows', () => {
  it('states one entry per addressed row for a member of a record inside a row', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_meta',
            primitive: 'record',
            fields: [
              { fieldId: 'f_note', primitive: 'string', control: 'text' },
              { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
            ],
          },
        ],
      },
    ];
    const compiled = schemaOf(fields);
    const values = {
      f_rows: [
        { f_key: 'o1', f_meta: { f_note: 'first', f_amount: 1 } },
        { f_key: 'o2', f_meta: { f_note: 'second', f_amount: 2 } },
      ],
    };
    const expected = addressingOf(compiled, 'f_rows', values, undefined);
    expect(expected.outcome).toBe('addressed');
    if (expected.outcome !== 'addressed') return;
    const expectedKeys = expected.rows.map((row) => row.rowKey);

    const state = describeFormState(compiled, { values, overlay: OPEN });
    for (const member of ['f_note', 'f_amount']) {
      const rows = state.fields.find((field) => field.fieldId === member)?.rows ?? [];
      expect(rows.map((row) => row.rowKey)).toEqual(expectedKeys);
    }
    // The record container itself has per-row cells too, and its own member answering does not
    // change the keys the enclosing array's authority stated.
    expect(
      state.fields.find((field) => field.fieldId === 'f_meta')?.rows?.map((row) => row.rowKey),
    ).toEqual(expectedKeys);
    expect(state.fields.find((field) => field.fieldId === 'f_meta')?.rows?.[0]?.value).toEqual({
      kind: 'value',
      value: { f_note: 'first', f_amount: 1 },
    });
  });
});

describe('the required fold answers with the addressing it was given', () => {
  const REQUIRED_MEMBER: CompiledRule = {
    ruleId: 'r_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    expr: { kind: 'call', op: 'present', args: [itPath('f_qty')] },
  };

  it('satisfies a requirement over zero addressed rows', () => {
    const compiled = schemaOf([arrayFieldOf('natural')], [REQUIRED_MEMBER]);
    const state = describeFormState(compiled, { values: { f_rows: [] }, overlay: OPEN });
    const member = state.fields.find((field) => field.fieldId === 'f_qty');
    // Zero rows is a decided empty list, so the fold is satisfied rather than undecided. The
    // rule still reaches the member (`memberRequirement`), which is what the assigned case
    // below shows as `undetermined` when the rows cannot be addressed at all.
    expect(member?.missingRequired).toBe('satisfied');
  });

  it('leaves the requirement undecided when the rows cannot be addressed', () => {
    // An assigned record array with no manifest names no row: the two elements the record holds
    // are exactly the rows the device may not identify, so an empty fold is not "satisfied".
    const assignedRows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
    };
    const compiled = schemaOf([assignedRows], [REQUIRED_MEMBER]);
    const values = { f_rows: [{ f_qty: 1 }, { f_qty: 2 }] };
    expect(addressingOf(compiled, 'f_rows', values, undefined)).toEqual({
      outcome: 'unsupported',
      reason: 'unreconciled',
    });
    const state = describeFormState(compiled, { values, overlay: OPEN });
    const container = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(container?.rowAddressing).toBe('unsupported');
    expect(container?.rows).toEqual([]);
    // The container has no requirement of its own; the item rule requires the member, and with
    // no addressable row that member's fold must not read as satisfied.
    expect(container?.required).toBe(false);
    expect(container?.missingRequired).toBe('satisfied');
    const member = state.fields.find((field) => field.fieldId === 'f_qty');
    expect(member?.rows).toEqual([]);
    expect(member?.missingRequired).toBe('undetermined');
  });

  it('folds the rows the manifest names, once it reconciles', () => {
    const assignedRows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
    };
    const compiled = schemaOf([assignedRows], [REQUIRED_MEMBER]);
    const identity = new Map([['f_rows', ['id1', 'id2']]]);
    const values = { f_rows: [{ f_qty: 1 }, { f_qty: 2 }] };
    expect(addressingOf(compiled, 'f_rows', values, identity).outcome).toBe('addressed');
    const state = describeFormState(
      compiled,
      { values, overlay: OPEN },
      {},
      identity === undefined ? {} : { identity },
    );
    expect(
      state.fields.find((field) => field.fieldId === 'f_qty')?.rows?.map((row) => row.rowKey),
    ).toEqual(['id1', 'id2']);
    expect(state.fields.find((field) => field.fieldId === 'f_qty')?.missingRequired).toBe(
      'satisfied',
    );
  });

  it('restricts addressingOfReadRows to natural-key arrays with matching row-key lengths', () => {
    const natural = arrayFieldOf('natural');
    const assigned = arrayFieldOf('assigned');
    const value = arrayFieldOf('value');

    expect(addressingOfReadRows(natural, [{ f_qty: 1 }, { f_qty: 2 }], ['k1', 'k2'])).toEqual({
      outcome: 'addressed',
      mode: 'natural',
      identityFieldId: 'f_key',
      rows: [
        { rowKey: 'k1', item: { f_qty: 1 } },
        { rowKey: 'k2', item: { f_qty: 2 } },
      ],
    });
    expect(addressingOfReadRows(assigned, [{ f_qty: 1 }], ['id1'])).toEqual({
      outcome: 'unsupported',
      reason: 'unreconciled',
    });
    expect(addressingOfReadRows(value, ['a'], ['a'])).toEqual({
      outcome: 'unsupported',
      reason: 'unreconciled',
    });
    expect(addressingOfReadRows(natural, [{ f_qty: 1 }], ['k1', 'k2'])).toEqual({
      outcome: 'unsupported',
      reason: 'unreconciled',
    });
  });
});

/** A deterministic id source, so an assigned manifest is reproducible in a test. */
function idFactory(): () => string {
  let next = 0;
  return () => `mint-${String((next += 1))}`;
}
