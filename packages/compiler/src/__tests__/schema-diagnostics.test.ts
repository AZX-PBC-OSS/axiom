import { describe, expect, it } from 'vitest';
import { checkSchema, closedShapeErrors, parseDocumentPath } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { documentPath } from '../document-path.js';
import { checkSchema as checkSchemaFromSource } from '../schema/check.js';
import { collapseValidatorErrors } from '../schema/collapse.js';
import { cascadeCollapseVisits, propertyNameFoldVisits } from '../schema/measurement.js';

/**
 * One document mistake produces one diagnostic. The closed metaschema is validated
 * exhaustively, so a single wrong value arrives as a stack of failing keywords — the root
 * `properties`, the `items` of the list it sits in, a `$ref`, and the `unevaluatedProperties`
 * of the object that refused the member. Only the leaf reason is actionable, and it carries
 * its location structurally so an editor or a repair loop need not parse English.
 */

const BASE = { schemaId: 'diagnostics', schemaVersion: 1, exprVersion: 1 } as const;

function diagnosticsOf(document: unknown): readonly SchemaDiagnostic[] {
  const result = checkSchema(JSON.stringify(document));
  return result.ok ? [] : result.diagnostics;
}

function only(diagnostics: readonly SchemaDiagnostic[]): SchemaDiagnostic {
  expect(diagnostics).toHaveLength(1);
  return diagnostics[0] as SchemaDiagnostic;
}

