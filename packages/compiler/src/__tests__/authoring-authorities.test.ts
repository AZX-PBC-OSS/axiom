import { describe, expect, it } from 'vitest';
import {
  checkSchema,
  closedShapeErrors,
  layoutShapeContext,
  layoutShapeErrors,
  missingTranslations,
  readLayout,
} from '@azx-pbc/axiom-compiler';
import type { LayoutShapeReason } from '@azx-pbc/axiom-compiler';

/**
 * The three authorities an authoring store reuses instead of restating.
 *
 * `missingTranslations` is the completeness walk the compile's `MESSAGE_LOCALE` is rendered from,
 * `closedShapeErrors` is the standalone form of the metaschema stage the store's inspection
 * carries, and
 * `layoutShapeContext` plus the structured `layoutReason` are what let the layout walk's verdict be
 * branched on rather than parsed. Each is pinned here so the store's use of it is a reuse, not a
 * second implementation.
 */

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'field.a': { en: 'A' },
  'field.b': { en: 'B', es: 'B es' },
  'layout.title': { en: 'Title' },
  'layout.text': { en: 'Text' },
  'gate.g': { en: 'Gate' },
};

function documentOf(extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    schemaId: 'authoring_authorities',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'field.a' },
      {
        fieldId: 'f_group',
        primitive: 'record',
        annotations: { sectionId: 'sec_one' },
        fields: [{ fieldId: 'f_b', primitive: 'string', control: 'text', labelKey: 'field.b' }],
      },
    ],
    messages: MESSAGES,
    ...extra,
  };
}

describe('missingTranslations', () => {
  it('names every declared locale an entry does not state, keyed by entry', () => {
    const document = documentOf({ locales: ['en', 'es', 'pt'], defaultLocale: 'en' });

    expect(missingTranslations(document)).toEqual([
      { messageKey: 'field.a', locale: 'es', path: '$.messages["field.a"]' },
      { messageKey: 'field.a', locale: 'pt', path: '$.messages["field.a"]' },
      { messageKey: 'field.b', locale: 'pt', path: '$.messages["field.b"]' },
      { messageKey: 'layout.title', locale: 'es', path: '$.messages["layout.title"]' },
      { messageKey: 'layout.title', locale: 'pt', path: '$.messages["layout.title"]' },
      { messageKey: 'layout.text', locale: 'es', path: '$.messages["layout.text"]' },
      { messageKey: 'layout.text', locale: 'pt', path: '$.messages["layout.text"]' },
      { messageKey: 'gate.g', locale: 'es', path: '$.messages["gate.g"]' },
      { messageKey: 'gate.g', locale: 'pt', path: '$.messages["gate.g"]' },
    ]);
  });

  it('is the set the compile refusal is rendered from', () => {
    const document = documentOf({ locales: ['en', 'es', 'pt'], defaultLocale: 'en' });

    const gaps = missingTranslations(document);
    const checked = checkSchema(JSON.stringify(document));
    if (checked.ok) throw new Error('the document compiled with gaps');
    const fromGaps = new Map<string, string[]>();
    for (const gap of gaps) {
      const locales = fromGaps.get(gap.messageKey) ?? [];
      locales.push(gap.locale);
      fromGaps.set(gap.messageKey, locales);
    }
    const fromRefusals = new Map<string, string[]>();
    for (const diagnostic of checked.diagnostics) {
      if (diagnostic.code !== 'MESSAGE_LOCALE' || diagnostic.messageKey === undefined) continue;
      const quoted = diagnostic.detail.match(/`(?:es|pt|fr)`/gu) ?? [];
      fromRefusals.set(
        diagnostic.messageKey,
        quoted.map((locale) => locale.replaceAll('`', '')),
      );
    }

    // One walk, two renderings: the compile's refusal per message names exactly the locales the
    // gap list holds for that message, so a store's badge and a build's refusal cannot disagree.
    // Both sides answer the same message keys and the same locales in each, in no stated order.
    const byMessageKey = (
      map: ReadonlyMap<string, readonly string[]>,
    ): ReadonlyMap<string, readonly string[]> =>
      new Map([...map].map(([messageKey, locales]) => [messageKey, [...locales].sort()] as const));
    expect(byMessageKey(fromRefusals)).toEqual(byMessageKey(fromGaps));
  });

  it('answers nothing for a document that declares no locale set', () => {
    expect(missingTranslations(documentOf())).toEqual([]);
  });

  it('answers nothing for a complete catalogue', () => {
    const document = documentOf({
      locales: ['en', 'es'],
      defaultLocale: 'en',
      messages: {
        'field.a': { en: 'A', es: 'A es' },
        'field.b': { en: 'B', es: 'B es' },
        'layout.title': { en: 'Title', es: 'Title es' },
        'layout.text': { en: 'Text', es: 'Text es' },
        'gate.g': { en: 'Gate', es: 'Gate es' },
      },
    });

    expect(missingTranslations(document)).toEqual([]);
  });
});

