import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyBuiltin,
  ARITHMETIC_OPERATORS,
  asDecimalString,
  BUILTIN_OPERATORS,
  COMPARISON_OPERATORS,
  divideRoundDecimal,
  DEFERRED,
  evaluate,
  EXPR_OPERATORS,
  IMPLEMENTED_OPERATORS,
  parseRestrictedJson,
  UNKNOWN,
} from '@azx-pbc/axiom-runtime';
import { WALKING_SKELETON_BUILTINS } from '@azx-pbc/axiom-runtime/docs';
import type { WireValue } from '@azx-pbc/axiom-runtime';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

describe('walking-skeleton builtin registry', () => {
  it('declares a signature, a doc line and two examples for every built-in', () => {
    expect(WALKING_SKELETON_BUILTINS.length).toBeGreaterThan(0);
    for (const builtin of WALKING_SKELETON_BUILTINS) {
      expect(builtin.signature, builtin.name).toMatch(new RegExp(`^${builtin.name}\\(`));
      expect(builtin.summary.length, builtin.name).toBeGreaterThan(10);
      expect(builtin.resultOnUndetermined.length, builtin.name).toBeGreaterThan(10);
      expect(builtin.examples.length, builtin.name).toBeGreaterThanOrEqual(2);
    }
  });

  it('documents an undetermined input for every built-in', () => {
    for (const builtin of WALKING_SKELETON_BUILTINS) {
      const undetermined = builtin.examples.filter(
        (example) => example.expected === 'UNKNOWN' || example.expected === 'DEFERRED',
      );
      expect(undetermined.length, builtin.name).toBeGreaterThanOrEqual(1);
    }
  });

  it('registers only names from the closed operator set', () => {
    const closed = new Set<string>(EXPR_OPERATORS);
    for (const builtin of WALKING_SKELETON_BUILTINS) {
      expect(closed.has(builtin.name), builtin.name).toBe(true);
    }
    expect(new Set(WALKING_SKELETON_BUILTINS.map((builtin) => builtin.name)).size).toBe(
      WALKING_SKELETON_BUILTINS.length,
    );
  });

  it('documents exactly the implemented operator set', () => {
    // The reference claims to list every operator the runtime answers. A name added to
    // `ImplementedOperator` without a registry entry, or a registry entry for a name the
    // evaluator does not answer, is a coverage hole rather than a documentation choice.
    expect(WALKING_SKELETON_BUILTINS.map((builtin) => builtin.name).toSorted()).toEqual(
      [...IMPLEMENTED_OPERATORS].toSorted(),
    );
  });

  it('answers no operator the callable registry does not declare', () => {
    // `applyBuiltin` is reached from a compiled `call` node, whose `op` the compiler admits only
    // from the built-in registry. A name the evaluator answers and that registry does not declare
    // is therefore a call no document may write and no reference page can describe.
    const declared = new Set<string>(BUILTIN_OPERATORS);
    expect(IMPLEMENTED_OPERATORS.filter((name) => !declared.has(name))).toEqual([]);
  });

  it('agrees with every operator enum in the closed metaschema', () => {
    // The metaschema duplicates the operator vocabulary so a document can be validated
    // without the runtime. These three assertions are the drift gate for that duplicate:
    // each family, and the union the metaschema states separately, must match the tuples
    // the runtime derives its unions from.
    const metaschema = parseRestrictedJson(
      readFileSync(path.join(repoRoot, 'spec/metaschema/schema.v1.json'), 'utf8'),
    ) as {
      $defs: {
        operator: { enum: readonly string[] };
        callOperator: { enum: readonly string[] };
        compareOperator: { enum: readonly string[] };
      };
    };
    const { operator, callOperator, compareOperator } = metaschema.$defs;
    expect([...COMPARISON_OPERATORS].toSorted()).toEqual([...compareOperator.enum].toSorted());
    expect([...ARITHMETIC_OPERATORS, ...BUILTIN_OPERATORS].toSorted()).toEqual(
      [...callOperator.enum].toSorted(),
    );
    expect([...EXPR_OPERATORS].toSorted()).toEqual([...operator.enum].toSorted());
    expect([...callOperator.enum, ...compareOperator.enum].toSorted()).toEqual(
      [...operator.enum].toSorted(),
    );
  });
});

