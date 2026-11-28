import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  JsonIngestError,
  canonicalizeRestricted,
  isWireValue,
  parseRestrictedJson,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import { restrictedValue } from '../support/arbitraries.js';
import { announce, assertProperty, summarize, SYSTEMATIC_RUNS } from '../support/systematic.js';

/**
 * The language's two round trips.
 *
 * The printer is the parser's inverse, not a formatter: a tree the parser produced must print,
 * the printed text must parse, and the second tree must be structurally the same tree. The
 * generated sources therefore include the three character classes a naive code-unit walk loses:
 * astral code points (a surrogate pair), combining marks (a base plus a mark) and right-to-left
 * text (a bidi run), beside the grammar fragments that reach both the lexer's refusals and the
 * parser's productions.
 *
 * The canonical profile is a second round trip: for any value the reader admits, canonical text
 * parses back to an equal value and re-canonicalises to the same bytes. Negative zero, a
 * magnitude outside the safe-integer range and an exponent are *not values the reader admits*;
 * the property states that they are refused rather than pretending they round-trip.
 */

const ASTRAL = fc
  .array(fc.integer({ min: 0x1_0000, max: 0x10_ffff }), { maxLength: 8 })
  .map((points) => points.map((point) => String.fromCodePoint(point)).join(''));

const COMBINING = fc
  .array(fc.integer({ min: 0x0300, max: 0x036f }), { maxLength: 8 })
  .map((points) => `a${points.map((point) => String.fromCodePoint(point)).join('')}`);

const RTL = fc
  .array(fc.integer({ min: 0x05d0, max: 0x05ea }), { maxLength: 8 })
  .map((points) => points.map((point) => String.fromCodePoint(point)).join(''));

const FRAGMENTS = [
  'f_',
  'amount',
  'f_int',
  'f_text',
  'f_rows',
  'f.key',
  '$it.',
  '(',
  ')',
  '[',
  ']',
  '.',
  ',',
  ' == ',
  ' != ',
  ' < ',
  ' <> ',
  ' and ',
  ' && ',
  ' or ',
  ' || ',
  'not ',
  ' !',
  ' + ',
  ' - ',
  ' * ',
  ' / ',
  ' // ',
  ' % ',
  ' # ',
  ' /* ',
  ' */ ',
  ' ?? ',
  "'",
  '"',
  '\\',
  'true',
  'false',
  'null',
  '1',
  '-0',
  '0.1',
  '1e9',
  '{}',
  'sum(',
  'if(',
  '.trim(',
  '.startsWith(',
  ' in ',
  '😀',
  'e\u0301',
  '\u05d0',
  '\u202e',
];

const sourceArbitrary: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 160, unit: 'grapheme' }),
  ASTRAL,
  COMBINING,
  RTL,
  fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 40 }).map((parts) => parts.join('')),
);

const RENDER_SOURCE = (source: string): string => JSON.stringify(source);

beforeAll(() => {
  announce('language-roundtrip');
});

describe('parser and printer', () => {
  it('prints a parsed tree, reparses the text, and preserves the tree', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'parse then print then parse is the same tree',
      area: 'language',
      arbitrary: sourceArbitrary,
      render: RENDER_SOURCE,
      regression: (source) =>
        [
          `const source = ${JSON.stringify(source)};`,
          'const parsed = parseExpr(source);',
          'if (!parsed.ok) return;',
          'const printed = printExpr(parsed.node);',
          'expect(printed.ok).toBe(true);',
          'if (!printed.ok) return;',
          'const reparsed = parseExpr(printed.source);',
          'expect(reparsed.ok).toBe(true);',
          'if (!reparsed.ok) return;',
          'expect(reparsed.node).toEqual(parsed.node);',
        ].join('\n'),
      imports: ["import { parseExpr, printExpr } from '@azx-pbc/axiom-compiler';"],
      predicate: (source) => {
        const parsed = parseExpr(source);
        if (!parsed.ok) {
          expect(parsed.diagnostics.length).toBeGreaterThan(0);
          for (const diagnostic of parsed.diagnostics) {
            expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/u);
            expect(Number.isInteger(diagnostic.offset)).toBe(true);
            expect(diagnostic.offset).toBeGreaterThanOrEqual(0);
            expect(diagnostic.detail.length).toBeGreaterThan(0);
          }
          return;
        }
        const printed = printExpr(parsed.node);
        expect(
          printed.ok,
          printed.ok
            ? undefined
            : `the parser produced a tree the printer refused (${printed.reason}): ${printed.detail}`,
        ).toBe(true);
        if (!printed.ok) return;
        const reparsed = parseExpr(printed.source);
        expect(
          reparsed.ok,
          reparsed.ok ? undefined : `the printed text did not parse: ${summarize(printed.source)}`,
        ).toBe(true);
        if (!reparsed.ok) return;
        expect(reparsed.node).toEqual(parsed.node);
        // The printer is deterministic over one tree, not only correct once.
        const again = printExpr(parsed.node);
        expect(again.ok).toBe(true);
        if (again.ok) expect(again.source).toBe(printed.source);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('refuses arbitrary text only with a diagnostic that names a position', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'a refused source carries a code, an offset and a detail',
      area: 'language',
      arbitrary: sourceArbitrary,
      render: RENDER_SOURCE,
      regression: (source) =>
        [
          `const parsed = parseExpr(${JSON.stringify(source)});`,
          'if (parsed.ok) return;',
          'expect(parsed.diagnostics.length).toBeGreaterThan(0);',
          'for (const diagnostic of parsed.diagnostics) {',
          '  expect(Number.isInteger(diagnostic.offset)).toBe(true);',
          '  expect(diagnostic.offset).toBeGreaterThanOrEqual(0);',
          '  expect(diagnostic.detail.length).toBeGreaterThan(0);',
          '}',
        ].join('\n'),
      imports: ["import { parseExpr } from '@azx-pbc/axiom-compiler';"],
      predicate: (source) => {
        const parsed = parseExpr(source);
        if (parsed.ok) return;
        expect(parsed.diagnostics.length).toBeGreaterThan(0);
        for (const diagnostic of parsed.diagnostics) {
          expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/u);
          expect(Number.isInteger(diagnostic.offset)).toBe(true);
          expect(diagnostic.offset).toBeGreaterThanOrEqual(0);
          expect(diagnostic.offset).toBeLessThanOrEqual(source.length);
          expect(diagnostic.detail.length).toBeGreaterThan(0);
        }
      },
      runs: SYSTEMATIC_RUNS,
    });
  });
});