describe('closedShapeErrors', () => {
  it('accepts the document the metaschema admits', () => {
    expect(closedShapeErrors(documentOf())).toEqual([]);
  });

  it('refuses an unknown member with the keyword a caller branches on', () => {
    const document = documentOf({
      fields: [
        {
          fieldId: 'f_a',
          primitive: 'string',
          control: 'text',
          annotations: { section: 'sec_one' },
        },
      ],
    });

    const errors = closedShapeErrors(document);

    expect(errors.map((error) => [error.code, error.keyword])).toEqual([
      ['SCHEMA_INVALID', 'unevaluatedProperties'],
    ]);
    expect(errors[0]?.instancePath).toEqual(['fields', 0, 'annotations', 'section']);
  });

  it('refuses a missing required member', () => {
    const document = { schemaId: 'authoring_authorities', schemaVersion: 1, exprVersion: 1 };

    expect(closedShapeErrors(document).map((error) => error.keyword)).toContain('required');
  });

  it('is the stage the compile verdict starts with', () => {
    const document = documentOf({ fields: [{ fieldId: 'f_a', primitive: 'nope' }] });

    const errors = closedShapeErrors(document);
    const checked = checkSchema(JSON.stringify(document));

    expect(errors.length).toBeGreaterThan(0);
    expect(
      checked.ok ? [] : checked.diagnostics.filter((entry) => entry.code === 'SCHEMA_INVALID'),
    ).toEqual(errors);
  });
});

describe('layoutShapeContext and the structured layout reason', () => {
  it('states every field id at any depth, every section anchor and every gate', () => {
    const document = documentOf({
      rules: [
        {
          ruleId: 'g_one',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'gate.g',
          expr: 'present(f_a)',
          gate: {
            hard: true,
            items: [{ itemId: 'i', messageKey: 'gate.g', expr: 'present(f_a)' }],
          },
        },
      ],
    });

    const context = layoutShapeContext(document);

    expect([...context.fieldIds].sort()).toEqual(['f_a', 'f_b', 'f_group']);
    expect([...context.sectionIds]).toEqual(['sec_one']);
    expect([...context.gateIds]).toEqual(['g_one']);
  });

  const SECTION = (children: readonly unknown[], extra: object = {}) => ({
    kind: 'section',
    titleKey: 'layout.title',
    children,
    ...extra,
  });

  it.each([
    ['unknown_kind', [{ kind: 'marquee', titleKey: 'layout.title' }]],
    ['containment', [{ kind: 'step', stepId: 's_one', titleKey: 'layout.title', children: [] }]],
    ['foreign_member', [{ kind: 'divider', titleKey: 'layout.title' }]],
    ['tone', [SECTION([{ kind: 'callout', textKey: 'layout.text', tone: 'shout' }])]],
    ['field_missing', [{ kind: 'field', fieldId: 'f_absent' }]],
    [
      'duplicate_field',
      [
        { kind: 'field', fieldId: 'f_a' },
        { kind: 'field', fieldId: 'f_a' },
      ],
    ],
    [
      'duplicate_step',
      [
        {
          kind: 'wizard',
          children: [
            { kind: 'step', stepId: 's_same', titleKey: 'layout.title', children: [] },
            { kind: 'step', stepId: 's_same', titleKey: 'layout.title', children: [] },
          ],
        },
      ],
    ],
    ['columns', [SECTION([{ kind: 'field', fieldId: 'f_a', colSpan: 2 }])]],
    ['section_anchor', [SECTION([], { sectionId: 'sec_absent' })]],
    [
      'gate_reference',
      [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 's',
              titleKey: 'layout.title',
              gateId: 'g_absent',
              children: [],
            },
          ],
        },
      ],
    ],
    [
      'summary_field',
      [SECTION([{ kind: 'summary_card', titleKey: 'layout.title', fields: ['f_absent'] }])],
    ],
    ['c11', [SECTION([{ kind: 'group', children: [], visibleWhen: 'present(f_a)' }])]],
  ])('states why a layout is refused as %s', (reason, layout) => {
    const document = documentOf({ layout });

    const diagnostics = layoutShapeErrors(readLayout(document), layoutShapeContext(document));

    expect(diagnostics.map((diagnostic) => diagnostic.layoutReason)).toContain(
      reason as LayoutShapeReason,
    );
    expect(diagnostics.every((diagnostic) => diagnostic.code === 'LAYOUT_STRUCTURE')).toBe(true);
  });

  it('admits the layout the context resolves, including a nested member section', () => {
    const document = documentOf({
      layout: [
        SECTION(
          [
            { kind: 'field', fieldId: 'f_group' },
            { kind: 'callout', textKey: 'layout.text', visibleWhen: 'present(f_group)' },
          ],
          { sectionId: 'sec_one', columns: 2 },
        ),
      ],
    });

    expect(layoutShapeErrors(readLayout(document), layoutShapeContext(document))).toEqual([]);
  });
});
