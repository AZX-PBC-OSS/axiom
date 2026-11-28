import { compile, compileDocument, compileYaml } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * The two authoring spellings are one profile: YAML may not admit a document the restricted-JSON
 * reader refuses, and one document written either way must compile to one artifact.
 *
 * These cases are deliberately differential — every refusal is stated beside the JSON spelling
 * the same construct would have had — because a rule that only one reader applies is invisible
 * from inside that reader. The format is chosen by the caller (the file extension at the command
 * line), never sniffed from the text, so the dispatch entry is what a pair is compared through.
 */

interface Refusal {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
}

/** The one refusal a refused document carries, reduced to the members a parity case compares. */
function refusalOf(result: CompileResult): Refusal {
  if (result.ok) throw new Error('the document compiled, but this case expects a refusal');
  expect(result.diagnostics).toHaveLength(1);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, path: diagnostic.path, detail: diagnostic.detail };
}

/** The canonical artifact text: the bytes a hash binds, not a re-serialisation. */
function artifactOf(result: CompileResult): string {
  if (!result.ok)
    throw new Error(`the document was refused: ${JSON.stringify(result.diagnostics)}`);
  return canonicalizeRestricted(result.schema);
}

const SMALLEST_JSON =
  '{"schemaId":"smallest","schemaVersion":1,"exprVersion":1,"fields":[{"fieldId":"f_note","primitive":"string","control":"text"}]}';

const SMALLEST_YAML = [
  '# The comment the JSON spelling cannot carry.',
  'schemaId: smallest',
  'schemaVersion: 1',
  'exprVersion: 1',
  'fields:',
  '  - fieldId: f_note',
  '    primitive: string',
  '    control: text',
  '',
].join('\n');

/** The smallest document with a raw number token substituted, so a spelling can be varied. */
const versionJson = (literal: string): string =>
  `{"schemaId":"smallest","schemaVersion":${literal},"exprVersion":1,"fields":[{"fieldId":"f_note","primitive":"string","control":"text"}]}`;

const versionYaml = (literal: string): string =>
  [
    'schemaId: smallest',
    `schemaVersion: ${literal}`,
    'exprVersion: 1',
    'fields:',
    '  - fieldId: f_note',
    '    primitive: string',
    '    control: text',
    '',
  ].join('\n');

/** A document whose one message value is a raw token, so a scalar construct can be varied. */
const messageJson = (literal: string): string =>
  `{"schemaId":"parity","schemaVersion":1,"exprVersion":1,"fields":[{"fieldId":"f_note","primitive":"string","control":"text","labelKey":"field.note"}],"messages":{"field.note":{"en":${literal}}}}`;

const messageYaml = (literal: string): string =>
  [
    'schemaId: parity',
    'schemaVersion: 1',
    'exprVersion: 1',
    'fields:',
    '  - fieldId: f_note',
    '    primitive: string',
    '    control: text',
    '    labelKey: field.note',
    'messages:',
    '  field.note:',
    `    en: ${literal}`,
    '',
  ].join('\n');

