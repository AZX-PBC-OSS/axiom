import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { REPOSITORY_ROOT } from './helpers.js';

/**
 * What an author sees after the three mistakes a first document most often makes.
 *
 * A diagnostic is usable when it names *where* (a JSON path into the document), *what code* to
 * look up, and *what to do* (a detail that states the repair, plus a suggestion for a misspelt
 * name). The last two cases pin behaviour the guides do not promise: one compile does not report
 * every independent mistake, and an unknown root member is named in JSON-Schema vocabulary. They
 * are recorded in `docs/integration/README.md` against the packages that own the fix.
 */

/** The document the guide shows, with one mistake applied per case. */
const DOCUMENT = {
  schemaId: 's_diagnostics',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: { 'validate.note': { en: 'The note is longer than 200 characters.' } },
  rules: [
    {
      ruleId: 'r_note_length',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: 'len(f_note) <= 200',
    },
  ],
} as const;

function diagnosticsOf(document: unknown): readonly SchemaDiagnostic[] {
  const result = compile(JSON.stringify(document));
  return result.ok ? [] : result.diagnostics;
}

function one(document: unknown, code: string): SchemaDiagnostic {
  const diagnostics = diagnosticsOf(document);
  const found = diagnostics.find((entry) => entry.code === code);
  if (found === undefined) {
    throw new Error(
      `no ${code} diagnostic; received ${JSON.stringify(diagnostics.map((entry) => entry.code))}`,
    );
  }
  return found;
}

