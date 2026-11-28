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

describe('an explanation of one row', () => {
  it('states UNKNOWN when no result names the row it was asked about', () => {
    const session = createEngine(COMPILED, {
      input: {
        values: { f_rows: [{ f_id: 'r_0', f_qty: 1 }] },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    // The device deferred the server rule, so its contribution names no row.
    expect(session.report().rules.map((result) => [result.status, result.rowKey])).toEqual([
      ['DEFERRED', undefined],
    ]);
    const explanation = session.explainField('f_qty', 'r_0');
    const rule = explanation.rules.find((entry) => entry.ruleId === 'r_qty');
    expect(rule?.status).toBe('UNKNOWN');
  });
});
