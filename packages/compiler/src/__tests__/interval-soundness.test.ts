import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';

/**
 * An interval claim agrees with what the rule decides.
 *
 * `values/interval.ts`, `orderTruth` for `<` reads three facts off the two ranges: `left.max`
 * against `right.min` buys "always true", and `left.min` against `right.max` buys "always false".
 * Reading "always false" out of `left.max > right.min` is unsound: two overlapping ranges satisfy
 * it and still hold for some pair of values. A false claim of this kind tells an author to delete
 * a correct rule, so each case is paired with evaluation of the same rule over values the
 * declarations admit.
 */

const MESSAGES = {
  m: { en: 'A message.' },
  'm.low': { en: 'Too low.' },
  'm.high': { en: 'Too high.' },
} as const;

function bounded(fieldId: string, minimum: number, maximum: number): unknown {
  return {
    fieldId,
    primitive: 'integer',
    control: 'integer',
    minimum,
    maximum,
    minimumMessageKey: 'm.low',
    maximumMessageKey: 'm.high',
  };
}

/** Two overlapping ranges: `f_a` is 1..10 and `f_b` is 5..20, so neither order is fixed. */
const OVERLAP: readonly unknown[] = [bounded('f_a', 1, 10), bounded('f_b', 5, 20)];

function document(expr: string, fields: readonly unknown[]): string {
  return JSON.stringify({
    schemaId: 'interval_soundness_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: MESSAGES,
    rules: [
      {
        ruleId: 'r_order',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_a',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm',
        expr,
      },
    ],
  });
}

function compileWith(expr: string, fields: readonly unknown[] = OVERLAP) {
  const result = compile(document(expr, fields));
  if (!result.ok) {
    throw new Error(
      `the document was refused: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return result;
}

/** What the compiler's own sentence claims, read back as a truth value. */
function claimedTruth(detail: string): boolean | undefined {
  if (detail.includes('always false') || detail.includes('can never be true')) return false;
  if (detail.includes('always true') || detail.includes('can never be false')) return true;
  return undefined;
}

function falseClaims(expr: string, fields: readonly unknown[] = OVERLAP): readonly string[] {
  return compileWith(expr, fields)
    .warnings.filter((warning) => claimedTruth(warning.detail) === false)
    .map((warning) => `${warning.code}: ${warning.detail}`);
}

describe('the rule both outcomes are reachable under the declarations', () => {
  it('passes at the low end of one range against the high end of the other', () => {
    const report = evaluate(compileWith('f_a < f_b').schema, { values: { f_a: 1, f_b: 20 } }, {});
    expect(report.rules.find((rule) => rule.ruleId === 'r_order')?.status).toBe('PASS');
  });

  it('fails at the high end of one range against the low end of the other', () => {
    const report = evaluate(compileWith('f_a < f_b').schema, { values: { f_a: 10, f_b: 5 } }, {});
    expect(report.rules.find((rule) => rule.ruleId === 'r_order')?.status).toBe('FAIL');
  });

  it('passes `f_a > 5` at the top of the field range', () => {
    const report = evaluate(compileWith('f_a > 5').schema, { values: { f_a: 10 } }, {});
    expect(report.rules.find((rule) => rule.ruleId === 'r_order')?.status).toBe('PASS');
  });
});

describe('an interval claim agrees with what the rule decides', () => {
  it('does not call `f_a < f_b` always false when the two ranges overlap', () => {
    expect(falseClaims('f_a < f_b')).toEqual([]);
  });

  it('does not call `f_b > f_a` always false when the two ranges overlap', () => {
    expect(falseClaims('f_b > f_a')).toEqual([]);
  });

  it('does not call `f_a <= f_b` always false when the two ranges overlap', () => {
    expect(falseClaims('f_a <= f_b')).toEqual([]);
  });

  it('does not call `f_a < 20` always false when the field is bounded below 20', () => {
    expect(falseClaims('f_a < 20')).toEqual([]);
  });

  // The same branch reached from a literal on one side, which needs no overlapping bounds at all.
  it('does not call `f_a > 5` always false when the field range straddles 5', () => {
    expect(falseClaims('f_a > 5')).toEqual([]);
  });

  it('does not call `5 < f_b` always false when the field range straddles 5', () => {
    expect(falseClaims('5 < f_b')).toEqual([]);
  });

  it('does not call `f_b >= 5` always false, which `<=` already gets right', () => {
    expect(falseClaims('f_b >= 5')).toEqual([]);
  });

  // The declaration path (`compile/expression.ts`, `declarationConditionWarning`) turns the same
  // derived truth into a stronger sentence: the field is never visible.
  it('does not say a field with `visibleWhen: f_a > 5` is never visible', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'interval_soundness_schema',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          bounded('f_a', 1, 10),
          {
            fieldId: 'f_c',
            primitive: 'string',
            control: 'text',
            visibleWhen: 'f_a > 5',
          },
        ],
        messages: MESSAGES,
        rules: [],
      }),
    );
    if (!result.ok) throw new Error('the document was refused');
    expect(
      result.warnings.filter(
        (warning) =>
          warning.detail.includes('never visible') || warning.detail.includes('can never be true'),
      ),
    ).toEqual([]);
  });

  // The sound directions still have to work, or the fix would be "never prove anything".
  it('still proves `f_a < f_b` always true when the ranges are disjoint that way', () => {
    expect(
      compileWith('f_a < f_b', [bounded('f_a', 1, 10), bounded('f_b', 50, 60)])
        .warnings.map((warning) => claimedTruth(warning.detail))
        .filter((truth) => truth !== undefined),
    ).toContain(true);
  });

  it('still proves `f_a < f_b` always false when every value of one is above the other', () => {
    expect(falseClaims('f_a < f_b', [bounded('f_a', 50, 60), bounded('f_b', 1, 10)])).toHaveLength(
      1,
    );
  });
});
