import { describe, expect, it } from 'vitest';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, LayoutNode } from '@azx-pbc/axiom-runtime';
import { renderLayout } from '../render/nodes.js';

/**
 * A hidden section contributes no render node, exactly as a hidden field or callout does.
 *
 * The presentation channel folds ancestor visibility into every view, so the renderer's one
 * `visible` check is enough: a section the predicate hides paints neither its heading nor the
 * controls it places.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_premium', primitive: 'boolean', control: 'switch' },
  { fieldId: 'f_notes', primitive: 'string', control: 'textarea' },
];

const LAYOUT: readonly LayoutNode[] = [
  {
    kind: 'section',
    titleKey: 'layout.premium',
    columns: 1,
    visibleWhen: { kind: 'path', path: 'f_premium' },
    children: [{ kind: 'field', fieldId: 'f_notes', colSpan: 1 }],
  },
];

function compiled(): CompiledSchema {
  return {
    schemaId: 's_conditional_render',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    layout: LAYOUT,
  };
}

function translate(key: string): string {
  return key;
}

describe('rendering a conditional section', () => {
  it('paints no section and no control when the predicate is false', () => {
    const views = evaluatePresentation(compiled(), { values: { f_premium: false } });
    const nodes = renderLayout({ layout: views, fields: FIELDS, translate });
    expect(nodes).toEqual([]);
  });

  it('paints the section and its control when the predicate is true', () => {
    const views = evaluatePresentation(compiled(), { values: { f_premium: true } });
    const nodes = renderLayout({ layout: views, fields: FIELDS, translate });
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ kind: 'section', title: 'layout.premium' });
    expect(nodes[0]?.kind === 'section' ? nodes[0].children : []).toMatchObject([
      { kind: 'field', fieldId: 'f_notes' },
    ]);
  });
});
