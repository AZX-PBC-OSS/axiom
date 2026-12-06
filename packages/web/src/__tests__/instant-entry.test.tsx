// @vitest-environment jsdom
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';
import { mountControl, storedValue } from './control-harness.js';

/**
 * An instant is entered as a local date and a local clock, and stored as the wire's canonical
 * UTC instant. The date is a text field with a calendar popover; the time is three segments.
 * The browser's local zone is the commitment, and an impossible civil date writes nothing.
 */

afterEach(cleanup);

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

function FieldValueReader(): ReactElement {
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
      <FieldValueReader />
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

function localDayOf(iso: string): number {
  return new Date(iso).getDate();
}

describe('date-time calendar bounds and clearing', () => {
  it('enforces compiled ISO instant bounds on the calendar and clears to null', () => {
    const { container } = mountControl(
      'datetime',
      {
        primitive: 'instant',
        field: {
          minimum: '2026-09-10T00:00:00.000Z',
          maximum: '2026-09-20T23:59:59.999Z',
        },
      },
      {
        initialValues: { f_value: new Date(2026, 8, 15, 10, 0, 0).toISOString() },
        locale: 'en',
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('5').closest('button')?.disabled).toBe(true);
    expect(within(dialog).getByText('15').closest('button')?.disabled).toBe(false);
    expect(within(dialog).getByText('25').closest('button')?.disabled).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(storedValue(container)).toBeNull();
    expect(input.value).toBe('');
  });

  it('derives the minimum calendar day from the instant local date rather than its ISO date prefix', () => {
    // 2026-09-10T01:00:00.000+14:00 is 2026-09-09T11:00:00.000Z, whose local calendar date is
    // Sept 9 across every timezone from UTC-11 through UTC+12 while its ISO prefix is 2026-09-10.
    const minimum = '2026-09-10T01:00:00.000+14:00';
    const minDay = localDayOf(minimum);
    mountControl(
      'datetime',
      {
        primitive: 'instant',
        field: { minimum },
      },
      {
        initialValues: { f_value: new Date(2026, 8, 15, 10, 0, 0).toISOString() },
        locale: 'en',
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog)
        .getByText(String(minDay - 1))
        .closest('button')?.disabled,
    ).toBe(true);
    expect(within(dialog).getByText(String(minDay)).closest('button')?.disabled).toBe(false);
  });

  it('derives the maximum calendar day from the instant local date rather than its ISO date prefix', () => {
    // 2026-09-10T23:00:00.000-12:00 is 2026-09-11T11:00:00.000Z, whose local calendar date is
    // Sept 11 across every timezone from UTC-11 through UTC+12 while its ISO prefix is 2026-09-10.
    const maximum = '2026-09-10T23:00:00.000-12:00';
    const maxDay = localDayOf(maximum);
    mountControl(
      'datetime',
      {
        primitive: 'instant',
        field: { maximum },
      },
      {
        initialValues: { f_value: new Date(2026, 8, 10, 10, 0, 0).toISOString() },
        locale: 'en',
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(String(maxDay)).closest('button')?.disabled).toBe(false);
    expect(
      within(dialog)
        .getByText(String(maxDay + 1))
        .closest('button')?.disabled,
    ).toBe(true);
  });

  it('aligns UTC Z-instant bounds with the host timezone local calendar days', () => {
    const minimum = '2026-09-10T00:00:00.000Z';
    const maximum = '2026-09-20T23:00:00.000Z';
    const minDay = localDayOf(minimum);
    const maxDay = localDayOf(maximum);
    mountControl(
      'datetime',
      {
        primitive: 'instant',
        field: { minimum, maximum },
      },
      {
        initialValues: { f_value: new Date(2026, 8, 15, 10, 0, 0).toISOString() },
        locale: 'en',
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog)
        .getByText(String(minDay - 1))
        .closest('button')?.disabled,
    ).toBe(true);
    expect(within(dialog).getByText(String(minDay)).closest('button')?.disabled).toBe(false);
    expect(within(dialog).getByText(String(maxDay)).closest('button')?.disabled).toBe(false);
    expect(
      within(dialog)
        .getByText(String(maxDay + 1))
        .closest('button')?.disabled,
    ).toBe(true);
  });
});