describe('a single document mistake', () => {
  it('reports an undeclared member once, at the member', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text', extra: 1 }],
        rules: [],
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.fields[0].extra');
    expect(diagnostic.keyword).toBe('unevaluatedProperties');
    // The wrapper's own message is what names the member; carrying it to the member's
    // location is what makes the single remaining diagnostic actionable.
    expect(diagnostic.detail).toContain('`extra`');
    expect(diagnostic.instancePath).toEqual(['fields', 0, 'extra']);
    // Root-member suggestions are scoped to the document root: a member inside a field is not
    // scored against the root vocabulary, which would offer `context` for `extra`.
    expect(diagnostic.suggestions).toBeUndefined();
  });

  it('suggests the nearest root member an unknown member probably meant', () => {
    // `field` for `fields` is the first typo a document usually has, and the suggestion is the
    // same nearest-name score the identifier checks already use.
    const diagnostic = diagnosticsOf({ ...BASE, field: [] }).find(
      (entry) => entry.path === '$.field',
    );
    expect(diagnostic?.keyword).toBe('unevaluatedProperties');
    expect(diagnostic?.suggestions).toEqual(['fields']);
  });

  it('reports a camelCase identifier once, with the grammar it missed', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'fBadId', primitive: 'string', control: 'text' }],
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.fields[0].fieldId');
    expect(diagnostic.keyword).toBe('pattern');
    expect(diagnostic.detail).toContain('^[a-z][a-z0-9_]{0,63}$');
    expect(diagnostic.detail).toContain('lower-case identifier');
    expect(diagnostic.instancePath).toEqual(['fields', 0, 'fieldId']);
    expect(diagnostic.schemaPath?.at(-1)).toBe('pattern');
    expect(diagnostic.expected).toBe('^[a-z][a-z0-9_]{0,63}$');
  });

  it('reports a raw JSON number in a decimal slot once, saying how to spell it', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
        messages: { m_amount: { en: 'amount' } },
        rules: [
          {
            ruleId: 'r_amount',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_amount',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm_amount',
            expr: 'f_amount > decimal "0"',
            testCases: [
              { caseId: 'c_decimal', values: { f_amount: 1.5 }, expected: 'PASS' },
              { caseId: 'c_empty', values: {}, expected: 'UNKNOWN' },
            ],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('JSON_INGEST_ERROR');
    expect(diagnostic.path).toBe('$.rules[0].testCases[0].values.f_amount');
    expect(diagnostic.detail).toContain('write decimals');
    expect(typeof diagnostic.offset).toBe('number');
  });

  it('keeps two independent mistakes apart, even on one object', () => {
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [{ fieldId: 'fBadId', primitive: 'string', control: 'text', extra: 1 }],
      rules: [],
    });
    expect(diagnostics.map((entry) => entry.path)).toEqual([
      '$.fields[0].fieldId',
      '$.fields[0].extra',
    ]);
    // Each cause stays with the member it is about: the refused identifier is a pattern
    // failure, and the undeclared member is the one its own message names.
    expect(diagnostics.map((entry) => entry.detail)).toEqual([
      expect.stringContaining('lower-case identifier'),
      expect.stringContaining('`extra`'),
    ]);
  });

  it('keeps each of two undeclared members of one object with its own cause', () => {
    // The collapsed `false` leaf takes the wrapper's message, and a closed object can refuse
    // two members at once: each cause must stay with the member its own message names.
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text', extra: 1, other: 2 }],
      rules: [],
    });
    expect(diagnostics.map((entry) => entry.path)).toEqual([
      '$.fields[0].extra',
      '$.fields[0].other',
    ]);
    expect(diagnostics.map((entry) => entry.detail)).toEqual([
      expect.stringContaining('`extra`'),
      expect.stringContaining('`other`'),
    ]);
  });

  it('reports a second mistake at one location when the wrapper is the only cause', () => {
    // A string field that declares an item domain (refused by a `not`) and a `covers` list
    // without `signature_capture` (refused by another `not`) makes two mistakes at
    // `$.fields[0]`. The curated member check explains `covers` with its cause and repair;
    // the metaschema's generic refusal for the item domain is still reported, so the two
    // mistakes stay two diagnostics.
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'string',
          control: 'text',
          items: { primitive: 'string' },
          covers: ['f_ok'],
        },
      ],
      rules: [],
    });
    expect(diagnostics.map((entry) => entry.path)).toEqual(['$.fields[0].covers', '$.fields[0]']);
    expect(diagnostics[0]?.detail).toContain('`covers`');
    expect(diagnostics[1]?.keyword).toBe('not');
  });

  it('never reports an ancestor wrapper of the field it refused', () => {
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [{ fieldId: 'fBadId', primitive: 'string', control: 'text' }],
      rules: [],
    });
    expect(diagnostics.some((entry) => entry.path === '$' || entry.path === '$.fields')).toBe(
      false,
    );
    expect(diagnostics.some((entry) => entry.keyword === 'unevaluatedProperties')).toBe(false);
  });

  it('keeps the rendered path and the structured instance path in step', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text', extra: 1 }],
        rules: [],
      }),
    );
    // `path` is the notation every compiler diagnostic uses; `instancePath` is the same
    // location as steps, so a caller can build its own rendering from it.
    expect(diagnostic.path).toBe('$.fields[0].extra');
    expect(diagnostic.instancePath).toEqual(['fields', 0, 'extra']);
  });

  it('distinguishes an array index from a member named like one', () => {
    // The two steps that could disagree: the field is element `0` of `fields`, and the
    // refused member is the text `"0"`. `path` quotes it; `instancePath` keeps it text.
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text', '0': true }],
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.fields[0]["0"]');
    expect(diagnostic.instancePath).toEqual(['fields', 0, '0']);
  });

  it('carries a suggestion structurally as well as in prose', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
        messages: { m_ok: { en: 'ok' } },
        rules: [
          {
            ruleId: 'r_ok',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_okk',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'm_ok',
            expr: 'present(f_ok)',
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.suggestions).toEqual(['f_ok']);
    expect(diagnostic.detail).toContain('did you mean f_ok?');
  });

  it('preserves raw path on structured SchemaDiagnostic while bounding echoed member labels', () => {
    const longMember = `${'u'.repeat(300)}tail`;
    const memberDiagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
        rules: [],
        [longMember]: true,
      }),
    );
    expect(memberDiagnostic.path).toBe(`$.${longMember}`);
    expect(memberDiagnostic.instancePath).toEqual([longMember]);
    expect(memberDiagnostic.detail).toContain(`\`${'u'.repeat(64)}...\``);
    expect(memberDiagnostic.detail).not.toContain('tail');
  });

  it.each([
    {
      name: '63-code-point ASCII enum value',
      value: 'v'.repeat(63),
      expectedLabel: 'v'.repeat(63),
    },
    {
      name: '64-code-point enum value ending in an astral scalar',
      value: `${'v'.repeat(63)}\u{1F600}`,
      expectedLabel: `${'v'.repeat(63)}\u{1F600}`,
    },
    {
      name: '65-code-point enum value with an astral scalar at code point 64',
      value: `${'v'.repeat(63)}\u{1F600}z`,
      expectedLabel: `${'v'.repeat(63)}\u{1F600}...`,
    },
  ])(
    'bounds rejected enum values at 64 code points while keeping admitted values for $name',
    ({ value, expectedLabel }) => {
      const enumDiagnostic = only(
        diagnosticsOf({
          ...BASE,
          fields: [{ fieldId: 'f_ok', primitive: 'string', control: value }],
          rules: [],
        }),
      );
      expect(enumDiagnostic.path).toBe('$.fields[0].control');
      expect(enumDiagnostic.keyword).toBe('enum');
      expect(enumDiagnostic.detail).toContain(
        `\`${expectedLabel}\` is not one of the values this member admits; it admits \`text\``,
      );
      expect(enumDiagnostic.detail).toContain('`timeslot`');
    },
  );

  it('bounds an over-long message key in UNRESOLVED_MESSAGE_KEY while keeping raw path and repair prose', () => {
    const longKey = `msg.${'a'.repeat(80)}.tail`;
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [
          {
            fieldId: 'f_ok',
            primitive: 'string',
            control: 'text',
            required: true,
            requiredMessageKey: longKey,
          },
        ],
        rules: [],
      }),
    );
    expect(diagnostic.code).toBe('UNRESOLVED_MESSAGE_KEY');
    expect(diagnostic.path).toBe('$.fields[0].requiredMessageKey');
    expect(diagnostic.detail).toContain(`\`msg.${'a'.repeat(60)}...\``);
    expect(diagnostic.detail).not.toContain('tail');
    expect(diagnostic.detail).toContain(
      'declare the key in `messages`, or point `messageKey` at a declared key',
    );
  });

  it('bounds an over-long message key in MESSAGE_LOCALE while preserving raw path and locale lists', () => {
    const longKey = `msg.${'a'.repeat(80)}.tail`;
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        locales: ['en', 'fr'],
        defaultLocale: 'en',
        messages: { [longKey]: { en: 'hello' } },
        rules: [],
      }),
    );
    expect(diagnostic.code).toBe('MESSAGE_LOCALE');
    expect(diagnostic.path).toBe(`$.messages["${longKey}"]`);
    expect(diagnostic.messageKey).toBe(longKey);
    expect(diagnostic.detail).toContain(`\`msg.${'a'.repeat(60)}...\``);
    expect(diagnostic.detail).not.toContain('tail');
    expect(diagnostic.detail).toContain('`fr`');
    expect(diagnostic.detail).toContain('[en, fr]');
    expect(diagnostic.detail).toContain('write the missing entry under each declared locale');
  });

  it('bounds an over-long duplicate context root path in DUPLICATE_IDENTIFIER while keeping raw path', () => {
    const longRoot = `ctx.${'r'.repeat(80)}.tail`;
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        context: {
          roots: [
            { path: longRoot, primitive: 'string' },
            { path: longRoot, primitive: 'integer' },
          ],
        },
        fields: [VALID_FIELD],
        rules: [],
      }),
    );
    expect(diagnostic.code).toBe('DUPLICATE_IDENTIFIER');
    expect(diagnostic.path).toBe('$.context.roots[1].path');
    expect(diagnostic.detail).toContain(`\`ctx.${'r'.repeat(60)}...\``);
    expect(diagnostic.detail).not.toContain('tail');
    expect(diagnostic.detail).toContain('list each root `path` once');
  });

  it('bounds over-long option codes and test-vector context roots while keeping raw paths', () => {
    const longCode = `${'c'.repeat(80)}tail`;
    const duplicateOption = only(
      diagnosticsOf({
        ...BASE,
        fields: [
          {
            fieldId: 'f_pick',
            primitive: 'string',
            control: 'select',
            options: [
              { code: longCode, labelKey: 'm_one' },
              { code: longCode, labelKey: 'm_two' },
            ],
          },
        ],
        messages: { m_one: { en: 'one' }, m_two: { en: 'two' } },
        rules: [],
      }),
    );
    expect(duplicateOption.code).toBe('DUPLICATE_IDENTIFIER');
    expect(duplicateOption.path).toBe('$.fields[0].options[1].code');
    expect(duplicateOption.detail).toContain(`\`${'c'.repeat(64)}...\``);
    expect(duplicateOption.detail).not.toContain('tail');

    const badDomainOption = only(
      diagnosticsOf({
        ...BASE,
        fields: [
          {
            fieldId: 'f_flag',
            primitive: 'boolean',
            control: 'radio',
            options: [{ code: longCode, labelKey: 'm_one' }],
          },
        ],
        messages: { m_one: { en: 'one' } },
        rules: [],
      }),
    );
    expect(badDomainOption.code).toBe('INVALID_CONTROL');
    expect(badDomainOption.path).toBe('$.fields[0].options[0].code');
    expect(badDomainOption.detail).toContain(`\`${'c'.repeat(64)}...\``);
    expect(badDomainOption.detail).not.toContain('tail');

    const longRoot = `ctx.${'r'.repeat(80)}.tail`;
    const badVectorContext = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_one: { en: 'one' } },
        rules: [
          {
            ruleId: 'r_ok',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_ok',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm_one',
            expr: 'present(f_ok)',
            testCases: [
              {
                caseId: 'c_one',
                values: { f_ok: 'x' },
                context: { [longRoot]: 'val' },
                expected: 'PASS',
              },
              { caseId: 'c_two', values: {}, expected: 'FAIL' },
            ],
          },
        ],
      }),
    );
    expect(badVectorContext.code).toBe('INVALID_TEST_VALUE');
    expect(badVectorContext.path).toBe(`$.rules[0].testCases[0].context.${longRoot}`);
    expect(badVectorContext.detail).toContain(`\`ctx.${'r'.repeat(60)}...\``);
    expect(badVectorContext.detail).not.toContain('tail');
  });

  it('bounds over-long fieldId and ruleId in curated pre-metaschema refusals while preserving raw paths', () => {
    const longFieldId = `f_${'a'.repeat(80)}_tail`;
    const longRuleId = `r_${'b'.repeat(80)}_tail`;
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [
        {
          fieldId: longFieldId,
          primitive: 'string',
          control: 'text',
          minItems: 1,
        },
      ],
      messages: { m_ok: { en: 'ok' } },
      rules: [
        {
          ruleId: longRuleId,
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ok',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: 'true',
          note: '   ',
        },
      ],
    });

    const minItemsDiagnostic = diagnostics.find((entry) => entry.path === '$.fields[0].minItems');
    expect(minItemsDiagnostic).toBeDefined();
    expect(minItemsDiagnostic?.instancePath).toEqual(['fields', 0, 'minItems']);
    expect(minItemsDiagnostic?.detail).toContain(`\`f_${'a'.repeat(62)}...\``);
    expect(minItemsDiagnostic?.detail).not.toContain('_tail');
    expect(minItemsDiagnostic?.detail).toContain('did you mean `minLength`?');

    const noteDiagnostic = diagnostics.find((entry) => entry.path === '$.rules[0].note');
    expect(noteDiagnostic).toBeDefined();
    expect(noteDiagnostic?.instancePath).toEqual(['rules', 0, 'note']);
    expect(noteDiagnostic?.detail).toContain(`\`r_${'b'.repeat(62)}...\``);
    expect(noteDiagnostic?.detail).not.toContain('_tail');
    expect(noteDiagnostic?.detail).toContain('remove `note`');
  });

  it('bounds over-long fieldId and contextPath in metaschema not-clause member wording', () => {
    const longFieldId = `f_${'m'.repeat(80)}_tail`;
    const longContextPath = `ctx.${'k'.repeat(80)}.tail`;
    const diagnostics = diagnosticsOf({
      ...BASE,
      context: {
        roots: [
          {
            path: longContextPath,
            primitive: 'string',
            items: { primitive: 'string' },
          },
        ],
      },
      fields: [
        {
          fieldId: longFieldId,
          primitive: 'string',
          control: 'text',
          items: { primitive: 'string' },
        },
      ],
      rules: [],
    });

    const fieldNotDiagnostic = diagnostics.find(
      (entry) => entry.path === '$.fields[0]' && entry.keyword === 'not',
    );
    expect(fieldNotDiagnostic).toBeDefined();
    expect(fieldNotDiagnostic?.detail).toContain(`\`f_${'m'.repeat(62)}...\``);
    expect(fieldNotDiagnostic?.detail).not.toContain('_tail');
    expect(fieldNotDiagnostic?.detail).toContain('declare `items` on an `array` field');

    const rootNotDiagnostic = diagnostics.find(
      (entry) => entry.path === '$.context.roots[0]' && entry.keyword === 'not',
    );
    expect(rootNotDiagnostic).toBeDefined();
    expect(rootNotDiagnostic?.detail).toContain(`\`ctx.${'k'.repeat(60)}...\``);
    expect(rootNotDiagnostic?.detail).not.toContain('.tail');
    expect(rootNotDiagnostic?.detail).toContain('declare `items` on an `array` field');
  });

  it('bounds over-long unknown bare identifiers and context paths in expression diagnostics', () => {
    const longBare = `${'x'.repeat(100)}tail`;
    const longContext = `${'a.'.repeat(50)}tail`;
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [VALID_FIELD],
      messages: { m_bare: { en: 'bare' }, m_ctx: { en: 'ctx' } },
      rules: [
        {
          ruleId: 'r_bare',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ok',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_bare',
          expr: `present(${longBare})`,
        },
        {
          ruleId: 'r_ctx',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ok',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ctx',
          expr: `present(context.${longContext})`,
        },
      ],
    });

    const bareDiagnostic = diagnostics.find((entry) => entry.path === '$.rules[0].expr');
    expect(bareDiagnostic?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(bareDiagnostic?.detail).toContain(`\`${'x'.repeat(64)}...\``);
    expect(bareDiagnostic?.detail).not.toContain('tail');

    const contextDiagnostic = diagnostics.find((entry) => entry.path === '$.rules[1].expr');
    expect(contextDiagnostic?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(contextDiagnostic?.detail).toContain(`\`context.${'a.'.repeat(32)}...\``);
    expect(contextDiagnostic?.detail).not.toContain('tail');
  });
});