describe('applyBuiltin', () => {
  const money = (minor: string): WireValue => ({ minor, currency: 'AUD', scale: 2 });

  it('sums a list and keeps an empty list at zero', () => {
    expect(applyBuiltin('sum', [[]])).toBe('0');
    expect(applyBuiltin('sum', [[asDecimalString('1.5'), asDecimalString('2.5')]])).toBe('4');
  });

  it('propagates an undetermined operand', () => {
    expect(applyBuiltin('sum', [UNKNOWN])).toBe(UNKNOWN);
    expect(applyBuiltin('money_from_minor', [UNKNOWN, 'AUD', 2, 'half_up'])).toBe(UNKNOWN);
    expect(applyBuiltin('add_days', [DEFERRED, 1])).toBe(DEFERRED);
    expect(applyBuiltin('money_minor', [UNKNOWN])).toBe(UNKNOWN);
  });

  it('converts money both ways', () => {
    expect(applyBuiltin('money_minor', [money('1050')])).toBe('1050');
    expect(applyBuiltin('money_from_minor', ['1050', 'AUD', 2, 'half_up'])).toEqual(money('1050'));
  });

  it('shifts and measures civil dates', () => {
    expect(applyBuiltin('add_days', ['2026-01-31', 1])).toBe('2026-02-01');
    expect(applyBuiltin('add_months', ['2026-01-31', 1])).toBe('2026-02-28');
    expect(applyBuiltin('days_between', ['2026-01-31', '2026-03-01'])).toBe(29);
    expect(applyBuiltin('months_between', ['2026-01-31', '2026-04-30'])).toBe(3);
  });

  it('refuses a wrong arity and a wrong type', () => {
    expect(() => applyBuiltin('money_from_minor', ['1', 'AUD'])).toThrow(/arguments/);
    expect(() => applyBuiltin('add_days', ['2026-02-30', 1])).toThrow(/civil date/);
    expect(() => applyBuiltin('money_minor', [{ minor: '2', currency: 'usd', scale: 2 }])).toThrow(
      /currency/,
    );
  });

  it('refuses a name it does not implement at the evaluator seam', () => {
    // The dispatch type only admits implemented names, so the refusal lives where a
    // compiled artifact can still name an operator whose runtime behaviour is not here.
    const report = evaluate(
      {
        schemaId: 's_unimplemented',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_amount', primitive: 'decimal' }],
        rules: [
          {
            ruleId: 'r_gate_check',
            kind: 'validate',
            scope: 'field',
            evaluateOn: 'client',
            fieldId: 'f_amount',
            messageKey: 'validate.amount',
            severity: 'block',
            expr: {
              kind: 'call',
              op: 'rule_ok',
              args: [{ kind: 'literal', domain: 'string', value: 'r_other' }],
            },
          },
        ],
      },
      { values: { f_amount: '1.5' } },
      {},
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_gate_check' }),
    );
  });
});

describe('applyBuiltin operand refusals', () => {
  it('refuses a rounding mode outside the six named modes', () => {
    expect(() => applyBuiltin('money_from_minor', ['1.5', 'AUD', 2, 'bankers' as never])).toThrow(
      /rounding mode/,
    );
  });

  it('refuses an operand outside each signature', () => {
    expect(() => applyBuiltin('money_minor', ['1050'])).toThrow(/money operand/);
    expect(() => applyBuiltin('add_days', [1, 1])).toThrow(/text operand/);
    expect(() => applyBuiltin('sum', ['text'])).toThrow(/requires a list/);
    expect(() => applyBuiltin('sum', [[Number.MAX_SAFE_INTEGER + 1]])).toThrow(
      /exact decimal operand/,
    );
    expect(() => applyBuiltin('sum', [['-0']])).toThrow(/canonical decimal/);
  });

  it('holds division-then-round to the result budget, not the operand budget', () => {
    // A wide operand is admitted; the result is what the 34-digit budget governs.
    const wide = '1'.repeat(35);
    // 35 ones divided by 2 still needs 35 significant digits, so the result fails.
    expect(() =>
      divideRoundDecimal(asDecimalString(wide), asDecimalString('2'), 2, 'half_up'),
    ).toThrow(/significant digits/);
    // One over 35 ones rounds to zero at two decimal places, which fits the result budget.
    expect(divideRoundDecimal(asDecimalString('1'), asDecimalString(wide), 2, 'half_up')).toBe('0');
  });
});

/**
 * The four string primitives, at the boundaries their implementations encode: code points versus
 * UTF-16 units, the exact ASCII letter ranges, and the six ASCII whitespace code points. A test
 * that only uses `a` and `A` cannot tell a correct range from one that clips its own endpoint.
 */
describe('string primitives at their boundaries', () => {
  it('counts code points, including a BMP unit above the surrogate range', () => {
    expect(applyBuiltin('len', [''])).toBe(0);
    expect(applyBuiltin('len', ['a'])).toBe(1);
    // U+FFFF is one UTF-16 unit and not a surrogate; a `>= 0xffff` step would skip it.
    expect(applyBuiltin('len', ['\uFFFFa'])).toBe(2);
    expect(applyBuiltin('len', ['\u{1F600}'])).toBe(1);
    expect(applyBuiltin('len', ['a\u{1F600}b'])).toBe(3);
  });

  it('maps ASCII case only, keeping both range endpoints', () => {
    expect(applyBuiltin('lower', ['@AZ[`'])).toBe('@az[`');
    expect(applyBuiltin('upper', ['@az{`'])).toBe('@AZ{`');
    // A no-break space and an accented letter are not ASCII case.
    expect(applyBuiltin('lower', ['\u00a0ÄZ'])).toBe('\u00a0Äz');
    expect(applyBuiltin('upper', ['\u00a0äZ'])).toBe('\u00a0äZ');
  });

  it('trims exactly the six ASCII whitespace code points, at both ends', () => {
    expect(applyBuiltin('trim', [' \t\n\v\f\rAB \t\n\v\f\r'])).toBe('AB');
    expect(applyBuiltin('trim', ['\u00a0AB\u00a0'])).toBe('\u00a0AB\u00a0');
    expect(applyBuiltin('trim', ['\u2003AB\u2003'])).toBe('\u2003AB\u2003');
    expect(applyBuiltin('trim', ['\t \n'])).toBe('');
  });
});
