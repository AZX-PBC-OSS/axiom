import { createEmptySchema, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { readSourceDocument } from '@azx-pbc/axiom-builder/source';
import type { SourceFormat, SourceProblem } from '@azx-pbc/axiom-builder/source';
import { schemaDiagnosticRepair } from '@azx-pbc/axiom-compiler';
import { describe, expect, it } from 'vitest';

/**
 * The source admission door: authored JSON or YAML text read through the compiler's front door
 * and narrowed through the builder's document reader.
 *
 * Every case starts from the text a host holds, never from a pre-built tree, because the door
 * exists to decide whether bytes pasted by an author become an authored draft or a list of
 * problems a panel can paint.
 */

/** A small complete document: one field, one layout placement, one complete catalogue. */
const VALID: AuthoringDocument = {
  schemaId: 'source_demo',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.f_note',
    },
  ],
  layout: [{ kind: 'field', fieldId: 'f_note' }],
  messages: { 'field.f_note': { en: 'Note' } },
};

/** The same document written as YAML, in the JSON-safe core subset the compiler reads. */
const VALID_YAML = `schemaId: source_yaml
schemaVersion: 1
exprVersion: 1
locales:
  - en
defaultLocale: en
fields:
  - fieldId: f_note
    primitive: string
    control: text
    labelKey: field.f_note
layout:
  - kind: field
    fieldId: f_note
messages:
  field.f_note:
    en: Note
`;

/** The blank draft a store opens on, written as YAML. */
const BLANK_YAML = `schemaId: untitled_form
schemaVersion: 1
exprVersion: 1
locales:
  - en
defaultLocale: en
fields: []
layout: []
messages: {}
`;

/** A draft whose declared Spanish locale has no text yet, written as YAML. */
const INCOMPLETE_YAML = `schemaId: source_demo
schemaVersion: 1
exprVersion: 1
locales:
  - en
  - es
defaultLocale: en
fields:
  - fieldId: f_note
    primitive: string
    control: text
    labelKey: field.f_note
layout:
  - kind: field
    fieldId: f_note
messages:
  field.f_note:
    en: Note
`;

/** Refuses source text and returns the problems it named. */
function problemsOf(text: string, format: SourceFormat): readonly SourceProblem[] {
  const read = readSourceDocument(text, format);
  if (read.ok) throw new Error(`expected a refusal for ${format} source`);
  return read.problems;
}

describe('reading source text into a draft', () => {
  it('reads the JSON spelling into the authored draft', () => {
    const read = readSourceDocument(JSON.stringify(VALID), 'json');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.schemaId).toBe('source_demo');
    expect(read.document.fields[0]?.fieldId).toBe('f_note');
    expect(serializeDocument(read.document)).toBe(serializeDocument(VALID));
  });

  it('reads the YAML spelling through the compiler YAML front door', () => {
    const read = readSourceDocument(VALID_YAML, 'yaml');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.schemaId).toBe('source_yaml');
    expect(read.document.defaultLocale).toBe('en');
  });

  it('does not sniff the format: YAML read as JSON is refused at the text', () => {
    const problems = problemsOf(VALID_YAML, 'json');
    expect(problems.map((problem) => problem.code)).toEqual(['JSON_INGEST_ERROR']);
    expect(problems[0]?.line).toBe(1);
  });

  it('admits the blank draft a store opens on in both spellings', () => {
    const blank = createEmptySchema({ schemaId: 'untitled_form', defaultLocale: 'en' });
    for (const [format, text] of [
      ['json', serializeDocument(blank)],
      ['yaml', BLANK_YAML],
    ] as const) {
      const read = readSourceDocument(text, format);
      expect(read.ok, `as ${format}`).toBe(true);
      if (!read.ok) continue;
      expect(serializeDocument(read.document), `as ${format}`).toBe(serializeDocument(blank));
    }
  });

  it('admits a draft whose declared locale has no text yet in both spellings', () => {
    const incomplete: AuthoringDocument = { ...VALID, locales: ['en', 'es'] };
    for (const [format, text] of [
      ['json', serializeDocument(incomplete)],
      ['yaml', INCOMPLETE_YAML],
    ] as const) {
      const read = readSourceDocument(text, format);
      expect(read.ok, `as ${format}`).toBe(true);
      if (!read.ok) continue;
      expect(serializeDocument(read.document), `as ${format}`).toBe(serializeDocument(incomplete));
    }
  });

  it('admits an unfinished expression as draft authoring work, not a refusal', () => {
    const unfinished: AuthoringDocument = {
      ...VALID,
      rules: [
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          severity: 'block',
          expr: 'present(f_note',
          messageKey: 'rule.r_note',
        },
      ],
      messages: { 'field.f_note': { en: 'Note' }, 'rule.r_note': { en: 'Note required' } },
    };
    const read = readSourceDocument(serializeDocument(unfinished), 'json');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.rules?.[0]?.expr).toBe('present(f_note');
  });
});

