import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  diagnosticCardField,
  fieldCards,
  messageCardFieldIds,
  serializeDocument,
  unattachedDiagnostics,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringField, AuthoringStore } from '@azx-pbc/axiom-builder';
import { cleanMeasureStore, commitTranslations, emptyFourLocale } from './fixtures.js';

/**
 * The card projection.
 *
 * An authoring UI lists declarations as cards and needs the diagnostics that belong to each. This
 * is the pure half of that: the document, the baseline and a diagnostic list go in; cards with
 * their own diagnostics, published flag and translation gaps come out. A diagnostic is placed by
 * its location — `instancePath` where the compiler states one, the rendered `path` for the walkers
 * that do not — so a rule's error lands on the card of the field the rule targets and a message's
 * locale gap lands on the card of the field whose label it is.
 */

function twoFieldStore(): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  return store;
}

/**
 * A field under a wizard's step group, nested deeply enough that the compiler renders
 * `$.layout[0].children[0].children[0].children[0]` for the field's leaf.
 */
function nestedLayoutDocument(): AuthoringDocument {
  return {
    schemaId: 'nested_layout',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_inner', primitive: 'string', control: 'text', labelKey: 'field.f_inner' },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 's_one',
            titleKey: 'step.s_one',
            children: [
              {
                kind: 'group',
                columns: 1,
                children: [{ kind: 'field', fieldId: 'f_inner', colSpan: 4 }],
              },
            ],
          },
        ],
      },
    ],
    messages: { 'field.f_inner': { en: 'Inner' }, 'step.s_one': { en: 'One' } },
  };
}

/** A document whose `fields` member counts how often a projection walks the declaration tree. */
function countedDocument(fieldCount: number): {
  readonly document: AuthoringDocument;
  readonly reads: () => number;
} {
  const fields = Array.from({ length: fieldCount }, (_unused, index) => ({
    fieldId: `f_${String(index)}`,
    primitive: 'string' as const,
    control: 'text' as const,
    labelKey: `field.f_${String(index)}`,
  }));
  const document: AuthoringDocument = {
    schemaId: 'counted_form',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'es'],
    defaultLocale: 'en',
    fields,
    layout: fields.map((field) => ({ kind: 'field', fieldId: field.fieldId })),
    messages: Object.fromEntries(fields.map((field) => [field.labelKey, { en: field.labelKey }])),
  };
  let reads = 0;
  Object.defineProperty(document, 'fields', {
    get() {
      reads += 1;
      return fields;
    },
    enumerable: true,
  });
  return { document, reads: () => reads };
}

/** One locale gap per declared field, as the compiler reports it. */
function gapDiagnostics(count: number): readonly SchemaDiagnostic[] {
  return Array.from({ length: count }, (_unused, index) => ({
    code: 'MESSAGE_LOCALE',
    path: `$.messages["field.f_${String(index)}"]`,
    detail: 'the entry has no `es` text',
    locale: 'es',
  }));
}

function metaschemaDiagnostic(instancePath: readonly (string | number)[]): SchemaDiagnostic {
  return {
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].labelKey',
    detail: 'type: Instance is not of type string',
    keyword: 'type',
    instancePath,
  };
}

