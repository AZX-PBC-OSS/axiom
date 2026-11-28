// @vitest-environment jsdom
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * An instant is entered as a local date and a local clock, and stored as the wire's canonical
 * UTC instant. The date is a text field with a calendar popover; the time is three segments.
 * The browser's local zone is the commitment, and an impossible civil date writes nothing.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_datetime_entry',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_at', primitive: 'instant', control: 'datetime', labelKey: 'l.at' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_at', colSpan: 1 }],
    },
  ],
  messages: {
    'l.at': { en: message('Captured at') },
    'l.section': { en: message('Evidence') },
  },
};

function Probe(): ReactElement {
  const field = useField('f_at');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

function surface(): ReactElement {
  return (
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{ f_at: null }}
      access={[{ fieldId: 'f_at', access: 'read_write' }]}
      idPrefix="instant"
    >
      <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
      <Probe />
    </FormProvider>
  );
}

function dateInput(): HTMLInputElement {
  const element = document.querySelector<HTMLInputElement>('[data-binding="f_at"] input');
  if (element === null) throw new Error('no date input');
  return element;
}

describe('a date-time entry', () => {
  it('writes the canonical instant for a typed local date and the segment clock', () => {
    render(surface());
    const field = dateInput();
    expect(field.type).toBe('text');
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '2026-09-01' } });
    fireEvent.blur(field);

    const expected = new Date(2026, 8, 1, 9, 0, 0).toISOString();
    expect(document.querySelector('[data-testid="value"]')?.textContent).toBe(
      JSON.stringify(expected),
    );
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(screen.getByRole('spinbutton', { name: 'Hours' })).not.toBeNull();
  });

  it('writes nothing for an impossible civil date', () => {
    render(surface());
    const field = dateInput();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '2026-02-30' } });
    fireEvent.blur(field);
    expect(document.querySelector('[data-testid="value"]')?.textContent).toBe('null');
  });
});
