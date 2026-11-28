import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { documentPath, documentSegments, parseDocumentPath } from '../document-path.js';

describe('document path rendering', () => {
  it('renders an object member and an array element distinctly', () => {
    const document = { rules: [{ expr: true }] };
    expect(documentPath('#/rules/0/expr', document)).toBe('$.rules[0].expr');
  });

  it('quotes a member whose name contains a dot so it cannot read as nesting', () => {
    const document = { 'a.b': { c: 1 }, a: { b: { c: 2 } } };
    const nested = documentPath('#/a/b/c', document);
    const dotted = documentPath('#/a.b/c', document);
    expect(nested).toBe('$.a.b.c');
    expect(dotted).toBe('$["a.b"].c');
    expect(dotted).not.toBe(nested);
  });

  it('quotes an object key that is all digits, while a real index stays bracketed', () => {
    const document = { items: ['zero'], record: { '0': 'member' } };
    expect(documentPath('#/items/0', document)).toBe('$.items[0]');
    expect(documentPath('#/record/0', document)).toBe('$.record["0"]');
  });

  it('escapes a control character instead of emitting it raw', () => {
    const document = { 'bad\nkey': true };
    const rendered = documentPath('#/bad%0Akey', document);
    expect(rendered).toBe('$["bad\\nkey"]');
    expect(rendered).not.toContain('\n');
  });

  it('keeps the pointer spelling when no document is supplied', () => {
    expect(documentPath('#/rules/0/expr')).toBe('$.rules[0].expr');
    expect(documentPath('#')).toBe('$');
  });

  it('reports an index as a number and a member named "0" as text', () => {
    const document = { items: ['zero'], record: { '0': 'member' } };
    expect(documentSegments('#/items/0', document)).toEqual(['items', 0]);
    expect(documentSegments('#/record/0', document)).toEqual(['record', '0']);
  });
});

/** One member name's pointer token: RFC 6901 escapes, then the URI fragment encoding. */
function pointerToken(segment: string): string {
  return encodeURIComponent(segment.replaceAll('~', '~0').replaceAll('/', '~1'));
}

/**
 * The document one segment list addresses, built so every step exists.
 *
 * A string step is an object member and an integer step an array element, which is exactly the
 * distinction the renderer makes when it decides between `["0"]` and `[0]`. Building the document
 * from the steps is what lets the property state a path that resolves, rather than generating
 * pointers and hoping they land.
 */
function documentFor(segments: readonly (string | number)[]): unknown {
  let value: unknown = 'leaf';
  for (const segment of [...segments].reverse()) {
    value =
      typeof segment === 'number'
        ? Array.from({ length: segment + 1 }, (_unused, index) =>
            index === segment ? value : 'filled',
          )
        : { [segment]: value };
  }
  return value;
}

/** The RFC 6901 fragment one segment list addresses. */
function pointerFor(segments: readonly (string | number)[]): string {
  return segments.length === 0
    ? '#'
    : `#/${segments.map((step) => pointerToken(String(step))).join('/')}`;
}

/**
 * Member names chosen to break a lenient reader: the two RFC 6901 escapes, a dot that would read
 * as nesting, brackets and quotes that would end a token early, an all-digit name that would read
 * as an index, an empty name and a control character.
 */
const HOSTILE_NAMES = [
  'a',
  'a.b',
  '0',
  '007',
  'a/b',
  'a~b',
  '~',
  '/',
  'a"b',
  'a]b',
  'a[0]',
  '',
  ' ',
  '\\',
  'line\nbreak',
  'tab\t',
  'emoji😀',
  '$it',
  '_private',
  'A1_b2',
];