describe('actionable refusals', () => {
  it('names the missing root member instead of quoting the required keyword', () => {
    const diagnostic = only(diagnosticsOf({ ...BASE }));
    expect(diagnostic.keyword).toBe('required');
    expect(diagnostic.path).toBe('$');
    expect(diagnostic.instancePath).toEqual([]);
    // The validator's wording (`Instance does not have required property "fields"`) names no
    // repair; the metaschema's required list and the instance's own members say which member
    // is missing, which is the fact an author adds.
    expect(diagnostic.detail).toBe('the document must declare the required root member `fields`');
    expect(diagnostic.detail).not.toContain('Instance');
  });

  it('names the undeclared member a missing root member was probably spelled as', () => {
    const diagnostics = diagnosticsOf({ ...BASE, field: [] });
    const [missing, undeclared] = diagnostics;
    expect(missing?.keyword).toBe('required');
    expect(missing?.detail).toContain('`fields`');
    expect(missing?.detail).toContain('`field` is not a root member');
    // The suggestion stays on the member that was actually declared: the root vocabulary
    // scores `field`, and the missing member names the spelling an author meant.
    expect(undeclared?.keyword).toBe('unevaluatedProperties');
    expect(undeclared?.suggestions).toEqual(['fields']);
  });

  it('names the nearest admitted value for a misspelt enum member', () => {
    // `txt` for `text` is the first control typo a field usually has; the enum's values come
    // from the metaschema at the keyword location, so the suggestion is the contract's own.
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'txt' }],
        rules: [],
      }),
    );
    expect(diagnostic.keyword).toBe('enum');
    expect(diagnostic.path).toBe('$.fields[0].control');
    expect(diagnostic.detail).toBe(
      '`txt` is not one of the values this member admits; did you mean `text`?',
    );
    expect(diagnostic.suggestions).toEqual(['text']);
    expect(diagnostic.detail).not.toContain('Instance');
  });

  it('suggests the nearest primitive as well as the nearest control', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'strng', control: 'text' }],
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.fields[0].primitive');
    expect(diagnostic.suggestions).toEqual(['string']);
  });

  it('keeps the admitted values when no spelling is near', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'zzzzzzz' }],
        rules: [],
      }),
    );
    // With no near miss the list *is* the fact an author needs, so it is not dropped.
    expect(diagnostic.suggestions).toBeUndefined();
    expect(diagnostic.detail).toContain('it admits `text`');
    expect(diagnostic.detail).toContain('`timeslot`');
  });

  it('names the missing member of a nested declaration too', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
        messages: { m_ok: { en: 'ok' } },
        rules: [
          {
            ruleId: 'r_ok',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_ok',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm_ok',
            expr: { kind: 'path' },
          },
        ],
      }),
    );
    expect(diagnostic.keyword).toBe('required');
    expect(diagnostic.path).toBe('$.rules[0].expr');
    // The root vocabulary is not offered for a member inside a rule: nothing there is `path`.
    expect(diagnostic.detail).toBe('the object must declare the required member `path`');
  });

  it('refuses two requirements on one field, naming the member to remove', () => {
    // The metaschema states this as a bare `not`, which says only that the field matched a
    // forbidden shape. The author needs the two members and which one to remove.
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [
          VALID_FIELD,
          {
            fieldId: 'f_note',
            primitive: 'string',
            control: 'text',
            required: true,
            requiredWhen: 'present(f_ok)',
          },
        ],
        rules: [],
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.fields[1].requiredWhen');
    expect(diagnostic.keyword).toBeUndefined();
    expect(diagnostic.detail).toContain('`required`');
    expect(diagnostic.detail).toContain('`requiredWhen`');
    expect(diagnostic.detail).toContain('remove `required`');
    expect(diagnostic.detail).toContain('remove `requiredWhen`');
    expect(diagnostic.detail).not.toContain('Instance matched');
  });
});

