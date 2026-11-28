import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * A predicate count is a fold over outcomes, not a tally of the readable ones.
 *
 * `count(r in f_rows: pred)` is the natural way to write "no line is negative". Counting only
 * the decided `PASS` outcomes would answer `0` when every predicate is unreadable, which
 * passes the rule on a record nobody could read — the fail-open `EXPR-10.2.3` forbids. An
 * undecided element makes the count undecided, and `UNKNOWN` beats `DEFERRED` exactly as it
 * does in every other fold.
 */

const ROWS = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'assigned' },
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
} as const;

const SCHEMA: CompiledSchema = {
  schemaId: 'count_where_fold',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [ROWS],
  messages: {},
  rules: [
    {
      ruleId: 'r_count',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          {
            kind: 'call',
            op: 'count_where',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'r' },
                source: { kind: 'path', path: 'f_rows' },
                predicate: {
                  kind: 'compare',
                  op: '<',
                  args: [
                    { kind: 'path', path: 'r.f_amount' },
                    { kind: 'literal', domain: 'decimal', value: '0' },
                  ],
                },
              },
            ],
          },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      } satisfies ExprNode,
    },
  ],
};

function status(values: Record<string, unknown>): string {
  const report = evaluate(SCHEMA, { values }, {});
  return report.rules[0]?.status ?? 'missing';
}

describe('a predicate count over undecided elements', () => {
  it('answers UNKNOWN, never zero, when every element is unreadable', () => {
    // `f_amount` is null in every row: no negative line can be confirmed, so the rule must
    // not pass on a record nobody could read.
    expect(status({ f_rows: [{ f_amount: null }, { f_amount: null }] })).toBe('UNKNOWN');
  });

  it('counts the decided matches when every element is readable', () => {
    expect(status({ f_rows: [{ f_amount: '1' }, { f_amount: '2' }] })).toBe('PASS');
  });

  it('answers UNKNOWN when one element is unreadable beside decided matches', () => {
    expect(status({ f_rows: [{ f_amount: '1' }, { f_amount: null }] })).toBe('UNKNOWN');
  });
});
