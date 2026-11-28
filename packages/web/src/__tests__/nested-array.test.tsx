// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useFieldArray } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A row that holds a list is refused in a sentence, not by unmounting the form.
 *
 * v1 addresses no row for an array declared inside another array, so there is nothing to paint
 * for it: `useFieldArray("f_children")` has no row cursor and the engine refuses the binding.
 * The adapter used to call exactly that from the row's member walk and throw out of render. The
 * admitted document is still honest — the outer rows paint — and the inner list says why it
 * cannot be shown.
 */

afterEach(cleanup);

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
  {
    fieldId: 'f_parents',
    primitive: 'array',
    rowKey: { mode: 'assigned' as const },
    labelKey: 'l.parents',
    fields: [
      { fieldId: 'f_parent_name', primitive: 'string', control: 'text', labelKey: 'l.parent' },
      {
        fieldId: 'f_children',
        primitive: 'array',
        rowKey: { mode: 'assigned' as const },
        labelKey: 'l.children',
        fields: [
          {
            fieldId: 'f_child_name',
            primitive: 'string',
            control: 'text',
            labelKey: 'l.child',
          },
        ],
      },
    ],
  },
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_nested_array',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field' as const, fieldId: 'f_parents', colSpan: 1 }],
    },
  ],
  messages: {
    'l.section': { en: message('Households') },
    'l.parents': { en: message('Parents') },
    'l.parent': { en: message('Parent name') },
    'l.children': { en: message('Children') },
    'l.child': { en: message('Child name') },
  },
};

const ACCESS = [
  { fieldId: 'f_parents', access: 'read_write' as const },
  { fieldId: 'f_parent_name', access: 'read_write' as const },
  { fieldId: 'f_children', access: 'read_write' as const },
  { fieldId: 'f_child_name', access: 'read_write' as const },
];
const TRANSLATE = (key: string): string =>
  ({
    'l.section': 'Households',
    'l.parents': 'Parents',
    'l.parent': 'Parent name',
    'l.children': 'Children',
    'l.child': 'Child name',
  })[key] ?? key;

function mount(): void {
  render(
    <FormProvider
      compiled={DOC}
      initialValues={{ f_parents: [{ f_parent_name: 'Ada' }] }}
      access={ACCESS}
      idPrefix="nested"
      idFactory={seededIdFactory('nested')}
      showErrors="touched"
    >
      <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
    </FormProvider>,
  );
}

/** The binding the nested list would need, with no row: the refusal the old path threw. */
function RowlessList(): ReactElement | null {
  useFieldArray('f_children');
  return null;
}

describe('an array declared inside a row', () => {
  it('refuses the row-less binding the nested list used to attempt', () => {
    expect(() =>
      render(
        <FormProvider
          compiled={DOC}
          initialValues={{ f_parents: [{ f_parent_name: 'Ada' }] }}
          access={ACCESS}
          idPrefix="nested-control"
          idFactory={seededIdFactory('nested-control')}
          showErrors="touched"
        >
          <RowlessList />
        </FormProvider>,
      ),
    ).toThrow(/IDENTITY_UNSUPPORTED|row binding/);
  });

  it('paints the outer rows and a sentence for the inner list', () => {
    mount();
    const parents = document.querySelector('[data-records="f_parents"]');
    expect(parents).not.toBeNull();
    const name = document.querySelector('[data-binding="f_parent_name"] input');
    expect((name as HTMLInputElement | null)?.value).toBe('Ada');
    const refused = document.querySelector('[data-nested-records="f_children"]');
    expect(refused?.textContent).toContain('contains another list');
    expect(document.querySelector('[data-records="f_children"]')).toBeNull();
  });
});