describe('a pasted publish vector', () => {
  const DOCUMENT = {
    schemaId: 'publish_demo',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
  } as const;

  it.each<{ readonly name: string; readonly vector: unknown }>([
    {
      name: 'a cases-and-schema wrapper',
      vector: {
        cases: [{ caseId: 'c_ok', values: { f_ok: 'x' }, expected: 'PASS' }],
        schema: DOCUMENT,
      },
    },
    {
      name: 'a schema-input-env-expect wrapper',
      vector: {
        schema: DOCUMENT,
        input: { values: { f_ok: 'x' } },
        env: { tier: 'server' },
        expect: { status: 'PASS' },
      },
    },
  ])('reports $name once, naming the document inside it', ({ vector }) => {
    const diagnostic = only(diagnosticsOf(vector));
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$');
    // One refusal for the one mistake: the wrapper must not also read as a root missing every
    // required member and carrying members it cannot admit.
    expect(diagnostic.detail).toContain('publish vector');
    expect(diagnostic.detail).toContain('`schema` member');
    expect(diagnostic.detail).toContain('save that member alone');
    // `schema` is not a misspelling of `schemaId`; it is the member that holds the document.
    expect(diagnostic.suggestions).toBeUndefined();
  });

  it('leaves a `schema` member that holds no document to the metaschema', () => {
    // The wrapper is recognised by the document inside it, so a plain `schema` string is not
    // silently reframed as a vector: the ordinary root refusals still apply.
    const diagnostics = diagnosticsOf({ schema: 'publish_demo' });
    expect(diagnostics.some((entry) => entry.detail.includes('publish vector'))).toBe(false);
    expect(diagnostics.some((entry) => entry.keyword === 'required')).toBe(true);
  });
});

/** The field an array mistake declares: both `fields` and `items`, which the metaschema refuses. */
const AMBIGUOUS_ARRAY_FIELD = {
  fieldId: 'f_arr',
  primitive: 'array',
  rowKey: { mode: 'assigned' },
  fields: [{ fieldId: 'f_member', primitive: 'string', control: 'text' }],
  items: { primitive: 'string' },
} as const;

const VALID_FIELD = { fieldId: 'f_ok', primitive: 'string', control: 'text' } as const;

/**
 * The cascade-collapse visits and diagnostics a document the validator must refuse produces.
 *
 * The visit count is a delta, so a case never depends on what ran before it in the suite.
 */
