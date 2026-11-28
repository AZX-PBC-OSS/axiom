import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { CallOperator, ExprNode, LiteralDomain, WireValue } from '@azx-pbc/axiom-runtime';
import { constantOf } from '../expr/lint.js';

/**
 * The folder is only right when it answers what evaluation answers.
 *
 * Every generated expression has literal leaves and an operator the folder claims to understand.
 * The evaluator is the independent oracle: it parses no declarations here, so the two sides can
 * disagree only about the arithmetic or comparison the folder performs. A value difference is a
 * fold bug, not a test fixture.
 */

function literal(domain: LiteralDomain, value: WireValue): ExprNode {
  return { kind: 'literal', domain, value };
}

function call(op: CallOperator, args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

const intLiteral = fc.integer({ min: -50, max: 50 }).map((value) => literal('integer', value));
const decimalLiteral = fc
  .constantFrom('1.5', '-2.25', '0', '10', '0.001')
  .map((value) => literal('decimal', value));
const stringLiteral = fc
  .constantFrom('', 'a', 'abc', 'Zebra', 'naïve')
  .map((value) => literal('string', value));
const dateLiteral = fc
  .constantFrom('2026-01-01', '2024-02-29', '1999-12-31')
  .map((value) => literal('date', value));
const booleanLiteral = fc.boolean().map((value) => literal('boolean', value));

function integerExpr(depth: number): fc.Arbitrary<ExprNode> {
  if (depth <= 0) return intLiteral;
  const smaller = integerExpr(depth - 1);
  return fc.oneof(
    intLiteral,
    fc.tuple(smaller, smaller).map(([left, right]) => call('+', [left, right])),
    fc.tuple(smaller, smaller).map(([left, right]) => call('-', [left, right])),
    fc.tuple(smaller, smaller).map(([left, right]) => call('*', [left, right])),
    fc.tuple(smaller).map(([only]) => call('abs', [only])),
    fc
      .tuple(smaller, fc.integer({ min: 1, max: 9 }))
      .map(([left, divisor]) => call('//', [left, literal('integer', divisor)])),
    fc
      .tuple(smaller, fc.integer({ min: 1, max: 9 }))
      .map(([left, divisor]) => call('%', [left, literal('integer', divisor)])),
    fc
      .tuple(smaller, fc.constantFrom(-9, -2, 1, 3, 9))
      .map(([left, divisor]) => call('/', [left, literal('integer', divisor)])),
    stringLiteral.map((text) => call('len', [text])),
    dateLiteral.map((date) => call('year', [date])),
    dateLiteral.map((date) => call('month', [date])),
    dateLiteral.map((date) => call('day', [date])),
    fc.tuple(booleanExpr(depth - 1), smaller, smaller).map(([condition, thenNode, elseNode]) => ({
      kind: 'if' as const,
      args: [condition, thenNode, elseNode] as const,
    })),
    fc.tuple(smaller, smaller).map(([left, right]) => ({
      kind: 'coalesce' as const,
      args: [left, literal('null', null), right] as const,
    })),
  );
}

function decimalExpr(depth: number): fc.Arbitrary<ExprNode> {
  if (depth <= 0) return decimalLiteral;
  const smaller = decimalExpr(depth - 1);
  return fc.oneof(
    decimalLiteral,
    integerExpr(depth - 1).map((integer) => call('to_decimal', [integer])),
    fc.tuple(smaller).map(([only]) => call('abs', [only])),
    fc.tuple(smaller, smaller).map(([left, right]) => call('+', [left, right])),
    fc.tuple(smaller, smaller).map(([left, right]) => call('-', [left, right])),
    fc.tuple(smaller, smaller).map(([left, right]) => call('*', [left, right])),
    fc
      .tuple(smaller, fc.constantFrom('-2.25', '-1', '0.5', '1.5', '10'))
      .map(([left, divisor]) => call('/', [left, literal('decimal', divisor)])),
  );
}

function stringExpr(depth: number): fc.Arbitrary<ExprNode> {
  if (depth <= 0) return stringLiteral;
  return fc.oneof(
    stringLiteral,
    fc.tuple(stringLiteral, stringLiteral).map(([left, right]) => call('+', [left, right])),
    integerExpr(depth - 1).map((integer) => call('to_string', [integer])),
    decimalExpr(depth - 1).map((decimal) => call('to_string', [decimal])),
    booleanLiteral.map((value) => call('to_string', [value])),
  );
}

function booleanExpr(depth: number): fc.Arbitrary<ExprNode> {
  if (depth <= 0) return booleanLiteral;
  const integers = integerExpr(depth - 1);
  const decimals = decimalExpr(depth - 1);
  const strings = stringExpr(depth - 1);
  const comparison = fc
    .tuple(
      fc.constantFrom('==', '!=', '<', '<=', '>', '>=') as fc.Arbitrary<
        '==' | '!=' | '<' | '<=' | '>' | '>='
      >,
      integers,
      integers,
    )
    .map(([op, left, right]) => ({ kind: 'compare' as const, op, args: [left, right] as const }));
  const decimalComparison = fc
    .tuple(fc.constantFrom('==', '<', '>=') as fc.Arbitrary<'==' | '<' | '>='>, decimals, decimals)
    .map(([op, left, right]) => ({ kind: 'compare' as const, op, args: [left, right] as const }));
  const stringComparison = fc
    .tuple(fc.constantFrom('==', '!=') as fc.Arbitrary<'==' | '!='>, strings, strings)
    .map(([op, left, right]) => ({ kind: 'compare' as const, op, args: [left, right] as const }));
  return fc.oneof(
    booleanLiteral,
    comparison,
    decimalComparison,
    stringComparison,
    fc.tuple(strings, stringLiteral).map(([text, part]) => call('starts_with', [text, part])),
    fc.tuple(strings, stringLiteral).map(([text, part]) => call('ends_with', [text, part])),
    fc.tuple(strings, stringLiteral).map(([text, part]) => call('contains', [text, part])),
    fc
      .tuple(integers, integers, integers)
      .map(([value, low, high]) => call('between', [value, low, high])),
    fc
      .tuple(booleanLiteral, booleanLiteral)
      .map(([left, right]) => ({ kind: 'and' as const, args: [left, right] as const })),
    fc
      .tuple(booleanLiteral, booleanLiteral)
      .map(([left, right]) => ({ kind: 'or' as const, args: [left, right] as const })),
    booleanLiteral.map((only) => ({ kind: 'not' as const, args: [only] as const })),
  );
}

function evaluated(node: ExprNode) {
  return evaluateExpr({ exprVersion: 1, expr: node, declarations: { fields: [] } }, { values: {} });
}

describe('folding a literal expression equals evaluating it', () => {
  it.each([
    ['integer', integerExpr(3)],
    ['decimal', decimalExpr(3)],
    ['string', stringExpr(3)],
    ['boolean', booleanExpr(3)],
  ] as const)('holds over %s expressions', (_label, arbitrary) => {
    fc.assert(
      fc.property(arbitrary, (node) => {
        const folded = constantOf(node);
        const result = evaluated(node);
        if (result.kind === 'failed') {
          // The evaluator refused this literal expression — an operand outside the operator's
          // signature, or a product past the significant-digit budget — so the folder stating
          // no constant is the same answer, not a disagreement.
          expect(folded, JSON.stringify(node)).toBeUndefined();
          return;
        }
        expect(folded, JSON.stringify(node)).toBeDefined();
        expect(folded?.value, JSON.stringify(node)).toBe(result.value);
      }),
      { numRuns: 200, seed: 20261124 },
    );
  });
});