describe('one document, two spellings', () => {
  it('compiles to one canonical artifact, whichever front door the format selects', () => {
    const fromJson = compileDocument(SMALLEST_JSON, 'json');
    const fromYaml = compileDocument(SMALLEST_YAML, 'yaml');

    // The canonical bytes, not `JSON.stringify`: this is the text an artifact hash binds.
    expect(artifactOf(fromYaml)).toBe(artifactOf(fromJson));
    // The dispatch selects the reader `compile`/`compileYaml` already are; it adds no decision.
    expect(artifactOf(compile(SMALLEST_JSON))).toBe(artifactOf(fromJson));
    expect(artifactOf(compileYaml(SMALLEST_YAML))).toBe(artifactOf(fromYaml));
  });

  it('compiles YAML-only sugar to the artifact its JSON expansion would produce', () => {
    // Comments, an anchor and its alias, an explicit key and a folded block scalar are syntax:
    // none may reach the artifact, so expanding them by hand must give the same canonical bytes.
    const expanded = [
      '{"schemaId":"sugar","schemaVersion":1,"exprVersion":1,"locales":["en"],"defaultLocale":"en",',
      '"fields":[{"fieldId":"f_note","primitive":"string","control":"text","labelKey":"field.note"},',
      '{"fieldId":"f_copy","primitive":"string","control":"text","labelKey":"field.note"}],',
      '"messages":{"field.note":{"en":"Note"}}}',
    ].join('');
    const sugared = [
      '# a comment JSON cannot carry',
      'schemaId: sugar # a trailing comment',
      'schemaVersion: 1',
      'exprVersion: 1',
      'locales: [en]',
      'defaultLocale: en',
      'fields:',
      '  - fieldId: f_note',
      '    primitive: string',
      '    control: text',
      '    labelKey: &noteKey field.note',
      '  - ? fieldId',
      '    : f_copy',
      '    primitive: string',
      '    control: text',
      '    labelKey: *noteKey',
      'messages:',
      '  field.note:',
      '    en: >-',
      '      Note',
      '',
    ].join('\n');

    expect(artifactOf(compileYaml(sugared))).toBe(artifactOf(compile(expanded)));
  });

  it('keeps a plain timestamp-shaped scalar the string JSON writes quoted', () => {
    // The core schema has no timestamp type, so a date is text; if YAML resolved it to a Date the
    // two spellings would produce different artifacts even though the authored value is the same.
    const date = '2026-01-01T00:00:00Z';
    const fromYaml = compileYaml(messageYaml(date));
    const fromJson = compile(messageJson(JSON.stringify(date)));
    expect(artifactOf(fromYaml)).toBe(artifactOf(fromJson));
    if (!fromYaml.ok) throw new Error(JSON.stringify(fromYaml.diagnostics));
    expect(fromYaml.schema.messages?.['field.note']?.['en']).toMatchObject({ source: date });
  });

  it('reads YAML only when the declared format is yaml, never by sniffing the text', () => {
    // The command line chooses the front door from the extension and refuses to guess, so a YAML
    // document handed to `compile` is read as broken JSON rather than silently re-parsed.
    const asJson = refusalOf(compile(SMALLEST_YAML));
    expect(asJson.code).toBe('JSON_INGEST_ERROR');
    expect(asJson.path).toBe('$');
    expect(refusalOf(compileDocument(SMALLEST_YAML, 'json'))).toEqual(asJson);
  });
});

describe('the number rule is one classifier', () => {
  const DECIMAL_GUIDANCE = 'write decimals and money minor units as canonical decimal strings';

  it.each<{
    readonly name: string;
    readonly literal: string;
    /** The classifier text both spellings must carry, sentence for sentence. */
    readonly shared: readonly string[];
  }>([
    {
      name: 'a decimal spelling of an integer',
      literal: '1.0',
      shared: ['not a canonical JSON integer: "1.0"', DECIMAL_GUIDANCE],
    },
    {
      name: 'a fraction',
      literal: '1.5',
      shared: ['not a canonical JSON integer: "1.5"', DECIMAL_GUIDANCE],
    },
    {
      name: 'an exponent',
      literal: '1e3',
      shared: ['not a canonical JSON integer: "1e3"', DECIMAL_GUIDANCE],
    },
    // A negative zero is its own reason, so it carries no decimal repair sentence.
    { name: 'a negative zero', literal: '-0', shared: ['negative zero'] },
  ])('refuses $name in both spellings, as JSON refuses it', ({ literal, shared }) => {
    const json = refusalOf(compile(versionJson(literal)));
    const yaml = refusalOf(compileYaml(versionYaml(literal)));

    // The code names the reader that stopped; the path and the classifier must be the same, or
    // one front door would be applying a rule the other does not.
    expect(json.code).toBe('JSON_INGEST_ERROR');
    expect(yaml.code).toBe('YAML_INGEST_ERROR');
    expect(yaml.path).toBe(json.path);
    expect(yaml.path).toBe('$.schemaVersion');
    for (const detail of [json.detail, yaml.detail]) {
      for (const sentence of shared) expect(detail).toContain(sentence);
    }
  });

  it('accepts the integer 1 in both spellings and compiles it to one artifact', () => {
    const fromJson = compile(versionJson('1'));
    const fromYaml = compileYaml(versionYaml('1'));
    expect(artifactOf(fromYaml)).toBe(artifactOf(fromJson));
    if (!fromJson.ok) throw new Error(JSON.stringify(fromJson.diagnostics));
    expect(fromJson.schema.schemaVersion).toBe(1);
  });
});

