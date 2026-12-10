import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  ExprEvaluation,
  ExprNode,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import { BudgetExceededError, NodeLedger, STANDALONE_BUDGET } from '../eval/budget.js';

/**
 * The element ledger charges a nesting's product against the source ceiling, `EXPR-17.1.1`.
 *
 * A per-source cap alone left the product of a nesting unbounded: 900 rows of 900 marks is
 * 810,000 materialised elements (measured at 967 ms), and every inner source is itself legal.
 * The ceiling admits that shape, so it must succeed; 1,200 rows of 1,200 marks is 1,440,000
 * elements, above the 1,000,000-element ceiling, and must be refused. The charge applies only to
 * a comprehension inside another, so two aggregates over one admissible array in one rule are
 * still admitted.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_marks',
          primitive: 'array',
          fields: [{ fieldId: 'f_points', primitive: 'decimal', control: 'decimal' }],
        },
      ],
    },
  ],
};

/** One mark set per row, each mark reading the same legal decimal. */
function rowsOf(rows: number, marks: number): readonly Record<string, unknown>[] {
  return Array.from({ length: rows }, (_, row) => ({
    f_code: `R${String(row)}`,
    f_marks: Array.from({ length: marks }, () => ({ f_points: '1' })),
  }));
}

/**
 * The same shape with one mark set shared by every row, so an over-ceiling case costs a few
 * thousand objects rather than millions while the evaluator still binds every row's elements.
 */
function sharedMarkRows(rows: number, marks: number): readonly Record<string, unknown>[] {
  const shared = Array.from({ length: marks }, () => ({ f_points: '1' }));
  return Array.from({ length: rows }, (_, row) => ({
    f_code: `R${String(row)}`,
    f_marks: shared,
  }));
}

const NESTED_SUM = 'count_where(r in f_rows: sum(m in r.f_marks: m.f_points) > decimal "0")';

function evaluateSource(source: string, values: Readonly<Record<string, unknown>>): ExprEvaluation {
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${compiled.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return evaluateExpr(compiled.expression, { values }, {});
}

/** One rule with two whole-array folds, so both read the same declared rows in one pass. */
function twoAggregatesArtifact(): CompiledSchema {
  const path = (value: string): ExprNode => ({ kind: 'path', path: value });
  return {
    schemaId: 'element_budget_two_aggregates',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_two_folds',
        kind: 'validate',
        scope: 'array',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.amounts',
        expr: {
          kind: 'and',
          args: [
            {
              kind: 'compare',
              op: '>',
              args: [
                {
                  kind: 'call',
                  op: 'sum',
                  args: [
                    {
                      kind: 'comprehension',
                      binder: { name: 'x' },
                      source: path('f_rows'),
                      valueExpr: path('x.f_amount'),
                    },
                  ],
                },
                { kind: 'literal', domain: 'decimal', value: '0' },
              ],
            },
            {
              kind: 'compare',
              op: '==',
              args: [
                {
                  kind: 'call',
                  op: 'count_where',
                  args: [
                    {
                      kind: 'comprehension',
                      binder: { name: 'x' },
                      source: path('f_rows'),
                      predicate: {
                        kind: 'compare',
                        op: '>',
                        args: [
                          path('x.f_amount'),
                          { kind: 'literal', domain: 'integer', value: 0 },
                        ],
                      },
                    },
                  ],
                },
                { kind: 'literal', domain: 'integer', value: 30_000 },
              ],
            },
          ],
        },
      },
    ],
  };
}

describe('the element ledger charges a nesting against the source ceiling', () => {
  // A hang guard, not a latency budget: 1,200 × 1,200 and 900 × 900 nested folds take about 23 s
  // and 27 s under V8 coverage on an idle host, so a tighter bound reported a loaded runner as a
  // hang instead of a charge that stopped working.
  it('refuses a nesting whose product crosses the 1,000,000-element ceiling', {
    timeout: 180_000,
  }, () => {
    // 1,200 rows × 1,200 marks = 1,440,000 materialised inner elements, above the ceiling
    // `EXPR-17.1.1` states. Each inner source is 1,200, comfortably inside the 10,000 floor,
    // so only the cumulative charge can refuse this. `any` stops each inner fold after one
    // element, which keeps the node spend near zero: if the refusal names a node limit, the
    // charge is not doing the work.
    const result = evaluateSource('count_where(r in f_rows: any(m in r.f_marks: true))', {
      f_rows: sharedMarkRows(1_200, 1_200),
    });

    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostic.code).toBe('COST_BUDGET_EXCEEDED');
    expect(result.diagnostic.params).toEqual({
      limit: 1_000_000,
      dimension: 'comprehension_elements',
      detail:
        'nested comprehensions materialised more elements than this rule allows (limit 1000000)',
    });
  });

  it('admits the measured 900 × 900 nesting the ceiling covers', { timeout: 180_000 }, () => {
    // The reproduction shape: 900 rows of 900 marks, 810,000 inner elements, inside the
    // 1,000,000-element ceiling. It must evaluate rather than be refused. Measured at
    // 967 ms before the charge and 980 ms with it, evaluate-only on this machine; the
    // charge is 900 increments, so it is inside the run-to-run noise.
    const result = evaluateSource(NESTED_SUM, { f_rows: rowsOf(900, 900) });

    expect(result.kind).toBe('value');
    if (result.kind !== 'value') return;
    expect(result.value).toBe(900);
  });

  it('admits two aggregates over one admissible array in a single rule', () => {
    // The two folds read 30,000 + 30,000 elements, but neither is nested: each reads the array
    // the artifact declares once. Charging every element an aggregate reads would refuse this
    // legal artifact, which is the caveat the nested-only charge exists to avoid.
    const report = evaluate(
      twoAggregatesArtifact(),
      {
        values: {
          f_rows: Array.from({ length: 30_000 }, (_, row) => ({
            f_code: `R${String(row)}`,
            f_amount: 1,
          })),
        },
      },
      {},
    );

    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED'),
    ).toEqual([]);
    const rule = report.rules.find((result) => result.ruleId === 'r_two_folds');
    expect(rule?.status).toBe('PASS');
  });
});

describe('the element ledger resets at each rule boundary', () => {
  it('restores the interrupted rule and starts a nested rule with its own allowance', () => {
    const budget = STANDALONE_BUDGET;
    const ledger = new NodeLedger(budget);
    const outer = ledger.beginRule();
    // The outermost rule spends its whole element allowance without a refusal: a nesting at
    // the ceiling is admitted, exactly as a single source at the ceiling is.
    ledger.chargeElements(budget.nestedElements);

    // A nested rule starts its own element allowance, so it is not charged to the rule that
    // asked about it.
    const nested = ledger.beginRule();
    ledger.chargeElements(budget.nestedElements);
    ledger.endRule(nested);

    // The outer rule's allowance is now exactly spent, and the refusal names the operation and
    // the limit rather than throwing a string.
    let refusal: unknown;
    try {
      ledger.chargeElements(1);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(BudgetExceededError);
    if (refusal instanceof BudgetExceededError) {
      expect(refusal.dimension).toBe('comprehension_elements');
      expect(refusal.limit).toBe(1_000_000);
      expect(refusal.message).toContain('nested comprehensions');
    }

    // Restoring the completed rule resets the charge with the node allowance, so nothing
    // accumulates across rules or beyond the evaluator that owns this ledger.
    ledger.endRule(outer);
    expect(() => {
      ledger.chargeElements(budget.nestedElements);
    }).not.toThrow();
  });
});