describe('the field cards', () => {
  it('projects one card per top-level declaration with its label key and control', () => {
    const store = twoFieldStore();

    expect(fieldCards(store.getState().document)).toEqual([
      {
        fieldId: 'f_measure',
        labelKey: 'field.f_measure',
        primitive: 'decimal',
        control: 'decimal',
        published: false,
        deprecated: false,
        diagnostics: [],
        translationGaps: [
          { messageKey: 'field.f_measure', locale: 'es', path: '$.messages["field.f_measure"]' },
          { messageKey: 'field.f_measure', locale: 'pt', path: '$.messages["field.f_measure"]' },
          { messageKey: 'field.f_measure', locale: 'fr', path: '$.messages["field.f_measure"]' },
        ],
      },
      {
        fieldId: 'f_note',
        labelKey: 'field.f_note',
        primitive: 'string',
        control: 'text',
        published: false,
        deprecated: false,
        diagnostics: [],
        translationGaps: [
          { messageKey: 'field.f_note', locale: 'es', path: '$.messages["field.f_note"]' },
          { messageKey: 'field.f_note', locale: 'pt', path: '$.messages["field.f_note"]' },
          { messageKey: 'field.f_note', locale: 'fr', path: '$.messages["field.f_note"]' },
        ],
      },
    ]);
  });

  it('states published-ness from the baseline and deprecation from the document', () => {
    const store = twoFieldStore();
    store.dispatch({ kind: 'deprecateField', fieldId: 'f_note' });

    expect(
      fieldCards(store.getState().document, {
        published: { schemaVersion: 1, fields: ['f_measure'] },
      }).map((card) => [card.fieldId, card.published, card.deprecated]),
    ).toEqual([
      ['f_measure', true, false],
      ['f_note', false, true],
    ]);
  });

  it('places a structured diagnostic by instancePath', () => {
    const store = twoFieldStore();

    const cards = fieldCards(store.getState().document, {
      diagnostics: [metaschemaDiagnostic(['fields', 1, 'labelKey'])],
    });

    expect(cards.map((card) => card.diagnostics.length)).toEqual([0, 1]);
    expect(cards[1]?.diagnostics[0]?.detail).toContain('not of type string');
  });

  it('places a rendered diagnostic path on the card it belongs to', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure >' },
        severity: 'block',
        message: 'Must be positive',
      },
    });
    commitTranslations(store);

    const state = store.getState();
    const cards = fieldCards(state.document, { diagnostics: state.diagnostics });

    expect(state.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)).toEqual([
      'EXPR_PARSE_ERROR $.rules[0].expr',
    ]);
    expect(cards[0]?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'EXPR_PARSE_ERROR',
    ]);
  });

  it('indexes declaration and rule message owners for copied-text projections', () => {
    const store = twoFieldStore();
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        severity: 'block',
        message: 'Must be positive',
        params: { limit: 'f_measure' },
        withheldMessageKey: 'rule.r_positive.withheld',
      },
    });

    const owners = messageCardFieldIds(store.getState().document);

    expect(owners.get('field.f_measure')).toBe('f_measure');
    expect(owners.get('field.f_note')).toBe('f_note');
    expect(owners.get('rule.r_positive')).toBe('f_measure');
    expect(owners.get('rule.r_positive.withheld')).toBe('f_measure');
    expect(owners.get('form.title')).toBeUndefined();
  });

  it('places an option’s withheld alternate on the card that declares the option', () => {
    const document: AuthoringDocument = {
      schemaId: 'option_withheld_card',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      layout: [],
      fields: [
        {
          fieldId: 'f_plan',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.f_plan',
          options: [
            {
              code: 'vip',
              labelKey: 'option.f_plan.vip',
              availableWhen: 'true',
              unavailableMessageKey: 'option.f_plan.vip.unavailable',
              unavailableParams: { limit: 'f_plan' },
              unavailableWithheldMessageKey: 'option.f_plan.vip.withheld',
            },
          ],
        },
      ],
      messages: {
        'field.f_plan': { en: 'Plan' },
        'option.f_plan.vip': { en: 'VIP' },
        'option.f_plan.vip.unavailable': { en: 'Not available' },
        'option.f_plan.vip.withheld': { en: 'Not available' },
      },
    };

    expect(messageCardFieldIds(document).get('option.f_plan.vip.withheld')).toBe('f_plan');
  });

  it('places a locale gap on the card whose label is missing it', () => {
    const store = twoFieldStore();
    const state = store.getState();

    const cards = fieldCards(state.document, { diagnostics: state.diagnostics });

    expect(
      cards[0]?.diagnostics.every((diagnostic) => diagnostic.messageKey === 'field.f_measure'),
    ).toBe(true);
    expect(cards[0]?.diagnostics.length).toBe(1);
    expect(cards[1]?.diagnostics.length).toBe(1);
  });

  it('states a placeholder gap on the same card the diagnostic maps to', () => {
    const store = twoFieldStore();
    store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_note',
      locale: 'en',
      text: 'Note',
    });
    const document = {
      ...store.getState().document,
      fields: store
        .getState()
        .document.fields.map((field) =>
          field.fieldId === 'f_note' ? { ...field, placeholderKey: 'field.f_note.hint' } : field,
        ),
      messages: {
        ...store.getState().document.messages,
        'field.f_note.hint': { en: 'Type a note' },
      },
    };

    const cards = fieldCards(document);

    expect(cards[1]?.translationGaps.map((gap) => gap.messageKey)).toContain('field.f_note.hint');
    expect(
      diagnosticCardField(document, {
        code: 'MESSAGE_LOCALE',
        path: '$.messages["field.f_note.hint"]',
        detail: 'the message has no `es` entry',
        messageKey: 'field.f_note.hint',
      }),
    ).toBe('f_note');
  });

  it('places a message compile refusal through the quoted path a dotted key renders', () => {
    // The compiler reports a bad entry at its own member, quoted (`$.messages["rule.r_measure"].en`),
    // so the key one segment and the card projection resolves it to the rule's field. The dotted
    // spelling used to split the key into `rule` and `r_measure`, which attached to no card.
    const store = cleanMeasureStore();
    const document: AuthoringDocument = {
      ...store.getState().document,
      rules: [
        {
          ruleId: 'r_measure',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_measure',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'rule.r_measure',
          expr: 'f_measure > decimal "0"',
        },
      ],
      messages: {
        ...store.getState().document.messages,
        'rule.r_measure': { en: '{oops', es: 'bien', pt: 'bem', fr: 'bien' },
      },
    };
    const compiled = compile(serializeDocument(document));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    const diagnostic = compiled.diagnostics.find((entry) => entry.code === 'MESSAGE_COMPILE_ERROR');
    if (diagnostic === undefined) throw new Error('the malformed message did not refuse');

    expect(diagnostic.path).toBe('$.messages["rule.r_measure"].en');
    expect(diagnosticCardField(document, diagnostic)).toBe('f_measure');
  });

  it("places a rule on a nested member on its container card, with that rule's gaps", () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_code',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_code',
        expression: { mode: 'advanced', source: 'f_code > 0' },
        severity: 'block',
        message: 'The code must be positive',
      },
    });

    const state = store.getState();
    const cards = fieldCards(state.document, { diagnostics: state.diagnostics });
    const container = cards[0];

    // A member lives inside its container's card, so a rule that targets the member is the
    // container's to report — its message gap included, exactly as a member's own label gap is.
    expect(cards).toHaveLength(1);
    expect(container?.translationGaps.map((gap) => gap.messageKey)).toContain('rule.r_code');
    expect(container?.diagnostics.map((diagnostic) => diagnostic.messageKey)).toContain(
      'rule.r_code',
    );
    // A diagnostic the card list did not place is not silently dropped from the unattached list
    // either: the two projections have to account for every diagnostic between them.
    expect(
      diagnosticCardField(state.document, {
        code: 'MESSAGE_LOCALE',
        path: '$.messages["rule.r_code"]',
        detail: 'missing message',
        messageKey: 'rule.r_code',
      }),
    ).toBe('f_rows');
    expect(unattachedDiagnostics(state.document, state.diagnostics)).toEqual([]);
  });

  it('places a layout diagnostic on the card of the field the node places', () => {
    const store = twoFieldStore();
    const document = store.getState().document;

    expect(
      diagnosticCardField(document, {
        code: 'LAYOUT_STRUCTURE',
        path: '$.layout[1].colSpan',
        detail: 'colSpan 3 exceeds the 1 column its parent lays out',
        layoutReason: 'columns',
      }),
    ).toBe('f_note');
  });

  it('places a layout diagnostic on a field nested inside a step group', () => {
    const document = nestedLayoutDocument();
    const diagnostic: SchemaDiagnostic = {
      code: 'LAYOUT_STRUCTURE',
      path: '$.layout[0].children[0].children[0].children[0]',
      detail: 'colSpan 4 exceeds the 1 column its parent lays out',
      layoutReason: 'columns',
    };

    expect(diagnosticCardField(document, diagnostic)).toBe('f_inner');
    // A diagnostic about the node's own member names the node first and the member after it.
    expect(
      diagnosticCardField(document, { ...diagnostic, path: `${diagnostic.path}.colSpan` }),
    ).toBe('f_inner');
    expect(unattachedDiagnostics(document, [diagnostic])).toEqual([]);
    expect(fieldCards(document, { diagnostics: [diagnostic] })[0]?.diagnostics).toEqual([
      diagnostic,
    ]);
  });

  it('reads the declaration tree a constant number of times for any card or diagnostic count', () => {
    const small = countedDocument(10);
    const large = countedDocument(40);

    fieldCards(small.document, { diagnostics: gapDiagnostics(10) });
    fieldCards(large.document, { diagnostics: gapDiagnostics(40) });

    // The number of walks is a constant, not a function of the field or diagnostic count. The
    // exact constant is an implementation choice; the contract is that 40 fields and 40
    // diagnostics cost the same as 10.
    expect(large.reads()).toBe(small.reads());
    expect(large.reads()).toBeGreaterThan(0);
  });

  it('places the 500th field’s own diagnostic on its card, reading the whole path', () => {
    const fields: readonly AuthoringField[] = Array.from({ length: 500 }, (_unused, index) => ({
      fieldId: `f_${String(index)}`,
      primitive: 'string',
      control: 'text',
      labelKey: `field.f_${String(index)}`,
    }));
    const document: AuthoringDocument = {
      schemaId: 'large_form',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'es'],
      defaultLocale: 'en',
      fields,
      layout: fields.map((field) => ({ kind: 'field', fieldId: field.fieldId })),
      // One entry in 500 leaves the Spanish text out, so the compile's own renderer states the
      // location the card projection has to read back.
      messages: Object.fromEntries(
        fields.map((field, index) => [
          field.labelKey,
          index === 499 ? { en: field.labelKey } : { en: field.labelKey, es: field.labelKey },
        ]),
      ),
    };
    const compiled = compile(serializeDocument(document));
    if (compiled.ok) throw new Error('the fixture leaves one gap, so the compile reports it');

    const cards = fieldCards(document, { diagnostics: compiled.diagnostics });
    const last = cards.find((card) => card.fieldId === 'f_499');
    expect(compiled.diagnostics).toHaveLength(1);
    expect(last?.diagnostics).toEqual(compiled.diagnostics);
    expect(unattachedDiagnostics(document, compiled.diagnostics)).toEqual([]);
  });

  it('attaches nothing to a path the notation did not produce, rather than a prefix of it', () => {
    const store = twoFieldStore();
    const document = store.getState().document;
    const malformed: SchemaDiagnostic = {
      code: 'MESSAGE_LOCALE',
      path: '$.fields[0].labelKey]',
      detail: 'a diagnostic a host built rather than the compiler rendering one',
    };

    // The trailing `]` names no step, so the path names no location: reading the prefix would
    // attach the reason to a declaration the diagnostic never named.
    expect(diagnosticCardField(document, malformed)).toBeUndefined();
    expect(unattachedDiagnostics(document, [malformed])).toEqual([malformed]);
  });

  it('leaves a document-level diagnostic unattached rather than on a field', () => {
    const store = twoFieldStore();
    const document = store.getState().document;
    const documentLevel: SchemaDiagnostic = {
      code: 'MESSAGE_LOCALE',
      path: '$.locales',
      detail: 'the catalogue states several locales and the document declares none',
    };

    expect(diagnosticCardField(document, documentLevel)).toBeUndefined();
    expect(unattachedDiagnostics(document, [documentLevel])).toEqual([documentLevel]);
  });

  it('maps a message key a rule raises onto the card of the field it targets', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_measure',
        expression: { mode: 'advanced', source: 'f_measure > 0' },
        severity: 'block',
        message: 'Must be positive',
      },
    });
    const document = store.getState().document;

    expect(
      diagnosticCardField(document, {
        code: 'MESSAGE_LOCALE',
        path: '$.messages["rule.r_positive"]',
        detail: 'the message has no `es` entry',
        messageKey: 'rule.r_positive',
      }),
    ).toBe('f_measure');
  });

  it('places configurator message gaps on the card that owns them', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_ram',
        label: 'Memory',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'r128', label: '128 GB' }],
      },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_ram',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ram',
        expression: { mode: 'advanced', source: 'f_ram != "r128"' },
        message: 'This memory is unavailable',
      },
    });
    store.dispatch({
      kind: 'setOptionAvailability',
      fieldId: 'f_ram',
      code: 'r128',
      availability: {
        availableWhen: 'false',
        reason: { text: 'This memory is unavailable' },
        suggests: [
          {
            label: { text: 'Use 64 GB' },
            operations: [{ kind: 'value', ref: { fieldId: 'f_ram' }, value: '"r64"' }],
          },
        ],
      },
    });
    store.dispatch({
      kind: 'setRuleSuggests',
      ruleId: 'r_ram',
      suggests: [
        {
          label: { text: 'Use 64 GB' },
          operations: [{ kind: 'value', ref: { fieldId: 'f_ram' }, value: '"r64"' }],
        },
      ],
    });

    const document = store.getState().document;
    const keys = fieldCards(document)[0]?.translationGaps.map((gap) => gap.messageKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        'option.f_ram.r128.unavailable',
        'option.f_ram.r128.suggestion.use_64_gb',
        'rule.r_ram.suggestion.use_64_gb',
      ]),
    );
  });

  it('reads a quoted member name in a rendered path', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_grade',
        label: 'Grade',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'a', label: 'Pass' }],
      },
    });
    const document = store.getState().document;

    // `$.messages["option.f_grade.a"]` is how the compiler renders a message key with dots; the
    // reader must keep those dots inside one step rather than split them into three. A reader that
    // split on the dots would look up the member `option`, which names no declaration, so the
    // card would be lost — the assertion has to name the card the key really belongs to.
    expect(document.messages['option.f_grade.a']).toEqual({ en: 'Pass' });
    expect(
      diagnosticCardField(document, {
        code: 'MESSAGE_LOCALE',
        path: '$.messages["option.f_grade.a"]',
        detail: 'no entry',
      }),
    ).toBe('f_grade');
  });
});

