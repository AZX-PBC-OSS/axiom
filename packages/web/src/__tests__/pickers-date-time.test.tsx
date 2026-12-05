// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatePicker, TimeSegments } from '@azx-pbc/axiom-web';

afterEach(cleanup);

const dateProps = {
  controlId: 'd1',
  descriptionId: undefined,
  errorId: 'd1-error',
  label: 'Visit date',
  required: false,
  invalid: false,
  disabled: false,
  readOnly: false,
  locale: 'en',
  minimum: undefined,
  maximum: undefined,
  onBlur: () => undefined,
} as const;

describe('the date picker', () => {
  it('opens a calendar, selects a day and returns focus to the input', () => {
    const setValue = vi.fn();
    render(<DatePicker {...dateProps} value="2026-09-01" setValue={setValue} />);
    const input = screen.getByRole('textbox', { name: /visit date/i });
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    // The entry shows the readout spelling (`formatCivilDate`), not date-fns's `PP`.
    expect(input.value).toBe('1 September 2026');
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog', { name: 'Choose a date' });
    const day = within(dialog).getByText('15').closest('button');
    if (day === null) throw new Error('the calendar rendered no day button');
    fireEvent.click(day);
    expect(setValue).toHaveBeenCalledWith('2026-09-15');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('shows the day chosen from the calendar in the entry, not the day it opened on', () => {
    const onBlur = vi.fn();
    function Harness(): ReactElement {
      const [value, setValue] = useState('2026-09-01');
      return <DatePicker {...dateProps} value={value} setValue={setValue} onBlur={onBlur} />;
    }
    render(<Harness />);
    const input = screen.getByRole('textbox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog', { name: 'Choose a date' });
    const day = within(dialog).getByText('15').closest('button');
    if (day === null) throw new Error('the calendar rendered no day button');
    fireEvent.click(day);

    // Closing returns focus to the entry, and the entry shows the date the record now holds
    // rather than the one it was showing when the calendar opened.
    expect(input.value).toBe('15 September 2026');
    // A stale draft would also be committed back over the chosen day on the next blur. Leaving
    // the entry still records the visit for the host's onBlur display rule.
    fireEvent.blur(input);
    expect(input.value).toBe('15 September 2026');
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it('keeps a refused entry until a calendar day replaces it', () => {
    const onBlur = vi.fn();
    function Harness(): ReactElement {
      const [value, setValue] = useState<string | undefined>('2026-09-01');
      return <DatePicker {...dateProps} value={value} setValue={setValue} onBlur={onBlur} />;
    }
    render(<Harness />);
    const input = screen.getByRole('textbox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    fireEvent.change(input, { target: { value: 'sometime in September' } });
    fireEvent.blur(input);
    expect(screen.getByRole('alert').textContent).not.toBe('');
    expect(onBlur).toHaveBeenCalledTimes(1);

    // Dismissing the calendar is not a commit: the refused text stays where the reader can
    // correct it, beside its own sentence rather than the value the record still holds.
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input.value).toBe('sometime in September');
    expect(screen.queryByRole('alert')).not.toBeNull();

    // A picked day is an answer, so it replaces both the refused text and its sentence.
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    const day = within(dialog).getByText('15').closest('button');
    if (day === null) throw new Error('the calendar rendered no day button');
    fireEvent.click(day);
    expect(input.value).toBe('15 September 2026');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('accepts a typed ISO date and closes on Escape', () => {
    const setValue = vi.fn();
    render(<DatePicker {...dateProps} value={undefined} setValue={setValue} />);
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '2026-10-02' } });
    fireEvent.blur(input);
    expect(setValue).toHaveBeenCalledWith('2026-10-02');
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('disables days outside the compiled bounds', () => {
    render(
      <DatePicker
        {...dateProps}
        value="2026-09-15"
        setValue={() => undefined}
        minimum="2026-09-10"
        maximum="2026-09-20"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose a date' }));
    const dialog = screen.getByRole('dialog');
    const before = within(dialog).getByText('1').closest('button');
    const inside = within(dialog).getByText('15').closest('button');
    expect(before?.hasAttribute('disabled')).toBe(true);
    expect(inside?.hasAttribute('disabled')).toBe(false);
  });

  it('does not offer a picker when the field is disabled or read-only', () => {
    render(<DatePicker {...dateProps} value="2026-09-01" setValue={() => undefined} disabled />);
    expect(screen.queryByRole('button', { name: 'Choose a date' })).toBeNull();
    const input = screen.getByRole('textbox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    expect(input.disabled).toBe(true);
  });
});

describe('a numeric date entry', () => {
  const typed = (value: string, locale: string) => {
    const setValue = vi.fn();
    render(<DatePicker {...dateProps} locale={locale} value={undefined} setValue={setValue} />);
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    return setValue;
  };

  it.each([
    ['en', '03/09/2026', '2026-03-09'],
    ['enUS', '03/09/2026', '2026-03-09'],
    ['de', '03/09/2026', '2026-09-03'],
    ['de', '03.09.2026', '2026-09-03'],
    ['fr', '03/09/2026', '2026-09-03'],
    ['es', '03/09/2026', '2026-09-03'],
    ['it', '03/09/2026', '2026-09-03'],
    ['pt', '03/09/2026', '2026-09-03'],
    ['ru', '03.09.2026', '2026-09-03'],
    ['ar', '03/09/2026', '2026-09-03'],
    ['zh', '2026/03/09', '2026-03-09'],
  ])('reads a numeric date in %s', (locale, text, expected) => {
    expect(typed(text, locale)).toHaveBeenCalledWith(expected);
  });

  it('rejects letters between numeric parts instead of committing a different date', () => {
    const setValue = typed('03x09/2026', 'en');
    expect(setValue).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox').getAttribute('aria-invalid')).toBe('true');
  });
});

const timeProps = {
  seconds: false,
  locale: 'en-GB',
  disabled: false,
  readOnly: false,
  label: 'Start time',
  describedBy: undefined,
  invalid: false,
  required: false,
  onBlur: () => undefined,
} as const;

describe('the time segments', () => {
  it('states required on each spinbutton, never on the group that wraps them', () => {
    // `aria-required` is not supported on `role="group"`; axe reports it as a critical
    // `aria-allowed-attr` violation, and a screen reader announces nothing from it. The state
    // belongs on the widget roles, which are the spinbuttons.
    const { container } = render(
      <TimeSegments {...timeProps} required={true} value="09:30" onChange={() => undefined} />,
    );
    const group = container.querySelector('[role="group"]');
    expect(group).not.toBeNull();
    expect(group?.hasAttribute('aria-required')).toBe(false);
    const segments = [...container.querySelectorAll('[role="spinbutton"]')];
    expect(segments).toHaveLength(2);
    for (const segment of segments) expect(segment.getAttribute('aria-required')).toBe('true');
  });

  it('increments and wraps each segment and writes canonical text', () => {
    const hours = vi.fn();
    render(<TimeSegments {...timeProps} value="23:59" onChange={hours} />);
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Hours' }), { key: 'ArrowUp' });
    expect(hours).toHaveBeenLastCalledWith('00:59');
    cleanup();
    const minutes = vi.fn();
    render(<TimeSegments {...timeProps} value="23:00" onChange={minutes} />);
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Minutes' }), { key: 'ArrowDown' });
    expect(minutes).toHaveBeenLastCalledWith('23:59');
  });

  it('adds a seconds segment and keeps the canonical three-part text', () => {
    const onChange = vi.fn();
    render(
      <TimeSegments
        {...timeProps}
        seconds
        label="Captured at"
        value="10:20:59"
        onChange={onChange}
      />,
    );
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Seconds' }), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith('10:20:00');
  });
});
