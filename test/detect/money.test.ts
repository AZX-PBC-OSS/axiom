import { describe, expect, it } from 'vitest';
import { checkSchema, compileExpr } from '@azx-pbc/axiom-compiler';
import {
  applyBuiltin,
  asDecimalString,
  AxiomError,
  compareMoney,
  DEFERRED,
  divideRoundDecimal,
  evaluateExpr,
  moneyAdd,
  moneyFromMinor,
  moneyMinor,
  moneySub,
  multiplyDecimalTexts,
  roundDecimal,
  sameWireValue,
  subtractDecimalTexts,
  sumDecimalTexts,
  toMoneyValue,
  toWireValue,
  UNKNOWN,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  DecimalString,
  EvaluationInput,
  ExprEvaluation,
  ExpressionDeclarations,
  MoneyValue,
  RoundingMode,
  RuntimeValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Detection: is money arithmetic exact and refusal-total?
 *
 * Every assertion below is either an exact canonical result or a raised `ENGINE_ERROR`.
 * There is deliberately no assertion on a JavaScript `number` result: a float artifact in
 * any of these paths is the defect this file exists to catch.
 */

const FEE: CompiledField = {
  fieldId: 'f_fee',
  primitive: 'money',
  control: 'money',
  currency: 'AUD',
  scale: 2,
};
const FEE_OTHER: CompiledField = {
  fieldId: 'f_fee_other',
  primitive: 'money',
  control: 'money',
  currency: 'NZD',
  scale: 2,
};
const DECIMAL: CompiledField = { fieldId: 'f_decimal', primitive: 'decimal', control: 'decimal' };
const DECIMAL_A: CompiledField = { fieldId: 'f_a', primitive: 'decimal', control: 'decimal' };
const DECIMAL_B: CompiledField = { fieldId: 'f_b', primitive: 'decimal', control: 'decimal' };
const INTEGER: CompiledField = { fieldId: 'f_integer', primitive: 'integer', control: 'integer' };
const NUMBERS: CompiledField = {
  fieldId: 'f_numbers',
  primitive: 'array',
  items: { primitive: 'decimal' },
};
const MONIES: CompiledField = {
  fieldId: 'f_monies',
  primitive: 'array',
  items: { primitive: 'money', currency: 'AUD', scale: 2 },
};

const declarations: ExpressionDeclarations = {
  fields: [FEE, FEE_OTHER, DECIMAL, DECIMAL_A, DECIMAL_B, INTEGER, NUMBERS, MONIES],
};

function money(minor: string, currency = 'AUD', scale = 2): MoneyValue {
  return { minor, currency, scale };
}

const AUD_1050 = money('1050');

function dec(text: string): DecimalString {
  return asDecimalString(text);
}

function moneyLiteral(minor: string, currency = 'AUD', scale = 2): string {
  return `money { "minor": "${minor}", "currency": "${currency}", "scale": ${String(scale)} }`;
}

/** The refusal one call raised, failing when it answered instead. */
function refusalOf(read: () => unknown): AxiomError {
  try {
    read();
  } catch (cause) {
    if (cause instanceof AxiomError) return cause;
    throw cause;
  }
  throw new Error('expected an ENGINE_ERROR refusal');
}

function refusalMessage(read: () => unknown): string {
  return refusalOf(read).message;
}

function evaluate(
  source: string,
  input: EvaluationInput = { values: {} },
): ExprEvaluation | { readonly diagnosticCode: string } {
  const compiled = compileExpr(source, declarations);
  if (!compiled.ok) {
    const [first] = compiled.diagnostics;
    return { diagnosticCode: first?.code ?? 'NO_DIAGNOSTIC' };
  }
  return evaluateExpr(compiled.expression, input, {});
}

/** The value one expression produced, failing when it refused or could not decide. */
function valueOf(source: string, input: EvaluationInput = { values: {} }): RuntimeValue {
  const result = evaluate(source, input);
  if ('diagnosticCode' in result) {
    throw new Error(`\`${source}\` did not compile: ${result.diagnosticCode}`);
  }
  if (result.kind === 'failed') throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  return result.value;
}

/** The `ENGINE_ERROR` one expression raised, failing when it decided instead. */
function failureCode(source: string, input: EvaluationInput = { values: {} }): string {
  const result = evaluate(source, input);
  if ('diagnosticCode' in result) throw new Error(`\`${source}\` did not compile`);
  if (result.kind !== 'failed') throw new Error(`\`${source}\` produced ${result.kind}`);
  return result.diagnostic.code;
}

function compileCode(source: string): string {
  return compileRefusal(source).code;
}

/** The first diagnostic one expression was refused with. */
function compileRefusal(source: string): { readonly code: string; readonly detail: string } {
  const compiled = compileExpr(source, declarations);
  if (compiled.ok) throw new Error(`\`${source}\` compiled but should have been refused`);
  const [first] = compiled.diagnostics;
  if (first === undefined) throw new Error(`\`${source}\` was refused with no diagnostic`);
  return first;
}

describe('decimal arithmetic is exact base-10, never binary floating point', () => {
  it('adds 0.1 and 0.2 to exactly 0.3', () => {
    expect(sumDecimalTexts([dec('0.1'), dec('0.2')])).toBe('0.3');
    expect(valueOf('f_a + f_b', { values: { f_a: '0.1', f_b: '0.2' } })).toBe('0.3');
    expect(valueOf(`${moneyLiteral('1050')} == ${moneyLiteral('1050')}`)).toBe(true);
  });

  it('never emits the float artifact 0.30000000000000004', () => {
    const sum = valueOf('f_a + f_b', { values: { f_a: '0.1', f_b: '0.2' } });
    expect(sum).toBe('0.3');
    expect(String(sum)).not.toContain('30000000000000004');
  });

  it('subtracts and multiplies exactly', () => {
    expect(subtractDecimalTexts(dec('0.3'), dec('0.1'))).toBe('0.2');
    expect(multiplyDecimalTexts(dec('0.1'), dec('0.2'))).toBe('0.02');
    expect(valueOf('f_a * f_b', { values: { f_a: '0.1', f_b: '0.2' } })).toBe('0.02');
  });

  it('keeps the exact decimal at the 34-digit boundary and refuses the next result', () => {
    const thirtyFourNines = '9'.repeat(34);
    // 34 nines + 1 is exactly 10^34: one significant digit, so it is representable.
    expect(sumDecimalTexts([dec(thirtyFourNines), dec('1')])).toBe(`1${'0'.repeat(34)}`);
    // 34 nines + 2 needs 35 significant digits: refusal, never a rounded 34-digit answer.
    expect(refusalMessage(() => sumDecimalTexts([dec(thirtyFourNines), dec('2')]))).toMatch(
      /more than 34 significant digits/,
    );
    // A 34-digit product is exact; a 68-digit product has no exact spelling.
    // (10^17 - 1)^2 = 10^34 - 2*10^17 + 1, exactly 34 significant digits.
    expect(multiplyDecimalTexts(dec('9'.repeat(17)), dec('9'.repeat(17)))).toBe(
      '9999999999999999800000000000000001',
    );
    expect(
      refusalMessage(() => multiplyDecimalTexts(dec(thirtyFourNines), dec(thirtyFourNines))),
    ).toMatch(/more than 34 significant digits/);
  });

  it('keeps large money minors exact as integer arithmetic, not decimal budget arithmetic', () => {
    const long = '9'.repeat(40);
    const next = `1${'0'.repeat(40)}`;
    expect(moneyAdd(money(long), money('1'))).toEqual(money(next));
    expect(moneySub(money(next), money('1'))).toEqual(money(long));
    expect(moneyMinor(money(long))).toBe(long);
    // `sum` over money is the fold that replaced `money_sum`; it stays in minor units.
    expect(
      valueOf(`sum([${moneyLiteral(long)}, ${moneyLiteral('1')}, ${moneyLiteral('1')}])`),
    ).toEqual(money(`1${'0'.repeat(39)}1`));
  });
});

describe('negative zero is never a money or decimal result', () => {
  it('normalises a cancelling money subtraction to positive zero', () => {
    expect(moneySub(AUD_1050, AUD_1050)).toEqual(money('0'));
    expect(moneyAdd(money('0'), money('0'))).toEqual(money('0'));
    expect(moneySub(money('0'), money('0')).minor).toBe('0');
  });

  it('rounds a negative amount that reaches zero to positive zero', () => {
    expect(moneyFromMinor(dec('-0.4'), 'AUD', 2, 'half_up').minor).toBe('0');
    expect(moneyFromMinor(dec('-0.4'), 'AUD', 2, 'ceiling').minor).toBe('0');
    expect(roundDecimal(dec('-0.4'), 0, 'ceiling')).toBe('0');
    expect(roundDecimal(dec('-0.4'), 0, 'floor')).toBe('-1');
  });

  it('normalises a -0 scale on the money wire and refuses the -0 spellings', () => {
    const normalised = toMoneyValue({ minor: '0', currency: 'AUD', scale: -0 });
    expect(Object.is(normalised.scale, -0)).toBe(false);
    expect(refusalMessage(() => asDecimalString('-0'))).toMatch(/canonical decimal/);
    expect(refusalMessage(() => toMoneyValue(money('-0')))).toMatch(/canonical integer/);
  });
});

describe('rounding modes are explicit and exact', () => {
  const DECIMAL_ROUNDING: readonly (readonly [string, number, RoundingMode, string])[] = [
    ['2.5', 0, 'up', '3'],
    ['2.5', 0, 'down', '2'],
    ['2.5', 0, 'ceiling', '3'],
    ['2.5', 0, 'floor', '2'],
    ['2.5', 0, 'half_up', '3'],
    ['2.5', 0, 'half_even', '2'],
    ['-2.5', 0, 'up', '-3'],
    ['-2.5', 0, 'down', '-2'],
    ['-2.5', 0, 'ceiling', '-2'],
    ['-2.5', 0, 'floor', '-3'],
    ['-2.5', 0, 'half_up', '-3'],
    ['-2.5', 0, 'half_even', '-2'],
    ['1.005', 2, 'half_up', '1.01'],
    ['1.005', 2, 'half_even', '1'],
    ['13.125', 0, 'half_up', '13'],
    ['13.125', 0, 'ceiling', '14'],
    ['0.005', 2, 'down', '0'],
    ['0.005', 2, 'up', '0.01'],
  ];

  it.each(DECIMAL_ROUNDING)(
    'rounds %s at scale %i with %s to %s',
    (value, scale, mode, expected) => {
      expect(roundDecimal(dec(value), scale, mode)).toBe(expected);
    },
  );

  const MONEY_ROUNDING: readonly (readonly [string, RoundingMode, string])[] = [
    ['52.5', 'up', '53'],
    ['52.5', 'down', '52'],
    ['52.5', 'ceiling', '53'],
    ['52.5', 'floor', '52'],
    ['52.5', 'half_up', '53'],
    ['52.5', 'half_even', '52'],
    ['-52.5', 'up', '-53'],
    ['-52.5', 'down', '-52'],
    ['-52.5', 'ceiling', '-52'],
    ['-52.5', 'floor', '-53'],
    ['-52.5', 'half_up', '-53'],
    ['-52.5', 'half_even', '-52'],
  ];

  it.each(MONEY_ROUNDING)(
    'rounds %s minor units with %s to %s, with no hidden default',
    (value, mode, expected) => {
      expect(moneyFromMinor(dec(value), 'AUD', 2, mode).minor).toBe(expected);
    },
  );

  it('refuses a rounding-mode argument rather than defaulting to half_up', () => {
    // Rounding is the function name now, so a mode argument is a count outside the signature:
    // the call is refused, never silently rounded with the first two arguments. The compiler's
    // sentence must name the three named roundings, or the author is left with only a count.
    const refused = compileRefusal('round(decimal "1.5", 0, "bankers")');
    expect(refused.code).toBe('TYPE_MISMATCH');
    expect(refused.detail).toContain('rounding is the function name');
    expect(refused.detail).toContain('round_up');
    expect(refused.detail).toContain('round_down');
    expect(refused.detail).toContain('round_even');
    expect(refusalMessage(() => applyBuiltin('round', ['1.5', 0, 'bankers']))).toMatch(
      /takes 2 arguments/,
    );
    expect(
      refusalMessage(() => applyBuiltin('money_from_minor', ['1.5', 'AUD', 2, 'bankers'])),
    ).toMatch(/rounding mode/);
  });

  it('refuses a money scale outside the model instead of clamping it', () => {
    for (const scale of [-1, 7]) {
      expect(refusalMessage(() => moneyFromMinor(dec('1'), 'AUD', scale, 'half_up'))).toMatch(
        /scale/,
      );
    }
    expect(refusalMessage(() => moneyFromMinor(dec('1'), 'aud', 2, 'half_up'))).toMatch(/currency/);
  });
});

describe('currency and scale are part of the money value', () => {
  it('refuses add, subtract and order across currencies', () => {
    expect(refusalMessage(() => moneyAdd(AUD_1050, money('1050', 'NZD')))).toMatch(
      /currency or scale/,
    );
    expect(refusalMessage(() => moneySub(AUD_1050, money('1050', 'NZD')))).toMatch(
      /currency or scale/,
    );
    expect(refusalMessage(() => compareMoney(AUD_1050, money('1050', 'NZD')))).toMatch(
      /currency or scale/,
    );
  });

  it('refuses a scale mismatch rather than rescaling', () => {
    expect(refusalMessage(() => moneyAdd(AUD_1050, money('1050', 'AUD', 0)))).toMatch(
      /currency or scale/,
    );
    // Two scales are two money spellings, so comparing them is refused at compile time.
    expect(
      compileCode(`${moneyLiteral('1050', 'AUD', 2)} == ${moneyLiteral('1050', 'AUD', 0)}`),
    ).toBe('TYPE_MISMATCH');
    expect(
      compileCode(`${moneyLiteral('1050', 'AUD', 2)} < ${moneyLiteral('1050', 'AUD', 0)}`),
    ).toBe('TYPE_MISMATCH');
  });

  it('answers equality structurally and refuses ordering across currencies', () => {
    // Equality across two known spellings is a type error, never a structural `false`: the
    // operands are not one domain (`EXPR-6.1.3`). Money values remain structurally distinct.
    expect(compileCode(`${moneyLiteral('1050', 'AUD')} == ${moneyLiteral('1050', 'NZD')}`)).toBe(
      'TYPE_MISMATCH',
    );
    expect(compileCode(`${moneyLiteral('1050', 'AUD')} < ${moneyLiteral('1050', 'NZD')}`)).toBe(
      'TYPE_MISMATCH',
    );
    expect(sameWireValue(AUD_1050, money('1050', 'NZD'))).toBe(false);
    expect(sameWireValue(AUD_1050, money('1050'))).toBe(true);
  });

  it('refuses a mixed-currency list at compile time, never a partial total', () => {
    // One money expression has one spelling (`EXPR-12.1.3`), so the list literal itself has
    // no element type; the runtime refusal is still reachable through an unpinned spelling,
    // and the conformance vector `expr.money_plus.mixed-currency` pins that path.
    expect(compileCode(`sum([${moneyLiteral('100')}, ${moneyLiteral('100', 'NZD')}])`)).toBe(
      'TYPE_MISMATCH',
    );
  });

  it('sums one currency exactly and keeps its scale', () => {
    expect(valueOf(`sum([${moneyLiteral('1050')}, ${moneyLiteral('250')}])`)).toEqual(
      money('1300'),
    );
    expect(
      valueOf(`sum([${moneyLiteral('100', 'AUD', 0)}, ${moneyLiteral('23', 'AUD', 0)}])`),
    ).toEqual(money('123', 'AUD', 0));
  });
});

describe('decimal and money never cross silently', () => {
  it('refuses the arithmetic forms money does not have', () => {
    expect(compileCode(`${moneyLiteral('1050')} + decimal "1"`)).toBe('TYPE_MISMATCH');
    const squared = compileRefusal(`${moneyLiteral('1050')} * ${moneyLiteral('1050')}`);
    expect(squared.code).toBe('TYPE_MISMATCH');
    // The sentence must name both ways out: a unit-less multiplier, or the ratio a division
    // gives. A paraphrase that names neither leaves the author with only the refusal.
    expect(squared.detail).toMatch(/unit-less number/);
    expect(squared.detail).toMatch(/ratio/);
    expect(compileCode(`-${moneyLiteral('1050')}`)).toBe('MONEY_ARITHMETIC');
  });

  it('scales money by a unit-less number and keeps the money domain', () => {
    expect(valueOf(`${moneyLiteral('1050')} * decimal "2"`)).toEqual(money('2100'));
    expect(valueOf(`decimal "2" * ${moneyLiteral('1050')}`)).toEqual(money('2100'));
    expect(valueOf(`${moneyLiteral('1050')} / decimal "2"`)).toEqual(money('525'));
  });

  it('refuses a decimal where a money operand is declared, and the reverse', () => {
    expect(compileCode(`${moneyLiteral('1050')} + decimal "1"`)).toBe('TYPE_MISMATCH');
    expect(compileCode(`money_minor(decimal "1050")`)).toBe('TYPE_MISMATCH');
    expect(compileCode(`sum([decimal "1050", ${moneyLiteral('1050')}])`)).toBe('TYPE_MISMATCH');
    expect(compileCode(`money_currency(decimal "1050")`)).toBe('TYPE_MISMATCH');
  });

  it('refuses a decimal at the runtime money boundary', () => {
    expect(refusalMessage(() => applyBuiltin('money_minor', ['1050']))).toMatch(/money operand/);
    expect(
      refusalMessage(() => applyBuiltin('money_from_minor', ['1', 'AUD', 2, 'half_up', 'extra'])),
    ).toMatch(/arguments/);
  });

  it('rounds through money_from_minor only, with the declared mode', () => {
    expect(valueOf('money_from_minor(decimal "13.5", "AUD", 2, "half_up")')).toEqual(money('14'));
    expect(valueOf('money_from_minor(decimal "-0.4", "AUD", 0, "half_even")')).toEqual(
      money('0', 'AUD', 0),
    );
  });
});

describe('division by zero refuses; no sentinel or zero stands in', () => {
  it('refuses a zero divisor in division, floor division and remainder', () => {
    expect(refusalMessage(() => divideRoundDecimal(dec('1'), dec('0'), 2, 'half_up'))).toMatch(
      /divisor is zero/,
    );
    expect(failureCode('1 // f_integer', { values: { f_integer: 0 } })).toBe('ENGINE_ERROR');
    expect(failureCode('1 % f_integer', { values: { f_integer: 0 } })).toBe('ENGINE_ERROR');
    // A literal zero is refused at compile time; the runtime operator is what must refuse the
    // zero a record carries, so the divisor is a declared integer here.
    expect(failureCode('1 // f_integer', { values: { f_integer: 0 } })).toBe('ENGINE_ERROR');
    expect(failureCode('1 % f_integer', { values: { f_integer: 0 } })).toBe('ENGINE_ERROR');
  });

  it('divides exactly with an explicit rounding mode', () => {
    expect(divideRoundDecimal(dec('1'), dec('3'), 4, 'half_up')).toBe('0.3333');
    expect(divideRoundDecimal(dec('2'), dec('3'), 2, 'half_up')).toBe('0.67');
    expect(divideRoundDecimal(dec('-2'), dec('3'), 2, 'half_even')).toBe('-0.67');
    expect(divideRoundDecimal(dec('1'), dec('8'), 3, 'half_up')).toBe('0.125');
    expect(divideRoundDecimal(dec('1'), dec('-3'), 2, 'half_up')).toBe('-0.33');
    expect(divideRoundDecimal(dec('-1'), dec('-3'), 2, 'half_up')).toBe('0.33');
    expect(divideRoundDecimal(dec('0'), dec('-3'), 2, 'half_up')).toBe('0');
  });

  it('floors integer division and keeps the remainder identity', () => {
    const cases: readonly (readonly [number, number, number, number])[] = [
      [7, 3, 2, 1],
      [7, -3, -3, -2],
      [-7, 3, -3, 2],
      [-7, -3, 2, -1],
    ];
    for (const [dividend, divisor, quotient, remainder] of cases) {
      const q = Number(valueOf(`${String(dividend)} // ${String(divisor)}`));
      const r = Number(valueOf(`${String(dividend)} % ${String(divisor)}`));
      expect(q).toBe(quotient);
      expect(r).toBe(remainder);
      // EXPR-11.1.7: a == (a // b) * b + a % b for every sign combination.
      expect(BigInt(dividend)).toBe(BigInt(q) * BigInt(divisor) + BigInt(r));
    }
  });
});

describe('sum, sum and sum over money over empty and withheld lists', () => {
  it('sum and sum of a truly empty numeric list are exactly 0', () => {
    expect(valueOf('sum(f_numbers)', { values: { f_numbers: [] } })).toBe('0');
    expect(valueOf('sum(f_numbers)', { values: { f_numbers: [] } })).toBe('0');
  });

  it('a null element is a missing reading, never a zero', () => {
    expect(valueOf('sum(f_numbers)', { values: { f_numbers: [null] } })).toBe(UNKNOWN);
    expect(valueOf('sum(f_numbers)', { values: { f_numbers: [null] } })).toBe(UNKNOWN);
  });

  it('an absent or withheld list is undetermined, never the empty-list zero', () => {
    expect(valueOf('sum(f_numbers)', { values: {} })).toBe(UNKNOWN);
    expect(valueOf('sum(f_numbers)', { values: {} })).toBe(UNKNOWN);
    expect(
      valueOf('sum(f_numbers)', {
        values: { f_numbers: [] },
        redacted: [{ fieldId: 'f_numbers' }],
      }),
    ).toBe(DEFERRED);
    expect(
      valueOf('sum(f_numbers)', {
        values: { f_numbers: [] },
        redacted: [{ fieldId: 'f_numbers' }],
      }),
    ).toBe(DEFERRED);
  });

  it('all-withheld elements answer DEFERRED in a direct fold, and UNKNOWN beats it', () => {
    expect(applyBuiltin('sum', [[DEFERRED]])).toBe(DEFERRED);
    expect(applyBuiltin('sum', [[DEFERRED, DEFERRED]])).toBe(DEFERRED);
    expect(applyBuiltin('sum', [[DEFERRED, UNKNOWN]])).toBe(UNKNOWN);
    expect(applyBuiltin('sum', [[UNKNOWN, DEFERRED]])).toBe(UNKNOWN);
  });

  it('sum over an empty money list is UNKNOWN because it names no currency', () => {
    expect(valueOf('sum(f_monies)', { values: { f_monies: [] } })).toBe(UNKNOWN);
  });

  it('sum over money never returns a partial total', () => {
    expect(
      valueOf('sum(f_monies)', {
        values: { f_monies: [money('100')] },
        redacted: [{ fieldId: 'f_monies' }],
      }),
    ).toBe(DEFERRED);
  });

  it('keeps the empty-list zero well-typed through money_from_minor', () => {
    // `sum` over money answers money; a numeric sum is decimal text, so an amount built from
    // its empty-list zero names the currency and scale with `money_from_minor` explicitly.
    expect(
      valueOf('money_from_minor(sum(f_numbers), "AUD", 2, "half_up")', {
        values: { f_numbers: [] },
      }),
    ).toEqual(money('0'));
  });
});

describe('money comparison and equality are exact', () => {
  it('orders large minors by integer value', () => {
    const long = '9'.repeat(40);
    const next = `1${'0'.repeat(40)}`;
    expect(compareMoney(money(long), money(next))).toBe(-1);
    expect(compareMoney(money(next), money(long))).toBe(1);
    expect(compareMoney(money(long), money(long))).toBe(0);
    expect(valueOf(`${moneyLiteral(long)} < ${moneyLiteral(next)}`)).toBe(true);
    expect(valueOf(`${moneyLiteral(long)} >= ${moneyLiteral(long)}`)).toBe(true);
  });

  it('treats money as one value only when minor, currency and scale all agree', () => {
    expect(sameWireValue(AUD_1050, money('1050'))).toBe(true);
    expect(sameWireValue(AUD_1050, money('1051'))).toBe(false);
    expect(sameWireValue(AUD_1050, money('1050', 'NZD'))).toBe(false);
    expect(sameWireValue(AUD_1050, money('105', 'AUD', 1))).toBe(false);
    expect(valueOf(`${moneyLiteral('1050')} == ${moneyLiteral('1050')}`)).toBe(true);
    expect(valueOf(`${moneyLiteral('1050')} != ${moneyLiteral('1051')}`)).toBe(true);
  });

  it('never equates money with a decimal of the same spelling', () => {
    expect(compileCode(`${moneyLiteral('1050')} == decimal "1050"`)).toBe('TYPE_MISMATCH');
    expect(compileCode(`${moneyLiteral('1050')} in [decimal "1050"]`)).toBe('TYPE_MISMATCH');
  });
});

describe('money accessors, aggregates and nested domains stay exact', () => {
  it('reads the intrinsic members without losing a digit', () => {
    const long = '9'.repeat(40);
    const input: EvaluationInput = { values: { f_fee: money(long) } };
    expect(valueOf('f_fee.minor', input)).toBe(long);
    expect(valueOf('f_fee.currency', input)).toBe('AUD');
    expect(valueOf('f_fee.scale', input)).toBe(2);
    expect(valueOf('f_fee.minor + decimal "1"', input)).toBe(`1${'0'.repeat(40)}`);
  });

  it('orders money aggregates by exact minor value', () => {
    const input: EvaluationInput = {
      values: { f_monies: [money('250'), money('1050'), money('-1')] },
    };
    expect(valueOf('min(f_monies)', input)).toEqual(money('-1'));
    expect(valueOf('max(f_monies)', input)).toEqual(money('1050'));
  });

  it('enforces the declared money domain at every array item', () => {
    expect(
      refusalMessage(() =>
        toWireValue([money('100'), money('100', 'NZD')], 'f_monies', wireDeclarationOf(MONIES)),
      ),
    ).toMatch(/currency/);
    expect(
      refusalMessage(() =>
        toWireValue(
          [{ minor: 100, currency: 'AUD', scale: 2 }],
          'f_monies',
          wireDeclarationOf(MONIES),
        ),
      ),
    ).toMatch(/canonical integer/);
    expect(toWireValue([money('100')], 'f_monies', wireDeclarationOf(MONIES))).toEqual([
      money('100'),
    ]);
  });

  it('adds decimals of different scales exactly', () => {
    expect(sumDecimalTexts([dec('1'), dec('0.001'), dec('-0.001')])).toBe('1');
    expect(sumDecimalTexts([dec('0.001'), dec('0.002')])).toBe('0.003');
    expect(subtractDecimalTexts(dec('1'), dec('0.999'))).toBe('0.001');
  });

  it('keeps every money scale 0..6 available', () => {
    for (let scale = 0; scale <= 6; scale += 1) {
      expect(moneyFromMinor(dec('1'), 'AUD', scale, 'half_up')).toEqual(money('1', 'AUD', scale));
    }
  });
});

describe('money text is canonical: no locale parser, no lossy renderer', () => {
  // The engine's money "text" is the canonical minor amount. A locale renders differently,
  // and every one of those spellings must be a miss rather than a quietly reinterpreted
  // amount (a comma decimal separator read as a grouping separator turns 1,50 into 150).
  const LOCALIZED_AMOUNTS: readonly (readonly [string, string])[] = [
    ['en-US', '1,234.50'],
    ['en-GB', '1,234.50'],
    ['de-DE', '1.234,50'],
    ['fr-FR', '1 234,50'],
    ['en-IN', '1,234.50'],
    ['ar-EG', '١٬٢٣٤٫٥٠'],
    ['de-CH', "1'234.50"],
  ];

  it.each(LOCALIZED_AMOUNTS)('refuses to parse the %s display spelling %s', (_locale, text) => {
    expect(applyBuiltin('parse_decimal', [text])).toBeNull();
    expect(refusalMessage(() => applyBuiltin('round', [text, 2]))).toMatch(/canonical decimal/);
  });

  it('keeps the canonical minor text locale-independent and round-trips it exactly', () => {
    for (let scale = 0; scale <= 6; scale += 1) {
      const original = money('123456', 'AUD', scale);
      const minor = moneyMinor(original);
      expect(minor).toMatch(/^(?:0|-?[1-9][0-9]*)$/);
      expect(minor).not.toContain('.');
      expect(minor).not.toContain(',');
      expect(applyBuiltin('parse_decimal', [minor])).toBe(minor);
      expect(moneyFromMinor(dec(minor), 'AUD', scale, 'half_up')).toEqual(original);
    }
  });

  it('renders money as its amount text at the declared scale', () => {
    // Money is a scalar a form must show: the amount at its scale, no currency symbol or
    // grouping, which is the one text the React binding displays.
    expect(applyBuiltin('to_string', [AUD_1050])).toBe('10.50');
    expect(applyBuiltin('to_string', [money('5', 'AUD', 0)])).toBe('5');
    expect(applyBuiltin('to_string', [money('-1', 'AUD', 2)])).toBe('-0.01');
    // A locale spelling is a miss from `parse_decimal`, not text to normalise.
    expect(applyBuiltin('parse_decimal', ['1.234,50'])).toBeNull();
  });
});

describe('a JSON number that is not integer-safe is refused, never rounded', () => {
  const UNSAFE = Number.MAX_SAFE_INTEGER + 1;

  it('refuses an unsafe JSON number at the wire boundary', () => {
    expect(Number.isSafeInteger(UNSAFE)).toBe(false);
    expect(
      refusalMessage(() => toWireValue(UNSAFE, 'f_integer', wireDeclarationOf(INTEGER))),
    ).toMatch(/unsafe integer/);
    expect(
      refusalMessage(() =>
        toWireValue(JSON.parse('9007199254740993'), 'f_integer', wireDeclarationOf(INTEGER)),
      ),
    ).toMatch(/unsafe integer/);
  });

  it('refuses a JSON number in a money minor slot, safe or not', () => {
    expect(
      refusalMessage(() =>
        toWireValue({ minor: UNSAFE, currency: 'AUD', scale: 2 }, 'f_fee', wireDeclarationOf(FEE)),
      ),
    ).toMatch(/unsafe integer|canonical integer string/);
    expect(
      refusalMessage(() =>
        toWireValue({ minor: 1050, currency: 'AUD', scale: 2 }, 'f_fee', wireDeclarationOf(FEE)),
      ),
    ).toMatch(/canonical integer string/);
  });

  it('keeps the same amount exact when it arrives as canonical text', () => {
    const exact = '9007199254740993';
    const read = toWireValue(
      { minor: exact, currency: 'AUD', scale: 2 },
      'f_fee',
      wireDeclarationOf(FEE),
    );
    expect(read).toEqual(money(exact));
    expect(moneyMinor(toMoneyValue(read))).toBe(exact);
  });

  it('refuses an unsafe number in to_decimal and a decimal field read', () => {
    expect(refusalMessage(() => applyBuiltin('to_decimal', [UNSAFE]))).toMatch(
      /exact decimal operand/,
    );
    expect(applyBuiltin('to_decimal', [Number.MAX_SAFE_INTEGER])).toBe('9007199254740991');
    expect(failureCode('f_decimal + decimal "1"', { values: { f_decimal: UNSAFE } })).toBe(
      'ENGINE_ERROR',
    );
  });
});

describe('precision and shape boundaries: values that could round, lose a cent or pass as money', () => {
  it('does not silently round a 35-significant-digit minor into money', () => {
    expect(refusalMessage(() => moneyFromMinor(dec('9'.repeat(35)), 'AUD', 2, 'half_up'))).toMatch(
      /more than 34 significant digits/,
    );
    // The 34-digit amount is exact and round-trips.
    expect(moneyFromMinor(dec('9'.repeat(34)), 'AUD', 2, 'half_up').minor).toBe('9'.repeat(34));
  });

  it('does not lose the half cent when the mode is explicit', () => {
    // 52.5 minor units is exactly a tie: half_up keeps the half, half_even drops it.
    expect(moneyFromMinor(dec('52.5'), 'AUD', 2, 'half_up').minor).toBe('53');
    expect(moneyFromMinor(dec('52.5'), 'AUD', 2, 'half_even').minor).toBe('52');
    expect(roundDecimal(dec('1.005'), 2, 'half_up')).toBe('1.01');
  });

  it('refuses every object that only looks like money', () => {
    const shapes: readonly unknown[] = [
      { minor: '1050', currency: 'AUD' },
      { minor: '1050', currency: 'AUD', scale: 2, extra: true },
      { minor: 1050, currency: 'AUD', scale: 2 },
      { minor: '1050', currency: 'AUD', scale: 2.5 },
      { minor: '1050', currency: 'AUD', scale: 7 },
      { minor: '1050', currency: 'aud', scale: 2 },
      { minor: '1050', currency: 'AUD', scale: '2' },
      { minor: '1050.0', currency: 'AUD', scale: 2 },
      { minor: '0x20', currency: 'AUD', scale: 2 },
      ['1050', 'AUD', 2],
      '1050',
      1050,
      null,
    ];
    for (const shape of shapes) {
      expect(
        refusalMessage(() => toMoneyValue(shape)),
        JSON.stringify(shape),
      ).toMatch(/money|minor|currency|scale|exact/);
    }
  });

  it('refuses a non-money operand in every money built-in', () => {
    const impostor = { minor: 1050, currency: 'AUD', scale: 2 };
    for (const op of [
      'money_minor',
      'money_currency',
      'money_scale',
      'money_from_minor',
    ] as const) {
      const args: readonly RuntimeValue[] =
        op === 'money_from_minor' ? [impostor, 'AUD', 2, 'half_up'] : [impostor];
      expect(
        refusalMessage(() => applyBuiltin(op, args)),
        op,
      ).toMatch(/ENGINE_ERROR|money/);
    }
  });

  it('does not treat a record shaped like money as a decimal', () => {
    expect(refusalMessage(() => applyBuiltin('sum', [[AUD_1050]]))).toMatch(/decimal operand/);
    expect(refusalMessage(() => applyBuiltin('to_decimal', [AUD_1050]))).toMatch(/decimal operand/);
  });

  it('does not route money through the decimal budget and then round it', () => {
    // A 40-digit minor is admitted by the wire and added exactly; the same value must not be
    // quietly rounded when it is read back as a decimal.
    const long = '9'.repeat(40);
    expect(moneyMinor(money(long))).toBe(long);
    expect(refusalMessage(() => moneyFromMinor(dec(long), 'AUD', 2, 'half_up'))).toMatch(
      /more than 34 significant digits/,
    );
  });
});

describe('compiled money literals are canonical', () => {
  it('refuses a money literal whose minor is a JSON number', () => {
    const compiled = compileExpr(
      'money { "minor": 1050, "currency": "AUD", "scale": 2 }',
      declarations,
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('refuses a money literal outside the scale domain', () => {
    const compiled = compileExpr(
      'money { "minor": "1050", "currency": "AUD", "scale": 7 }',
      declarations,
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
  });
});

/**
 * The document boundary: the metaschema is the money domain's authority, so a declaration or a
 * value that states a non-money shape must be refused before any artifact is published.
 */
describe('the schema boundary owns the money domain', () => {
  const VALID_FIELD = {
    fieldId: 'f_fee',
    primitive: 'money',
    currency: 'AUD',
    scale: 2,
    control: 'money',
  } as const;
  const VALID_MONEY = { minor: '1050', currency: 'AUD', scale: 2 } as const;

  function documentOf(options: {
    readonly fields?: readonly unknown[];
    readonly expr?: unknown;
    readonly testCases?: readonly unknown[];
  }): string {
    return JSON.stringify({
      schemaId: 's_money_validation',
      schemaVersion: 1,
      exprVersion: 1,
      fields: options.fields ?? [VALID_FIELD],
      messages: { 'm.ok': { en: 'OK' } },
      rules: [
        {
          ruleId: 'r_ok',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm.ok',
          expr: options.expr ?? 'f_fee == f_fee',
          ...(options.testCases === undefined ? {} : { testCases: options.testCases }),
        },
      ],
    });
  }

  function schemaCodes(source: string): readonly string[] {
    const check = checkSchema(source);
    return check.ok ? [] : check.diagnostics.map((diagnostic) => diagnostic.code);
  }

  function compareNode(value: unknown): unknown {
    return {
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'literal', domain: 'money', value },
        { kind: 'literal', domain: 'money', value: VALID_MONEY },
      ],
    };
  }

  it('admits a money declaration that states a canonical (currency, scale)', () => {
    expect(schemaCodes(documentOf({}))).toEqual([]);
  });

  it.each([
    ['a missing scale', [{ ...VALID_FIELD, scale: undefined }]],
    ['a missing currency', [{ ...VALID_FIELD, currency: undefined }]],
    ['a scale of 7', [{ ...VALID_FIELD, scale: 7 }]],
    ['a scale of -1', [{ ...VALID_FIELD, scale: -1 }]],
    ['a lowercase currency', [{ ...VALID_FIELD, currency: 'aud' }]],
    ['a two-letter currency', [{ ...VALID_FIELD, currency: 'AU' }]],
    [
      'a money domain on a non-money field',
      [{ fieldId: 'f_text', primitive: 'string', control: 'text', currency: 'AUD', scale: 2 }],
    ],
    [
      'a money array item without its domain',
      [{ fieldId: 'f_monies', primitive: 'array', items: { primitive: 'money' } }],
    ],
  ])('refuses %s', (_label, fields) => {
    expect(schemaCodes(documentOf({ fields }))).toContain('SCHEMA_INVALID');
  });

  it('refuses a money field with a non-money control', () => {
    expect(schemaCodes(documentOf({ fields: [{ ...VALID_FIELD, control: 'text' }] }))).toContain(
      'INVALID_CONTROL',
    );
  });

  it('refuses a vector money value whose minor is not a canonical integer string', () => {
    expect(
      schemaCodes(
        documentOf({
          testCases: [
            {
              caseId: 'c_one',
              expected: 'PASS',
              values: { f_fee: { minor: 1050, currency: 'AUD', scale: 2 } },
            },
          ],
        }),
      ),
    ).toContain('INVALID_TEST_VALUE');
  });

  it('refuses a vector money value that contradicts the declared domain', () => {
    expect(
      schemaCodes(
        documentOf({
          testCases: [
            {
              caseId: 'c_one',
              expected: 'PASS',
              values: { f_fee: { minor: '1050', currency: 'NZD', scale: 2 } },
            },
          ],
        }),
      ),
    ).toContain('INVALID_TEST_VALUE');
  });

  it('refuses a compiled-form money literal whose minor is a JSON number', () => {
    const code = schemaCodes(
      documentOf({
        expr: compareNode({ minor: 1050, currency: 'AUD', scale: 2 }),
      }),
    );
    expect(code).toContain('SCHEMA_INVALID');
  });

  it('refuses a compiled-form money literal outside the scale domain', () => {
    const code = schemaCodes(
      documentOf({
        expr: compareNode({ minor: '1050', currency: 'AUD', scale: 7 }),
      }),
    );
    expect(code).toContain('SCHEMA_INVALID');
  });

  it('admits a compiled-form money literal that is canonical', () => {
    expect(schemaCodes(documentOf({ expr: compareNode(VALID_MONEY) }))).toEqual([]);
  });
});
