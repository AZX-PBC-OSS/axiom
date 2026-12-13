import { compile } from '@azx-pbc/axiom-compiler';
import {
  AuthoringError,
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { isRecord } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { cleanMeasureStore } from './fixtures.js';

/**
 * The one door a host-loaded draft comes through.
 *
 * A stored draft arrives as `unknown`, so the reader either produces the document the rest of the
 * package is typed against or states the first reason it is not one. Every case below starts from
 * `unknown` — a value that crossed a JSON boundary — because a value the test typed would already
 * have proved the thing the reader exists to prove.
 */

/** A JSON round trip: the shape a stored draft or a fixture reaches a host as. */
function stored(document: AuthoringDocument): unknown {
  const parsed: unknown = JSON.parse(serializeDocument(document));
  return parsed;
}

/**
 * A stored draft as the JSON object it crossed the boundary as, so a case can replace one member
 * while every other one stays the value a file held.
 */
function storedDraft(document: AuthoringDocument): Record<string, unknown> {
  const parsed = stored(document);
  if (!isRecord(parsed)) throw new Error('a serialized document is a JSON object');
  return parsed;
}

/**
 * One document carrying every authoring slot the closed metaschema admits: a record with members, a
 * scalar array with an option domain, an attachment array with a row key, a money field, a
 * signature with its bound targets, an option source, context roots, a dataset reference, a rule of
 * every payload shape (params, field ids, override, gate, reasons, test cases and their access
 * overlays), declared locales and a hiding policy.
 */
const EVERY_SLOT: AuthoringDocument = {
  schemaId: 'every_slot',
  schemaVersion: 3,
  exprVersion: 1,
  titleKey: 'form.title',
  context: {
    roots: [
      { path: 'site', primitive: 'string', nullability: 'required' },
      { path: 'window', primitive: 'array', items: { primitive: 'date' } },
    ],
  },
  fields: [
    {
      fieldId: 'f_panel',
      primitive: 'record',
      labelKey: 'field.f_panel',
      fields: [
        {
          fieldId: 'f_score',
          primitive: 'integer',
          control: 'rating',
          labelKey: 'field.f_panel.f_score',
          descriptionKey: 'field.f_score.help',
          placeholderKey: 'field.f_score.hint',
          options: [
            { code: 1, labelKey: 'option.f_panel.f_score.code_1' },
            {
              code: 2,
              labelKey: 'option.f_panel.f_score.code_2',
              deprecated: true,
              availableWhen: 'f_score > 0',
              unavailableMessageKey: 'option.f_panel.f_score.code_2.unavailable',
              unavailableParams: { limit: 'f_score' },
              unavailableWithheldMessageKey: 'option.f_panel.f_score.code_2.withheld',
            },
          ],
          annotations: { pii: false, sectionId: 'identity', mergeClass: 'LATEST' },
          onHide: 'exclude',
        },
        {
          fieldId: 'f_price',
          primitive: 'money',
          control: 'money',
          labelKey: 'field.f_panel.f_price',
          currency: 'USD',
          scale: 2,
        },
        {
          fieldId: 'f_price_override',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.f_panel.f_price_override',
        },
      ],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      labelKey: 'field.f_rows',
      rowKey: { mode: 'natural', fieldId: 'f_row_name' },
      fields: [
        {
          fieldId: 'f_row_name',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.f_rows.f_row_name',
        },
        {
          fieldId: 'f_row_value',
          primitive: 'integer',
          control: 'integer',
          labelKey: 'field.f_rows.f_row_value',
        },
      ],
    },
    {
      fieldId: 'f_files',
      primitive: 'array',
      control: 'media_capture',
      labelKey: 'field.f_files',
      items: { primitive: 'media_ref' },
      rowKey: { mode: 'assigned' },
    },
    {
      fieldId: 'f_tags',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.f_tags',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
    },
    {
      fieldId: 'f_site',
      primitive: 'string',
      control: 'combobox',
      labelKey: 'field.f_site',
      optionSource: { kind: 'host', sourceId: 'sites', dependsOn: ['f_site_region'] },
    },
    {
      fieldId: 'f_site_region',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.f_site_region',
    },
    {
      fieldId: 'f_rank',
      primitive: 'array',
      control: 'rank',
      labelKey: 'field.f_rank',
      items: { primitive: 'string' },
      optionSource: { kind: 'field', fieldId: 'f_tags' },
    },
    {
      fieldId: 'f_sign',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'field.f_sign',
      covers: ['f_site', 'f_panel'],
    },
  ],
  layout: [
    {
      kind: 'section',
      sectionId: 'identity',
      titleKey: 'layout.identity',
      children: [
        { kind: 'group', columns: 2, collapsible: true, defaultExpanded: false, children: [] },
        {
          kind: 'summary_card',
          titleKey: 'layout.summary.title',
          fields: ['f_score'],
          readouts: [{ labelKey: 'layout.summary.readout', value: 'f_score * 2' }],
        },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_validate',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_score',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_validate',
      withheldMessageKey: 'rule.r_validate.withheld',
      expr: 'f_score >= 1',
      params: { bound: 'f_score' },
      testCases: [
        {
          caseId: 'c_fires',
          expected: 'FAIL',
          values: { f_panel: { f_score: 0 } },
          context: { site: 'north' },
          redacted: [{ fieldId: 'f_site' }],
          sessionWrites: [{ fieldId: 'f_files', rowKey: 'row_1' }],
          accessOverlay: {
            accessVersion: 4,
            rules: [{ kind: 'exact', match: 'f_site', access: 'masked' }],
          },
          recordDate: '2026-01-31',
          capabilities: ['review'],
          tier: 'server',
        },
        { caseId: 'c_quiet', expected: 'PASS', values: { f_panel: { f_score: 2 } } },
      ],
    },
    {
      ruleId: 'r_visible',
      kind: 'visible',
      scope: 'record',
      evaluateOn: 'client',
      expr: 'present(f_site)',
      fieldIds: ['f_panel', 'f_rank'],
    },
    {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'rule.r_gate',
      expr: 'f_score >= 1',
      gate: {
        hard: false,
        activeWhen: 'f_score > 0',
        onReadOnlyError: 'defer',
        items: [
          {
            itemId: 'i_score',
            expr: 'f_score >= 3',
            messageKey: 'gate.i_score',
            params: { what: 'f_score' },
            withheldMessageKey: 'gate.i_score.withheld',
          },
        ],
      },
    },
    {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'record',
      evaluateOn: 'client',
      expr: 'f_score > 0',
      messageKey: 'rule.r_screen',
      referWhen: 'f_score < 5',
      reasons: [
        {
          code: 'SCORE_LOW',
          messageKey: 'screen.r_screen.low',
          when: 'f_score < 2',
          params: { limit: 'f_score' },
          withheldMessageKey: 'screen.r_screen.low.withheld',
        },
      ],
    },
    {
      ruleId: 'r_override',
      kind: 'defaultCompute',
      scope: 'field',
      fieldId: 'f_price',
      evaluateOn: 'client',
      expr: '3.00',
      overrideFieldId: 'f_price_override',
    },
  ],
  primaryGateId: 'r_gate',
  primaryScreenId: 'r_screen',
  messages: {
    'form.title': { en: 'Inspection', es: 'Inspección' },
    'rule.r_validate': { en: 'At least {bound}.', es: 'Al menos {bound}.' },
  },
  locales: ['en', 'es'],
  defaultLocale: 'en',
  datasets: [{ tableId: 'price_list', tableVersion: 7 }],
  onHide: 'preserve',
};

describe('reading a host-loaded draft', () => {
  it('reads every authoring slot of a stored document as the document it was written from', () => {
    const read = readDocument(stored(EVERY_SLOT));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document).toEqual(EVERY_SLOT);
    // Lossless in the other direction too: reading the bytes the reader wrote produces the same
    // document, so a host that loads and saves changes nothing it did not edit. The bytes
    // themselves are the reader's own member order, which JSON does not make significant.
    const again = readDocument(stored(read.document));
    expect(again.ok ? again.document : undefined).toEqual(EVERY_SLOT);
  });

  it('reads a document that states no layout and no catalogue as the empty ones', () => {
    const read = readDocument({
      schemaId: 'bare_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.layout).toEqual([]);
    expect(read.document.messages).toEqual({});
  });

  it('reads back the empty document createEmptySchema starts, so a draft saved before its first field reopens', () => {
    // A host saves the draft it holds; the starting draft has no declarations at all. The reader
    // admitting it is what makes save-and-reopen one artifact rather than two states.
    const document = createEmptySchema({ schemaId: 'new_form', defaultLocale: 'en' });

    const read = readDocument(stored(document));

    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document).toEqual(document);
    const store = createAuthoringStore(read.document);
    // Not a schema a build admits yet, which is the diagnostic the store already reports for the
    // document `createEmptySchema` returns — the first `addField` is what makes it one.
    expect(store.getState().diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'SCHEMA_INVALID',
    ]);
    expect(
      store.dispatch({
        kind: 'addField',
        field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
      }),
    ).toMatchObject({ ok: true });
  });

  it('keeps the metaschema’s member bound on a record’s own field list', () => {
    // Only the document's top-level list is the starting draft's; a record with no members is a
    // shape no command builds and no reader admits.
    const read = readDocument({
      schemaId: 'empty_record',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_panel', primitive: 'record', fields: [] }],
    });

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$.fields[0].fields');
    // A reader is told what is wrong and what to do, not the metaschema keyword that caught it.
    expect(read.refusal.detail).toContain('the list needs at least 1 entry');
    expect(read.refusal.detail).toContain('it holds 0');
  });

  it.each([
    [
      'a default locale that is not canonical',
      { locales: ['en', 'ES'], defaultLocale: 'ES' },
      '$.defaultLocale',
      'write `es`',
    ],
    [
      'a declared locale that is not canonical',
      { locales: ['en', 'pt-br'], defaultLocale: 'en' },
      '$.locales[1]',
      'write `pt-BR`',
    ],
    [
      'a default locale the set does not hold',
      { locales: ['en', 'es'], defaultLocale: 'fr' },
      '$.defaultLocale',
      'not one of the declared locales',
    ],
  ])('refuses %s, the locale policy createEmptySchema refuses', (_label, policy, path, repair) => {
    // The constructor refuses each of these at its argument; a stored document that states one
    // is refused at the same member, in the same words, so the two doors cannot disagree.
    expect(() => createEmptySchema({ schemaId: 'every_slot', ...policy })).toThrow(AuthoringError);

    const read = readDocument({ ...storedDraft(EVERY_SLOT), ...policy });

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe(path);
    expect(read.refusal.detail).toContain(repair);
  });

  it('reads the canonical locale pair the constructor accepts', () => {
    const read = readDocument({
      ...storedDraft(EVERY_SLOT),
      locales: ['en', 'pt-BR'],
      defaultLocale: 'pt-BR',
    });

    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.locales).toEqual(['en', 'pt-BR']);
    expect(read.document.defaultLocale).toBe('pt-BR');
  });

  it('hands the document it read to the compiler unchanged', () => {
    // A document the store built is one the compiler accepts, so reading it back through the
    // boundary and compiling the result proves the reader preserves what the compile needs.
    const read = readDocument(storedDraft(cleanMeasureStore().getState().document));
    if (!read.ok) throw new Error(read.refusal.detail);
    expect(compile(serializeDocument(read.document)).ok).toBe(true);
  });

  it('refuses a value that is not an object at all', () => {
    const read = readDocument('[1,2,3]');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$');
  });

  it('refuses a member the contract does not declare, naming the member it met', () => {
    const draft = { ...storedDraft(EVERY_SLOT), authorNotes: 'remember the deadline' };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('UNKNOWN_PROPERTY');
    expect(read.refusal.detail).toContain('authorNotes');
  });

  it('refuses a member of the wrong type at its document path, with the repair', () => {
    const read = readDocument({ ...storedDraft(EVERY_SLOT), schemaVersion: 'three' });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$.schemaVersion');
    expect(read.refusal.repair).not.toBe('');
  });

  it('refuses a test case with no value map, because the metaschema requires one', () => {
    const draft = {
      ...storedDraft(EVERY_SLOT),
      rules: [
        {
          ruleId: 'r_validate',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_score',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_validate',
          expr: 'f_score >= 1',
          testCases: [{ caseId: 'c_fires', expected: 'FAIL' }],
        },
      ],
    };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toContain('testCases[0]');
    expect(read.refusal.detail).toContain('values');
  });

  it('refuses a document that holds the parsed expression tree, naming the slot', () => {
    const draft = {
      ...storedDraft(EVERY_SLOT),
      rules: [
        {
          ruleId: 'r_validate',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_score',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_validate',
          // A tree the metaschema admits, so only the reader's own draft rule can refuse it.
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$.rules[0].expr');
    expect(read.refusal.detail).toContain('source');
  });

  it.each([
    [
      'availableWhen',
      {
        availableWhen: { kind: 'literal', domain: 'boolean', value: true },
      },
      '$.fields[0].options[0].availableWhen',
    ],
    [
      'unavailableParams',
      {
        availableWhen: 'true',
        unavailableMessageKey: 'm.unavailable',
        unavailableParams: {
          selected: { kind: 'literal', domain: 'boolean', value: true },
        },
      },
      '$.fields[0].options[0].unavailableParams.selected',
    ],
    [
      'an option append row',
      {
        availableWhen: 'true',
        suggests: [
          {
            labelKey: 'm.suggestion',
            operations: [
              {
                kind: 'append',
                fieldId: 'f_rows',
                row: {
                  f_choice: { kind: 'literal', domain: 'boolean', value: true },
                },
              },
            ],
          },
        ],
      },
      '$.fields[0].options[0].suggests[0].operations[0].row.f_choice',
    ],
  ] as const)('refuses a compiled expression tree in %s', (_slot, optionMembers, path) => {
    const draft = {
      schemaId: 'compiled_option_expression',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          options: [{ code: 'a', labelKey: 'm.a', ...optionMembers }],
        },
      ],
      messages: {},
    };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe(path);
    expect(read.refusal.detail).toContain('source');
  });

  it('refuses a compiled expression tree in a rule suggestion', () => {
    const draft = {
      schemaId: 'compiled_rule_suggestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_choice', primitive: 'string', control: 'text' }],
      messages: {},
      rules: [
        {
          ruleId: 'r_choice',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_choice',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm.rule',
          expr: 'true',
          suggests: [
            {
              labelKey: 'm.suggestion',
              operations: [
                {
                  kind: 'value',
                  ref: { fieldId: 'f_choice' },
                  value: { kind: 'literal', domain: 'boolean', value: true },
                },
              ],
            },
          ],
        },
      ],
    };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$.rules[0].suggests[0].operations[0].value');
    expect(read.refusal.detail).toContain('source');
  });

  it('refuses a message compiled to its AST rather than stored as source', () => {
    const draft = {
      ...storedDraft(EVERY_SLOT),
      messages: {
        'form.title': {
          en: { source: 'Inspection', nodes: [{ kind: 'content', value: 'Inspection' }] },
        },
      },
    };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$.messages["form.title"]["en"]');
    expect(read.refusal.detail).toContain('source');
  });

  it.each([
    [
      'an option code',
      {
        schemaId: 'canonical_form',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_score',
            primitive: 'integer',
            control: 'rating',
            options: [{ code: -0, labelKey: 'option.f_score.code_0' }],
          },
        ],
      },
      '$.fields[0].options[0].code',
    ],
    [
      'a money scale',
      {
        schemaId: 'canonical_form',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_price',
            primitive: 'money',
            control: 'money',
            currency: 'USD',
            scale: -0,
          },
        ],
      },
      '$.fields[0].scale',
    ],
    [
      'a test value',
      {
        schemaId: 'canonical_form',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_score', primitive: 'integer', control: 'integer' }],
        rules: [
          {
            ruleId: 'r_score',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_score',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'rule.r_score',
            expr: 'f_score > 0',
            testCases: [{ caseId: 'c_zero', expected: 'PASS', values: { f_score: -0 } }],
          },
        ],
      },
      '$.rules[0].testCases[0].values.f_score',
    ],
    [
      'a test row key',
      {
        schemaId: 'canonical_form',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_score', primitive: 'integer', control: 'integer' }],
        rules: [
          {
            ruleId: 'r_score',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_score',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'rule.r_score',
            expr: 'f_score > 0',
            testCases: [
              {
                caseId: 'c_zero',
                expected: 'PASS',
                values: { f_score: 0 },
                redacted: [{ fieldId: 'f_score', rowKey: -0 }],
              },
            ],
          },
        ],
      },
      '$.rules[0].testCases[0].redacted[0].rowKey',
    ],
  ])(
    'refuses negative zero in %s rather than throwing or rewriting it as zero',
    (_slot, draft, path) => {
      const read = readDocument(draft);

      expect(read.ok).toBe(false);
      if (read.ok) return;
      expect(read.refusal.code).toBe('INVALID_STRUCTURE');
      expect(read.refusal.path).toBe(path);
    },
  );

  it('refuses an access overlay the runtime will not decide a read from', () => {
    const draft = {
      ...storedDraft(EVERY_SLOT),
      rules: [
        {
          ruleId: 'r_validate',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_score',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_validate',
          expr: 'f_score >= 1',
          testCases: [
            {
              caseId: 'c_fires',
              expected: 'FAIL',
              values: { f_score: 0 },
              accessOverlay: {
                accessVersion: 1,
                rules: [{ kind: 'exact', match: 'f_score', access: 'read_maybe' }],
              },
            },
          ],
        },
      ],
    };
    const read = readDocument(draft);
    expect(read.ok).toBe(false);
    if (read.ok) return;
    // The closed metaschema refuses the access state before the runtime's overlay parser sees it,
    // so the refusal is the contract's own and names the state.
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toContain('access');
  });

  it('refuses a cyclic host value rather than throwing from the metaschema walk', () => {
    const draft = storedDraft(EVERY_SLOT);
    const fields = draft['fields'];
    if (!Array.isArray(fields)) throw new Error('the fixture holds a field list');
    fields.push(fields);

    const read = readDocument(draft);

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.detail).toContain('a cycle');
  });

  it('refuses an accessor without executing host code', () => {
    const draft = storedDraft(EVERY_SLOT);
    Object.defineProperty(draft, 'schemaId', {
      enumerable: true,
      get() {
        throw new Error('host getter ran');
      },
    });

    const read = readDocument(draft);

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.detail).toContain('an accessor property (schemaId)');
  });

  it('refuses a symbol-keyed accessor without executing it', () => {
    const draft = storedDraft(EVERY_SLOT);
    Object.defineProperty(draft, Symbol.toStringTag, {
      enumerable: true,
      get() {
        throw new Error('symbol getter ran');
      },
    });

    const read = readDocument(draft);

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.detail).toContain('a symbol key');
  });

  it.each([
    [
      'visibleWhen',
      {
        kind: 'callout',
        textKey: 'callout.note',
        visibleWhen: { kind: 'literal', domain: 'boolean', value: true },
      },
      '$.layout[0].visibleWhen',
    ],
    [
      'params',
      {
        kind: 'callout',
        textKey: 'callout.note',
        params: { reason: { kind: 'path', path: 'f_note' } },
      },
      '$.layout[0].params.reason',
    ],
    [
      'readouts',
      {
        kind: 'summary_card',
        titleKey: 'summary.note',
        readouts: [
          {
            labelKey: 'summary.note.value',
            value: { kind: 'path', path: 'f_note' },
          },
        ],
      },
      '$.layout[0].readouts[0].value',
    ],
  ])('refuses a compiled expression tree in layout %s', (_slot, node, path) => {
    const read = readDocument({
      schemaId: 'compiled_layout',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      layout: [node],
    });

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.refusal.path).toBe(path);
  });

  it('keeps layout expression source text, including in nested nodes', () => {
    const layout = [
      {
        kind: 'section',
        titleKey: 'section.note',
        children: [
          {
            kind: 'callout',
            textKey: 'callout.note',
            visibleWhen: 'present(f_note)',
            params: { reason: 'f_note' },
          },
          {
            kind: 'summary_card',
            titleKey: 'summary.note',
            readouts: [{ labelKey: 'summary.note.value', value: 'f_note' }],
          },
        ],
      },
    ];
    const read = readDocument({
      schemaId: 'source_layout',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      layout,
    });

    expect(read.ok).toBe(true);
    if (read.ok) expect(read.document.layout).toEqual(layout);
  });
});
