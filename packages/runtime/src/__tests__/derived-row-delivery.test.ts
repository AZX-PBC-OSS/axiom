import { describe, expect, it } from 'vitest';
import { createEngine, describeFormState, exportSubmission } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * A per-row writer owns its cell, so the row binding's `value` is the value the writer
 * produced — never the submitted cell it replaced.
 *
 * `[ENGINE-3.1.2]` says a `compute` owns its target unconditionally and no read falls back to a
 * covered submitted value. The field-level entry already honours that
 * (`deliveredWire` in `deriveField`); a member of an array is the same question one row down,
 * and the row entry must answer it the same way or a control reads the value the writer
 * overwrote. The submitted cell is also a value this device must not spell
 * (`[ACCESS-1.3.4]`): a writer produced the field's value, so the payload it replaced is not
 * the record's answer.
 */

const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const rowPath = (name: string): ExprNode => ({ kind: 'path', path: `$it.${name}` });

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
    ],
  },
];

const DOUBLE: CompiledRule = {
  ruleId: 'r_total',
  kind: 'compute',
  scope: 'item',
  fieldId: 'f_rows',
  targetFieldId: 'f_total',
  evaluateOn: 'client',
  expr: { kind: 'call', op: '*', args: [rowPath('f_qty'), integer(2)] },
};

function schema(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'derived_row_delivery',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules,
  };
}

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

/** A record whose stored cell carries a value the writer replaces. */
const STALE = { f_rows: [{ f_key: 'a', f_qty: 2, f_total: 999 }] };

/** The member's one row entry. */
function memberRow(state: ReturnType<typeof describeFormState>) {
  const member = state.fields.find((field) => field.fieldId === 'f_total');
  const row = member?.rows?.[0];
  if (row === undefined) throw new Error('the member states no row');
  return row;
}

describe('a per-row writer owns its cell', () => {
  it('states the writer’s value in the row entry and never spells the submitted cell', () => {
    const compiled = schema([DOUBLE]);
    const state = describeFormState(compiled, { values: STALE }, {});

    expect(memberRow(state).computation).toEqual({ kind: 'value', value: 4 });
    // The writer owns the cell, so the value a control reads is the one it produced.
    expect(memberRow(state).value).toEqual({ kind: 'value', value: 4 });
    // The value it replaced is not this cell's answer: the entry a control reads states none
    // of it. (The container's own value stays the record as the host supplied it.)
    expect(JSON.stringify(memberRow(state))).not.toContain(999);

    // The export already folds the writer's value into the row, so one answer reaches every
    // surface a host reads.
    expect(exportSubmission(compiled, { values: STALE }, {})).toEqual({
      f_rows: [{ f_key: 'a', f_qty: 2, f_total: 4 }],
    });
  });

  it('delivers the recomputed value to the row binding and its patch', () => {
    const session = createEngine(schema([DOUBLE]), {
      input: { values: STALE, overlay: OPEN },
      ports: {},
    });
    expect(session.getField('f_total', 'a').value).toEqual({ kind: 'value', value: 4 });
    expect(session.getField('f_total', 'a').computation).toEqual({ kind: 'value', value: 4 });

    const outcome = session.setValue({ fieldId: 'f_qty', rowKey: 'a' }, 3, 'user');
    if (outcome.outcome !== 'committed') throw new Error('the write was refused');

    expect(session.getField('f_total', 'a').value).toEqual({ kind: 'value', value: 6 });
    expect(session.getField('f_total', 'a').computation).toEqual({ kind: 'value', value: 6 });
    // A subscriber applies patches rather than re-reading every binding, so the cell's own
    // patch must carry the value the writer produced.
    expect(outcome.patches).toContainEqual({
      kind: 'value',
      fieldId: 'f_total',
      rowKey: 'a',
      value: 6,
    });
    expect(
      exportSubmission(schema([DOUBLE]), { values: session.values(), overlay: OPEN }, {}),
    ).toEqual({ f_rows: [{ f_key: 'a', f_qty: 3, f_total: 6 }] });
  });

  it('exposes no submitted cell while a server-tier writer is deferred', () => {
    const deferred: CompiledRule = { ...DOUBLE, evaluateOn: 'server' };
    const state = describeFormState(schema([deferred]), { values: STALE }, {});
    const row = memberRow(state);
    expect(row.value).toEqual({ kind: 'absent' });
    expect(row.computation).toEqual({ kind: 'undetermined', status: 'DEFERRED' });
    expect(JSON.stringify(row)).not.toContain(999);
  });

  it('keeps the submitted cell when an active override leaves the default unapplied', () => {
    // `[RULES-2.1.8]`: an active override record makes the stored value the field's value, so
    // there is no writer entry and the row states the submitted cell.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_override', primitive: 'boolean', control: 'switch' },
        ],
      },
    ];
    const overridden: CompiledRule = {
      ruleId: 'r_default',
      kind: 'defaultCompute',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      evaluateOn: 'client',
      expr: { kind: 'call', op: '*', args: [rowPath('f_qty'), integer(2)] },
    };
    const compiled: CompiledSchema = {
      schemaId: 'derived_row_delivery_override',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [overridden],
    };
    const kept = describeFormState(
      compiled,
      { values: { f_rows: [{ f_key: 'a', f_qty: 2, f_total: 999, f_override: true }] } },
      {},
    );
    expect(memberRow(kept).value).toEqual({ kind: 'value', value: 999 });
    // The report records the stored value the override keeps, and the sideband marks it overridden.
    expect(memberRow(kept).computation).toEqual({
      kind: 'value',
      value: 999,
      overridden: true,
    });
  });
});
