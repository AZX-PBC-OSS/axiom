import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  JsonIngestError,
  canonicalHash,
  canonicalizeOwned,
  canonicalizeRestricted,
  copyRestricted,
  isWireValue,
  parseRestrictedJson,
  restrictedValueRefusal,
  sha256Hex,
} from '@azx-pbc/axiom-runtime';

/** A real sparse array: a hole cannot be written as a literal in this repository. */
function sparseArray(): number[] {
  const items: number[] = [];
  items.length = 3;
  items[0] = 1;
  items[2] = 3;
  return items;
}

/** The ingest refusal one attempt produced, so a case can assert its reason and path. */
function refusal(fn: () => unknown): JsonIngestError {
  try {
    fn();
  } catch (error) {
    if (error instanceof JsonIngestError) return error;
    throw error;
  }
  throw new Error('expected a JSON ingest refusal');
}

describe('sha256Hex', () => {
  it('refuses a lone surrogate instead of hashing a replacement character', () => {
    expect(() => sha256Hex('\ud800')).toThrow(/unpaired surrogate/);
    // A well-formed pair is a real code point and hashes.
    expect(sha256Hex('\ud83d\ude00')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('restricted canonical JSON', () => {
  it('sorts members by UTF-16 code unit order', () => {
    expect(canonicalizeRestricted({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalizeRestricted({ z: [1, true, null, 'x'], a: {} })).toBe(
      '{"a":{},"z":[1,true,null,"x"]}',
    );
    expect(canonicalizeRestricted({ é: 1, e: 2 })).toBe('{"e":2,"é":1}');
  });

  it('accepts the admitted profile', () => {
    expect(canonicalizeRestricted(null)).toBe('null');
    expect(canonicalizeRestricted(true)).toBe('true');
    expect(canonicalizeRestricted(-9007199254740991)).toBe('-9007199254740991');
    expect(canonicalizeRestricted('Axiom')).toBe('"Axiom"');
    expect(canonicalizeRestricted([])).toBe('[]');
    expect(canonicalizeRestricted({})).toBe('{}');
  });

  const rejected: readonly (readonly [string, unknown, RegExp])[] = [
    ['negative zero', -0, /negative zero/],
    ['a float', 1.5, /non-integer number/],
    ['NaN', Number.NaN, /NaN or Infinity/],
    ['Infinity', Number.POSITIVE_INFINITY, /NaN or Infinity/],
    ['an unsafe integer', 9007199254740992, /unsafe integer/],
    ['BigInt', 10n, /BigInt/],
    ['a Decimal instance', new Decimal('1.5'), /Decimal instance/],
    ['a class instance', new (class Point {})(), /instance of Point/],
    ['boxed String', new String('x'), /boxed primitive/],
    ['boxed Number', new Number(1), /boxed primitive/],
    ['boxed Boolean', new Boolean(true), /boxed primitive/],
    ['a getter', Object.defineProperty({}, 'x', { get: () => 1, enumerable: true }), /accessor/],
    ['a toJSON method', { toJSON: () => 1 }, /toJSON/],
    ['a toJSON method on an array', Object.assign([], { toJSON: () => 1 }), /toJSON/],
    ['a sparse array', sparseArray(), /sparse array/],
    ['a non-index array property', Object.assign([1, 2], { extra: true }), /non-index/],
    ['undefined', undefined, /undefined/],
    ['a function', () => 1, /function/],
    ['a symbol value', Symbol('x'), /symbol/],
    ['a symbol key', { [Symbol('x')]: 1 }, /symbol key/],
    ['a non-enumerable property', Object.defineProperty({}, 'x', { value: 1 }), /non-enumerable/],
    ['an unpaired surrogate', '\ud800', /unpaired surrogate/],
  ];

  it.each(rejected)('refuses %s and names the path', (_label, value, pattern) => {
    expect(() => canonicalizeRestricted(value)).toThrow(pattern);
  });

  it('names the repair in the detail for the one refusal a host meets first', () => {
    // A JSON number with a fractional part is the ordinary way a host serialises a decimal.
    // This refusal keeps its repair in the message: the submission boundary reports the
    // message verbatim, so the guidance survives that path. The detail states the admitted
    // set beside it.
    let refusal: unknown;
    try {
      canonicalizeRestricted({ amount: 1.5 });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).message).toBe(
      'restricted JSON refuses a non-integer number — carry a decimal as a string, such as "1.5" at $.amount',
    );
    expect((refusal as AxiomError).detail).toMatch(/the profile admits safe integers/u);
  });

  it('names the path of a nested refusal', () => {
    expect(() => canonicalizeRestricted({ a: [{ b: 1.5 }] })).toThrow(/\$\.a\[0\]\.b/);
  });

  it('refuses a cycle', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => canonicalizeRestricted(cyclic)).toThrow(/cycle/);
  });

  it('refuses a value reachable twice without calling it a cycle', () => {
    const shared = { a: 1 };
    expect(canonicalizeRestricted({ left: shared, right: shared })).toBe(
      '{"left":{"a":1},"right":{"a":1}}',
    );
  });

  it('does not mutate the value it canonicalises', () => {
    const value = { b: [3, 2, 1], a: { c: 'x' } };
    const snapshot = JSON.stringify(value);
    canonicalizeRestricted(value);
    expect(JSON.stringify(value)).toBe(snapshot);
  });
});

/**
 * Literal expected text, written out by hand from RFC 8785 §3.2.2.2 (member ordering by UTF-16
 * code unit) and §3.2.2.3 (string serialisation, the escapes `JSON.stringify` also emits).
 * Nothing here is produced by the serializer, so a change in its implementation fails a vector instead of
 * silently rewriting the expectation with it.
 */
describe('canonical JSON vectors', () => {
  it('sorts members by UTF-16 code unit, so an astral key sorts before U+FFFF', () => {
    // U+10000 is stored as the surrogate pair D800 DC00. RFC 8785 compares code units, and
    // D800 < FFFF, so the astral member comes first even though its code point (0x10000) is
    // larger than U+FFFF. The insertion order is the reverse, so only a real sort passes.
    expect(canonicalizeRestricted({ '\uFFFF': 2, '\u{10000}': 1 })).toBe(
      '{"\u{10000}":1,"\uFFFF":2}',
    );
  });

  it('writes the five short control escapes and a lower-case \\u00xx for the rest', () => {
    // RFC 8785 §3.2.2.3 admits exactly these escapes: \b \t \n \f \r for U+0008/09/0A/0C/0D,
    // and a lower-case four-digit \u escape for every other control character. `String.raw`
    // keeps the expected text as the backslash sequences the serialiser must emit.
    const controls = Array.from({ length: 0x20 }, (_, unit) => String.fromCharCode(unit)).join('');
    expect(canonicalizeRestricted({ s: controls })).toBe(
      String.raw`{"s":"\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f"}`,
    );
  });

  it('escapes an embedded quote and backslash, and nothing else', () => {
    expect(canonicalizeRestricted({ s: 'say "hi" \\ done' })).toBe(
      String.raw`{"s":"say \"hi\" \\ done"}`,
    );
  });

  it('leaves U+2028 and U+2029 unescaped as their own code points', () => {
    // RFC 8785 does not escape either separator, and neither does `JSON.stringify`. The
    // expected string carries the characters themselves, not the six-character `\u2028` text.
    expect(canonicalizeRestricted({ s: '\u2028\u2029' })).toBe('{"s":"\u2028\u2029"}');
  });

  it('treats a BOM inside a string as data, never as a document prefix', () => {
    // U+FEFF is a zero-width no-break space in the string's data, so it survives verbatim. A
    // document that *begins* with one is not silently stripped either: it is refused as JSON.
    expect(canonicalizeRestricted({ s: 'a\uFEFFb' })).toBe('{"s":"a\uFEFFb"}');
    expect(() => parseRestrictedJson('\uFEFF{}')).toThrow(JsonIngestError);
  });
});

describe('hashing', () => {
  it('hashes a non-ASCII string by its UTF-8 bytes', () => {
    // Independently computed by spec/corpus/tools/compute_golden_hash.py.
    expect(canonicalizeRestricted('café')).toBe('"café"');
    expect(canonicalHash('café')).toBe(
      '28380feb8724d669bc8d4cf5b5a5bb1adbdc61b81ebd06f3fabc567b4f3b0fc5',
    );
    // SHA-256 of the UTF-8 bytes of the text itself, independently computed.
    expect(sha256Hex('café')).toBe(
      '850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e',
    );
  });

  it('digests the bytes of the canonical text the copy produced, and refuses what it refused', () => {
    // `canonicalHash` hashes the text's UTF-8 bytes directly rather than through `sha256Hex`,
    // whose surrogate scan would re-walk text the copy already proved clean. The digest must be
    // the same bytes, and the refusal must still be the profile's: a value the copy refused is
    // never encoded, so the removed scan cannot have been the thing that refused it.
    for (const value of [{ a: 1 }, ['café', -9007199254740991, true, null], { é: [{ b: 'x' }] }]) {
      expect(canonicalHash(value)).toBe(sha256Hex(canonicalizeRestricted(value)));
    }
    expect(() => canonicalHash({ s: '\ud800' })).toThrow(/unpaired surrogate/);
    expect(() => canonicalHash('\udc00')).toThrow(/unpaired surrogate/);
    // A member name is a string leaf too, so the same refusal covers it.
    expect(() => canonicalHash({ '\ud800': 1 })).toThrow(/unpaired surrogate/);
  });

  it('distinguishes a composed spelling from a decomposed one', () => {
    expect(canonicalHash('é')).not.toBe(canonicalHash('e\u0301'));
  });

  it('hashes canonical structures independently of member insertion order', () => {
    expect(canonicalHash({ b: 1, a: 2 })).toBe(
      'd3626ac30a87e6f7a6428233b3c68299976865fa5508e4267c5415c76af7a772',
    );
    expect(canonicalHash({ a: 2, b: 1 })).toBe(canonicalHash({ b: 1, a: 2 }));
  });
});

/**
 * Every refusal in this module states the admitted set or how to carry the value in its
 * `detail`, while the message keeps the refused class and the path. The message is the
 * contract other packages report verbatim, so it never gains the remedy; the detail is the
 * sentence a report relays, so it always carries it. No refusal quotes a submitted value.
 */
describe('a refusal states the admitted set in its detail and keeps the class in its message', () => {
  const cases: readonly (readonly [string, unknown, string, string])[] = [
    [
      'undefined',
      undefined,
      'restricted JSON refuses undefined at $',
      'omit the member or state null',
    ],
    ['a function', () => 1, 'restricted JSON refuses a function at $', 'admits data only'],
    [
      'a symbol',
      Symbol('x'),
      'restricted JSON refuses a symbol at $',
      'admits strings, never symbols',
    ],
    ['BigInt', 10n, 'restricted JSON refuses BigInt at $', 'admits no BigInt values'],
    [
      'an unsafe integer',
      9007199254740992,
      'restricted JSON refuses an unsafe integer at $',
      'admits safe integers only',
    ],
    ['negative zero', -0, 'restricted JSON refuses negative zero at $', 'never negative zero'],
    [
      'a cycle',
      (() => {
        const cyclic: Record<string, unknown> = {};
        cyclic['self'] = cyclic;
        return cyclic;
      })(),
      'restricted JSON refuses a cycle at $.self',
      'admits trees, never cycles',
    ],
    [
      'a sparse array',
      sparseArray(),
      'restricted JSON refuses a sparse array at $[1]',
      'admits dense arrays only',
    ],
  ];

  it.each(cases)('states the repair for %s', (_label, value, message, remedy) => {
    let refusal: unknown;
    try {
      canonicalizeRestricted(value);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).message).toBe(message);
    expect((refusal as AxiomError).detail).toContain(remedy);
  });

  it('states the path on the owned entry when the promise it assumes is broken', () => {
    // `canonicalizeOwned` only refuses when the trusted copy hands the serialiser a value
    // with no JSON form; the refusal names the class the caller promised never to hold and
    // the member path that carried it, never the value itself.
    expect(() => canonicalizeOwned(undefined)).toThrow(AxiomError);
    let refusal: unknown;
    try {
      canonicalizeOwned(undefined);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).path).toBe('$');
    expect((refusal as AxiomError).message).toBe(
      'owned value carries undefined, which has no canonical form; the caller promised canonical wire values only at $',
    );
  });

  it('states the member path that broke the owned promise', () => {
    let refusal: unknown;
    try {
      canonicalizeOwned({ a: [undefined] });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).path).toBe('$.a[0]');
    expect((refusal as AxiomError).message).toContain('$.a[0]');
    expect((refusal as AxiomError).message).toContain('canonical wire values only');
  });

  it.each([
    ['undefined', undefined],
    ['negative zero', -0],
    ['a float', 1.5],
    ['a lone surrogate', '\ud800'],
    ['a nested float', { a: [{ b: 1.5 }] }],
    ['a symbol key', { [Symbol('x')]: 1 }],
  ])('states a $-rooted path for %s', (_label, value) => {
    let refusal: unknown;
    try {
      canonicalizeRestricted(value);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    const error = refusal as AxiomError;
    expect(error.path.startsWith('$')).toBe(true);
    // The message carries the same path, so a log line alone places the refusal.
    expect(error.message.endsWith(` at ${error.path}`)).toBe(true);
  });
});

describe('JSON ingestion', () => {
  it('refuses a duplicate member name with a machine-readable reason and path', () => {
    const top = refusal(() => parseRestrictedJson('{"a":1,"a":2}'));
    expect(top.reason).toBe('duplicate_member');
    expect(top.path).toBe('$');
    expect(refusal(() => parseRestrictedJson('{"outer":{"a":1,"a":2}}')).path).toBe('$.outer');
  });

  it('bounds duplicate member names past 64 code points on surrogate-safe boundaries', () => {
    const exact64Ascii = 'a'.repeat(64);
    const exact64Astral = `${'a'.repeat(63)}\u{1F600}`;
    const over65Astral = `${exact64Astral}z`;

    const asciiRefusal = refusal(() =>
      parseRestrictedJson(`{${JSON.stringify(exact64Ascii)}:1,${JSON.stringify(exact64Ascii)}:2}`),
    );
    expect(asciiRefusal.reason).toBe('duplicate_member');
    expect(asciiRefusal.message).toBe(
      `duplicate object member ${JSON.stringify(exact64Ascii)}; state each member name once at $`,
    );

    const astralRefusal = refusal(() =>
      parseRestrictedJson(
        `{${JSON.stringify(exact64Astral)}:1,${JSON.stringify(exact64Astral)}:2}`,
      ),
    );
    expect(astralRefusal.reason).toBe('duplicate_member');
    expect(astralRefusal.message).toBe(
      `duplicate object member ${JSON.stringify(exact64Astral)}; state each member name once at $`,
    );

    const truncatedRefusal = refusal(() =>
      parseRestrictedJson(`{${JSON.stringify(over65Astral)}:1,${JSON.stringify(over65Astral)}:2}`),
    );
    expect(truncatedRefusal.reason).toBe('duplicate_member');
    expect(truncatedRefusal.message).toBe(
      `duplicate object member ${JSON.stringify(`${exact64Astral}...`)}; state each member name once at $`,
    );
  });

  it.each([
    ['{"a":1.0}', 'integer'],
    ['[1e3]', 'integer'],
    ['[-0]', 'negative_zero'],
    ['[9007199254740992]', 'unsafe_integer'],
    ['{"a":1,}', 'syntax'],
    ['{"a" 1}', 'syntax'],
    ['[1,2', 'syntax'],
    ['"unterminated', 'unterminated_string'],
    ['tru', 'syntax'],
  ])('refuses %s with reason %s', (text, reason) => {
    expect(refusal(() => parseRestrictedJson(text)).reason).toBe(reason);
  });

  it('classifies a token that is not a number at all as a syntax refusal', () => {
    // The number scan stops at the first character that cannot be in a number, so a byte
    // order mark, `NaN` or a bare sign leaves no number spelling at all. Naming that an
    // integer refusal would blame a rule the document never reached; a spelling that *is* a
    // number and is not an integer keeps the `integer` reason.
    expect(refusal(() => parseRestrictedJson('\uFEFF{}')).reason).toBe('syntax');
    expect(refusal(() => parseRestrictedJson('[NaN]')).reason).toBe('syntax');
    expect(refusal(() => parseRestrictedJson('[Infinity]')).reason).toBe('syntax');
    expect(refusal(() => parseRestrictedJson('[-Infinity]')).reason).toBe('syntax');
    expect(refusal(() => parseRestrictedJson('[.5]')).reason).toBe('integer');
    expect(refusal(() => parseRestrictedJson('[01]')).reason).toBe('integer');
  });

  it('names an empty document instead of a number error', () => {
    expect(() => parseRestrictedJson('')).toThrow(/the document is empty/);
    expect(() => parseRestrictedJson('  \n\t')).toThrow(/the document is empty/);
    expect(() => parseRestrictedJson('{"a":')).toThrow(/end of the document/);
  });

  it('states the admitted shape in every ingest refusal without quoting the text', () => {
    const cases: readonly (readonly [string, RegExp])[] = [
      ['{"a":1} trailing', /carries one value and ends there/],
      ['', /state one JSON value/],
      ['"unterminated', /close the string with a quote/],
      ['"\\u12xz"', /four hex digits/],
      ['"\\q"', /only the characters JSON names/],
      ['{"a":1,"a":2}', /state each member name once/],
      ['["\\ud800"]', /only paired surrogates/],
    ];
    for (const [text, remedy] of cases) {
      expect(() => parseRestrictedJson(text), text).toThrow(remedy);
    }
    // A token that starts no JSON value is refused without quoting what was written.
    expect(() => parseRestrictedJson('[NaN]')).toThrow(/starts no JSON value/);
    expect(() => parseRestrictedJson('[NaN]')).not.toThrow(/"N"/);
  });

  it('parses escapes, nesting and integers', () => {
    expect(parseRestrictedJson('{"a":[1,true,null,"x\\n\\u00e9"]}')).toEqual({
      a: [1, true, null, 'x\né'],
    });
    // Whitespace before a closing brace is still whitespace; the member reader must skip it.
    expect(parseRestrictedJson('{"a":1 \n}')).toEqual({ a: 1 });
  });

  it('refuses nesting deeper than the profile bound instead of overflowing the stack', () => {
    const nested = (depth: number): string => `${'['.repeat(depth)}1${']'.repeat(depth)}`;
    // The deepest document the contracts call legal is a rule expression at
    // 32-node budget, which spends two document levels per node inside the rule wrapper: 66
    // container levels. The bound is asserted against that requirement rather than the
    // constant, so headroom can move without this test calling it a defect.
    expect(() => parseRestrictedJson(nested(66))).not.toThrow();

    // The hostile document this bound exists for: a real reader would hit the call-stack
    // limit long before the end, and the operator would get a raw `RangeError` instead of
    // the structured ingest refusal `JSON_INGEST_ERROR` is built from.
    const hostile = nested(100_000);
    const deep = refusal(() => parseRestrictedJson(hostile));
    expect(deep.reason).toBe('nesting');
    expect(deep.message).toMatch(/nesting deeper than \d+ levels/);

    // Object-member nesting is its own recursion. An array-only hostile document would not
    // notice a depth counter that advanced on arrays but not on object values.
    const objectNested = (depth: number): string => `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
    expect(refusal(() => parseRestrictedJson(objectNested(100_000))).reason).toBe('nesting');
  });

  it('refuses a string carrying an unpaired surrogate at ingestion while keeping valid pairs', () => {
    expect(refusal(() => parseRestrictedJson('{"\\ud800":true}')).reason).toBe(
      'unpaired_surrogate',
    );
    expect(refusal(() => parseRestrictedJson('{"a":"\\udc00"}')).reason).toBe('unpaired_surrogate');
    expect(parseRestrictedJson('{"emoji":"\\ud83d\\ude00"}')).toEqual({ emoji: '😀' });
  });

  it('keeps a member named __proto__ as plain data', () => {
    const parsed = parseRestrictedJson('{"__proto__":{"polluted":true},"a":1}');
    expect(Object.hasOwn(parsed as object, '__proto__')).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(canonicalizeRestricted(parsed)).toBe('{"__proto__":{"polluted":true},"a":1}');
  });
});

describe('restricted copy', () => {
  it('refuses a symbol-keyed accessor before any operation can read it', () => {
    const value = Object.defineProperty({}, Symbol.toStringTag, {
      enumerable: true,
      get() {
        throw new Error('the accessor must not run');
      },
    });

    expect(() => copyRestricted(value)).toThrow(/a symbol key/);
  });

  it('refuses a non-plain prototype before reading its symbol accessor', () => {
    const prototype = Object.defineProperty({}, Symbol.toStringTag, {
      get() {
        throw new Error('the inherited accessor must not run');
      },
    });
    const value: unknown = Object.create(prototype);

    expect(() => copyRestricted(value)).toThrow(/non-plain prototype/);
  });

  /**
   * The refusal order is the invariant, not the message: a value whose prototype carries an
   * accessor must be refused *without* running it. A getter that reads host state, throws or
   * mutates would otherwise execute inside the copy — before the copy had decided the value is
   * not one it may read — and the refusal would depend on code outside the value.
   */
  it('refuses a non-plain prototype before reading an inherited string accessor', () => {
    let ran = false;
    const prototype = Object.defineProperty({}, 'toJSON', {
      get() {
        ran = true;
        throw new Error('the inherited accessor must not run');
      },
    });
    const value: unknown = Object.assign(Object.create(prototype), { a: 1 });

    expect(() => copyRestricted(value)).toThrow(/non-plain prototype/);
    expect(ran).toBe(false);
    // The same prototype with a legal own member only: still the prototype's answer, because
    // the copy must not read a member through a chain it has already refused.
    expect(() => canonicalizeRestricted(value)).toThrow(/non-plain prototype/);
    expect(ran).toBe(false);
  });

  it('describes a refusing prototype from its own data, never by reading it', () => {
    // `describePrototype` is the one place the copy looks at a prototype at all, and it must
    // read the `constructor` *descriptor* rather than the property: a prototype that states a
    // getter there would otherwise run while the refusal is being written.
    let ran = false;
    const prototype = {
      get constructor() {
        ran = true;
        throw new Error('the prototype accessor must not run');
      },
    };
    const value: unknown = Object.create(prototype);

    expect(() => copyRestricted(value)).toThrow(
      'restricted JSON refuses an object with a non-plain prototype at $',
    );
    expect(ran).toBe(false);
  });

  it('refuses an Array subclass before reading its prototype accessor', () => {
    // `copyArray` decides the prototype for the same reason `copyRecord` does; a subclass whose
    // prototype holds a getter used to be classified only after its indices were read.
    let ran = false;
    class Rows extends Array<number> {}
    Object.defineProperty(Rows.prototype, Symbol.toStringTag, {
      get() {
        ran = true;
        throw new Error('the inherited accessor must not run');
      },
    });
    const value: unknown = Rows.from([1, 2]);

    expect(() => copyRestricted(value)).toThrow(/Array subclass/);
    expect(ran).toBe(false);
  });

  it('accepts legal nesting without rebuilding the ancestor set per level', () => {
    let deep: unknown = 'leaf';
    for (let level = 0; level < 66; level += 1) deep = { child: deep };
    expect(() => copyRestricted(deep)).not.toThrow();
  });

  it('refuses a value nested deeper than the profile bound instead of overflowing the stack', () => {
    let deep: unknown = 'leaf';
    for (let level = 0; level < 100_000; level += 1) deep = { child: deep };
    expect(() => copyRestricted(deep)).toThrow(AxiomError);
    expect(() => copyRestricted(deep)).toThrow(/nesting deeper than \d+ levels/);
    // Canonicalisation walks the same copy, so the refusal is what an operator sees there.
    expect(() => canonicalizeRestricted(deep)).toThrow(/nesting deeper than \d+ levels/);
  });

  it('refuses a cycle reached below the root', () => {
    const root: Record<string, unknown> = { child: {} };
    const child = root['child'] as Record<string, unknown>;
    child['parent'] = root;
    expect(() => copyRestricted(root)).toThrow(/cycle/);
  });

  it('keeps a sibling reachable twice as a plain copy rather than a cycle', () => {
    const shared = { value: 1 };
    expect(copyRestricted({ left: shared, right: shared })).toEqual({
      left: { value: 1 },
      right: { value: 1 },
    });
  });
});

/**
 * `MAX_NESTING_DEPTH` is the deepest *container* nesting the profile admits, and both walks
 * check it where a container opens. Counting values instead admitted one extra level for an
 * empty innermost container and refused the same depth holding a leaf, so every shape is
 * pinned on both sides of the boundary, empty and with a leaf.
 */
describe('the nesting bound counts containers', () => {
  const arrays = (depth: number, innermost: string): string =>
    `${'['.repeat(depth)}${innermost}${']'.repeat(depth)}`;
  const objects = (depth: number, innermostEmpty: boolean): string =>
    innermostEmpty
      ? `${'{"a":'.repeat(depth - 1)}{}${'}'.repeat(depth - 1)}`
      : `${'{"a":'.repeat(depth)}null${'}'.repeat(depth)}`;

  const shapes = (depth: number): readonly (readonly [string, string])[] => [
    [`${String(depth)} nested arrays, innermost empty`, arrays(depth, '')],
    [`${String(depth)} nested arrays, innermost holding a leaf`, arrays(depth, '1')],
    [`${String(depth)} nested objects, innermost empty`, objects(depth, true)],
    [`${String(depth)} nested objects, innermost holding a leaf`, objects(depth, false)],
  ];

  it.each([...shapes(127), ...shapes(128)])('admits %s', (_label, document) => {
    const parsed = parseRestrictedJson(document);
    // The copy is the profile's second walk; a document the reader admits must survive it.
    expect(() => copyRestricted(parsed)).not.toThrow();
    expect(() => canonicalizeRestricted(parsed)).not.toThrow();
  });

  it.each(shapes(129))('refuses %s as a nesting refusal', (_label, document) => {
    const error = refusal(() => parseRestrictedJson(document));
    expect(error.reason).toBe('nesting');
    expect(error.message).toMatch(/nesting deeper than 128 levels/);
  });

  function nestArray(depth: number, innermost: unknown): unknown {
    let value: unknown = innermost;
    for (let level = 1; level < depth; level += 1) value = [value];
    return value;
  }

  function nestObject(depth: number, innermost: unknown): unknown {
    let value: unknown = innermost;
    for (let level = 1; level < depth; level += 1) value = { a: value };
    return value;
  }

  it.each([127, 128])('copies %i containers built in memory', (depth) => {
    expect(() => copyRestricted(nestArray(depth, []))).not.toThrow();
    expect(() => copyRestricted(nestArray(depth, [1]))).not.toThrow();
    expect(() => copyRestricted(nestObject(depth, {}))).not.toThrow();
    expect(() => copyRestricted(nestObject(depth, { a: 1 }))).not.toThrow();
  });

  it('refuses the copy of 129 containers, empty or holding a leaf', () => {
    for (const deep of [
      nestArray(129, []),
      nestArray(129, [1]),
      nestObject(129, {}),
      nestObject(129, { a: 1 }),
    ]) {
      expect(() => copyRestricted(deep)).toThrow(/nesting deeper than 128 levels/);
      expect(() => canonicalizeRestricted(deep)).toThrow(/nesting deeper than 128 levels/);
    }
  });
});

/**
 * `CANON-1.1.3` refuses a `toJSON` *method*, because a canonical form must not depend on
 * code. A member merely named `toJSON` is a string key (`CANON-1.1.2`) and hashes as data.
 * Ingestion accepts both spellings, so the copier must admit the data one: an admitted
 * document that cannot be hashed would make the reader's stated invariant false.
 */
describe('a toJSON method is behaviour; a toJSON member is data', () => {
  it('canonicalises a document whose only toJSON is a data member', () => {
    const parsed = parseRestrictedJson('{"toJSON":1}');
    expect(canonicalizeRestricted(parsed)).toBe('{"toJSON":1}');
    expect(canonicalHash(parsed)).toMatch(/^[0-9a-f]{64}$/);
    // Nested, and beside another member, the name is still data.
    expect(canonicalizeRestricted(parseRestrictedJson('{"a":{"toJSON":{"b":1}},"c":2}'))).toBe(
      '{"a":{"toJSON":{"b":1}},"c":2}',
    );
  });

  it('admits the name at both boundaries, so the predicate and the copier agree', () => {
    // One rule decides both answers (`objectShapeViolation`): `CANON-1.1.3` refuses the
    // `toJSON` *method* a writer would invoke, and a data member with that name is a string
    // key (`CANON-1.1.2`). The wire pre-flight and the copier must not split on it.
    const parsed = parseRestrictedJson('{"toJSON":1}');
    expect(isWireValue(parsed)).toBe(true);
    expect(canonicalizeRestricted(parsed)).toBe('{"toJSON":1}');
  });

  it('canonicalises every document the reader admits, names and depth included', () => {
    // The reader's stated contract, exercised on the shapes that used to break it.
    for (const document of [
      '{"toJSON":1,"constructor":{"toJSON":null},"__proto__":[true]}',
      `${'['.repeat(128)}${']'.repeat(128)}`,
      '"\uFEFF"',
      '[1,2,3]',
    ]) {
      expect(() => canonicalizeRestricted(parseRestrictedJson(document))).not.toThrow();
    }
  });

  it('decides a plain object by its own data, not by a mutated Object.prototype', () => {
    const value = { a: [1, { b: true }], z: {} };
    const text = canonicalizeRestricted(value);
    const digest = canonicalHash({ a: [1, { b: true }] });
    // An inherited `toJSON` is ambient code, not part of the value. The serializer reads only
    // own members and array indices, so without a shielded copy this would replace every
    // container in the document.
    Object.defineProperty(Object.prototype, 'toJSON', {
      value: () => ({ polluted: true }),
      configurable: true,
      writable: true,
    });
    try {
      expect(canonicalizeRestricted(value)).toBe(text);
      expect(canonicalHash({ a: [1, { b: true }] })).toBe(digest);
      expect(isWireValue({ a: 1 })).toBe(true);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'toJSON');
    }
    expect(canonicalizeRestricted(value)).toBe(text);
  });

  it('does not refuse a plain object because the prototype carries a toJSON name', () => {
    Object.defineProperty(Object.prototype, 'toJSON', {
      value: 1,
      configurable: true,
      writable: true,
    });
    try {
      expect(canonicalizeRestricted({ a: 1 })).toBe('{"a":1}');
      expect(isWireValue({ a: 1 })).toBe(true);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'toJSON');
    }
  });
});

describe('prototype-shaped names and duplicate members at the boundary', () => {
  it('hashes __proto__ and constructor members as plain data', () => {
    const parsed = parseRestrictedJson('{"__proto__":{"polluted":true},"constructor":2}');
    expect(canonicalizeRestricted(parsed)).toBe('{"__proto__":{"polluted":true},"constructor":2}');
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    // A `constructor` member is a string key too, not a class to instantiate.
    expect(canonicalizeRestricted({ constructor: 1, prototype: 2 })).toBe(
      '{"constructor":1,"prototype":2}',
    );
  });

  it('refuses a duplicate member at the deepest admitted level', () => {
    // 127 lists around one object is 128 containers, the deepest the profile admits.
    const legal = `${'['.repeat(127)}{"a":1,"a":2}${']'.repeat(127)}`;
    expect(refusal(() => parseRestrictedJson(legal)).reason).toBe('duplicate_member');
  });

  it('reports the depth refusal before a duplicate it refuses to reach', () => {
    // 128 lists around one object is 129 containers: the object is refused as it opens, so
    // the duplicate inside it is never classified.
    const tooDeep = `${'['.repeat(128)}{"a":1,"a":2}${']'.repeat(128)}`;
    expect(refusal(() => parseRestrictedJson(tooDeep)).reason).toBe('nesting');
  });
});

describe('restricted JSON ingestion refusals', () => {
  it.each([
    ['{"a":1} trailing', /trailing/],
    ['"\\u12"', /unicode escape/],
    ['"\\q"', /invalid escape/],
    ['{"a":1,"\\u0061":2}', /duplicate object member "a"/],
    ['[1, 2', /expected/],
  ])('refuses %s', (text, expected) => {
    expect(() => parseRestrictedJson(text)).toThrow(expected);
  });
});

describe('restrictedValueRefusal and copyRestricted array-shape parity', () => {
  it('refuses an array carrying a symbol key identically to copyRestricted', () => {
    const list: unknown[] = [1, 2];
    Object.defineProperty(list, Symbol('tag'), { value: true, enumerable: true });
    expect(restrictedValueRefusal(list)).toEqual({
      path: '$',
      reason: 'non_json_value',
      detail: 'a symbol key',
    });
    expect(() => copyRestricted(list)).toThrow(/symbol key/);
  });

  it('refuses an array carrying an own accessor without invoking its getter', () => {
    let called = false;
    const list: unknown[] = [1];
    Object.defineProperty(list, 0, {
      get: () => {
        called = true;
        return 1;
      },
      enumerable: true,
      configurable: true,
    });
    expect(restrictedValueRefusal(list)).toEqual({
      path: '$',
      reason: 'non_json_value',
      detail: 'an accessor property (0)',
    });
    expect(called).toBe(false);
    expect(() => copyRestricted(list)).toThrow(/accessor property \(0\)/);
    expect(called).toBe(false);
  });

  it('refuses an array carrying a non-enumerable property or callable toJSON', () => {
    const hidden: unknown[] = [1];
    Object.defineProperty(hidden, 'secret', { value: 2, enumerable: false });
    expect(restrictedValueRefusal(hidden)).toEqual({
      path: '$',
      reason: 'non_json_value',
      detail: 'a non-enumerable property (secret)',
    });
    expect(() => copyRestricted(hidden)).toThrow(/non-enumerable property \(secret\)/);

    const withToJson = Object.assign([1], { toJSON: () => 1 });
    expect(restrictedValueRefusal(withToJson)).toEqual({
      path: '$',
      reason: 'non_json_value',
      detail: 'a toJSON method',
    });
    expect(() => copyRestricted(withToJson)).toThrow(/toJSON method/);
  });
});
