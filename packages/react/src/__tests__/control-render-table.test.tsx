// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CONTROLS, evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type {
  Control,
  CompiledField,
  CompiledMessage,
  CompiledSchema,
} from '@azx-pbc/axiom-runtime';
import { getInputHints, renderLayout } from '@azx-pbc/axiom-react';
import type { RenderControlNode, RenderNode } from '@azx-pbc/axiom-react';

/**
 * Every control the closed union names, painted.
 *
 * The render tree states the declaration's control and the hints a host applies to an input;
 * neither is a second opinion. A table over `CONTROLS` makes a control the compiler adds
 * without a place here a typecheck failure, so "the control set renders" is a statement about
 * the union rather than about the controls a fixture happened to name.
 */

/** The primitive each control edits, so a declaration is structurally plausible for it. */
const PRIMITIVE: Record<Control, CompiledField['primitive']> = {
  text: 'string',
  textarea: 'string',
  email: 'string',
  phone: 'string',
  url: 'string',
  password: 'string',
  barcode: 'string',
  select: 'string',
  radio: 'string',
  checkbox: 'boolean',
  combobox: 'string',
  switch: 'boolean',
  integer: 'integer',
  slider: 'integer',
  decimal: 'decimal',
  money: 'money',
  quantity: 'quantity',
  duration: 'duration',
  time: 'time',
  address: 'address',
  map: 'coordinate',
  percentage: 'decimal',
  date: 'date',
  datetime: 'instant',
  media_capture: 'media_ref',
  signature_capture: 'signature_ref',
  multiselect: 'array',
  rank: 'array',
  tags: 'array',
  rating: 'integer',
  likert: 'integer',
  timeslot: 'timeslot',
};

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

/**
 * One declaration per control.
 *
 * A `money`/`percentage` declaration carries the currency and scale a real artifact states; a
 * `multiselect`/`rank`/`tags` declaration carries its item domain. The renderer reads none of
 * them — the test is about the control — but a plausible declaration keeps the fixture from
 * depending on a shape the compiler would refuse.
 */
const FIELDS: readonly CompiledField[] = CONTROLS.map((control) => {
  const primitive = PRIMITIVE[control];
  const base: CompiledField = {
    fieldId: `f_${control}`,
    primitive,
    control,
    labelKey: `field.${control}`,
  };
  if (primitive === 'money') return { ...base, currency: 'AUD', scale: 2 };
  if (primitive === 'quantity') return { ...base, units: ['sqm'], scale: 2 };
  if (control === 'slider') return { ...base, minimum: 0, maximum: 10, step: 1 };
  if (primitive === 'array') {
    return { ...base, items: { primitive: 'string' }, rowKey: { mode: 'assigned' } };
  }
  return base;
});

const SCHEMA: CompiledSchema = {
  schemaId: 'react_control_table_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.controls',
      columns: 1,
      children: FIELDS.map((field) => ({
        kind: 'field' as const,
        fieldId: field.fieldId,
        colSpan: 1,
      })),
    },
  ],
  messages: {
    'layout.controls': { en: message('Controls') },
    ...Object.fromEntries(FIELDS.map((field) => [field.labelKey, { en: message(field.fieldId) }])),
  },
};

function controlNodes(nodes: readonly RenderNode[]): readonly RenderControlNode[] {
  const controls: RenderControlNode[] = [];
  const visit = (node: RenderNode): void => {
    switch (node.kind) {
      case 'field':
        controls.push(node);
        return;
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        node.children.forEach(visit);
        return;
      case 'records':
      case 'record':
        node.members.forEach(visit);
        return;
      default:
        return;
    }
  };
  nodes.forEach(visit);
  return controls;
}

describe('the control set', () => {
  const tree = renderLayout({
    layout: evaluatePresentation(SCHEMA, { values: {} }, { tier: 'client' }),
    fields: SCHEMA.fields,
    translate: (key) => key,
  });
  const controls = controlNodes(tree);

  it('paints one node per declared control, carrying that control', () => {
    expect(controls.map((node) => node.control)).toEqual([...CONTROLS]);
  });

  it('gives each control the hint table’s answer and no second mapping', () => {
    for (const node of controls) {
      expect(node.hints).toBe(getInputHints(node.control));
      expect(node.hints.control).toBe(node.control);
    }
  });

  it('answers a scalar with no declared control as plain text', () => {
    const undeclared: CompiledSchema = {
      schemaId: 'react_control_default_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_plain', primitive: 'string', labelKey: 'field.plain' }],
      layout: [{ kind: 'field', fieldId: 'f_plain', colSpan: 1 }],
      messages: { 'field.plain': { en: message('Plain') } },
    };
    const nodes = controlNodes(
      renderLayout({
        layout: evaluatePresentation(undeclared, { values: {} }, { tier: 'client' }),
        fields: undeclared.fields,
        translate: (key) => key,
      }),
    );
    expect(nodes.map((node) => node.control)).toEqual(['text']);
  });

  it('refuses a control it cannot paint: a member that is itself a container', () => {
    const nested: CompiledField = {
      fieldId: 'f_nested_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_nested_key' },
      fields: [
        { fieldId: 'f_nested_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_nested_inner',
          primitive: 'array',
          fields: [{ fieldId: 'f_nested_deep', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const tree = renderLayout({
      layout: [
        {
          kind: 'field',
          nodeId: 'layout[0]',
          fieldId: nested.fieldId,
          colSpan: 1,
          visible: true,
        },
      ],
      fields: [...SCHEMA.fields, nested],
      translate: (key) => key,
    });
    const outer = tree[0];
    if (outer?.kind !== 'records') throw new Error('the layout placed no record container');
    expect(outer.members.map((member) => member.kind)).toEqual(['field', 'records']);
    expect(outer.members[1]?.kind).toBe('records');
  });
});