function rejectionCost(source: string): {
  readonly visits: number;
  readonly diagnostics: readonly SchemaDiagnostic[];
} {
  const before = cascadeCollapseVisits();
  const result = checkSchemaFromSource(source);
  const visits = cascadeCollapseVisits() - before;
  expect(result.ok).toBe(false);
  return { visits, diagnostics: result.ok ? [] : result.diagnostics };
}

describe('cascade collapse', () => {
  it('reports one actionable diagnostic for a single array mistake', () => {
    // The whole failure is a wrapper chain — root `properties`, `items`, `$ref`, `allOf`, `if`
    // and the closed `unevaluatedProperties`/`false` pair — so a collapse that can only keep
    // non-wrapper reasons has nothing to fall back to but the raw eight reasons.
    const diagnostic = only(diagnosticsOf({ ...BASE, fields: [AMBIGUOUS_ARRAY_FIELD], rules: [] }));
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.fields[0]');
    // The one keyword at that location that names a real refusal rather than restating it.
    expect(diagnostic.keyword).toBe('oneOf');
    expect(diagnostic.detail).toContain('it must match exactly one');
  });

  it('keeps the array mistake when an unrelated identifier mistake exists', () => {
    // The presence of a non-wrapper leaf elsewhere used to make the collapse keep only that
    // leaf, silently deleting the array mistake. Two mistakes mean two diagnostics.
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [AMBIGUOUS_ARRAY_FIELD, { ...VALID_FIELD, fieldId: 'fBadId' }],
      rules: [],
    });
    expect(diagnostics.map((entry) => entry.path)).toEqual(['$.fields[0]', '$.fields[1].fieldId']);
    expect(diagnostics.map((entry) => entry.keyword)).toEqual(['oneOf', 'pattern']);
  });

  it('suppresses spurious unevaluatedProperties refusal on valid siblings of a failing call operator', () => {
    const withOperator = (op: string) => ({
      ...BASE,
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'string',
          control: 'text',
          visibleWhen: {
            kind: 'call',
            op,
            args: [{ kind: 'path', path: 'f_ok' }],
          },
        },
      ],
      rules: [],
    });

    const diagnostic = only(diagnosticsOf(withOperator('zzz_not_an_op')));
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$.fields[0].visibleWhen.op');
    expect(diagnostic.keyword).toBe('enum');

    const control = checkSchema(JSON.stringify(withOperator('present')));
    expect(control.ok).toBe(true);
  });

  it('still reports a genuinely undeclared member alongside a failing call operator', () => {
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'string',
          control: 'text',
          visibleWhen: {
            kind: 'call',
            op: 'zzz_not_an_op',
            args: [{ kind: 'path', path: 'f_ok' }],
            bogusExtra: true,
          },
        },
      ],
      rules: [],
    });
    expect(diagnostics.map((entry) => entry.path)).toEqual([
      '$.fields[0].visibleWhen.op',
      '$.fields[0].visibleWhen.bogusExtra',
    ]);
    expect(diagnostics.map((entry) => entry.keyword)).toEqual(['enum', 'unevaluatedProperties']);
  });

  it('retains a forbidden properties:false member refusal alongside an invalid sibling in closedShapeErrors', () => {
    const diagnostics = closedShapeErrors({
      ...BASE,
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'string',
          control: 'bogus',
          minItems: 1,
        },
      ],
      rules: [],
    });
    expect(diagnostics.map((entry) => ({ path: entry.path, keyword: entry.keyword }))).toEqual(
      expect.arrayContaining([
        { path: '$.fields[0].minItems', keyword: 'properties' },
        { path: '$.fields[0].control', keyword: 'enum' },
      ]),
    );
  });

  it('carries a refused member whose own spelling contains a quote', () => {
    // The validator quotes a refused member by its own spelling. An embedded quote stays part
    // of the indexed spelling, and the refusal still arrives once, at the member.
    const diagnostic = only(
      diagnosticsOf({ ...BASE, fields: [VALID_FIELD], rules: [], 'we"ird': true }),
    );
    expect(diagnostic.path).toBe('$["we\\"ird"]');
    expect(diagnostic.keyword).toBe('unevaluatedProperties');
    expect(diagnostic.detail).toContain('`we"ird`');
    expect(diagnostic.detail).not.toContain('`we`');
    expect(diagnostic.detail).toContain('is not a member of this object');
  });

  it('does not attribute a quote-containing member refusal to its prefix member', () => {
    const diagnostics = collapseValidatorErrors(
      [
        {
          instanceLocation: '#',
          keyword: 'properties',
          keywordLocation: '#/properties',
          error: 'Property "we"ird" does not match schema.',
        },
        {
          instanceLocation: '#',
          keyword: 'unevaluatedProperties',
          keywordLocation: '#/unevaluatedProperties',
          error: 'Property "we" does not match unevaluated properties schema.',
        },
        {
          instanceLocation: '#/we"ird',
          keyword: 'false',
          keywordLocation: '#/we"ird',
          error: 'False boolean schema.',
        },
        {
          instanceLocation: '#/we',
          keyword: 'false',
          keywordLocation: '#/we',
          error: 'False boolean schema.',
        },
      ],
      { properties: { 'we"ird': false }, unevaluatedProperties: false },
    );

    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]).toMatchObject({
      instanceLocation: '#/we"ird',
      keyword: 'properties',
      error: 'Property "we"ird" does not match schema.',
    });
    expect(diagnostics[1]).toMatchObject({
      instanceLocation: '#/we',
      keyword: 'unevaluatedProperties',
      error: 'Property "we" does not match unevaluated properties schema.',
    });
  });

  it.each([
    'Unrecognized refusal for "extra" with an unmatched "',
    'Property "noise" with an unmatched " before "extra".',
  ])('keeps a false leaf diagnostic from an unrecognized wrapper message', (error) => {
    const diagnostics = collapseValidatorErrors(
      [
        {
          instanceLocation: '#',
          keyword: 'unevaluatedProperties',
          keywordLocation: '#/unevaluatedProperties',
          error,
        },
        {
          instanceLocation: '#/extra',
          keyword: 'false',
          keywordLocation: '#/extra',
          error: 'False boolean schema.',
        },
      ],
      { unevaluatedProperties: false },
    );

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      instanceLocation: '#/extra',
      keyword: 'unevaluatedProperties',
      error,
    });
  });

  it('keeps an unrecognized member wrapper through a selected union', () => {
    const error = 'Property "noise" with an unmatched " before "extra".';
    const diagnostics = collapseValidatorErrors(
      [
        {
          instanceLocation: '#',
          keyword: 'oneOf',
          keywordLocation: '#/oneOf',
          error: 'Instance does not match exactly one schema.',
        },
        {
          instanceLocation: '#',
          keyword: 'type',
          keywordLocation: '#/oneOf/0/type',
          error: 'Instance type is not string.',
        },
        {
          instanceLocation: '#',
          keyword: 'properties',
          keywordLocation: '#/oneOf/1/properties',
          error,
        },
        {
          instanceLocation: '#/extra',
          keyword: 'false',
          keywordLocation: '#/extra',
          error: 'False boolean schema.',
        },
      ],
      {
        oneOf: [{ type: 'string' }, { type: 'object', properties: { extra: false } }],
      },
    );

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      instanceLocation: '#/extra',
      keyword: 'properties',
      keywordLocation: '#/oneOf/1/properties',
      error,
    });
  });

  it('collapses quoted unknown member names in linear work', () => {
    const documentWithQuotedUnknownMembers = (count: number): string =>
      JSON.stringify({
        ...BASE,
        fields: [VALID_FIELD],
        rules: [],
        ...Object.fromEntries(
          Array.from({ length: count }, (_, index) => [`unknown_${String(index)}"`, true]),
        ),
      });

    const small = rejectionCost(documentWithQuotedUnknownMembers(100));
    const large = rejectionCost(documentWithQuotedUnknownMembers(400));

    const shape = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, index) => {
        const name = `unknown_${String(index)}"`;
        return `$[${JSON.stringify(name)}]:unevaluatedProperties`;
      });
    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(100));
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(400));
    expect(small.visits).toBeGreaterThan(0);
    // A quote in a member's spelling must not send every leaf back through every wrapper.
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
  });

  it('collapses a member name with many quotes in linear work', () => {
    const documentWithQuotes = (
      count: number,
    ): { readonly source: string; readonly path: string } => {
      const name = `unknown_${'"'.repeat(count)}`;
      return {
        source: JSON.stringify({ ...BASE, fields: [VALID_FIELD], rules: [], [name]: true }),
        path: `$[${JSON.stringify(name)}]`,
      };
    };

    const smallDocument = documentWithQuotes(100);
    const small = rejectionCost(smallDocument.source);
    const largeDocument = documentWithQuotes(400);
    const large = rejectionCost(largeDocument.source);

    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual([
      `${smallDocument.path}:unevaluatedProperties`,
    ]);
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual([
      `${largeDocument.path}:unevaluatedProperties`,
    ]);
    expect(small.visits).toBeGreaterThan(0);
    // The member's own spelling is input, so its quote count must not create quadratic indexing.
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
  });

  it('collapses many failing containers in linear work', () => {
    const documentWithBadControls = (count: number): string =>
      JSON.stringify({
        ...BASE,
        fields: Array.from({ length: count }, (_, index) => ({
          fieldId: `f_${String(index).padStart(4, '0')}`,
          primitive: 'string',
          control: 'bogus',
        })),
        rules: [],
      });

    const small = rejectionCost(documentWithBadControls(100));
    const large = rejectionCost(documentWithBadControls(400));

    const shape = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, index) => `$.fields[${String(index)}].control:enum`);
    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(100));
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(400));
    expect(small.visits).toBeGreaterThan(0);
    // Four times the failing containers must stay linear (~4x visits), not quadratic (~16x).
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
    // Walking four hundred failing containers is the scenario, not the collapse's cost, and it
    // takes several times longer under V8 coverage, so the budget absorbs the instrumentation.
  }, 15_000);

  it('collapses many failing unions in linear work', () => {
    const documentWithAmbiguousArrays = (count: number): string =>
      JSON.stringify({
        ...BASE,
        fields: Array.from({ length: count }, (_, index) => ({
          ...AMBIGUOUS_ARRAY_FIELD,
          fieldId: `f_${String(index).padStart(4, '0')}`,
        })),
        rules: [],
      });

    const small = rejectionCost(documentWithAmbiguousArrays(100));
    const large = rejectionCost(documentWithAmbiguousArrays(400));

    const shape = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, index) => `$.fields[${String(index)}]:oneOf`);
    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(100));
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(400));
    expect(small.visits).toBeGreaterThan(0);
    // Every field's ambiguous array fails one union, so four times the fields is four times the
    // union work. Indexing branch membership once per collapse is what keeps it from being the
    // union count times the whole error list.
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
  }, 15_000);

  it('collapses many instances of one failing union in linear work', () => {
    const documentWithAmbiguousSources = (count: number): string =>
      JSON.stringify({
        ...BASE,
        fields: Array.from({ length: count }, (_, index) => ({
          ...VALID_FIELD,
          fieldId: `f_${String(index).padStart(4, '0')}`,
          optionSource: { kind: 'zzz' },
        })),
        rules: [],
      });

    const small = rejectionCost(documentWithAmbiguousSources(100));
    const large = rejectionCost(documentWithAmbiguousSources(400));

    const shape = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, index) => `$.fields[${String(index)}].optionSource:oneOf`);
    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(100));
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(400));
    expect(small.visits).toBeGreaterThan(0);
    // Every field fails the same union schema at its own instance location, so the branch reasons
    // one field produced must not be walked for the union its siblings failed.
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
  }, 15_000);

  it('collapses many members refused under one selected union in linear work', () => {
    const documentWithUnknownOperatorMembers = (count: number): string =>
      JSON.stringify({
        ...BASE,
        fields: [
          {
            ...VALID_FIELD,
            visibleWhen: {
              kind: 'call',
              op: 'present',
              args: [{ kind: 'path', path: 'f_ok' }],
              ...Object.fromEntries(
                Array.from({ length: count }, (_, index) => [`bogus_${String(index)}`, true]),
              ),
            },
          },
        ],
        rules: [],
      });

    const small = rejectionCost(documentWithUnknownOperatorMembers(100));
    const large = rejectionCost(documentWithUnknownOperatorMembers(400));

    const shape = (count: number): readonly string[] =>
      Array.from(
        { length: count },
        (_, index) => `$.fields[0].visibleWhen.bogus_${String(index)}:unevaluatedProperties`,
      );
    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(100));
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(400));
    expect(small.visits).toBeGreaterThan(0);
    // The union selects its object branch, so every one of its refused members follows that
    // branch. Indexing the wrappers by the member each names keeps that linear in the members.
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
  }, 15_000);

  it('collapses many unknown properties on one object in linear work', () => {
    const documentWithUnknownMembers = (count: number): string =>
      JSON.stringify({
        ...BASE,
        fields: [VALID_FIELD],
        rules: [],
        ...Object.fromEntries(
          Array.from({ length: count }, (_, index) => [`unknown_${String(index)}`, true]),
        ),
      });

    const small = rejectionCost(documentWithUnknownMembers(200));
    const large = rejectionCost(documentWithUnknownMembers(800));

    const shape = (count: number): readonly string[] =>
      Array.from(
        { length: count },
        (_, index) => `$.unknown_${String(index)}:unevaluatedProperties`,
      );
    expect(small.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(200));
    expect(large.diagnostics.map(({ path, keyword }) => `${path}:${keyword}`)).toEqual(shape(800));
    expect(small.visits).toBeGreaterThan(0);
    // Four times the unknown members must stay linear (~4x visits), not quadratic (~16x): the
    // wrappers that named them are indexed once rather than rescanned for every `false` leaf.
    expect(large.visits).toBeLessThanOrEqual(small.visits * 5);
  });
});

