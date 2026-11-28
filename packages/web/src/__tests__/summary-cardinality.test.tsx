// @vitest-environment jsdom
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A cardinality failure states its field once and links to an element that exists.
 *
 * The host's sentence already names the record ("Measures needs at least 1 entry. It has 0 entries."), so
 * the summary item must not prepend the label a second time; and the item's anchor must resolve,
 * which means the records container carries the id the summary names. Both were wrong before the
 * reference adapter gave the `fieldset` its control id.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_cardinality',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_measures',
      primitive: 'array',
      labelKey: 'l.measures',
      rowKey: { mode: 'natural', fieldId: 'f_measure_id' },
      minItems: 1,
      fields: [
        {
          fieldId: 'f_measure_id',
          primitive: 'string',
          control: 'text',
          labelKey: 'l.measure_id',
        },
        { fieldId: 'f_measure', primitive: 'decimal', control: 'decimal', labelKey: 'l.measure' },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_measures', colSpan: 1 }],
    },
  ],
  messages: {
    'l.measures': { en: message('Measures') },
    'l.measure_id': { en: message('Measure id') },
    'l.measure': { en: message('Measure') },
    'l.section': { en: message('Record') },
  },
};

const ACCESS = [
  { fieldId: 'f_measures', access: 'read_write' as const },
  { fieldId: 'f_measure_id', access: 'read_write' as const },
  { fieldId: 'f_measure', access: 'read_write' as const },
];

function Submit(): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        void form.handleSubmit(() => undefined);
      }}
    >
      Submit
    </button>
  );
}

describe('a cardinality summary item', () => {
  it('names its record once and links to the records container', async () => {
    render(
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_measures: [] }}
        access={ACCESS}
        idPrefix="cardinality"
      >
        <ErrorSummary fields={DOCUMENT.fields} translate={() => 'Measures'} />
        <RenderedForm fields={DOCUMENT.fields} translate={() => 'Measures'} />
        <Submit />
      </FormProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const summary = await screen.findByRole('alert');
    const text = summary.textContent ?? '';
    expect(text).toContain('needs at least 1 entry');
    // The sentence carries the label once; `renderErrorSummary` must not prepend it again.
    expect(text.match(/Measures/g)).toHaveLength(1);

    const link = summary.querySelector('a');
    if (!(link instanceof HTMLAnchorElement)) throw new Error('the summary item is not a link');
    const href = link.getAttribute('href') ?? '';
    expect(href.startsWith('#')).toBe(true);
    const target = document.getElementById(href.slice(1));
    expect(target?.tagName).toBe('FIELDSET');
    expect(target?.getAttribute('data-records')).toBe('f_measures');
  });
});
