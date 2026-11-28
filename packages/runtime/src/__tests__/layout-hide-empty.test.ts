import { describe, expect, it } from 'vitest';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  LayoutField,
  LayoutNode,
  LayoutSection,
  LayoutSectionView,
  LayoutNodeView,
} from '@azx-pbc/axiom-runtime';

/**
 * `hideWhenEmpty` counts presence, not readability, `spec/semantics/model-v1.md`
 * `MODEL-3.1.10`.
 *
 * A container collapses only when it places no visible field leaf. A `write_only` or
 * `masked` field is present — the record holds a value even though this device may not read
 * it — and only `hidden` access or a `visible` rule that decided false makes a container
 * empty. Chrome never makes a container non-empty.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_write', primitive: 'string', control: 'text' },
  { fieldId: 'f_masked', primitive: 'string', control: 'text' },
  { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
  { fieldId: 'f_visible', primitive: 'string', control: 'text' },
];

const HIDE_VISIBLE: CompiledRule = {
  ruleId: 'r_hide_visible',
  kind: 'visible',
  scope: 'field',
  fieldId: 'f_visible',
  evaluateOn: 'client',
  expr: { kind: 'literal', domain: 'boolean', value: false } satisfies ExprNode,
};

function section(children: readonly LayoutNode[]): LayoutSection {
  return { kind: 'section', titleKey: 'layout.section', columns: 1, hideWhenEmpty: true, children };
}

function field(fieldId: string): LayoutField {
  return { kind: 'field', fieldId, colSpan: 1 };
}

function compiled(layout: readonly LayoutSection[]): CompiledSchema {
  return {
    schemaId: 'hide_empty',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [HIDE_VISIBLE],
    layout,
  };
}

function sectionViews(view: readonly LayoutNodeView[]): readonly LayoutSectionView[] {
  return view.filter((node): node is LayoutSectionView => node.kind === 'section');
}

describe('hideWhenEmpty', () => {
  it('counts write_only and masked as visible', () => {
    const view = evaluatePresentation(
      compiled([
        section([field('f_write')]),
        section([field('f_masked')]),
        section([{ kind: 'group', columns: 1, children: [field('f_write')] }]),
      ]),
      {
        values: { f_write: 'written', f_masked: 'stored' },
        access: [
          { fieldId: 'f_write', access: 'write_only' },
          { fieldId: 'f_masked', access: 'masked' },
        ],
      },
    );

    const [write, masked, nested] = sectionViews(view);
    expect(write).toMatchObject({ visible: true, empty: false });
    expect(masked).toMatchObject({ visible: true, empty: false });
    // Presence is a fact about the subtree, so a nested group's field counts too.
    expect(nested).toMatchObject({ visible: true, empty: false });
  });

  it('collapses a field whose record container is hidden', () => {
    const nested: CompiledSchema = {
      schemaId: 'hide_empty_nested',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'text' }],
        },
      ],
      layout: [section([field('f_inner')])],
    };
    const [view] = sectionViews(
      evaluatePresentation(nested, {
        values: { f_record: { f_inner: 'stored' } },
        access: [{ fieldId: 'f_record', access: 'hidden' }],
      }),
    );
    expect(view).toMatchObject({ visible: false, empty: true });
  });

  it('resolves presence through an array item declaration and its container access', () => {
    const nested: CompiledSchema = {
      schemaId: 'hide_empty_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_id' },
          fields: [
            { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
          ],
        },
      ],
      layout: [section([field('f_row_value')])],
    };
    const input = { values: { f_rows: [{ f_row_id: 'row-a', f_row_value: 'stored' }] } };
    const [open] = sectionViews(evaluatePresentation(nested, input));
    expect(open).toMatchObject({ visible: true, empty: false });

    const [hidden] = sectionViews(
      evaluatePresentation(nested, {
        ...input,
        access: [{ fieldId: 'f_rows', access: 'hidden' }],
      }),
    );
    expect(hidden).toMatchObject({ visible: false, empty: true });
  });

  it('collapses on hidden or visible:false', () => {
    const view = evaluatePresentation(
      compiled([
        section([field('f_hidden')]),
        section([field('f_visible')]),
        section([{ kind: 'heading', titleKey: 'layout.title' }]),
        // A summary card lists declared fields read-only; it places no control, so a card full
        // of readable values still leaves its container empty.
        section([
          {
            kind: 'summary_card',
            titleKey: 'layout.summary',
            fields: ['f_visible'],
            readouts: [{ labelKey: 'layout.readout', value: { kind: 'path', path: 'f_visible' } }],
          },
        ]),
      ]),
      {
        values: { f_hidden: 'stored', f_visible: 'stored' },
        access: [{ fieldId: 'f_hidden', access: 'hidden' }],
      },
    );

    const [hidden, hiddenByRule, chromeOnly, cardOnly] = sectionViews(view);
    expect(hidden).toMatchObject({ visible: false, empty: true });
    expect(hiddenByRule).toMatchObject({ visible: false, empty: true });
    // Chrome is not data: a section holding only a heading places no field leaf.
    expect(chromeOnly).toMatchObject({ visible: false, empty: true });
    expect(cardOnly).toMatchObject({ visible: false, empty: true });
  });
});
