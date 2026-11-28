import { describe, expect, it } from 'vitest';
import { createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The one row-identity contract, `spec/semantics/identity-v1.md`.
 *
 * A row-addressed question is answered per row when the array's identity reconciles. When it
 * cannot, the answer is a *named* identity failure — never an undifferentiated `ENGINE_ERROR`
 * with no cause. A duplicate key is data the record carries, so it is reported per row rather
 * than refused at open: the user can then repair it in the form.
 */

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

function itemRuleSchema(): CompiledSchema {
  return {
    schemaId: 'row_identity_contract',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.row',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: '$it.f_qty' },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
    ],
  };
}

function assignedSchema(): CompiledSchema {
  return {
    schemaId: 'row_identity_assigned',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ],
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.row',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: '$it.f_qty' },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
    ],
  };
}

describe('one row-identity contract', () => {
  it('reports a duplicate natural key as a per-row failure naming the key', () => {
    const report = evaluate(
      itemRuleSchema(),
      {
        values: {
          f_rows: [
            { f_key: 'a', f_qty: 1 },
            { f_key: 'a', f_qty: 2 },
          ],
        },
      },
      {},
    );
    const results = report.rules.filter((rule) => rule.ruleId === 'r_qty');
    // Two rows share one key, so the array names one row twice. The failure is representable as
    // data: one result per offending row, each naming the key the record carries.
    expect(results.map((result) => [result.status, result.rowKey])).toEqual([
      ['FAIL', 'a'],
      ['FAIL', 'a'],
    ]);
    const identity = report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY');
    expect(identity).toHaveLength(1);
    expect(identity[0]).toMatchObject({ fieldId: 'f_rows', rowKey: 'a' });
    expect(identity[0]?.params).toMatchObject({ reason: 'duplicate', rowKey: 'a' });
    // No undifferentiated engine error carries the same cause.
    expect(report.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINE_ERROR')).toBe(false);
  });

  it('opens a session over a duplicate natural key and reports the same per-row failure', () => {
    const session = createEngine(itemRuleSchema(), {
      input: {
        values: {
          f_rows: [
            { f_key: 'a', f_qty: 1 },
            { f_key: 'a', f_qty: 2 },
          ],
        },
        overlay: OPEN,
      },
    });
    const report = session.report();
    expect(
      report.rules
        .filter((rule) => rule.ruleId === 'r_qty')
        .map((result) => [result.status, result.rowKey]),
    ).toEqual([
      ['FAIL', 'a'],
      ['FAIL', 'a'],
    ]);
    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY'),
    ).toHaveLength(1);
  });

  it('names an unreconciled assigned array once against the array, not as an engine error', () => {
    const report = evaluate(assignedSchema(), { values: { f_rows: [{ f_qty: 2 }] } }, {});
    const results = report.rules.filter((rule) => rule.ruleId === 'r_qty');
    // No manifest exists, so no row can be named: the honest answer is one undecided result
    // against the array, with a cause that says which array and why.
    expect(results).toHaveLength(1);
    expect(results[0]?.status).toBe('UNKNOWN');
    expect(results[0]?.rowKey).toBeUndefined();
    const identity = report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY');
    expect(identity).toHaveLength(1);
    expect(identity[0]).toMatchObject({ fieldId: 'f_rows' });
    expect(identity[0]?.params).toMatchObject({ reason: 'unreconciled' });
    expect(report.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINE_ERROR')).toBe(false);
  });
});
