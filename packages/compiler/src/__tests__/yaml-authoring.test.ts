import { readFileSync } from 'node:fs';
import { compile, compileYaml, documentFormatOf } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * The YAML front door: one ingestion authority with two spellings.
 *
 * A document written in YAML reaches the same restriction walk and the same compiler as the
 * JSON spelling. These cases pin the strict profile — what YAML may express and what it may
 * not — and the byte identity the corpus relies on: the authored spelling is a choice the
 * artifact cannot record.
 */

const read = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');

const smallest = (): string =>
  [
    '# Comments are the point of the YAML spelling.',
    'schemaId: smallest',
    'schemaVersion: 1',
    'exprVersion: 1',
    'fields:',
    '  - fieldId: f_note',
    '    primitive: string',
    '    control: text',
    '',
  ].join('\n');

/** The one diagnostic a refused YAML document must carry. */
function refused(source: string): {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
  readonly offset: number | undefined;
} {
  const result = compileYaml(source);
  if (result.ok) throw new Error('the document compiled, but the case expected a refusal');
  expect(result.diagnostics).toHaveLength(1);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return {
    code: diagnostic.code,
    path: diagnostic.path,
    detail: diagnostic.detail,
    offset: diagnostic.offset,
  };
}

describe('the YAML front door', () => {
  it('compiles the same document with comments, which JSON cannot carry', () => {
    const result = compileYaml(smallest());
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.schemaId).toBe('smallest');
    expect(result.schema.fields).toEqual([
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ]);
  });

  it('resolves an anchor and its aliases into one plain value before the walk', () => {
    const result = compileYaml(
      [
        'schemaId: aliased',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields:',
        '  - { fieldId: f_a, primitive: string, control: text, labelKey: field.note }',
        '  - { fieldId: f_b, primitive: string, control: text, labelKey: field.note }',
        'messages:',
        '  field.note: &note { en: Note }',
        '  unused.note: *note',
        '',
      ].join('\n'),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    // The alias is sugar, not identity: two catalogue keys carry equal text.
    expect(result.schema.messages?.['field.note']?.['en']).toEqual(
      result.schema.messages?.['unused.note']?.['en'],
    );
  });

  it('keeps a plain timestamp-shaped scalar as the string it was written as', () => {
    const result = compileYaml(
      [
        'schemaId: dates',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields:',
        '  - { fieldId: f_note, primitive: string, control: text, labelKey: field.note }',
        'messages:',
        '  field.note: { en: 2020-01-01 }',
        '',
      ].join('\n'),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    // The core schema has no timestamp type, so the value never became a Date.
    expect(result.schema.messages?.['field.note']?.['en']).toMatchObject({
      source: '2020-01-01',
    });
  });

  it('refuses an explicit timestamp tag, naming the construct and the path', () => {
    const diagnostic = refused(
      'schemaId: a\nschemaVersion: 1\nexprVersion: 1\nmessage: !!timestamp 2020-01-01\n',
    );
    expect(diagnostic.code).toBe('YAML_INGEST_ERROR');
    expect(diagnostic.path).toBe('$.message');
    expect(diagnostic.detail).toContain('!!timestamp');
    expect(diagnostic.detail).toContain('Date');
    expect(diagnostic.detail).toContain('quoted string');
  });

  it('refuses a non-integer number with the JSON reader’s own message', () => {
    const yaml = refused('schemaId: a\nschemaVersion: 1.5\nexprVersion: 1\nfields: []\n');
    const json = compile(
      '{ "schemaId": "a", "schemaVersion": 1.5, "exprVersion": 1, "fields": [] }',
    );
    if (json.ok) throw new Error('the JSON document compiled, but the case expected a refusal');
    const [jsonDiagnostic] = json.diagnostics;
    expect(yaml.code).toBe('YAML_INGEST_ERROR');
    expect(yaml.path).toBe('$.schemaVersion');
    // The number rule is one classifier, so the wording and the repair sentence are shared; the
    // JSON message additionally appends its own path, which the YAML diagnostic carries in `path`.
    for (const detail of [yaml.detail, jsonDiagnostic?.detail]) {
      expect(detail).toContain('not a canonical JSON integer: "1.5"');
      expect(detail).toContain('write decimals and money minor units as canonical decimal strings');
    }
  });

  it('refuses an integer that overflows the safe range as unsafe, as JSON does', () => {
    // The shared classifier reads the spelling: a canonical integer too large for a double is an
    // unsafe integer, not a non-integer. An overflowed token becomes `Infinity`, and classifying
    // the converted value would report a float the document never wrote. Both doors must agree,
    // because the YAML front door reuses the JSON reader's number rule.
    const huge = `1${'0'.repeat(400)}`;
    const yaml = refused(`schemaId: a\nschemaVersion: ${huge}\nexprVersion: 1\nfields: []\n`);
    const json = compile(`{"schemaId":"a","schemaVersion":${huge},"exprVersion":1,"fields":[]}`);
    if (json.ok) throw new Error('the JSON document compiled, but the case expected a refusal');
    const [jsonDiagnostic] = json.diagnostics;

    expect(yaml.code).toBe('YAML_INGEST_ERROR');
    expect(yaml.path).toBe('$.schemaVersion');
    expect(yaml.detail).toContain('unsafe integer');
    expect(jsonDiagnostic?.detail).toContain('unsafe integer');
  });

  it('refuses a duplicate mapping key as the same duplicate-member refusal', () => {
    const diagnostic = refused('schemaId: one\nschemaId: two\n');
    expect(diagnostic.path).toBe('$');
    expect(diagnostic.detail).toBe('duplicate object member "schemaId"');
    expect(diagnostic.offset).toBe(14);
  });

  it('bounds an over-long astral duplicate mapping key on code-point boundaries', () => {
    const exact64 = `${'k'.repeat(63)}\u{1F600}`;
    const over65 = `${exact64}z`;
    const kept = refused(`${JSON.stringify(exact64)}: 1\n${JSON.stringify(exact64)}: 2\n`);
    expect(kept.detail).toBe(`duplicate object member ${JSON.stringify(exact64)}`);
    const truncated = refused(`${JSON.stringify(over65)}: 1\n${JSON.stringify(over65)}: 2\n`);
    expect(truncated.detail).toBe(`duplicate object member ${JSON.stringify(`${exact64}...`)}`);
  });

  it('refuses a custom tag, naming it and where it was written', () => {
    const diagnostic = refused('schemaId: !!custom shadowed\n');
    expect(diagnostic.path).toBe('$.schemaId');
    expect(diagnostic.detail).toContain('!!custom');
  });

  it.each([
    ['!!seq', 'schemaId: !!seq [a]\n'],
    ['!!map', 'schemaId: !!map { a: 1 }\n'],
  ])(
    'refuses the collection tag %s at the node it tags, not as a schema mismatch',
    (tag, source) => {
      const diagnostic = refused(source);
      // The parser resolves `!!seq` and `!!map` without an unresolved-tag warning, so a walk
      // that checked only scalars would hand the collection to the value walk and report a
      // type mismatch instead of the construct JSON cannot express.
      expect(diagnostic.code).toBe('YAML_INGEST_ERROR');
      expect(diagnostic.path).toBe('$.schemaId');
      expect(diagnostic.detail).toContain(tag);
    },
  );

  it('refuses a stream with two documents', () => {
    const diagnostic = refused('schemaId: one\n---\nschemaId: two\n');
    expect(diagnostic.path).toBe('$');
    expect(diagnostic.detail).toContain('multiple YAML documents');
  });

  it('refuses an alias that constructs a cycle, naming the path rather than hanging', () => {
    const diagnostic = refused('schemaId: &a [*a]\n');
    expect(diagnostic.path).toBe('$.schemaId[0]');
    expect(diagnostic.detail).toContain('cycle');
  });

  it('refuses an alias that names no anchor, as a syntax refusal rather than a resource one', () => {
    const diagnostic = refused('field: *missing\n');
    expect(diagnostic.path).toBe('$');
    expect(diagnostic.detail).toContain('Unresolved alias');
  });

  it('refuses a merge key and names the repair', () => {
    const diagnostic = refused('base: &base { x: 1 }\nderived:\n  <<: *base\n  y: 2\n');
    expect(diagnostic.path).toBe('$.derived');
    expect(diagnostic.detail).toContain('merge key');
    expect(diagnostic.detail).toContain('explicitly');
  });

  it('refuses a mapping key that is not a string', () => {
    const diagnostic = refused('1: shadowed\n');
    expect(diagnostic.path).toBe('$');
    expect(diagnostic.detail).toContain('must be a string');
  });

  it('refuses a YAML version other than 1.2', () => {
    const diagnostic = refused('%YAML 1.1\n---\nschemaId: one\n');
    expect(diagnostic.detail).toContain('%YAML 1.1');
  });

  it('refuses an empty stream rather than reporting it as a non-object', () => {
    expect(refused('   \n# nothing here\n').detail).toBe('the document is empty');
  });

  it('refuses a non-text source without throwing from inside a reader', () => {
    const result = compileYaml(42 as unknown as string);
    if (result.ok) throw new Error('a non-text source compiled');
    expect(result.diagnostics[0]?.code).toBe('YAML_INGEST_ERROR');
    expect(result.diagnostics[0]?.detail).toContain('must be supplied as text');
  });
});

describe('one document in two spellings', () => {
  const directory = '../../../../spec/corpus/business-process/request-info';

  it('compiles YAML and JSON to byte-identical artifacts and one behaviour hash', () => {
    const fromJson = compile(read(`${directory}/schema.json`));
    const fromYaml = compileYaml(read(`${directory}/schema.yaml`));
    if (!fromJson.ok) throw new Error(JSON.stringify(fromJson.diagnostics));
    if (!fromYaml.ok) throw new Error(JSON.stringify(fromYaml.diagnostics));

    // The bytes `axiom-cli compile --out` writes, the canonical bytes a hash binds, and the
    // behaviour identity: all three are the same whichever spelling the author chose.
    expect(JSON.stringify(fromYaml.schema, null, 2)).toBe(JSON.stringify(fromJson.schema, null, 2));
    expect(canonicalizeRestricted(fromYaml.schema)).toBe(canonicalizeRestricted(fromJson.schema));
    expect(artifactBehaviour(fromYaml.schema).behaviorHash).toBe(
      artifactBehaviour(fromJson.schema).behaviorHash,
    );
  });
});

describe('the authoring format is chosen by extension', () => {
  it('names YAML only for a .yaml or .yml path', () => {
    expect(documentFormatOf('schema.yaml')).toBe('yaml');
    expect(documentFormatOf('schema.YML')).toBe('yaml');
    expect(documentFormatOf('schema.json')).toBe('json');
    expect(documentFormatOf('-')).toBe('json');
    expect(documentFormatOf('schema')).toBe('json');
  });

  it('compiles a YAML document carrying comments', () => {
    // The authoring spelling the getting-started page shows: a comment beside the members a
    // reader edits, compiled through the same restriction walk as the equivalent JSON.
    const fence = [
      '# The smallest form: one field, one message, one rule.',
      'schemaId: smallest',
      'schemaVersion: 1',
      'exprVersion: 1',
      'fields:',
      '  - fieldId: f_note # the only field',
      '    primitive: string',
      '    control: text',
      'messages:',
      '  validate.note:',
      '    en: The note is longer than 200 characters.',
      'rules:',
      '  - ruleId: r_note_length',
      '    kind: validate',
      '    scope: field',
      '    fieldId: f_note',
      '    severity: block',
      '    evaluateOn: client',
      '    messageKey: validate.note',
      '    expr: len(f_note) <= 200',
    ].join('\n');
    const result = compileYaml(fence);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.schemaId).toBe('smallest');
    expect(result.schema.fields.map((field) => field.fieldId)).toEqual(['f_note']);
  });
});
