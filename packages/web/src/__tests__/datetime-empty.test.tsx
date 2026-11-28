// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { mountControl, storedValue } from './control-harness.js';

/**
 * An empty date-time must not offer a clock whose keystrokes it drops.
 *
 * The defect: with no stored value the clock defaulted to `09:00` and the date stayed absent, so
 * `DateTimeEntry.write` returned early for every segment interaction. ArrowUp moved nothing and
 * wrote nothing while the spinbutton still accepted the key. The chosen behaviour is the second
 * of the two acceptable answers: a time alone is not an instant, so the segments are disabled
 * and named as such until a date has been chosen. Choosing a date enables the clock at the
 * default reading it already shows.
 */

afterEach(cleanup);

function mount(initial: WireValue): HTMLElement {
  const { container } = mountControl(
    'datetime',
    { primitive: 'instant' },
    // English reads a twelve-hour clock in the shipped table, so the stored fourteen-hour
    // reading shows as 02 with the PM period; the assertion below names both.
    { initialValues: { f_value: initial }, locale: 'en' },
  );
  return container;
}

function dateEntry(): HTMLInputElement {
  return screen.getByRole('textbox', { name: 'l.value' }) as HTMLInputElement;
}

function hours(): HTMLElement {
  return screen.getByRole('spinbutton', { name: 'Hours' });
}

function chooseDate(text: string): void {
  const entry = dateEntry();
  fireEvent.focus(entry);
  fireEvent.change(entry, { target: { value: text } });
  fireEvent.blur(entry);
}

describe('an empty date-time', () => {
  it('an empty date-time either accepts a time or says it cannot', () => {
    const container = mount(null);
    const segment = hours();
    // The chosen behaviour: the clock says it cannot be answered, with the calendar's own word
    // for the gesture that would enable it, and the reason is part of the segment's description.
    expect(segment.getAttribute('aria-disabled')).toBe('true');
    const reason = screen.getByText('Choose a date');
    expect((segment.getAttribute('aria-describedby') ?? '').split(' ')).toContain(reason.id);
    fireEvent.keyDown(segment, { key: 'ArrowUp' });
    expect(storedValue(container)).toBeNull();
  });

  it('enables the clock once a date is chosen and writes the nudged instant', () => {
    const container = mount(null);
    chooseDate('2026-09-10');
    const segment = hours();
    expect(segment.getAttribute('aria-disabled')).toBe('false');
    expect(screen.queryByText('Choose a date')).toBeNull();
    fireEvent.keyDown(segment, { key: 'ArrowUp' });
    expect(storedValue(container)).toBe(new Date(2026, 8, 10, 10, 0, 0).toISOString());
  });

  it('opens the clock at the stored instant’s own reading', () => {
    mount(new Date(2026, 8, 10, 14, 30, 0).toISOString());
    const segment = hours();
    expect(segment.getAttribute('aria-disabled')).toBe('false');
    expect(segment.textContent).toContain('02');
    expect(screen.getByRole('button', { name: 'PM' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Choose a date')).toBeNull();
  });

  it('states no instruction to a reader who may not choose a date', () => {
    mountControl(
      'datetime',
      { primitive: 'instant' },
      {
        initialValues: { f_value: null },
        locale: 'en',
        access: [{ fieldId: 'f_value', access: 'read_only' }],
      },
    );
    expect(hours().getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByText('Choose a date')).toBeNull();
  });
});
