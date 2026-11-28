import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { ExprEvaluation, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * `a % b` and `a // b` are the language's floor pair: the quotient rounds toward negative
 * infinity and the remainder carries the divisor's sign, so `-7 // 2` is `-4` and `-7 % 2` is
 * `1`. `1 < x < 5` is `1 < x and x < 5`. The properties are stated over the evaluator's own
 * answers, including the failed answer a zero divisor produces and the UNKNOWN an absent
 * reading produces, because the sugar must not change any of them.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_x', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_c', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_da', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_db', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_dc', primitive: 'decimal', control: 'decimal' },
  ],
};

function compiled(source: string) {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

function evaluate(source: string, values: Readonly<Record<string, unknown>>): ExprEvaluation {
  return evaluateExpr(compiled(source), { values });
}

function value(source: string, values: Readonly<Record<string, unknown>> = {}): unknown {
  const result = evaluate(source, values);
  if (result.kind === 'failed') {
    throw new Error(
      `\`${source}\` failed: ${result.diagnostic.code} ${result.diagnostic.messageKey}`,
    );
  }
  return result.value;
}

/** Integers a JSON record can carry, plus the zero divisor and the absent reading. */
const integer = fc.integer({ min: -(2 ** 31), max: 2 ** 31 });

/**
 * Floored division over `BigInt`, computed independently of the evaluator under test: the
 * quotient moves one step down whenever the truncating division left a remainder with the
 * divisor's opposite sign.
 */
function floorPair(
  a: number,
  b: number,
): { readonly quotient: bigint; readonly remainder: bigint } {
  const dividend = BigInt(a);
  const divisor = BigInt(b);
  let quotient = dividend / divisor;
  if (dividend % divisor !== 0n && dividend < 0n !== divisor < 0n) quotient -= 1n;
  return { quotient, remainder: dividend - quotient * divisor };
}

describe('% and // are the floor pair', () => {
  it('answers the floored quotient and remainder, over generated pairs', () => {
    fc.assert(
      fc.property(integer, integer, (a, b) => {
        const values = { f_a: a, f_b: b };
        if (b === 0) {
          // A zero divisor is an engine error, not a value: both operators refuse it and the
          // sentence names the operator that raised.
          const remainder = evaluate('f_a % f_b', values);
          expect(remainder.kind).toBe('failed');
          if (remainder.kind === 'failed') {
            expect(remainder.diagnostic.code).toBe('ENGINE_ERROR');
            expect(remainder.diagnostic.params?.['detail'] ?? '').toContain('% divisor is zero');
          }
          expect(evaluate('f_a // f_b', values).kind).toBe('failed');
          return;
        }
        const { quotient, remainder } = floorPair(a, b);
        expect(value('f_a % f_b', values)).toBe(Number(remainder));
        expect(value('f_a // f_b', values)).toBe(Number(quotient));
      }),
      { numRuns: 200 },
    );
  });

  it('holds the identity that binds the pair, a == (a // b) * b + a % b', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 100 }),
        fc.integer({ min: -100, max: 100 }).filter((b) => b !== 0),
        (a, b) => {
          expect(value('f_a == (f_a // f_b) * f_b + f_a % f_b', { f_a: a, f_b: b })).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('answers UNKNOWN for an absent operand and DEFERRED for a withheld one', () => {
    const absent = readingsOf({ f_a: { kind: 'value', value: 7 } });
    const deferred = readingsOf({
      f_a: { kind: 'value', value: 7 },
      f_b: { kind: 'deferred' },
    });
    for (const source of ['f_a % f_b', 'f_a // f_b']) {
      expect(evaluateReadings(source, absent)).toMatchObject({
        kind: 'outcome',
        outcome: 'UNKNOWN',
      });
      expect(evaluateReadings(source, deferred)).toMatchObject({
        kind: 'outcome',
        outcome: 'DEFERRED',
      });
    }
  });

  it.each([
    ['7 % 3', 1],
    ['-7 % 3', 2],
    ['-7 % 2', 1],
    ['7 % -2', -1],
    ['7 % -3', -2],
    ['7 // 3', 2],
    ['-7 // 3', -3],
    ['-7 // 2', -4],
    ['7 // -2', -4],
  ])('%s is %i on the floor pair', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  it('pins the divisor’s sign on the remainder and the floor on the quotient', () => {
    // Python's answer, not C's: the remainder takes the divisor's sign and the quotient moves
    // toward negative infinity. Truncation would answer -1 and -2 here.
    expect(value('-7 % 3')).toBe(2);
    expect(value('-7 // 3')).toBe(-3);
    expect(value('7 % -3')).toBe(-2);
    expect(value('7 // -3')).toBe(-3);
  });
});

/**
 * A reading is the three states an operand can be in besides a value: missing (UNKNOWN), a
 * value the host withheld (DEFERRED) and an ordinary number. The sugar must answer identically
 * in every one.
 */
type Reading =
  | { readonly kind: 'value'; readonly value: number | string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'deferred' };

const reading: fc.Arbitrary<Reading> = fc.oneof(
  fc.integer({ min: -100, max: 100 }).map((value) => ({ kind: 'value' as const, value })),
  fc.constant({ kind: 'absent' as const }),
  fc.constant({ kind: 'deferred' as const }),
);

interface Readings {
  readonly values: Readonly<Record<string, unknown>>;
  readonly redacted: readonly { readonly fieldId: string }[];
}

function readingsOf(entries: Readonly<Record<string, Reading>>): Readings {
  const values: Record<string, unknown> = {};
  const redacted: { fieldId: string }[] = [];
  for (const [fieldId, entry] of Object.entries(entries)) {
    if (entry.kind === 'value') values[fieldId] = entry.value;
    if (entry.kind === 'deferred') redacted.push({ fieldId });
  }
  return { values, redacted };
}

function evaluateReadings(source: string, readings: Readings): ExprEvaluation {
  const input: Parameters<typeof evaluateExpr>[1] = {
    values: readings.values,
    ...(readings.redacted.length === 0 ? {} : { redacted: readings.redacted }),
  };
  return evaluateExpr(compiled(source), input);
}

describe('every alias answers exactly what its canonical form answers, on the hard cases', () => {
  const aliases = [
    ['f_a <> 2', 'f_a != 2'],
    ['1 < f_x < 5', '1 < f_x and f_x < 5'],
  ] as const;

  it.each(aliases)('%s equals %s including UNKNOWN, DEFERRED and zero', (written, canonical) => {
    fc.assert(
      fc.property(reading, reading, reading, (a, b, x) => {
        const readings = readingsOf({ f_a: a, f_b: b, f_x: x });
        expect(evaluateReadings(written, readings)).toEqual(evaluateReadings(canonical, readings));
      }),
      { numRuns: 200 },
    );
  });

  it('states the zero divisor as the engine error both operators raise', () => {
    // The aliases used to be compared with the call form they desugared to. `%` and `//` are
    // canonical now, so the state each one answers is pinned directly, and a zero divisor is
    // the failure that would otherwise pass as a value.
    const zero = readingsOf({
      f_a: { kind: 'value', value: 7 },
      f_b: { kind: 'value', value: 0 },
    });
    for (const source of ['f_a // f_b', 'f_a % f_b']) {
      const result = evaluateReadings(source, zero);
      expect(result.kind, source).toBe('failed');
      if (result.kind === 'failed') expect(result.diagnostic.code, source).toBe('ENGINE_ERROR');
    }
  });
});

describe('a comparison chain is the explicit conjunction', () => {
  it('answers the conjunction for generated integer triples, including an undecided middle', () => {
    fc.assert(
      fc.property(reading, reading, reading, (a, b, c) => {
        const readings = readingsOf({ f_a: a, f_b: b, f_c: c });
        expect(evaluateReadings('f_a < f_b < f_c', readings)).toEqual(
          evaluateReadings('f_a < f_b and f_b < f_c', readings),
        );
      }),
      { numRuns: 200 },
    );
  });

  it('answers the conjunction for generated decimal triples', () => {
    const decimalReading = fc.oneof(
      fc
        .constantFrom('-2.5', '-1', '0', '1', '2.5', '10')
        .map((value) => ({ kind: 'value' as const, value })),
      fc.constant({ kind: 'absent' as const }),
      fc.constant({ kind: 'deferred' as const }),
    );
    fc.assert(
      fc.property(decimalReading, decimalReading, decimalReading, (a, b, c) => {
        const readings = readingsOf({ f_da: a, f_db: b, f_dc: c });
        expect(evaluateReadings('f_da < f_db < f_dc', readings)).toEqual(
          evaluateReadings('f_da < f_db and f_db < f_dc', readings),
        );
      }),
      { numRuns: 200 },
    );
  });

  it('answers exactly what the conjunction answers, over generated readings', () => {
    fc.assert(
      fc.property(integer, (x) => {
        const values = { f_x: x };
        expect(evaluate('1 < f_x < 5', values)).toEqual(evaluate('1 < f_x and f_x < 5', values));
      }),
      { numRuns: 200 },
    );
  });

  it('answers UNKNOWN for an absent reading, exactly as the conjunction does', () => {
    expect(evaluate('1 < f_x < 5', {})).toEqual(evaluate('1 < f_x and f_x < 5', {}));
  });

  it('prints and re-parses to the same tree', () => {
    expect(compiled('1 < f_x < 5').expr).toEqual(compiled('1 < f_x and f_x < 5').expr);
  });
});
