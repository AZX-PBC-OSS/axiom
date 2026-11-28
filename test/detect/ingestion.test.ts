import { describe, expect, it } from 'vitest';
import { checkSchema } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  JsonIngestError,
  canonicalHash,
  canonicalizeRestricted,
  copyRestricted,
  isRecord,
  isWireValue,
  parseRestrictedJson,
  sha256Hex,
} from '@azx-pbc/axiom-runtime';

/**
 * The restricted-profile attack surface, read the way an adversary reads it.
 *
 * One question is under test: can restricted ingestion, or the canonical form built from it,
 * be made to accept, or emit, a value the profile must refuse (`CANON-1.1.x`)? Every case
 * below is a document a hostile client can put on the wire, or a value a host can hand to
 * `canonicalHash`, and each one has to end in a typed refusal that names the path — never a
 * coerced value, never a silently dropped member, and never a write to `Object.prototype`.
 *
 * The last block, `red team`, holds the cases that answer *yes* today. They are written as
 * the behaviour the contract states, so they fail while the defect is open rather than
 * describing it as intended.
 */

/** The refusal one ingest attempt produced, or a failure saying the document was accepted. */
function ingestRefusal(text: string): JsonIngestError {
  try {
    parseRestrictedJson(text);
  } catch (error) {
    if (error instanceof JsonIngestError) return error;
    throw error;
  }
  throw new Error(`restricted ingestion accepted ${JSON.stringify(text)}`);
}

/** The canonical text, or the refusal text, so a failure reads as the refusal that happened. */
type CanonicalAttempt = { readonly text: string } | { readonly refusal: string };

function canonicalAttempt(value: unknown): CanonicalAttempt {
  try {
    return { text: canonicalizeRestricted(value) };
  } catch (error) {
    if (error instanceof Error) return { refusal: error.message };
    throw error;
  }
}

/** The document as a record, or a failure naming the shape that arrived instead. */
function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`expected a record, received ${typeof value}`);
  return value;
}

/** Every own name on `Object.prototype`, so a test can prove nothing was added to it. */
function prototypeNames(): readonly string[] {
  return Object.getOwnPropertyNames(Object.prototype).sort();
}

describe('duplicate object members are refused before a value exists', () => {
  const duplicates: readonly (readonly [string, string])[] = [
    ['{"a":1,"a":2}', '$'],
    ['{"a":1,"b":2,"a":1}', '$'],
    ['{"outer":{"a":1,"a":2}}', '$.outer'],
    ['[{"a":1,"a":2}]', '$[0]'],
    ['{"a":{"b":{"c":1,"c":2}}}', '$.a.b'],
    // A duplicate spelled through an escape is still one name after decoding.
    ['{"a":1,"\\u0061":2}', '$'],
    ['{"__proto__":1,"\\u005f_proto__":2}', '$'],
    ['{"constructor":1,"constructor":2}', '$'],
    ['{"prototype":1,"prototype":2}', '$'],
    ['{"":1,"":2}', '$'],
  ];

  it.each(duplicates)('refuses %s at %s with a typed refusal', (text, path) => {
    const refusal = ingestRefusal(text);
    expect(refusal.reason).toBe('duplicate_member');
    expect(refusal.path).toBe(path);
    expect(refusal.offset).toBeGreaterThan(0);
    // The message has to name the duplicated member, or an author cannot find it.
    expect(refusal.message).toMatch(/duplicate object member/);
  });

  it('refuses the duplicate that a last-wins parser would silently keep', () => {
    // The reason the reader exists (`CANON-1.1.5`): `JSON.parse` keeps the last member, so a
    // document that states two different values under one name hashes as if it stated only
    // one. The reader must not be that parser.
    const text = '{"access":"read_only","access":"hidden"}';
    expect(JSON.parse(text)).toEqual({ access: 'hidden' });
    expect(ingestRefusal(text).reason).toBe('duplicate_member');
  });

  it('leaves Object.prototype untouched through every duplicate refusal', () => {
    const before = prototypeNames();
    for (const [text] of duplicates) ingestRefusal(text);
    expect(prototypeNames()).toEqual(before);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });
});

