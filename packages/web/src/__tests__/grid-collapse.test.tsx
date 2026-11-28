// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * Authored columns are a hint, not a commitment.
 *
 * WCAG 1.4.10: at 390 px a two-column section must not stay two 183 px columns. The adapter
 * emits the authored count inline; `base.css` overrides it below 34 rem. jsdom does not evaluate
 * media queries, so this test proves the committed rule and the breakpoint arithmetic against
 * both widths, and separately proves the renderer still emits the authored count for wide
 * viewports and changes no value.
 */

afterEach(cleanup);

const BASE = readFileSync(path.resolve(process.cwd(), 'packages/web/src/theme/base.css'), 'utf8');

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'shared_grid_collapse',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'l.a' },
    { fieldId: 'f_b', primitive: 'string', control: 'text', labelKey: 'l.b' },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.two',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_a', colSpan: 1 },
        { kind: 'field', fieldId: 'f_b', colSpan: 1 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'l.four',
      columns: 4,
      children: [
        { kind: 'field', fieldId: 'f_a', colSpan: 1 },
        { kind: 'field', fieldId: 'f_b', colSpan: 1 },
      ],
    },
  ],
  messages: {
    'l.two': { en: message('Two') },
    'l.four': { en: message('Four') },
    'l.a': { en: message('A') },
    'l.b': { en: message('B') },
  },
};

const ACCESS = [
  { fieldId: 'f_a', access: 'read_write' as const },
  { fieldId: 'f_b', access: 'read_write' as const },
];

/** The collapse rule the sheet commits: its breakpoint and the declaration it applies. */
function collapseRule(): { readonly breakpointRem: number; readonly declaration: string } {
  // Several breakpoints can exist (a picker may stack below the same width); the grid collapse
  // is the one whose body names `.ax-form .ax-grid`, not simply the first media block.
  const blocks = BASE.matchAll(/@media\s*\(max-width:\s*([\d.]+)rem\)\s*\{([\s\S]*?)\n\}/gu);
  for (const match of blocks) {
    const body = match[2] ?? '';
    if (!body.includes('.ax-form .ax-grid')) continue;
    if (!/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*!important/u.test(body)) {
      throw new Error('the breakpoint does not collapse the grid to one column');
    }
    return { breakpointRem: Number(match[1]), declaration: body };
  }
  throw new Error('base.css has no breakpoint that targets the form grid');
}

/** The columns a grid paints at one viewport width, from the committed rule. */
function columnsAt(widthPx: number, authored: number): number {
  const { breakpointRem } = collapseRule();
  return widthPx <= breakpointRem * 16 ? 1 : authored;
}

function mount(): { readonly handle: () => FormHandle } {
  let handle: FormHandle | undefined;
  function Capture(): ReactElement {
    handle = useForm();
    return <span />;
  }
  render(
    <FormProvider compiled={DOCUMENT} initialValues={{ f_a: 'a' }} access={ACCESS} idPrefix="grid">
      <Capture />
      <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
    </FormProvider>,
  );
  return {
    handle: () => {
      if (handle === undefined) throw new Error('the handle never rendered');
      return handle;
    },
  };
}

describe('a multi-column grid at a phone width', () => {
  it('renders the authored count, and the sheet collapses 2 and 4 columns to 1 at 390 px', () => {
    const form = mount();
    const grids = [...document.querySelectorAll<HTMLElement>('.ax-grid')];
    const authored = grids.map((grid) => grid.style.gridTemplateColumns);
    expect(authored).toEqual(['repeat(2, minmax(0px, 1fr))', 'repeat(4, minmax(0px, 1fr))']);

    expect(columnsAt(390, 2)).toBe(1);
    expect(columnsAt(390, 4)).toBe(1);
    // 1024 is above 34 rem, so the authored count stays.
    expect(columnsAt(1024, 2)).toBe(2);
    expect(columnsAt(1024, 4)).toBe(4);

    // Presentation only: the artifact and the record are untouched.
    expect(DOCUMENT.layout?.map((node) => ('columns' in node ? node.columns : undefined))).toEqual([
      2, 4,
    ]);
    expect(form.handle().getValues()).toEqual({ f_a: 'a' });
  });
});
