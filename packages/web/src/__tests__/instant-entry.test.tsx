// @vitest-environment jsdom
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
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

function surface(initial: WireValue = null): ReactElement {
  return (
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{ f_at: initial }}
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

describe('a date-time whose stored instant carries seconds', () => {
  it('shows the seconds segment and keeps the seconds when the minutes change', () => {
    const stored = new Date(2026, 8, 1, 9, 30, 45).toISOString();
    render(surface(stored));
    const seconds = screen.getByRole('spinbutton', { name: 'Seconds' });
    expect(seconds.getAttribute('aria-valuenow')).toBe('45');

    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Minutes' }), { key: 'ArrowUp' });
    expect(document.querySelector('[data-testid="value"]')?.textContent).toBe(
      JSON.stringify(new Date(2026, 8, 1, 9, 31, 45).toISOString()),
    );
  });

  it('keeps stored milliseconds when another segment changes', () => {
    const stored = new Date(2026, 8, 1, 9, 30, 45, 123).toISOString();
    render(surface(stored));

    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Minutes' }), { key: 'ArrowUp' });
    expect(document.querySelector('[data-testid="value"]')?.textContent).toBe(
      JSON.stringify(new Date(2026, 8, 1, 9, 31, 45, 123).toISOString()),
    );
  });

  it('hides the seconds segment when the stored seconds are zero', () => {
    render(surface(new Date(2026, 8, 1, 9, 30, 0).toISOString()));
    expect(screen.queryByRole('spinbutton', { name: 'Seconds' })).toBeNull();
  });
});