describe('propertyNames', () => {
  it('reports a malformed catalogue key once, at the catalogue node', () => {
    const document = {
      ...BASE,
      fields: [VALID_FIELD],
      messages: { m_BAD: { en: 'ok' } },
      rules: [],
    };
    const diagnostics = diagnosticsOf(document);
    const diagnostic = only(diagnostics);
    expect(diagnostic.path).toBe('$.messages');
    expect(diagnostic.keyword).toBe('propertyNames');
    expect(diagnostic.detail).toContain('m_BAD');
    // `instancePath` is a node in the document. The property name is not: the validator
    // reports it as one more instance location, which no editor can resolve.
    expect(diagnostic.instancePath).toEqual(['messages']);
    expect((document as { messages: Record<string, unknown> }).messages['m_BAD']).toBeDefined();
    // The phantom child reason is gone rather than reported beside the container.
    expect(diagnostics.some((entry) => entry.path.includes('m_BAD'))).toBe(false);
  });

  it('reports a malformed locale key once, at the message entry', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_ok: { EN_us: 'ok' } },
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.messages.m_ok');
    expect(diagnostic.keyword).toBe('propertyNames');
    expect(diagnostic.detail).toContain('EN_us');
    expect(diagnostic.instancePath).toEqual(['messages', 'm_ok']);
  });

  it('bounds an over-long illegal locale key and prefers the concrete pattern cause over $ref', () => {
    const prefix = `EN_${'a'.repeat(61)}`;
    const longLocale = `${prefix}${'x'.repeat(20)}`;
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_ok: { [longLocale]: 'ok' } },
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.messages.m_ok');
    expect(diagnostic.keyword).toBe('propertyNames');
    expect(diagnostic.detail).toContain(`Property name "${prefix}..." does not match schema.`);
    expect(diagnostic.detail).toContain('String does not match pattern.');
    expect(diagnostic.detail).not.toContain('A subschema had errors.');
    expect(diagnostic.detail).not.toContain('x'.repeat(20));
  });

  it('names the member name as the subject for an identifier-keyed propertyNames refusal', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_ok: { en: 'ok' } },
        rules: [
          {
            ruleId: 'r_ok',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_ok',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm_ok',
            expr: 'present(f_ok)',
            testCases: [
              { caseId: 'c_bad', values: { BadField: 'x' }, expected: 'PASS' },
              { caseId: 'c_ok', values: {}, expected: 'UNKNOWN' },
            ],
          },
        ],
      }),
    );
    expect(diagnostic.path).toBe('$.rules[0].testCases[0].values');
    expect(diagnostic.keyword).toBe('propertyNames');
    expect(diagnostic.detail).toContain('Property name "BadField" does not match schema.');
    expect(diagnostic.detail).toContain('the member name must match');
    expect(diagnostic.detail).not.toContain('the value must match');
    expect(diagnostic.detail).not.toContain('A subschema had errors.');
  });

  it('folds many propertyNames failures in linear work', () => {
    const documentWithIllegalKeys = (count: number): string => {
      const messages: Record<string, { readonly en: string }> = {};
      for (let index = 0; index < count; index += 1) {
        messages[`M_${String(index).padStart(4, '0')}`] = { en: 'ok' };
      }
      return JSON.stringify({
        ...BASE,
        fields: [VALID_FIELD],
        messages,
        rules: [],
      });
    };

    const smallBefore = propertyNameFoldVisits();
    const smallResult = checkSchemaFromSource(documentWithIllegalKeys(100));
    const smallVisits = propertyNameFoldVisits() - smallBefore;

    const largeBefore = propertyNameFoldVisits();
    const largeResult = checkSchemaFromSource(documentWithIllegalKeys(400));
    const largeVisits = propertyNameFoldVisits() - largeBefore;

    expect(smallResult.ok).toBe(false);
    expect(largeResult.ok).toBe(false);
    if (smallResult.ok || largeResult.ok) return;
    expect(smallResult.diagnostics).toHaveLength(100);
    expect(largeResult.diagnostics).toHaveLength(400);
    expect(smallVisits).toBeGreaterThan(0);
    // Four times the illegal keys must stay linear (~4x visits), not quadratic (~16x).
    expect(largeVisits).toBeLessThanOrEqual(smallVisits * 5);
  });

  it('bounds an over-long undeclared root member name in unevaluatedProperties detail', () => {
    const prefix = `${'u'.repeat(63)}\u{1F600}`;
    const longMember = `${prefix}${'z'.repeat(120)}`;
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        rules: [],
        [longMember]: true,
      }),
    );
    expect(diagnostic.keyword).toBe('unevaluatedProperties');
    expect(diagnostic.detail).toContain(`\`${prefix}...\``);
    expect(diagnostic.detail).not.toContain('z'.repeat(20));
  });
});