describe('a construct both spellings can write is refused by both', () => {
  it.each<{
    readonly name: string;
    readonly json: string;
    readonly yaml: string;
    readonly path: string;
    readonly names: string;
  }>([
    {
      name: 'a duplicate member at the root',
      json: '{"schemaId":"a","schemaId":"b","schemaVersion":1,"exprVersion":1,"fields":[]}',
      yaml: 'schemaId: a\nschemaId: b\nschemaVersion: 1\nexprVersion: 1\nfields: []\n',
      path: '$',
      names: 'duplicate object member "schemaId"',
    },
    {
      name: 'a duplicate member in a nested mapping',
      json: '{"schemaId":"a","schemaVersion":1,"exprVersion":1,"fields":[],"messages":{"k":{"en":"x","en":"y"}}}',
      yaml: 'schemaId: a\nschemaVersion: 1\nexprVersion: 1\nfields: []\nmessages:\n  k: { en: x, en: y }\n',
      path: '$.messages.k',
      names: 'duplicate object member "en"',
    },
    {
      name: 'a non-integer number in a message value',
      json: messageJson('1.5'),
      yaml: messageYaml('1.5'),
      path: '$.messages["field.note"].en',
      names: 'not a canonical JSON integer: "1.5"',
    },
    {
      name: 'a duplicate member inside a dotted mapping key',
      json: '{"schemaId":"a","schemaVersion":1,"exprVersion":1,"fields":[],"messages":{"field.note":{"en":"x","en":"y"}}}',
      yaml: 'schemaId: a\nschemaVersion: 1\nexprVersion: 1\nfields: []\nmessages:\n  field.note: { en: x, en: y }\n',
      path: '$.messages["field.note"]',
      names: 'duplicate object member "en"',
    },
    {
      name: 'an unpaired surrogate inside a dotted mapping key',
      json: messageJson('"\\uD800"'),
      yaml: messageYaml('"\\uD800"'),
      path: '$.messages["field.note"].en',
      names: 'unpaired surrogate',
    },
  ])('refuses $name at the same path in both spellings', ({ json, yaml, path, names }) => {
    const fromJson = refusalOf(compile(json));
    const fromYaml = refusalOf(compileYaml(yaml));

    expect(fromJson.code).toBe('JSON_INGEST_ERROR');
    expect(fromYaml.code).toBe('YAML_INGEST_ERROR');
    expect(fromJson.path).toBe(path);
    expect(fromYaml.path).toBe(path);
    expect(fromJson.detail).toContain(names);
    expect(fromYaml.detail).toContain(names);
  });
});

describe('a construct only YAML can spell is refused, and the content it expressed is not', () => {
  // Each row's `json` is the document the construct was a spelling of: it compiles, so the
  // refusal is the construct — not the value the author was trying to write. Where JSON has no
  // spelling for the construct at all, the refusal is the documented YAML-specific code.
  it.each<{
    readonly name: string;
    readonly yaml: string;
    readonly json: string;
    readonly path: string;
    readonly names: readonly string[];
  }>([
    {
      name: 'an explicit timestamp tag',
      yaml: messageYaml('!!timestamp 2026-01-01T00:00:00Z'),
      json: messageJson('"2026-01-01T00:00:00Z"'),
      path: '$.messages["field.note"].en',
      names: ['!!timestamp', 'Date', 'quoted string'],
    },
    {
      name: 'a local tag',
      yaml: messageYaml('!Foo note'),
      json: messageJson('"note"'),
      path: '$.messages["field.note"].en',
      names: ['!Foo', 'explicit tag'],
    },
    {
      name: 'a merge key',
      yaml: [
        'schemaId: parity',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields:',
        '  - fieldId: f_note',
        '    primitive: string',
        '    control: text',
        '    labelKey: field.note',
        'messages:',
        '  field.note: &base { en: note }',
        '  field.copy:',
        '    <<: *base',
        '',
      ].join('\n'),
      json: [
        '{"schemaId":"parity","schemaVersion":1,"exprVersion":1,',
        '"fields":[{"fieldId":"f_note","primitive":"string","control":"text","labelKey":"field.note"}],',
        '"messages":{"field.note":{"en":"note"},"field.copy":{"en":"note"}}}',
      ].join(''),
      path: '$.messages["field.copy"]',
      names: ['merge key', 'explicitly'],
    },
    {
      name: 'an alias that constructs a cycle',
      yaml: messageYaml('&a [*a]'),
      json: messageJson('"note"'),
      path: '$.messages["field.note"].en[0]',
      names: ['cycle'],
    },
    {
      name: 'a second document in one stream',
      yaml: `${SMALLEST_YAML}---\n${SMALLEST_YAML}`,
      json: SMALLEST_JSON,
      path: '$',
      names: ['multiple YAML documents'],
    },
  ])(
    'refuses $name with the YAML ingest code and the construct named',
    ({ yaml, json, path, names }) => {
      const fromYaml = refusalOf(compileYaml(yaml));
      expect(fromYaml.code).toBe('YAML_INGEST_ERROR');
      expect(fromYaml.path).toBe(path);
      for (const name of names) expect(fromYaml.detail).toContain(name);
      // The content was admissible: only the spelling of it was refused.
      expect(compile(json).ok).toBe(true);
    },
  );
});

