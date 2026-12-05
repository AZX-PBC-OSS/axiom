// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * Authored columns are a hint, not a commitment.
 *
 * The adapter emits the authored count inline and nothing else; the sheet is what narrows it.
 * This case owns the adapter's half of that contract, that the declared count reaches the DOM
 * unchanged and the record is untouched. The collapse itself is measured where a layout engine
 * exists (`examples/web/e2e/theme-contract.spec.ts`), because jsdom evaluates no media query.
 */

afterEach(cleanup);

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

describe('a multi-column grid', () => {
  it('emits the authored count inline and changes no value', () => {
    const form = mount();
    const grids = [...document.querySelectorAll<HTMLElement>('.ax-grid')];
    expect(grids.map((grid) => grid.style.gridTemplateColumns)).toEqual([
      'repeat(2, minmax(0px, 1fr))',
      'repeat(4, minmax(0px, 1fr))',
    ]);

    // Presentation only: the artifact and the record are untouched.
    expect(DOCUMENT.layout?.map((node) => ('columns' in node ? node.columns : undefined))).toEqual([
      2, 4,
    ]);
    expect(form.handle().getValues()).toEqual({ f_a: 'a' });
  });
});