describe('prototype-shaped member names stay plain data', () => {
  it('keeps __proto__, constructor and prototype as own members with no global effect', () => {
    const before = prototypeNames();
    const text =
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},' +
      '"prototype":{"polluted":true}}';
    const parsed = parseRestrictedJson(text);
    expect(isRecord(parsed)).toBe(true);
    const record = asRecord(parsed);

    // Own data members, not a prototype write: the parsed object still inherits from
    // `Object.prototype`, which is where a naive `target[key] = value` would have put them.
    expect(Object.hasOwn(record, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    expect(Object.keys(record)).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(prototypeNames()).toEqual(before);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);

    // The member survives canonicalisation as data, and the value it holds is hashed.
    expect(canonicalizeRestricted(parsed)).toBe(text);
    expect(canonicalHash(parsed)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes a smuggled __proto__ member exactly as it hashes any other member', () => {
    // A member named `__proto__` is a string key (`CANON-1.1.2`), so it must hash like one:
    // a reader that dropped it, or promoted it to the prototype, would commit to different
    // bytes for the same document than a member named anything else.
    const smuggled = parseRestrictedJson('{"__proto__":1,"a":2}');
    const renamed = parseRestrictedJson('{"b":1,"a":2}');
    expect(canonicalizeRestricted(smuggled)).toBe('{"__proto__":1,"a":2}');
    expect(canonicalizeRestricted(smuggled)).not.toBe(canonicalizeRestricted(renamed));
    expect(canonicalHash(smuggled)).not.toBe(canonicalHash(renamed));
  });

  it('keeps the namespace keys out of the profile only when they are not own data', () => {
    // The contrast that makes the case above meaningful: an object whose *prototype* was
    // replaced is refused, so the two documents are not the same value.
    const replaced = Object.create({ polluted: true }) as Record<string, unknown>;
    expect(() => canonicalizeRestricted(replaced)).toThrow(AxiomError);
    expect(() => canonicalizeRestricted(replaced)).toThrow(/non-plain prototype/);
  });
});

describe('numbers are canonical JSON integers only', () => {
  const refusals: readonly (readonly [string, JsonIngestError['reason']])[] = [
    ['[1.0]', 'integer'],
    ['[1.50]', 'integer'],
    ['[0.5]', 'integer'],
    ['[.5]', 'integer'],
    ['[5.]', 'integer'],
    ['[1e3]', 'integer'],
    ['[1E3]', 'integer'],
    ['[1e+3]', 'integer'],
    ['[1.5e-3]', 'integer'],
    ['[+1]', 'integer'],
    ['[01]', 'integer'],
    ['[-01]', 'integer'],
    ['[-0]', 'negative_zero'],
    ['{"a":-0}', 'negative_zero'],
    // `-0` spelled any other way is still not the integer zero.
    ['[-0.0]', 'integer'],
    ['[9007199254740992]', 'unsafe_integer'],
    ['[-9007199254740992]', 'unsafe_integer'],
    [`[1${'0'.repeat(400)}]`, 'unsafe_integer'],
  ];

  it.each(refusals)('refuses %s with reason %s', (text, reason) => {
    expect(ingestRefusal(text).reason).toBe(reason);
  });

  it.each(['[NaN]', '[Infinity]', '[-Infinity]'])(
    'refuses %s rather than reading it as a number',
    (text) => {
      // These are not JSON at all, so the refusal is a syntax-class refusal rather than a
      // number read that happened to fail. Asserting the class keeps a future reader from
      // "helpfully" parsing them with `Number`.
      expect(() => parseRestrictedJson(text)).toThrow(JsonIngestError);
      // `JSON.parse` refuses them too; the reader is never more lenient than JSON.
      expect(() => JSON.parse(text)).toThrow(SyntaxError);
    },
  );

  it('accepts the integer bounds and refuses the first integer outside them', () => {
    expect(parseRestrictedJson('[9007199254740991]')).toEqual([9007199254740991]);
    expect(parseRestrictedJson('[-9007199254740991]')).toEqual([-9007199254740991]);
    expect(ingestRefusal('[9007199254740992]').reason).toBe('unsafe_integer');
  });

  it('refuses -0, NaN, Infinity and a float as values, with the path that holds them', () => {
    expect(canonicalAttempt({ a: [-0] })).toEqual({
      refusal: 'restricted JSON refuses negative zero at $.a[0]',
    });
    expect(canonicalAttempt({ a: Number.NaN })).toEqual({
      refusal: 'restricted JSON refuses NaN or Infinity at $.a',
    });
    expect(canonicalAttempt({ a: Number.POSITIVE_INFINITY })).toEqual({
      refusal: 'restricted JSON refuses NaN or Infinity at $.a',
    });
    expect(canonicalAttempt({ a: 1.5 })).toEqual({
      // The refusal names the repair as well as the rule: a host that serialises a decimal as a
      // JSON number is told to carry it as a string. The value is still refused, at its path.
      refusal:
        'restricted JSON refuses a non-integer number — carry a decimal as a string, such as "1.5" at $.a',
    });
  });

  it('does not let a fractional spelling be repaired into an integer', () => {
    // `1.0` and `1` denote one number, but only `1` is a canonical spelling. A reader that
    // converted the first would hash a document the author never wrote (`CANON-1.1.4`).
    expect(ingestRefusal('[1.0]').reason).toBe('integer');
    expect(parseRestrictedJson('[1]')).toEqual([1]);
  });
});

describe('strings, escapes and byte order marks', () => {
  it.each([
    ['["\\ud800"]', 'a lone high escape in a value'],
    ['["\\udc00"]', 'a lone low escape in a value'],
    ['["\\ud800\\ud800\\udc00"]', 'a high escape followed by a pair'],
    ['["\\ud800a"]', 'a high escape followed by a plain character'],
    ['{"\\ud800":1}', 'a lone high escape in a member name'],
    ['["\ud800"]', 'a raw lone high surrogate'],
    ['["a\udc00"]', 'a raw lone low surrogate'],
    ['{"a\udc00b":1}', 'a raw lone low surrogate in a member name'],
  ])('refuses %s (%s)', (text) => {
    expect(ingestRefusal(text).reason).toBe('unpaired_surrogate');
  });

  it('keeps a well-formed pair, whether both units are escaped or only one', () => {
    expect(parseRestrictedJson('["\\ud83d\\ude00"]')).toEqual(['😀']);
    expect(parseRestrictedJson('["\ud83d\\ude00"]')).toEqual(['😀']);
    expect(canonicalizeRestricted('😀')).toBe('"😀"');
  });

  it.each([
    ['"\\u12"', 'a short hex escape'],
    ['"\\u12G4"', 'a non-hex escape digit'],
    ['"\\q"', 'an escape JSON does not define'],
    ['"\\"', 'a trailing backslash'],
  ])('refuses %s (%s)', (text) => {
    expect(() => parseRestrictedJson(text)).toThrow(JsonIngestError);
  });

  it('refuses an unescaped control character inside a string', () => {
    expect(ingestRefusal('["a\u0000b"]').reason).toBe('control_character');
    expect(ingestRefusal('["a\u001fb"]').reason).toBe('control_character');
    // The escaped spelling is the one the profile admits, and it decodes to the same member.
    expect(parseRestrictedJson('["a\\u0000b"]')).toEqual(['a\u0000b']);
  });

  it('refuses a byte order mark as a document prefix while keeping it as string data', () => {
    // A UTF-8 BOM is not JSON whitespace: stripping it would make two byte sequences decode
    // to one document, and a caller who stripped it elsewhere would hash different bytes.
    expect(ingestRefusal('\uFEFF{}')).toBeInstanceOf(JsonIngestError);
    expect(() => JSON.parse('\uFEFF{}')).toThrow(SyntaxError);
    // Inside a string the same code point is data, and it survives verbatim.
    expect(parseRestrictedJson('{"a":"\uFEFF"}')).toEqual({ a: '\uFEFF' });
    expect(canonicalizeRestricted({ a: '\uFEFF' })).toBe('{"a":"\uFEFF"}');
  });

  it('refuses a lone surrogate in a value or a name it is asked to hash', () => {
    expect(() => canonicalizeRestricted('\ud800')).toThrow(/unpaired surrogate/);
    expect(() => canonicalizeRestricted({ '\udc00': 1 })).toThrow(/unpaired surrogate/);
    expect(() => canonicalHash({ a: 'x\ud800' })).toThrow(AxiomError);
    // The UTF-8 encoder would substitute U+FFFD, so two distinct strings would hash alike.
    expect(() => sha256Hex('\ud800')).toThrow(/unpaired surrogate/);
    expect(sha256Hex('\ud83d\ude00')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a value whose text cannot be UTF-8 encoded instead of hashing a substitution', () => {
    expect(() => sha256Hex('\ud83d')).toThrow(/unpaired surrogate/);
    expect(() => sha256Hex('\ude00')).toThrow(/unpaired surrogate/);
  });
});

describe('member names: composed and decomposed spellings are different values', () => {
  const composed = '{"caf\u00e9":1}';
  const decomposed = '{"cafe\u0301":1}';

  it('hashes a composed name and its decomposed spelling differently', () => {
    // `CANON-1.1.6`: non-ASCII hashes by its UTF-8 bytes, so no normalisation is performed.
    // A reader that normalised would collapse two names an author can tell apart.
    expect(parseRestrictedJson(composed)).not.toEqual(parseRestrictedJson(decomposed));
    expect(canonicalHash(parseRestrictedJson(composed))).not.toBe(
      canonicalHash(parseRestrictedJson(decomposed)),
    );
    // Both are admitted, and holding both is not a duplicate: they are two names.
    expect(Object.keys(asRecord(parseRestrictedJson('{"caf\u00e9":1,"cafe\u0301":2}')))).toEqual([
      'caf\u00e9',
      'cafe\u0301',
    ]);
  });

  it('decodes an escaped name to the one value it spells, which is then a duplicate', () => {
    // The other half of the rule: the reader normalises the *encoding*, never the *value*.
    expect(ingestRefusal('{"caf\u00e9":1,"caf\\u00e9":2}').reason).toBe('duplicate_member');
    expect(canonicalHash(parseRestrictedJson('{"caf\\u00e9":1}'))).toBe(
      canonicalHash(parseRestrictedJson(composed)),
    );
  });

  it('hashes an astral name and its escaped spelling alike', () => {
    expect(canonicalizeRestricted(parseRestrictedJson('{"\\ud83d\\ude00":1}'))).toBe('{"😀":1}');
  });
});

describe('RFC 8785 ordering and escaping', () => {
  it.each<readonly [string, unknown, string]>([
    ['sorts members by code unit', { b: 1, a: 2 }, '{"a":2,"b":1}'],
    [
      'sorts an astral name before U+FFFF',
      { '\uFFFF': 2, '\u{10000}': 1 },
      '{"\u{10000}":1,"\uFFFF":2}',
    ],
    ['keeps array order', { a: [2, 1] }, '{"a":[2,1]}'],
    ['writes the five short control escapes', { s: '\b\t\n\f\r' }, '{"s":"\\b\\t\\n\\f\\r"}'],
    [
      'writes other controls as lower-case \\u00xx',
      { s: '\u0000\u000b\u001f' },
      '{"s":"\\u0000\\u000b\\u001f"}',
    ],
    [
      'escapes the quote and the backslash',
      { s: 'say "hi" \\ done' },
      '{"s":"say \\"hi\\" \\\\ done"}',
    ],
    ['leaves a solidus unescaped', { s: 'a/b' }, '{"s":"a/b"}'],
    ['leaves DEL unescaped', { s: '\u007f' }, '{"s":"\u007f"}'],
    ['leaves the paragraph separators unescaped', { s: '\u2028\u2029' }, '{"s":"\u2028\u2029"}'],
    ['emits a non-ASCII character as itself', 'café', '"café"'],
  ])('%s', (_label, value, expected) => {
    expect(canonicalizeRestricted(value)).toBe(expected);
  });

  it('orders names a reader produced, not just names a test wrote', () => {
    expect(canonicalizeRestricted(parseRestrictedJson('{"b":1,"a":{"d":4,"c":3}}'))).toBe(
      '{"a":{"c":3,"d":4},"b":1}',
    );
  });
});

describe('hash stability', () => {
  it('hashes one value alike however its members were ordered', () => {
    const left = parseRestrictedJson('{"b":[2,{"d":4,"c":3}],"a":1}');
    const right = parseRestrictedJson('{"a":1,"b":[2,{"c":3,"d":4}]}');
    expect(canonicalizeRestricted(left)).toBe(canonicalizeRestricted(right));
    expect(canonicalHash(left)).toBe(canonicalHash(right));
    // The same holds for values that never crossed the text boundary.
    expect(canonicalHash({ b: 1, a: [true, null] })).toBe(canonicalHash({ a: [true, null], b: 1 }));
  });

  it('hashes a changed value differently, at every position', () => {
    const base = canonicalHash(parseRestrictedJson('{"a":1,"b":["x",2]}'));
    expect(canonicalHash(parseRestrictedJson('{"a":2,"b":["x",2]}'))).not.toBe(base);
    expect(canonicalHash(parseRestrictedJson('{"a":1,"b":["y",2]}'))).not.toBe(base);
    expect(canonicalHash(parseRestrictedJson('{"a":1,"b":["x",3]}'))).not.toBe(base);
    // A reordered array is a different value; only object members are order-free.
    expect(canonicalHash(parseRestrictedJson('{"a":1,"b":[2,"x"]}'))).not.toBe(base);
  });

  it('derives the digest from the canonical text and nothing else', () => {
    const value = parseRestrictedJson('{"b":1,"a":"café"}');
    expect(canonicalHash(value)).toBe(sha256Hex(canonicalizeRestricted(value)));
    expect(canonicalHash(value)).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalHash(value)).toBe(canonicalHash(parseRestrictedJson('{"a":"café","b":1}')));
  });

  it('hashes a null-prototype record like the plain record it equals', () => {
    // Two spellings of one value, not two values: the copy admits a null prototype
    // (`CANON-1.1.3` refuses only a *non-plain* one).
    const bare: Record<string, unknown> = Object.create(null);
    bare['a'] = 1;
    expect(canonicalHash(bare)).toBe(canonicalHash({ a: 1 }));
  });
});

describe('depth and size are bounded by a structured refusal', () => {
  const filledArray = (depth: number): string => `${'['.repeat(depth)}1${']'.repeat(depth)}`;
  const nestedObject = (depth: number): string => `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;

  it('accepts the deepest document the contracts call legal', () => {
    // A rule expression at the 32-node budget spends two document levels per node, so the
    // deepest legal document sits near 66 container levels.
    expect(() => parseRestrictedJson(filledArray(66))).not.toThrow();
    expect(() => parseRestrictedJson(nestedObject(66))).not.toThrow();
  });

  it('refuses a value nested past the bound with a typed refusal, not a stack overflow', () => {
    expect(ingestRefusal(filledArray(129)).reason).toBe('nesting');
    expect(ingestRefusal(nestedObject(129)).reason).toBe('nesting');
    expect(ingestRefusal(filledArray(100_000)).reason).toBe('nesting');
    expect(ingestRefusal(nestedObject(100_000)).reason).toBe('nesting');
    // The copy walks the same bound, so a hostile tree is refused there too.
    let deep: unknown = 'leaf';
    for (let level = 0; level < 100_000; level += 1) deep = { child: deep };
    expect(() => copyRestricted(deep)).toThrow(AxiomError);
    expect(() => copyRestricted(deep)).toThrow(/nesting deeper than 128 levels/);
    expect(() => canonicalizeRestricted(deep)).toThrow(/nesting deeper than 128 levels/);
  });

  it('has no size gate that would refuse a wide but shallow document', () => {
    // The profile bounds nesting because both walks are recursive; it does not bound width,
    // so a large legal document is read rather than refused for its size.
    const wide = JSON.stringify(Array.from({ length: 50_000 }, (_, index) => index));
    expect(parseRestrictedJson(wide)).toHaveLength(50_000);
    expect(canonicalHash(parseRestrictedJson(wide))).toMatch(/^[0-9a-f]{64}$/);
    const long = `"${'a'.repeat(200_000)}"`;
    expect(parseRestrictedJson(long)).toHaveLength(200_000);
  });

  it('refuses a lone surrogate before the depth walk spends memory on it', () => {
    expect(ingestRefusal(`"${'a'.repeat(1000)}\ud800"`).reason).toBe('unpaired_surrogate');
  });
});

describe('the compiler reaches the same reader, not JSON.parse', () => {
  it('reports a duplicate member as an ingest diagnostic and compiles nothing', () => {
    const verdict = checkSchema('{"schemaId":"a","schemaId":"b"}');
    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('the compiler accepted a duplicate member');
    expect(verdict.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(verdict.diagnostics[0]?.detail).toMatch(/duplicate object member "schemaId"/);
    expect(verdict.diagnostics).toHaveLength(1);
  });

  it('reports a duplicate spelled through an escape and names the path', () => {
    const verdict = checkSchema('{"fields":[{"fieldId":"f_a","fieldId":"f_b"}]}');
    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('the compiler accepted a duplicate member');
    expect(verdict.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(verdict.diagnostics[0]?.path).toBe('$.fields[0]');
  });
});

/**
 * The cases that answer the question with *yes*. Each is the behaviour the contract states,
 * so a failure here is the defect, not a stale expectation.
 */
describe('red team', () => {
  it('refuses a document whose containers reach the bound, whether or not one is empty', () => {
    // `MAX_NESTING_DEPTH` is "the deepest container nesting the restricted profile admits"
    // (`packages/runtime/src/canonical/restricted.ts:22`), and the refusal text says
    // "nesting deeper than 128 levels". 129 containers is deeper than that in either shape,
    // yet the reader opens a container without checking its own depth — only the value
    // *inside* it (`packages/runtime/src/canonical/restricted-json.ts:67`, reached from
    // `parseValue`), so an empty innermost container is never counted. The clear case is
    // accepted while the identical depth with a leaf is refused: `[`x129 + `]`x129.
    expect(ingestRefusal(`${'['.repeat(129)}${']'.repeat(129)}`).reason).toBe('nesting');
  });

  it('canonicalises every document its own reader accepts', () => {
    // The reader states the invariant at `packages/runtime/src/canonical/restricted-json.ts:11`:
    // "text that this reader accepts is in the shape the copier will admit". `toJSON` here is
    // an ordinary own data member with an integer value, which `CANON-1.1.2` admits as a
    // string key; `CANON-1.1.3` refuses the `toJSON` *method* a writer would invoke, not the
    // name, and the copier and the wire predicate now say so with one rule.
    const parsed = parseRestrictedJson('{"toJSON":1}');
    expect(isWireValue(parsed)).toBe(true);
    expect(canonicalAttempt(parsed)).toEqual({ text: '{"toJSON":1}' });
  });

  it('copies every accepted document into a value its own predicate admits', () => {
    // `copyRestricted` is what the wire reader stores (`model/wire.ts`), so a document the
    // reader accepts must survive that copy as a value `isWireValue` accepts. The two used to
    // disagree about a `toJSON` member; they now ask one function, and this pins the pair.
    const accepted = [
      '{"toJSON":1}',
      '{"toJSON":{"toJSON":null}}',
      '{"__proto__":1,"constructor":2,"prototype":3}',
      `[[[]]]`,
      `${'['.repeat(128)}${']'.repeat(128)}`,
      '"\uFEFF"',
      `[${'1,'.repeat(500)}1]`,
    ];
    for (const text of accepted) {
      const parsed = parseRestrictedJson(text);
      const copied = copyRestricted(parsed);
      expect(isWireValue(copied)).toBe(true);
      expect(canonicalizeRestricted(copied)).toBe(canonicalizeRestricted(parsed));
    }
  });
});