describe('an explicit tag is refused on every node kind', () => {
  // The parser reports an unresolved tag as a warning, but a standard tag on a collection
  // resolves silently; the walk therefore checks every node rather than trusting the warning.
  // Without that check `!!map` and `!!seq` would be accepted as if they were spelling.
  it.each<{
    readonly name: string;
    readonly yaml: string;
    readonly twin: string;
    readonly path: string;
    readonly spelling: string;
  }>([
    {
      name: 'a tagged sequence',
      yaml: [
        'schemaId: smallest',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields: !!seq [{ fieldId: f_note, primitive: string, control: text }]',
        '',
      ].join('\n'),
      twin: SMALLEST_YAML,
      path: '$.fields',
      spelling: '!!seq',
    },
    {
      name: 'a tagged mapping in a message catalogue',
      yaml: [
        'schemaId: smallest',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields:',
        '  - { fieldId: f_note, primitive: string, control: text, labelKey: field.note }',
        'messages:',
        '  field.note: !!map { en: note }',
        '',
      ].join('\n'),
      twin: [
        'schemaId: smallest',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields:',
        '  - { fieldId: f_note, primitive: string, control: text, labelKey: field.note }',
        'messages:',
        '  field.note: { en: note }',
        '',
      ].join('\n'),
      path: '$.messages["field.note"]',
      spelling: '!!map',
    },
    {
      name: 'a tagged document root',
      yaml: `!!map\n${SMALLEST_YAML}`,
      twin: SMALLEST_YAML,
      path: '$',
      spelling: '!!map',
    },
    {
      name: 'a tag handle that names a standard tag',
      yaml: [
        '%TAG !e! tag:yaml.org,2002:',
        '---',
        'schemaId: smallest',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields: !e!seq [{ fieldId: f_note, primitive: string, control: text }]',
        '',
      ].join('\n'),
      twin: SMALLEST_YAML,
      path: '$.fields',
      spelling: '!!seq',
    },
  ])('refuses $name and compiles its untagged twin', ({ yaml, twin, path, spelling }) => {
    const refusal = refusalOf(compileYaml(yaml));
    expect(refusal.code).toBe('YAML_INGEST_ERROR');
    expect(refusal.path).toBe(path);
    expect(refusal.detail).toContain('explicit tag');
    expect(refusal.detail).toContain(spelling);
    expect(compileYaml(twin).ok).toBe(true);
  });
});

describe('the dispatched format refuses a non-object root as the metaschema does', () => {
  it.each<{
    readonly name: string;
    readonly json: string;
    readonly yaml: string;
    readonly held: string;
  }>([
    { name: 'a list', json: '[]', yaml: '- note\n', held: 'a list' },
    { name: 'a number', json: '1', yaml: '1\n', held: 'a number' },
    { name: 'a string', json: '"note"', yaml: 'note\n', held: 'text' },
    { name: 'a boolean', json: 'true', yaml: 'true\n', held: 'a boolean' },
    { name: 'null', json: 'null', yaml: 'null\n', held: 'null' },
  ])('refuses $name with one verdict in both spellings', ({ json, yaml, held }) => {
    const fromJson = refusalOf(compileDocument(json, 'json'));
    const fromYaml = refusalOf(compileDocument(yaml, 'yaml'));

    // The root shape is decided by the shared metaschema, after ingestion: the same verdict,
    // word for word, whichever reader produced the value. The sentence names what the document
    // states rather than the JSON Schema keyword that refused it.
    expect(fromYaml).toEqual(fromJson);
    expect(fromJson.code).toBe('SCHEMA_INVALID');
    expect(fromJson.path).toBe('$');
    expect(fromJson.detail).toBe(`this member holds an object; the document states ${held}.`);
  });
});
