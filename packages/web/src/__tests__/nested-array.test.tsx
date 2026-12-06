// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField, useFieldArray } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import { message, messagesOf } from './compiled-message.js';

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

describe('repeating record row reordering', () => {
  const NATURAL_ROWS_SCHEMA: CompiledSchema = {
    schemaId: 'row_reorder_natural',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rooms',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_name' },
        labelKey: 'l.rooms',
        fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'l.name' }],
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.rooms',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_rooms', colSpan: 1 }],
      },
    ],
    messages: messagesOf({ 'l.rooms': 'Rooms', 'l.name': 'Room' }),
  };

  const ASSIGNED_ROWS_SCHEMA: CompiledSchema = {
    schemaId: 'row_reorder_assigned',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_readings',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        labelKey: 'l.readings',
        fields: [{ fieldId: 'f_label', primitive: 'string', control: 'text', labelKey: 'l.label' }],
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.readings',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_readings', colSpan: 1 }],
      },
    ],
    messages: messagesOf({ 'l.readings': 'Readings', 'l.label': 'Reading' }),
  };

  function ArrayReader({ fieldId }: { readonly fieldId: string }): ReactElement {
    const field = useField(fieldId);
    return <output data-testid={fieldId}>{JSON.stringify(field.value ?? null)}</output>;
  }

  it('reorders natural-key rows, keeps focus on the moved row action, and announces the move', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={NATURAL_ROWS_SCHEMA}
          initialValues={{ f_rooms: [{ f_name: 'Kitchen' }, { f_name: 'Garage' }] }}
          access={[
            { fieldId: 'f_rooms', access: 'read_write' },
            { fieldId: 'f_name', access: 'read_write' },
          ]}
          idPrefix="ord"
          idFactory={seededIdFactory('ord')}
        >
          <RenderedForm
            fields={NATURAL_ROWS_SCHEMA.fields}
            translate={(key) => ({ 'l.rooms': 'Rooms', 'l.name': 'Room' })[key] ?? key}
          />
          <ArrayReader fieldId="f_rooms" />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const moveKitchenUp = screen.getByRole('button', {
      name: 'Move Kitchen up',
    }) as HTMLButtonElement;
    const moveGarageUp = screen.getByRole('button', {
      name: 'Move Garage up',
    }) as HTMLButtonElement;
    const moveGarageDown = screen.getByRole('button', {
      name: 'Move Garage down',
    }) as HTMLButtonElement;
    expect(moveKitchenUp.disabled).toBe(true);
    expect(moveGarageUp.disabled).toBe(false);
    expect(moveGarageDown.disabled).toBe(true);

    fireEvent.click(moveGarageUp);
    expect(JSON.parse(screen.getByTestId('f_rooms').textContent ?? '[]')).toEqual([
      { f_name: 'Garage' },
      { f_name: 'Kitchen' },
    ]);
    // Garage reached index 0 so its up button is now disabled; focus falls back to Move Garage down.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Garage down' }));
    expect(document.querySelector('[data-rows-status]')?.textContent).toBe(
      'Garage is now at position 1 of 2.',
    );
  });

  it('announces the post-move positional name for assigned-key rows matching the focused button', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={ASSIGNED_ROWS_SCHEMA}
          initialValues={{ f_readings: [{ f_label: 'First' }, { f_label: 'Second' }] }}
          access={[
            { fieldId: 'f_readings', access: 'read_write' },
            { fieldId: 'f_label', access: 'read_write' },
          ]}
          idPrefix="ord-assigned"
          idFactory={seededIdFactory('ord-assigned')}
        >
          <RenderedForm
            fields={ASSIGNED_ROWS_SCHEMA.fields}
            translate={(key) => ({ 'l.readings': 'Readings', 'l.label': 'Reading' })[key] ?? key}
          />
          <ArrayReader fieldId="f_readings" />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move Readings 1 down' }));
    expect(JSON.parse(screen.getByTestId('f_readings').textContent ?? '[]')).toEqual([
      { f_label: 'Second' },
      { f_label: 'First' },
    ]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Readings 2 up' }));
    expect(document.querySelector('[data-rows-status]')?.textContent).toBe(
      'Readings 2 is now at position 2 of 2.',
    );
  });

  it('omits move buttons when there is only one row', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={NATURAL_ROWS_SCHEMA}
          initialValues={{ f_rooms: [{ f_name: 'Kitchen' }] }}
          access={[
            { fieldId: 'f_rooms', access: 'read_write' },
            { fieldId: 'f_name', access: 'read_write' },
          ]}
          idPrefix="single"
          idFactory={seededIdFactory('single')}
        >
          <RenderedForm
            fields={NATURAL_ROWS_SCHEMA.fields}
            translate={(key) => ({ 'l.rooms': 'Rooms', 'l.name': 'Room' })[key] ?? key}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: /Move / })).toBeNull();
  });

  it('omits move buttons for a two-row read-only repeating record', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={NATURAL_ROWS_SCHEMA}
          initialValues={{ f_rooms: [{ f_name: 'Kitchen' }, { f_name: 'Garage' }] }}
          access={[
            { fieldId: 'f_rooms', access: 'read_only' },
            { fieldId: 'f_name', access: 'read_only' },
          ]}
          idPrefix="ro-rows"
          idFactory={seededIdFactory('ro-rows')}
        >
          <RenderedForm
            fields={NATURAL_ROWS_SCHEMA.fields}
            translate={(key) => ({ 'l.rooms': 'Rooms', 'l.name': 'Room' })[key] ?? key}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    expect(document.querySelectorAll('[data-row]')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Move / })).toBeNull();
  });
});