describe('refusing source text the door cannot admit', () => {
  it.each([
    {
      name: 'JSON duplicate member',
      text: '{"schemaId":"one","schemaId":"two"}',
      format: 'json' as const,
      code: 'JSON_INGEST_ERROR',
    },
    {
      name: 'YAML duplicate member',
      text: 'schemaId: one\nschemaId: two\n',
      format: 'yaml' as const,
      code: 'YAML_INGEST_ERROR',
    },
  ])('refuses a $name and states the compiler repair', ({ text, format, code }) => {
    const problems = problemsOf(text, format);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe(code);
    expect(problems[0]?.path).toBe('$');
    expect(problems[0]?.repair).toBe(
      schemaDiagnosticRepair(
        code === 'JSON_INGEST_ERROR' ? 'JSON_INGEST_ERROR' : 'YAML_INGEST_ERROR',
      ).repair,
    );
  });

  it('maps a JSON syntax offset to the one-based line it falls on', () => {
    const problems = problemsOf(`{\n  "schemaId": "broken",\n  "schemaVersion": 1,\n}\n`, 'json');
    expect(problems[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(problems[0]?.line).toBe(4);
  });

  it('maps a YAML refusal offset to the one-based line it falls on', () => {
    const problems = problemsOf('schemaId: one\nschemaId: two\n', 'yaml');
    expect(problems[0]?.code).toBe('YAML_INGEST_ERROR');
    expect(problems[0]?.line).toBe(2);
  });

  it('maps CR and CRLF JSON line endings to the one-based lines they fall on', () => {
    const json = problemsOf(`{\r  "schemaId": "broken",\r  "schemaVersion": 1,\r}\r`, 'json');
    expect(json[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(json[0]?.line).toBe(4);

    const crlf = problemsOf(
      `{\r\n  "schemaId": "broken",\r\n  "schemaVersion": 1,\r\n}\r\n`,
      'json',
    );
    expect(crlf[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(crlf[0]?.line).toBe(4);
  });

  it('carries expected and suggested values and emits no line when the refusal has no offset', () => {
    const missingControl = {
      ...VALID,
      fields: [{ fieldId: 'f_note', primitive: 'string', labelKey: 'field.f_note' }],
    };
    const problems = problemsOf(JSON.stringify(missingControl), 'json');
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe('INVALID_CONTROL');
    expect(problems[0]?.path).toBe('$.fields[0].control');
    expect(problems[0]?.expected).toContain('text');
    expect(problems[0]?.suggestions).toContain('text');
    expect(problems[0]?.line).toBeUndefined();
    expect(Object.hasOwn(problems[0] ?? {}, 'line')).toBe(false);
  });

  it('emits no line for a YAML refusal the reader cannot anchor to an offset', () => {
    const problems = problemsOf('   ', 'yaml');
    expect(problems[0]?.code).toBe('YAML_INGEST_ERROR');
    expect(problems[0]?.line).toBeUndefined();
  });

  it('refuses a structural defect beside an empty declaration list', () => {
    const blank = createEmptySchema({ schemaId: 'untitled_form', defaultLocale: 'en' });
    const text = serializeDocument(blank).replace('"schemaVersion":1', '"schemaVersion":0');
    const problems = problemsOf(text, 'json');
    expect(problems.map((problem) => problem.path)).toEqual(
      expect.arrayContaining(['$.schemaVersion', '$.fields']),
    );
  });

  it('refuses an unresolved title message on a blank draft', () => {
    const titled = {
      ...createEmptySchema({ schemaId: 'untitled_form', defaultLocale: 'en' }),
      titleKey: 'form.title',
    };
    const problems = problemsOf(serializeDocument(titled), 'json');
    expect(problems.map((problem) => [problem.code, problem.path])).toContainEqual([
      'UNRESOLVED_MESSAGE_KEY',
      '$.titleKey',
    ]);
  });

  it('refuses a locale contract defect that is not a missing translation', () => {
    const misdeclared: AuthoringDocument = {
      ...VALID,
      locales: ['en', 'es'],
      messages: { 'field.f_note': { en: 'Note', es: 'Nota', fr: 'Note' } },
    };
    const problems = problemsOf(serializeDocument(misdeclared), 'json');
    expect(problems.map((problem) => problem.code)).toEqual(['MESSAGE_LOCALE']);
    expect(problems[0]?.path).toBe('$.messages["field.f_note"].fr');
  });

  it('states the builder reader refusal when the walk findings were all translator work', () => {
    const misTagged: AuthoringDocument = {
      ...VALID,
      locales: ['en', 'ES'],
      messages: { 'field.f_note': { en: 'Note' } },
    };
    const problems = problemsOf(serializeDocument(misTagged), 'json');
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe('INVALID_STRUCTURE');
    expect(problems[0]?.path).toBe('$.locales[1]');
    expect(problems[0]?.detail).toContain('canonical');
  });

  it('reports the document reader refusal for a source tree that holds a parsed expression', () => {
    const parsed = {
      ...VALID,
      rules: [
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          severity: 'block',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          messageKey: 'rule.r_note',
        },
      ],
      messages: { 'field.f_note': { en: 'Note' }, 'rule.r_note': { en: 'Note required' } },
    };
    const problems = problemsOf(JSON.stringify(parsed), 'json');
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe('INVALID_STRUCTURE');
    expect(problems[0]?.path).toBe('$.rules[0].expr');
    expect(problems[0]?.detail).toContain('Expr v1 source');
  });
});

describe('malformed and hostile source text', () => {
  it('refuses a JSON value that is not a document object', () => {
    const problems = problemsOf('[]', 'json');
    expect(problems[0]?.code).toBe('SCHEMA_INVALID');
    expect(problems[0]?.path).toBe('$');
  });

  it('refuses empty JSON text on line one', () => {
    const problems = problemsOf('', 'json');
    expect(problems[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(problems[0]?.line).toBe(1);
  });

  it('refuses an unpaired surrogate instead of carrying it into the draft', () => {
    const problems = problemsOf('{"schemaId":"\uD800"}', 'json');
    expect(problems[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(problems[0]?.path).toBe('$.schemaId');
  });

  it('refuses deeply nested JSON without throwing', () => {
    const text = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
    let problems: readonly SourceProblem[] = [];
    expect(() => {
      problems = problemsOf(text, 'json');
    }).not.toThrow();
    expect(problems[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(problems[0]?.detail).toContain('nesting');
  });

  it.each([
    ['an explicit tag', 'schemaId: !Foo x\n'],
    ['a YAML timestamp tag', 'schemaId: !!timestamp 2026-01-01T00:00:00Z\n'],
    ['a merge key', 'base: &base { schemaId: x }\nderived:\n  <<: *base\n'],
    ['an alias cycle', '&cycle [*cycle]\n'],
    ['two documents in one stream', 'schemaId: one\n---\nschemaId: two\n'],
  ])('refuses YAML carrying %s', (_name, text) => {
    const problems = problemsOf(text, 'yaml');
    expect(problems[0]?.code).toBe('YAML_INGEST_ERROR');
  });
});
