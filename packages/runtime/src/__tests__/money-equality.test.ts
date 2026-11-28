import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { EvaluationInput, ExpressionDeclarations, MoneyValue } from '@azx-pbc/axiom-runtime';

/**
 * `MODEL-2.1.5`: comparison requires identical currency and scale. Money carries its spelling in
 * the value, so two amounts that state different currencies or scales are not comparable values —
 * the language refuses the comparison rather than answering `FAIL` or `PASS` from the wire shape.
 *
 * `<`, `distinct` and `is_unique` already refuse a mixed pair through `compareMoney`/
 * `observeEquality`. `==` and `!=` must give the same answer, because a rule that blocks on
 * `a == b` would otherwise seal a decision the language refused to make everywhere else.
 *
 * The roots are unpinned on purpose: a declared money field pair is caught by the compiler, while
 * a context root, a lookup output column and an `if` of two money branches reach evaluation with
 * only the value's own spelling to read.
 */

/** Two money context roots whose declarations pin no currency or scale. */
const DECLARATIONS: ExpressionDeclarations = {
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  context: {
    roots: [
      { path: 'a', primitive: 'money' },
      { path: 'b', primitive: 'money' },
    ],
  },
};

function evaluate(source: string, a: MoneyValue, b: MoneyValue): ReturnType<typeof evaluateExpr> {
  // A record with the one declared field, so the expression has a declared record to typecheck
  // against; the context roots are what the expression reads.
  const input: EvaluationInput = { values: { f_note: 'x' }, context: { a, b } };
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) {
    throw new Error(
      `\`${source}\` was refused: ${compiled.diagnostics
        .map((entry) => `${entry.code} ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return evaluateExpr(compiled.expression, input, {});
}

function outcomeOf(source: string, a: MoneyValue, b: MoneyValue): string {
  const result = evaluate(source, a, b);
  if (result.kind !== 'outcome') {
    throw new Error(`expected an outcome, got ${result.kind}`);
  }
  return result.outcome;
}

/** The refusal an evaluation raised, as the report's data states it. */
function refusalOf(
  source: string,
  a: MoneyValue,
  b: MoneyValue,
): { readonly code: string; readonly detail: unknown } {
  const result = evaluate(source, a, b);
  if (result.kind !== 'failed') {
    throw new Error(`expected the evaluation to fail, got ${result.kind}`);
  }
  return {
    code: result.diagnostic.code,
    detail: result.diagnostic.params?.['detail'],
  };
}

const aud = (minor: string, scale = 2): MoneyValue => ({ minor, currency: 'AUD', scale });
const nzd = (minor: string, scale = 2): MoneyValue => ({ minor, currency: 'NZD', scale });

describe('money equality refuses a pair the language cannot compare', () => {
  it.each([
    { label: 'a different currency', left: aud('100'), right: nzd('100') },
    { label: 'a different scale', left: aud('100', 2), right: aud('100', 0) },
  ])('refuses a pair with $label through both `==` and `!=`', ({ left, right }) => {
    for (const source of ['context.a == context.b', 'context.a != context.b']) {
      const refusal = refusalOf(source, left, right);
      expect(refusal.code, source).toBe('ENGINE_ERROR');
      expect(String(refusal.detail), source).toContain(
        'money operands differ in currency or scale',
      );
    }
  });

  it('answers the same refusal `<` and `distinct` already give for the pair', () => {
    const left = aud('100');
    const right = nzd('100');
    for (const source of [
      'context.a == context.b',
      'context.a != context.b',
      'context.a < context.b',
      'distinct([context.a, context.b]) == [context.a]',
    ]) {
      expect(refusalOf(source, left, right).code, source).toBe('ENGINE_ERROR');
    }
  });

  it('compares two amounts of one currency and scale', () => {
    expect(outcomeOf('context.a == context.b', aud('100'), aud('100'))).toBe('PASS');
    expect(outcomeOf('context.a == context.b', aud('100'), aud('200'))).toBe('FAIL');
    expect(outcomeOf('context.a != context.b', aud('100'), aud('100'))).toBe('FAIL');
    expect(outcomeOf('context.a != context.b', aud('100'), aud('200'))).toBe('PASS');
  });

  it('keeps the empty value equal only to the empty value', () => {
    // `EXPR-5.1.12`: equality is the one comparison with a `null` case, and `null` is a value
    // of its own rather than an amount in every currency.
    expect(outcomeOf('context.a == null', aud('100'), aud('100'))).toBe('FAIL');
    expect(outcomeOf('null == null', aud('100'), aud('100'))).toBe('PASS');
  });
});