/**
 * A declaration visit is a read of one declaration's own members, counted at the member the card
 * projection reads for a declaration's message keys. `descriptionKey` is read by no other part of
 * `fieldCards`, so the count is exactly the number of declarations the key index walks.
 */
function countedDocumentOf(fields: readonly AuthoringField[]): {
  readonly document: AuthoringDocument;
  readonly paths: readonly string[];
  readonly visits: () => number;
} {
  const document: AuthoringDocument = {
    schemaId: 'counted_declarations',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields,
    layout: [],
    messages: {},
  };
  let visits = 0;
  const paths: string[] = [];
  const count = (members: readonly AuthoringField[], path: string): void => {
    for (const [index, member] of members.entries()) {
      const here = `${path}[${String(index)}]`;
      paths.push(here);
      Object.defineProperty(member, 'descriptionKey', {
        enumerable: true,
        configurable: true,
        get() {
          visits += 1;
          return `description.${member.fieldId}`;
        },
      });
      if (member.fields !== undefined) count(member.fields, `${here}.fields`);
    }
  };
  count(document.fields, '$.fields');
  return { document, paths, visits: () => visits };
}

/** Exactly sixteen declarations: a flat list or one chain, so a chain visit is visible. */
function countedDeclarations(nested: boolean): {
  readonly document: AuthoringDocument;
  readonly visits: () => number;
} {
  const SIZE = 16;
  const leaf = (index: number): AuthoringField => ({
    fieldId: `f_${String(index)}`,
    primitive: 'string',
    control: 'text',
    labelKey: `field.f_${String(index)}`,
  });
  let fields: readonly AuthoringField[];
  if (nested) {
    let chain = leaf(SIZE - 1);
    for (let level = SIZE - 2; level >= 0; level -= 1) {
      chain = { fieldId: `f_${String(level)}`, primitive: 'record', fields: [chain] };
    }
    fields = [chain];
  } else {
    fields = Array.from({ length: SIZE }, (_unused, index) => leaf(index));
  }
  return countedDocumentOf(fields);
}

