import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * An explanation must not borrow one row's answer for another.
 *
 * A deferred item rule states one row-less result on a client, while the form state still
 * addresses the record's rows. Explaining a row therefore finds no result that names it; the
 * honest answer is `UNKNOWN`, not the first (row-less) result's `DEFERRED` status.
 */

const ROWS: CompiledField = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_id' },
  fields: [
    { fieldId: 'f_id', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  ],
};

const SERVER_ITEM_RULE: CompiledRule = {
  ruleId: 'r_qty',
  kind: 'validate',
  scope: 'item',
  fieldId: 'f_rows',
  targetFieldId: 'f_qty',
  severity: 'block',
  evaluateOn: 'server',
  messageKey: 'validate.qty',
  expr: {
    kind: 'compare',
    op: '>',
    args: [
      { kind: 'path', path: '$it.f_qty' },
      { kind: 'literal', domain: 'integer', value: 0 },
    ],
  },
};

const COMPILED: CompiledSchema = {
  schemaId: 'explain_row_status',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [ROWS],
  rules: [SERVER_ITEM_RULE],
};

const OPEN = { accessVersion: 1, defaultAccess: 'read_write', rules: [] } as const;

describe('an explanation of one row', () => {
  it('states UNKNOWN when no result names the row it was asked about', () => {
    const session = createEngine(COMPILED, {
      input: { values: { f_rows: [{ f_id: 'r_0', f_qty: 1 }] }, overlay: OPEN },
      ports: {},
    });
    // The device deferred the server rule, so its contribution names no row.
    expect(session.report().rules.map((result) => [result.status, result.rowKey])).toEqual([
      ['DEFERRED', undefined],
    ]);
    const explanation = session.explainField('f_qty', 'r_0');
    const rule = explanation.rules.find((entry) => entry.ruleId === 'r_qty');
    expect(rule).toBeDefined();
    if (rule === undefined) throw new Error('expected r_qty in explanation');
    expect(rule.status).toBe('UNKNOWN');
    // The rule's declared targets come from the artifact, not from the result it produced.
    expect(rule).toMatchObject({ fieldId: 'f_rows', targetFieldId: 'f_qty' });
    // A result that never named this row states nothing about the row's override either.
    expect(rule.overridden).toBeUndefined();
    expect(Object.hasOwn(rule, 'preOverrideDefault')).toBe(false);
  });

  it('states the override state of the row it was asked about, never its sibling', () => {
    // Two rows of one item-scoped `defaultCompute`: `a` is overridden by its own companion and
    // `b` computes. Each row's explanation answers for that row alone.
    const compiled: CompiledSchema = {
      ...COMPILED,
      schemaId: 'explain_row_override',
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_line',
          kind: 'defaultCompute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '*',
            args: [
              { kind: 'path', path: '$it.f_qty' },
              { kind: 'literal', domain: 'integer', value: 10 },
            ],
          },
        },
      ],
    };
    const session = createEngine(compiled, {
      input: {
        values: {
          f_rows: [
            { f_key: 'a', f_qty: 2, f_line: 99, f_flag: true },
            { f_key: 'b', f_qty: 3 },
          ],
        },
        overlay: OPEN,
      },
      ports: {},
    });

    const overridden = session.explainField('f_line', 'a').rules[0];
    expect(overridden).toMatchObject({
      ruleId: 'r_line',
      fieldId: 'f_rows',
      targetFieldId: 'f_line',
      overrideFieldId: 'f_flag',
      rowKey: 'a',
      overridden: true,
    });
    const computed = session.explainField('f_line', 'b').rules[0];
    expect(computed).toBeDefined();
    if (computed === undefined) throw new Error('expected r_line for row b in explanation');
    expect(computed).toMatchObject({ ruleId: 'r_line', rowKey: 'b' });
    expect(computed.overridden).toBeUndefined();
    expect(Object.hasOwn(computed, 'preOverrideDefault')).toBe(false);
    // The override the explanation states is the one committed state derived: row `a` keeps the
    // value it held while row `b` holds the default's answer.
    expect(session.getField('f_line', 'a').computation).toEqual({
      kind: 'value',
      value: 99,
      overridden: true,
    });
    expect(session.getField('f_line', 'b').computation).toEqual({ kind: 'value', value: 30 });
  });

  it('states no status for a rule that answered only per row when no row was asked about', () => {
    // A field-wide explanation of an item rule has no row to name, so the honest answer is that
    // the rule did not decide the binding, so never borrow the first row's status for it.
    const compiled: CompiledSchema = {
      ...COMPILED,
      schemaId: 'explain_row_status_field_wide',
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_id' },
          fields: [
            { fieldId: 'f_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [{ ...SERVER_ITEM_RULE, evaluateOn: 'client' }],
    };
    const session = createEngine(compiled, {
      input: {
        values: {
          f_rows: [
            { f_id: 'r_0', f_qty: 1 },
            { f_id: 'r_1', f_qty: 0 },
          ],
        },
        overlay: OPEN,
      },
      ports: {},
    });
    expect(session.report().rules.map((result) => [result.rowKey, result.status])).toEqual([
      ['r_0', 'PASS'],
      ['r_1', 'FAIL'],
    ]);
    expect(session.explainField('f_qty').rules[0]?.status).toBe('UNKNOWN');
    expect(session.explainField('f_qty', 'r_0').rules[0]?.status).toBe('PASS');
    expect(session.explainField('f_qty', 'r_1').rules[0]?.status).toBe('FAIL');
  });
});