describe('reading a document path', () => {
  it('reads the empty path as the document itself', () => {
    expect(parseDocumentPath('$')).toEqual({ ok: true, segments: [] });
  });

  it('round-trips the steps a document path names, for every hostile member name', () => {
    const steps = fc.oneof(
      fc.constantFrom<string | number>(...HOSTILE_NAMES),
      fc.integer({ min: 0, max: 4 }),
    );
    fc.assert(
      fc.property(fc.array(steps, { maxLength: 6 }), (segments) => {
        const document = documentFor(segments);
        const pointer = pointerFor(segments);
        const rendered = documentPath(pointer, document);
        // The rendering is the injective one: what it says is what the pointer addressed.
        expect(documentSegments(pointer, document)).toEqual(segments);
        expect(parseDocumentPath(rendered)).toEqual({ ok: true, segments });
      }),
      { numRuns: 200 },
    );
  });

  it('reads a 500-step nested path whole, rather than stopping part way', () => {
    const segments = Array.from({ length: 500 }, (_unused, index) =>
      index % 3 === 0 ? `member.${String(index)}` : `member_${String(index)}`,
    );
    const rendered = documentPath(
      `#/${segments.map((segment) => pointerToken(segment)).join('/')}`,
      documentFor(segments),
    );
    const read = parseDocumentPath(rendered);
    expect(read.ok).toBe(true);
    expect(read.ok ? read.segments : undefined).toHaveLength(500);
    expect(read.ok ? read.segments : undefined).toEqual(segments);
  });

  it('round-trips a path of ten thousand steps without recursing', () => {
    // A validator depth budget admits a document far deeper than a call stack should carry,
    // and the round trip is the compiler's own `path` notation. A recursive reader or renderer
    // overflows here; the loop versions answer in one pass. The length assertion keeps a
    // silent truncation from passing as a round trip.
    const segments = Array.from({ length: 10_000 }, (_unused, index) =>
      index % 2 === 0 ? `m${String(index)}` : `m.${String(index)}`,
    );
    const rendered = documentPath(
      `#/${segments.map((segment) => pointerToken(segment)).join('/')}`,
      documentFor(segments),
    );
    const read = parseDocumentPath(rendered);
    expect(read.ok).toBe(true);
    expect(read.ok ? read.segments.length : 0).toBe(10_000);
    expect(read.ok ? read.segments : undefined).toEqual(segments);
  });

  it('quotes and reads back a member name longer than a line', () => {
    // A diagnostic path names the member an author must find. The renderer writes a long
    // non-identifier name as one quoted token; a reader that capped the token would stop at
    // the cap and report a path it never produced.
    const name = `${'n'.repeat(64 * 1024 - 1)}.`;
    const rendered = documentPath(`#/${pointerToken(name)}`, { [name]: true });
    expect(rendered).toBe(`$[${JSON.stringify(name)}]`);
    expect(parseDocumentPath(rendered)).toEqual({ ok: true, segments: [name] });
  });

  it.each([
    ['', 0, 'a document path starts with `$`'],
    ['rules.0.expr', 0, 'a document path starts with `$`'],
    ['$rules', 1, 'a document-path step is `.name`, `[n]` or `["name"]`'],
    [
      '$.[0]',
      1,
      'a `.` step names an identifier: a letter or underscore first, then letters, digits or underscores',
    ],
    [
      '$.a.',
      3,
      'a `.` step names an identifier: a letter or underscore first, then letters, digits or underscores',
    ],
    ['$.a[', 3, 'an `[` step is not closed by `]`'],
    ['$.a[0', 3, 'an `[` step is not closed by `]`'],
    [
      '$.a[]',
      3,
      'an index step is decimal, unsigned and without a leading zero; a member whose name is not an identifier is quoted',
    ],
    [
      '$.a[-1]',
      3,
      'an index step is decimal, unsigned and without a leading zero; a member whose name is not an identifier is quoted',
    ],
    [
      '$.a[01]',
      3,
      'an index step is decimal, unsigned and without a leading zero; a member whose name is not an identifier is quoted',
    ],
    [
      '$.a[1.5]',
      3,
      'an index step is decimal, unsigned and without a leading zero; a member whose name is not an identifier is quoted',
    ],
    ['$.a[9007199254740992]', 3, 'an index step names an array element, so it is a safe integer'],
    [
      '$.a[x]',
      3,
      'an index step is decimal, unsigned and without a leading zero; a member whose name is not an identifier is quoted',
    ],
    ['$.a["b]', 3, 'a quoted member is not closed by `"`'],
    ['$.a["b"c]', 7, 'a quoted member is closed by `]`'],
    ['$.a["b\\"]', 3, 'a quoted member is not closed by `"`'],
    ['$.a[0]]', 6, 'a document-path step is `.name`, `[n]` or `["name"]`'],
    ['$.a$', 3, 'a document-path step is `.name`, `[n]` or `["name"]`'],
  ])('refuses `%s` at its own offset rather than reading a prefix', (path, at, detail) => {
    const read = parseDocumentPath(path);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.at).toBe(at);
    expect(read.detail).toBe(detail);
  });

  it('reads the quoted and dotted spellings of one member as the same step', () => {
    // The renderer writes `.b` for an identifier-safe member; a quoted `["b"]` is the same step,
    // so a host that wrote it by hand reaches the declaration it named.
    expect(parseDocumentPath('$.a["b"]')).toEqual(parseDocumentPath('$.a.b'));
  });

  it('reads a member the renderer had to quote, including one holding a quote', () => {
    const document = { 'a"b': { '0': { 'x.y': true } } };
    const read = parseDocumentPath(documentPath('#/a%22b/0/x.y', document));
    expect(read).toEqual({ ok: true, segments: ['a"b', '0', 'x.y'] });
  });
});
