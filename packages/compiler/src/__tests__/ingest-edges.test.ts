import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { compile, compileYaml } from '@azx-pbc/axiom-compiler';

/**
 * The ingestion edges an author meets through the two text doors.
 *
 * `compile()` reads restricted JSON and `compileYaml()` the YAML spelling. Everything below is
 * cross-boundary behaviour: an empty file, a file whose only value is not the document object,
 * a byte-order mark the file reader did not remove, and CRLF line endings. Each case names the
 * stage in the comment, so a failure points at ingestion rather than at the language.
 */

/** The smallest document the language stage accepts, as an object a probe can serialise. */
function minimalDocument(): Record<string, unknown> {
  return {
    schemaId: 's_ingest_edges',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
    messages: { 'validate.name': { en: 'The name is required.' } },
    rules: [],
  };
}

function json(): string {
  return JSON.stringify(minimalDocument());
}

describe('an empty document', () => {
  it.each([
    ['no text at all', ''],
    ['whitespace only', '  \n\t\n'],
  ])('reports %s as empty at the root', (_name, source) => {
    // The reader reports the root as an empty string, and the diagnostic has to render that
    // as `$`. A path left empty names no location, so a CLI cannot print a caret line.
    const result = compile(source);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: 'JSON_INGEST_ERROR',
      path: '$',
      detail: expect.stringContaining('the document is empty'),
      offsetSource: 'document',
    });
  });

  it('does not append decimal guidance an empty file cannot act on', () => {
    // The guidance sentence about canonical decimal strings is added for a refused number.
    // Attaching it to an empty document sends the author looking for a number that is not
    // there, so the reason has to reach the message before the guidance decides.
    const result = compile('');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.detail).not.toContain('decimal');
  });
});

describe('a document whose only value is not the document object', () => {
  it.each([
    ['a JSON number', '42', 'a number'],
    ['a JSON string', '"a document"', 'text'],
    ['a JSON array', '[]', 'a list'],
  ])('refuses %s at the root, not at a member it does not have', (_name, source, held) => {
    // Ingestion accepts any restricted value; the closed metaschema is what states that a
    // schema document is an object. Reporting a member-level path here would name a location
    // the value never had.
    const result = compile(source);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'SCHEMA_INVALID',
      path: '$',
      detail: `this member holds an object; the document states ${held}.`,
    });
  });

  it('refuses a YAML scalar through the YAML door with the same root location', () => {
    // The two spellings cross the same restriction walk and the same metaschema, so a scalar
    // document is one refusal with one location however it was written.
    const result = compileYaml('42\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'SCHEMA_INVALID',
      path: '$',
    });
  });
});

describe('a byte-order mark', () => {
  it('is refused by the text door, which reads the bytes it was handed', () => {
    // RFC 8259 permits a parser to ignore a leading mark, and the CLI does remove exactly one
    // after decoding a file. `compile()` is the text door: it does not sniff or trim, so a
    // caller that decoded a file has to state the same intent. This case fails if the
    // restricted reader silently starts accepting bytes the CLI also strips, which would hide
    // the difference between the two doors.
    const result = compile(`\uFEFF${json()}`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'JSON_INGEST_ERROR',
      path: '$',
      offset: 0,
      offsetSource: 'document',
    });
  });
});

describe('line endings', () => {
  it('compiles a CRLF document to the same artifact as its LF spelling', () => {
    // JSON whitespace admits a carriage return. A reader that only treated `\n` as
    // whitespace would refuse a Windows-authored file, and one that carried the `\r` into a
    // string member would compile a different artifact from the same document.
    const crlf = JSON.stringify(minimalDocument(), null, 2).replaceAll('\n', '\r\n');
    const fromLf = compile(json());
    const fromCrlf = compile(crlf);
    expect(fromLf.ok && fromCrlf.ok).toBe(true);
    if (!fromLf.ok || !fromCrlf.ok) return;
    expect(canonicalizeRestricted(fromCrlf.schema)).toBe(canonicalizeRestricted(fromLf.schema));
  });
});
