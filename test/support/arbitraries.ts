import fc from 'fast-check';

/**
 * The shared arbitraries the property and fuzz suites both draw on.
 *
 * They live here rather than inside either suite because the restricted-JSON fuzz cases and the
 * evaluator properties generate the same shapes: a canonical wire value, a money amount, and a
 * member name that exercises the escapes and orderings a canonical form must spell identically.
 * Forking a second copy would let the wire profile one suite proves and the values the other
 * evaluates drift apart, which is the one thing a shared boundary generator prevents.
 *
 * `FUZZ_RUNS` raises the budget without changing any property: the suite runs a modest number per
 * commit, and a scheduled or manual run turns the same files into fuzzers.
 */

/** The run budget the fuzz suite reads, overridable for a soak run. */
export const FUZZ_RUNS = Number(process.env['FUZZ_RUNS'] ?? 200);

/** A restricted-JSON value: the profile admits null, booleans, integers, strings, arrays, objects. */
export const restrictedValue = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 4, withCrossShrink: true },
    fc.constant(null),
    fc.boolean(),
    fc.integer(),
    fc.string({ unit: 'grapheme', maxLength: 16 }),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(fc.string({ unit: 'grapheme', maxLength: 8 }), tie('value'), { maxKeys: 3 }),
  ),
})).value;

/**
 * A member name that exercises the escapes and orderings a canonical form must spell
 * identically: empty, control characters, the quote and the backslash, a delimiter, an
 * astral code point, and the one name that is special to an assignment.
 */
const memberName = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 8 }),
  fc.constantFrom('', '__proto__', 'a"b', 'a\\b', '\u0000', '\u001f', '\u007f', 'é', '😀', 'ü\\"'),
);

/** A money amount: the one closed object shape the wire profile pins beyond an open record. */
const moneyAmount = fc.record({
  minor: fc.integer({ min: 0, max: 1_000_000_000 }).map(String),
  currency: fc.constantFrom('AUD', 'NZD', 'USD'),
  scale: fc.integer({ min: 0, max: 6 }),
});

/** A wire value: every scalar the profile admits, money, dense arrays and open records. */
export const wireValue = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 4, withCrossShrink: true },
    fc.constant(null),
    fc.boolean(),
    fc.integer({ min: -(2 ** 31), max: 2 ** 31 }),
    fc.string({ unit: 'grapheme', maxLength: 16 }),
    moneyAmount,
    fc.array(tie('value'), { maxLength: 4 }),
    fc
      .array(fc.tuple(memberName, tie('value')), { maxLength: 4 })
      .map((pairs) => Object.fromEntries(pairs)),
  ),
})).value;
