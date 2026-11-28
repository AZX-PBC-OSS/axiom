// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A group's caption names the group; it never answers for the reader.
 *
 * The caption used to be one `<label for>` pointing at the first option of every control, so a
 * click on "Channels" ticked "Email" and a click on "Pick one" answered "Yes". The relation the
 * reader needs is a `<legend>` inside the `fieldset` — a name, not an activation target.
 */

afterEach(cleanup);

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
  { fieldId: 'f_pick', primitive: 'boolean', control: 'radio', labelKey: 'l.pick' },
  {
    fieldId: 'f_channels',
    primitive: 'array',
    control: 'multiselect',
    rowKey: { mode: 'assigned' as const },
    items: { primitive: 'string' as const },
    labelKey: 'l.channels',
    options: [
      { code: 'email', labelKey: 'l.email' },
      { code: 'phone', labelKey: 'l.phone' },
    ],
  },
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_group_caption',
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
    'l.section': { en: message('Choices') },
    'l.pick': { en: message('Pick one') },
    'l.channels': { en: message('Channels') },
    'l.email': { en: message('Email') },
    'l.phone': { en: message('Phone') },
  },
};

const ACCESS = FIELDS.map((field) => ({ fieldId: field.fieldId, access: 'read_write' as const }));
const TRANSLATE = (key: string): string =>
  ({
    'l.section': 'Choices',
    'l.pick': 'Pick one',
    'l.channels': 'Channels',
    'l.email': 'Email',
    'l.phone': 'Phone',
  })[key] ?? key;

function mount(): void {
  render(
    <FormProvider
      compiled={DOC}
      initialValues={{}}
      access={ACCESS}
      idPrefix="caption"
      idFactory={seededIdFactory('caption')}
      showErrors="touched"
    >
      <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
    </FormProvider>,
  );
}

/** The group's caption element: a legend inside its own fieldset, never an outer label. */
function captionOf(group: Element): HTMLElement {
  const legend = group.querySelector('legend');
  if (!(legend instanceof HTMLElement)) throw new Error('the group has no legend');
  return legend;
}

describe('a group caption', () => {
  it('names a checkbox group without activating its first box', () => {
    mount();
    const group = document.querySelector('[data-binding="f_channels"]');
    if (group === null) throw new Error('no multiselect');
    const fieldset = group.querySelector('fieldset');
    const caption = captionOf(group);
    expect(caption.textContent).toContain('Channels');
    // A `<label for>` anywhere outside the fieldset would make the click answer the question.
    expect(group.querySelector('label[for="caption-f_channels"]')).toBeNull();
    fireEvent.click(caption);
    const checked = [...group.querySelectorAll('input')].map(
      (input) => (input as HTMLInputElement).checked,
    );
    expect(checked).toEqual([false, false]);
    expect(fieldset?.getAttribute('tabindex')).toBe('-1');
  });

  it('names a boolean radio group without answering yes', () => {
    mount();
    const group = document.querySelector('[data-binding="f_pick"]');
    if (group === null) throw new Error('no boolean radio');
    const caption = captionOf(group);
    expect(caption.textContent).toContain('Pick one');
    fireEvent.click(caption);
    const checked = [...group.querySelectorAll('input')].map(
      (input) => (input as HTMLInputElement).checked,
    );
    expect(checked).toEqual([false, false]);
  });
});
