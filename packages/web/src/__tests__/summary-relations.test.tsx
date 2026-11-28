// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The summary's links land on the element the failure is about, and the deferral note describes
 * the state the control is actually in.
 *
 * A cardinality failure names the repeating record, so its item targets the records container —
 * and that container has to be a focus destination, or the link scrolls and leaves focus behind.
 * A deferred note says "the server did not send this value"; once the reader supplies one, the note
 * is no longer true and must go, together with the `aria-describedby` that named it.
 */

afterEach(cleanup);

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
  { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
  {
    fieldId: 'f_items',
    primitive: 'array',
    rowKey: { mode: 'assigned' as const },
    minItems: 2,
    labelKey: 'l.items',
    fields: [{ fieldId: 'f_row_note', primitive: 'string', control: 'text', labelKey: 'l.row' }],
  },
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_summary_relations',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: FIELDS.map((field) => ({
        kind: 'field' as const,
        fieldId: field.fieldId,
        colSpan: 1,
      })),
    },
  ],
  messages: {
    'l.section': { en: message('Items') },
    'l.note': { en: message('Note') },
    'l.items': { en: message('Items') },
    'l.row': { en: message('Row note') },
  },
};

const ACCESS = [
  { fieldId: 'f_note', access: 'read_write' as const },
  { fieldId: 'f_items', access: 'read_write' as const },
  { fieldId: 'f_row_note', access: 'read_write' as const },
];
const TRANSLATE = (key: string): string =>
  ({
    'l.section': 'Items',
    'l.note': 'Note',
    'l.items': 'Items',
    'l.row': 'Row note',
  })[key] ?? key;

describe('the summary and the record container', () => {
  it('links a cardinality failure at a container that can take focus', () => {
    render(
      <FormProvider
        compiled={DOC}
        initialValues={{}}
        access={ACCESS}
        idPrefix="rel"
        idFactory={seededIdFactory('rel')}
        showErrors="always"
      >
        <ErrorSummary fields={DOC.fields} translate={TRANSLATE} />
        <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
      </FormProvider>,
    );
    const item = document.querySelector('[data-error-summary] li a');
    if (!(item instanceof HTMLAnchorElement)) throw new Error('no summary link');
    expect(item.textContent).toContain('at least 2 entries');
    // The host's sentence names the field once; the item must not prepend the label a second time.
    expect(item.textContent?.match(/Items/g)?.length).toBe(1);
    const href = item.getAttribute('href');
    if (href === null) throw new Error('the item has no target');
    const target = document.getElementById(href.slice(1));
    expect(target?.tagName).toBe('FIELDSET');
    expect(target?.getAttribute('tabindex')).toBe('-1');
    target?.focus();
    expect(document.activeElement).toBe(target);
  });

  it.each(['always', 'touched'] as const)(
    'links a row-scoped unavailable option to the row control with %s reveal',
    (reveal) => {
      const schema: CompiledSchema = {
        schemaId: 'unavailable_option_summary_row',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_row_id' },
            labelKey: 'l.rows',
            fields: [
              { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
              {
                fieldId: 'f_choice',
                primitive: 'string',
                control: 'select',
                labelKey: 'l.choice',
                options: [
                  {
                    code: 'm',
                    labelKey: 'l.medium',
                    availableWhen: { kind: 'literal', domain: 'boolean', value: false },
                  },
                ],
              },
            ],
          },
        ],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.rows',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
          },
        ],
      };
      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_rows: [{ f_row_id: 'r1', f_choice: 'm' }] }}
          access={[
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_row_id', access: 'read_write' },
            { fieldId: 'f_choice', access: 'read_write' },
          ]}
          idPrefix="rel-option"
          showErrors={reveal}
        >
          <ErrorSummary fields={schema.fields} translate={TRANSLATE} />
          <RenderedForm fields={schema.fields} translate={TRANSLATE} />
        </FormProvider>,
      );
      const item = document.querySelector('[data-error-summary] li a');
      if (!(item instanceof HTMLAnchorElement)) throw new Error('no summary link');
      const href = item.getAttribute('href');
      if (href === null) throw new Error('the item has no target');
      const target = document.getElementById(href.slice(1));
      expect(target).not.toBeNull();
      expect(target?.closest('[data-binding]')?.getAttribute('data-binding')).toBe('f_choice');
      expect(target?.closest('[data-row]')?.getAttribute('data-row')).toBe('r1');
    },
  );

  it('drops the deferred note once a permitted write replaces the withheld value', () => {
    render(
      <FormProvider
        compiled={DOC}
        initialValues={{}}
        access={ACCESS}
        idPrefix="rel-deferred"
        idFactory={seededIdFactory('rel-deferred')}
        showErrors="touched"
        redacted={[{ fieldId: 'f_note' }]}
      >
        <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
      </FormProvider>,
    );
    const note = document.querySelector<HTMLInputElement>('[data-binding="f_note"] input');
    if (note === null) throw new Error('no note control');
    expect(document.querySelector('[data-deferred-note]')).not.toBeNull();
    expect(note.getAttribute('aria-describedby')).toContain('-deferred');

    // The reader's own write replaces the value the server withheld, and the runtime publishes
    // it as the device's value: the note described the old state, so it goes with it.
    fireEvent.change(note, { target: { value: 'answered' } });

    expect(document.querySelector('[data-deferred-note]')).toBeNull();
    expect(note.getAttribute('aria-describedby') ?? '').not.toContain('-deferred');
    expect(note.value).toBe('answered');
  });
});