describe('canonical round trip', () => {
  it('parses its own canonical text back to an equal value and the same bytes', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'canonicalize then parse then canonicalize is a fixpoint',
      area: 'canonical',
      arbitrary: restrictedValue,
      render: (value) => summarize(value),
      regression: (value) =>
        [
          `const value = ${JSON.stringify(value)};`,
          'const canonical = canonicalizeRestricted(value);',
          'const parsed = parseRestrictedJson(canonical);',
          'expect(isWireValue(parsed)).toBe(true);',
          'if (!isWireValue(parsed)) return;',
          'expect(sameWireValue(parsed, value)).toBe(true);',
          'expect(canonicalizeRestricted(parsed)).toBe(canonical);',
        ].join('\n'),
      imports: [
        'import {',
        '  canonicalizeRestricted,',
        '  isWireValue,',
        '  parseRestrictedJson,',
        '  sameWireValue,',
        "} from '@azx-pbc/axiom-runtime';",
      ],
      predicate: (value) => {
        expect(isWireValue(value), 'the restricted generator left the profile').toBe(true);
        if (!isWireValue(value)) return;
        const canonical = canonicalizeRestricted(value);
        const parsed = parseRestrictedJson(canonical);
        expect(isWireValue(parsed)).toBe(true);
        if (!isWireValue(parsed)) return;
        expect(sameWireValue(parsed, value)).toBe(true);
        expect(canonicalizeRestricted(parsed)).toBe(canonical);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('admits the empty string, the empty list and an own __proto__ member', {
    timeout: 300_000,
  }, () => {
    // The three values a serializer is most likely to special-case by accident. `__proto__` is
    // built with `Object.fromEntries`, which makes it an own member rather than a prototype.
    const proto = Object.fromEntries([
      ['__proto__', { polluted: true }],
      ['a', 1],
    ]);
    for (const value of ['', [], {}, proto, '😀e\u0301\u05d0'] as const) {
      if (!isWireValue(value)) throw new Error('the edge fixture is not a wire value');
      const canonical = canonicalizeRestricted(value);
      const parsed = parseRestrictedJson(canonical);
      expect(isWireValue(parsed), `canonical text for ${summarize(value)} left the profile`).toBe(
        true,
      );
      if (!isWireValue(parsed)) continue;
      expect(sameWireValue(parsed, value)).toBe(true);
      expect(canonicalizeRestricted(parsed)).toBe(canonical);
    }
    const canonicalProto = canonicalizeRestricted(proto);
    expect(isWireValue(parseRestrictedJson(canonicalProto))).toBe(true);
    expect(Object.hasOwn(proto, '__proto__')).toBe(true);
    expect(canonicalProto).toBe('{"__proto__":{"polluted":true},"a":1}');
  });

  it('refuses negative zero, a huge magnitude and an exponent instead of admitting them', {
    timeout: 300_000,
  }, () => {
    for (const value of [-0, 2 ** 53, Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE]) {
      expect(
        () => canonicalizeRestricted(value),
        `canonicalizeRestricted admitted ${String(value)}`,
      ).toThrow(AxiomError);
    }
    for (const text of ['-0', '{"a":99999999999999999999}', '{"a":1e400}', '9007199254740993']) {
      expect(() => parseRestrictedJson(text), `parseRestrictedJson admitted ${text}`).toThrow(
        JsonIngestError,
      );
    }
  });
});