/** Five hundred declarations, either flat or with one chain at the sixteen-level bound. */
function countedFiveHundred(nested: boolean): {
  readonly document: AuthoringDocument;
  readonly paths: readonly string[];
  readonly visits: () => number;
} {
  const FIELDS = 500;
  const leaf = (index: number): AuthoringField => ({
    fieldId: `f_${String(index)}`,
    primitive: 'string',
    control: 'text',
    labelKey: `field.f_${String(index)}`,
  });
  if (!nested) {
    return countedDocumentOf(Array.from({ length: FIELDS }, (_unused, index) => leaf(index)));
  }
  let chain = leaf(15);
  for (let index = 14; index >= 0; index -= 1) {
    chain = { fieldId: `f_${String(index)}`, primitive: 'record', fields: [chain] };
  }
  return countedDocumentOf([
    chain,
    ...Array.from({ length: FIELDS - 16 }, (_unused, index) => leaf(index + 16)),
  ]);
}

describe('a card reads each declaration once', () => {
  it.each([
    ['flat', false],
    ['16-deep', true],
  ])('visits one declaration per declaration on a %s document', (_label, nested) => {
    const fixture = countedDeclarations(nested);

    fieldCards(fixture.document);

    expect(fixture.visits()).toBe(16);
  });

  it.each([
    ['flat', false],
    ['16-deep', true],
  ])(
    'visits one declaration per declaration at five hundred fields and twelve hundred reasons on a %s draft',
    (_label, nested) => {
      const FIELDS = 500;
      const DIAGNOSTICS = 1200;
      const fixture = countedFiveHundred(nested);
      // A reason per declaration, then a second and a third: the distribution the pre-fix HEAD
      // paid 40 s for, resolved per (card, diagnostic) pair instead of through the index.
      const diagnostics: SchemaDiagnostic[] = Array.from(
        { length: DIAGNOSTICS },
        (_unused, index) => ({
          code: 'MESSAGE_LOCALE',
          path: `${fixture.paths[index % FIELDS] ?? ''}.labelKey`,
          detail: `reason ${String(index)}`,
        }),
      );

      const cards = fieldCards(fixture.document, { diagnostics });

      expect(fixture.paths).toHaveLength(FIELDS);
      expect(fixture.visits()).toBe(FIELDS);
      expect(cards).toHaveLength(fixture.document.fields.length);
      const attached = cards.reduce((total, card) => total + card.diagnostics.length, 0);
      // Every reason reached a card: the bound is a count of the declarations walked, not of the
      // reasons the projection dropped.
      expect(attached).toBe(DIAGNOSTICS);
      expect(unattachedDiagnostics(fixture.document, diagnostics)).toEqual([]);
    },
  );

  it('fails the budget once a subtree walk is planted', () => {
    // The visit the index used to take: a declaration's keys followed by every descendant's,
    // for every declaration. On a 16-deep chain that is 136 reads instead of 16, so the count
    // above is a real guard and not a number that trivially matches.
    const fixture = countedDeclarations(true);
    fieldCards(fixture.document);
    const afterProjection = fixture.visits();
    const planted: (string | undefined)[] = [];
    const walkSubtree = (member: AuthoringField): void => {
      planted.push(member.descriptionKey);
      for (const child of member.fields ?? []) walkSubtree(child);
    };
    const walkEveryDeclaration = (members: readonly AuthoringField[]): void => {
      for (const member of members) {
        walkSubtree(member);
        if (member.fields !== undefined) walkEveryDeclaration(member.fields);
      }
    };
    walkEveryDeclaration(fixture.document.fields);

    expect(planted).toHaveLength(136);
    expect(fixture.visits()).toBeGreaterThan(16);
    expect(fixture.visits() - afterProjection).toBe(136);
  });
});