describe('the three most common first-document mistakes', () => {
  it('names the missing control, the field, the accepted controls and the fix', () => {
    const diagnostic = one(
      {
        ...DOCUMENT,
        fields: [{ fieldId: 'f_note', primitive: 'string' }],
      },
      'INVALID_CONTROL',
    );
    expect(diagnostic.path).toBe('$.fields[0].control');
    expect(diagnostic.detail).toContain('must declare a control');
    expect(diagnostic.detail).toContain('text');
    expect(diagnostic.expected).toBe(
      'text | textarea | email | phone | url | password | barcode | select | radio | checkbox | combobox',
    );
    expect(diagnostic.suggestions).toEqual([
      'text',
      'textarea',
      'email',
      'phone',
      'url',
      'password',
      'barcode',
      'select',
      'radio',
      'checkbox',
      'combobox',
    ]);
  });

  it('suggests the declared field a misspelt expression read meant', () => {
    const diagnostic = one(
      {
        ...DOCUMENT,
        rules: [{ ...DOCUMENT.rules[0], expr: 'len(f_not) <= 200' }],
      },
      'UNKNOWN_IDENTIFIER',
    );
    expect(diagnostic.path).toBe('$.rules[0].expr');
    expect(diagnostic.detail).toContain('`f_not` is not a declared field or context root');
    expect(diagnostic.detail).toContain('did you mean f_note?');
    expect(diagnostic.suggestions).toEqual(['f_note']);
  });

  it('names the message key a rule raises and where that key is declared', () => {
    const diagnostic = one({ ...DOCUMENT, messages: {} }, 'UNRESOLVED_MESSAGE_KEY');
    expect(diagnostic.path).toBe('$.rules[0].messageKey');
    expect(diagnostic.detail).toContain('`validate.note` is not declared in `messages`');
  });

  it('gives every diagnostic a code, a document path and a non-empty detail', () => {
    const diagnostics = diagnosticsOf({
      ...DOCUMENT,
      fields: [{ fieldId: 'f_note', primitive: 'string' }],
      messages: {},
      rules: [{ ...DOCUMENT.rules[0], expr: 'len(f_not) <= 200' }],
    });
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'INVALID_CONTROL',
      'UNRESOLVED_MESSAGE_KEY',
    ]);
    for (const diagnostic of diagnostics) {
      expect(diagnostic.code).toMatch(/^[A-Z][A-Z_]+$/);
      expect(diagnostic.path).toMatch(/^\$/);
      expect(diagnostic.detail.length).toBeGreaterThan(0);
    }
  });

  it('reports document-stage faults first, then the language fault on the next compile', () => {
    // The closed-shape stage refuses the document before any expression is read, so the two
    // document mistakes arrive together and the expression's `UNKNOWN_IDENTIFIER` waits. This is
    // the staging `docs/llms.txt` states; the page must not promise one pass for both stages.
    const documents = {
      ...DOCUMENT,
      fields: [{ fieldId: 'f_note', primitive: 'string' }],
      messages: {},
      rules: [{ ...DOCUMENT.rules[0], expr: 'len(f_not) <= 200' }],
    };
    const first = diagnosticsOf(documents);
    expect(first.map((entry) => entry.code)).toEqual(['INVALID_CONTROL', 'UNRESOLVED_MESSAGE_KEY']);
    expect(first.some((entry) => entry.code === 'UNKNOWN_IDENTIFIER')).toBe(false);

    // Repairing the two document faults is what lets the language stage read the rule; the same
    // typo is then reported, with its own path and suggestion.
    const repaired = diagnosticsOf({
      ...DOCUMENT,
      rules: [{ ...DOCUMENT.rules[0], expr: 'len(f_not) <= 200' }],
    });
    expect(repaired).toContainEqual(
      expect.objectContaining({
        code: 'UNKNOWN_IDENTIFIER',
        path: '$.rules[0].expr',
        suggestions: ['f_note'],
      }),
    );

    // The generated page states that staging and no longer promises one pass over both stages.
    const page = readFileSync(join(REPOSITORY_ROOT, 'docs', 'llms.txt'), 'utf8');
    expect(page).not.toContain('one document reports every reason it fails, not the first');
    expect(page).toContain('never reaches the language stage');
  });

  it('names the refused member and the repair, not the validator keyword', () => {
    // `field` for `fields` is the most common root typo, and the nearest-name score is the same
    // one identifier mistakes already use. The detail is prose about the document, so an author
    // does not have to learn the metaschema's keyword to read it.
    const diagnostic = one({ ...DOCUMENT, field: [] }, 'SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.field');
    expect(diagnostic.keyword).toBe('unevaluatedProperties');
    expect(diagnostic.detail).toBe(
      '`field` is not a member of this object; remove it or use an admitted member.',
    );
    expect(diagnostic.suggestions).toEqual(['fields']);
  });

  it.each([
    {
      name: 'an empty required list',
      document: { ...DOCUMENT, fields: [] },
      keyword: 'minItems',
      path: '$.fields',
      detail: 'the list needs at least 1 entry; it holds 0.',
    },
    {
      name: 'a camelCase fieldId',
      document: {
        ...DOCUMENT,
        fields: [{ fieldId: 'fBadId', primitive: 'string', control: 'text' }],
      },
      keyword: 'pattern',
      path: '$.fields[0].fieldId',
      detail:
        'the text must match ^[a-z][a-z0-9_]{0,63}$ — a lower-case identifier: a letter first, then lower-case letters, digits or underscores',
    },
    {
      name: 'a scale below zero',
      document: {
        ...DOCUMENT,
        fields: [
          {
            fieldId: 'f_amount',
            primitive: 'decimal',
            control: 'decimal',
            currency: 'AUD',
            scale: -1,
          },
        ],
      },
      keyword: 'minimum',
      path: '$.fields[0].scale',
      detail: 'the value is -1; the smallest admitted value is 0.',
    },
    {
      name: 'too many layout columns',
      document: {
        ...DOCUMENT,
        messages: { ...DOCUMENT.messages, 'layout.title': { en: 'Title' } },
        layout: [{ kind: 'section', titleKey: 'layout.title', columns: 9, children: [] }],
      },
      keyword: 'maximum',
      path: '$.layout[0].columns',
      detail: 'the value is 9; the largest admitted value is 4.',
    },
    {
      name: 'a repeated locale',
      document: { ...DOCUMENT, locales: ['en', 'en'], defaultLocale: 'en' },
      keyword: 'uniqueItems',
      path: '$.locales',
      detail: 'two entries hold the same value, at positions 1 and 2.',
    },
    {
      name: 'a schemaVersion written as text',
      document: { ...DOCUMENT, schemaVersion: '1' },
      keyword: 'type',
      path: '$.schemaVersion',
      detail: 'this member holds an integer; the document states text.',
    },
    {
      name: 'an exprVersion other than 1',
      document: { ...DOCUMENT, exprVersion: 2 },
      keyword: 'const',
      path: '$.exprVersion',
      detail: 'this member must be 1.',
    },
  ])('restates $name in plain prose', ({ document, keyword, path, detail }) => {
    const diagnostic = diagnosticsOf(document).find((entry) => entry.keyword === keyword);
    if (diagnostic === undefined) {
      throw new Error(
        `no ${keyword} diagnostic; received ${JSON.stringify(diagnosticsOf(document))}`,
      );
    }
    expect(diagnostic.path).toBe(path);
    expect(diagnostic.detail).toBe(detail);
  });
});