describe('per-variant node closure', () => {
  it('refuses a content message node that also carries an argument name', () => {
    const result = checkSchema(
      JSON.stringify({
        ...BASE,
        fields: [VALID_FIELD],
        messages: {
          m_ok: {
            en: { source: 'x', nodes: [{ kind: 'content', value: 'a', name: 'zzz' }] },
          },
        },
        rules: [],
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses a content message node that declares no value', () => {
    const result = checkSchema(
      JSON.stringify({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_ok: { en: { source: 'x', nodes: [{ kind: 'content' }] } } },
        rules: [],
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses a path expression node that also carries arguments', () => {
    const result = checkSchema(
      JSON.stringify({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_ok: { en: 'ok' } },
        rules: [
          {
            ruleId: 'r_ok',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_ok',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm_ok',
            expr: { kind: 'path', path: 'f_ok', args: [{ kind: 'path', path: 'f_ok' }] },
            testCases: [
              { caseId: 'c_one', values: {}, expected: 'PASS' },
              { caseId: 'c_two', values: {}, expected: 'PASS' },
            ],
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
  });
});

describe('union diagnostics', () => {
  it('reports one option-source refusal instead of both exclusive branches', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [{ ...VALID_FIELD, optionSource: { kind: 'zzz', sourceId: 's_x' } }],
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.fields[0].optionSource');
    expect(diagnostic.keyword).toBe('oneOf');
    expect(diagnostic.detail).toContain('it must match exactly one');
  });

  it('reports one option-code refusal instead of each alternative type', () => {
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [
          {
            ...VALID_FIELD,
            control: 'select',
            options: [{ code: true, labelKey: 'field.title' }],
          },
        ],
        rules: [],
      }),
    );
    expect(diagnostic.path).toBe('$.fields[0].options[0].code');
    expect(diagnostic.keyword).toBe('anyOf');
    expect(diagnostic.detail).toContain('none of the admitted forms');
  });

  it('reports the branch reason for a compiled expression object', () => {
    // The slot is a union of authored text and a compiled node. The instance is an object, so
    // only the node branch is plausible: its `required` is the fault, and the union message
    // would only say the instance is not a string.
    const diagnostic = only(
      diagnosticsOf({
        ...BASE,
        fields: [VALID_FIELD],
        messages: { m_ok: { en: 'ok' } },
        rules: [
          {
            ruleId: 'r_ok',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_ok',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm_ok',
            expr: { kind: 'path' },
            testCases: [
              { caseId: 'c_one', values: {}, expected: 'PASS' },
              { caseId: 'c_two', values: {}, expected: 'PASS' },
            ],
          },
        ],
      }),
    );
    expect(diagnostic.path).toBe('$.rules[0].expr');
    expect(diagnostic.keyword).toBe('required');
    expect(diagnostic.detail).toContain('path');
  });

  it('keeps branch decisions local to each instance of a shared union', () => {
    const diagnostics = diagnosticsOf({
      ...BASE,
      fields: [
        { ...VALID_FIELD, fieldId: 'f_node', visibleWhen: { kind: 'path' } },
        { ...VALID_FIELD, fieldId: 'f_ambiguous', visibleWhen: 42 },
      ],
      rules: [],
    });

    expect(diagnostics.map(({ path, keyword }) => ({ path, keyword }))).toEqual([
      { path: '$.fields[0].visibleWhen', keyword: 'required' },
      { path: '$.fields[1].visibleWhen', keyword: 'oneOf' },
    ]);
    expect(diagnostics[0]?.detail).toContain('path');
  });
});

describe('a message compile refusal names the catalogue member', () => {
  /**
   * A document whose only defect is one catalogue entry's ICU source, so the diagnostic under
   * test is the message compiler's own and no earlier stage stops the compile.
   */
  function messageDocument(
    messages: Readonly<Record<string, Readonly<Record<string, string>>>>,
    locale = 'en',
  ): unknown {
    return {
      schemaId: 'messages',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [VALID_FIELD],
      messages,
      locales: [locale],
      defaultLocale: locale,
    };
  }

  /** The catalogue value a parsed path names, or `undefined` where no member is there. */
  function memberAt(root: unknown, segments: readonly (string | number)[]): unknown {
    let current = root;
    for (const segment of segments) {
      if (typeof current !== 'object' || current === null) return undefined;
      current = Reflect.get(current, segment);
    }
    return current;
  }

  it.each([
    ['a simple key', 'title', 'en', '$.messages.title.en'],
    ['a dotted key', 'a.b', 'en', '$.messages["a.b"].en'],
    ['a dotted key and a regional locale', 'a.b', 'pt-BR', '$.messages["a.b"]["pt-BR"]'],
  ])(
    'renders %s the way every other member is rendered, and reads back',
    (_label, key, locale, path) => {
      const document = messageDocument({ [key]: { [locale]: '{oops' } }, locale);
      const diagnostic = only(
        diagnosticsOf(document).filter((entry) => entry.code === 'MESSAGE_COMPILE_ERROR'),
      );

      expect(diagnostic.path).toBe(path);
      // The producer is the renderer every other diagnostic uses: this is its answer for the pair.
      expect(documentPath(`#/messages/${key}/${locale}`, document)).toBe(path);
      expect(diagnostic.messageKey).toBe(key);
      expect(diagnostic.locale).toBe(locale);

      const parsed = parseDocumentPath(diagnostic.path);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.segments).toEqual(['messages', key, locale]);
      // The member a card or an editor resolves the path to is the malformed text itself.
      expect(memberAt(document, parsed.segments)).toBe('{oops');
    },
  );

  it('keeps the message-internal location after the quoted entry path', () => {
    // A `plural` in a locale with no CLDR rules is refused at the node inside the message. The
    // entry is quoted; the token path follows as the relative steps it is, so the whole path
    // still parses and a caller can find the catalogue member.
    const source = '{n, plural, one {# one} other {# many}}';
    const document = messageDocument({ 'msg.plural': { tlh: source } }, 'tlh');
    const diagnostic = only(
      diagnosticsOf(document).filter((entry) => entry.code === 'MESSAGE_COMPILE_ERROR'),
    );

    expect(diagnostic.path).toBe('$.messages["msg.plural"].tlh.nodes[0]');
    expect(diagnostic.messageKey).toBe('msg.plural');
    const parsed = parseDocumentPath(diagnostic.path);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.segments).toEqual(['messages', 'msg.plural', 'tlh', 'nodes', 0]);
    expect(memberAt(document, ['messages', 'msg.plural', 'tlh'])).toBe(source);
  });
});
