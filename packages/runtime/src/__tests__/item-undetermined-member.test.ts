import { describe, expect, it } from 'vitest';
import { createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  RuleResult,
} from '@azx-pbc/axiom-runtime';

/**
 * A member a writer could not produce is that member's state, not its row's and not its
 * array's, `spec/semantics/rules-v1.md` `RULES-1.1.10` and `RULES-2.1.15`.
 *
 * The reproduction is the shape an assessment form actually has: an item writer whose operand is
 * missing in one row (so that row's write is `UNKNOWN`) beside an item `required` rule that has
 * nothing to do with the written member. The undecided write must not turn the array's read into
 * an undecided container, because that made the requirement answer once against the array with no
 * `rowKey` and left the report unable to name the incomplete row.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const positive = (member: string): ExprNode => ({
  kind: 'compare',
  op: '>',
  args: [path(`$it.${member}`), integer(0)],
});

const ROW_POINTER: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_label' },
    fields: [
      { fieldId: 'f_label', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
    ],
  },
];

/** A writer whose row `b` cannot produce `f_ok`, and a requirement that reads neither member. */
const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_positive',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_ok',
    evaluateOn: 'client',
    expr: positive('f_qty'),
  },
  {
    ruleId: 'r_qty_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    evaluateOn: 'client',
    expr: TRUE,
  },
];

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return { schemaId: 'item_undetermined_member', schemaVersion: 1, exprVersion: 1, fields, rules };
}

const INPUT: EvaluationInput = {
  values: {
    f_rows: [{ f_label: 'a', f_qty: 1 }, { f_label: 'b' }],
  },
};

function resultsFor(report: EvaluationReport, ruleId: string): readonly RuleResult[] {
  return report.rules.filter((result) => result.ruleId === ruleId);
}

function answeredRows(report: EvaluationReport, ruleId: string): readonly unknown[] {
  return resultsFor(report, ruleId).map(({ rowKey, status }) => [rowKey, status]);
}

describe('an undetermined member value stays the member’s state', () => {
  it('lets an unrelated item rule answer every row from the same array', () => {
    const report = evaluate(schema(ROW_POINTER, RULES), INPUT, {});

    // The writer answers each row on its own: row `a` produced `true`, row `b` has no `f_qty`
    // to compare and therefore no value it may write.
    expect(
      resultsFor(report, 'r_positive').map(({ rowKey, status, value }) => ({
        rowKey,
        status,
        value,
      })),
    ).toEqual([
      { rowKey: 'a', status: 'PASS', value: true },
      { rowKey: 'b', status: 'UNKNOWN', value: null },
    ]);

    // The requirement's own condition is `true` in both rows. The undecided write beside it is
    // that row's `f_ok`, not a fact about `f_qty` and not a fact about the array.
    expect(answeredRows(report, 'r_qty_required')).toEqual([
      ['a', 'PASS'],
      ['b', 'PASS'],
    ]);
    // A collapsed answer was one result with no `rowKey`; the requirement never names the row
    // it cannot read because it read none of them.
    expect(report.diagnostics.filter((entry) => entry.code === 'REQUIRED_UNKNOWN')).toEqual([]);
  });

  it('answers the same per-row results through the stateful engine', () => {
    const stateless = evaluate(schema(ROW_POINTER, RULES), INPUT, {});
    const session = createEngine(schema(ROW_POINTER, RULES), { input: INPUT });
    const stateful = session.report();

    // Both doors answer the shape the same way — and it is the right answer, not merely the
    // same wrong one: the writer decides each row, and the requirement names each row.
    expect(answeredRows(stateful, 'r_positive')).toEqual([
      ['a', 'PASS'],
      ['b', 'UNKNOWN'],
    ]);
    expect(answeredRows(stateful, 'r_qty_required')).toEqual([
      ['a', 'PASS'],
      ['b', 'PASS'],
    ]);
    expect(answeredRows(stateful, 'r_positive')).toEqual(answeredRows(stateless, 'r_positive'));
    expect(answeredRows(stateful, 'r_qty_required')).toEqual(
      answeredRows(stateless, 'r_qty_required'),
    );
    // The two doors agree on the report bytes the contract seals (`ENGINE-7.1.4`).
    expect(stateful.reportHash).toBe(stateless.reportHash);
  });

  it('answers the member its writer could not produce with that row’s own sentinel', () => {
    // The fix must not merely stop the array collapsing: a consumer of the written member has
    // to see row `b`'s `UNKNOWN`, not the absence its removal from the row would state.
    const readBack: CompiledRule = {
      ruleId: 'r_ok_read',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_ok',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.row',
      expr: {
        kind: 'compare',
        op: '==',
        args: [path('$it.f_ok'), { kind: 'literal', domain: 'boolean', value: true }],
      },
    };
    const report = evaluate(schema(ROW_POINTER, [...RULES, readBack]), INPUT, {});
    expect(answeredRows(report, 'r_ok_read')).toEqual([
      ['a', 'PASS'],
      ['b', 'UNKNOWN'],
    ]);
  });

  it('keeps the honest collapse of an array whose rows cannot be named', () => {
    // An assigned array opened without a manifest has no identity authority: no row can be
    // named, so the rule must answer once against the array. The undecided write beside it
    // must not change that into per-row guesses (`IDENT-3.1.2`, `RULES-1.1.10`).
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
        ],
      },
    ];
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_positive',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_ok',
        evaluateOn: 'client',
        expr: positive('f_qty'),
      },
      {
        ruleId: 'r_qty_required',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        evaluateOn: 'client',
        expr: TRUE,
      },
    ];
    const report = evaluate(schema(fields, rules), { values: { f_rows: [{ f_qty: 2 }] } }, {});

    const required = resultsFor(report, 'r_qty_required');
    expect(required).toHaveLength(1);
    expect(required[0]).toMatchObject({ status: 'UNKNOWN', ruleId: 'r_qty_required' });
    expect(required[0]?.rowKey).toBeUndefined();
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'ROW_IDENTITY',
        ruleId: 'r_qty_required',
        fieldId: 'f_rows',
        params: expect.objectContaining({ reason: 'unreconciled' }),
      }),
    );
  });
});
