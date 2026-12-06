// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatePicker, TimeSegments } from '@azx-pbc/axiom-web';
import { mountControl, storedValue } from './control-harness.js';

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

  it('commits on Enter and clears to null without snapping back', () => {
    const { container } = mountControl(
      'date',
      { primitive: 'date' },
      {
        initialValues: { f_value: '2026-09-10' },
        locale: 'en',
      },
    );
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('10 September 2026');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '2026-09-15' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(storedValue(container)).toBe('2026-09-15');
    expect(input.value).toBe('15 September 2026');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(storedValue(container)).toBeNull();
    expect(input.value).toBe('');
  });

  it('still commits on Enter when mounted directly without onClear', () => {
    const setValue = vi.fn();
    render(<DatePicker {...dateProps} value="2026-09-01" setValue={setValue} />);
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '2026-09-05' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(setValue).toHaveBeenCalledWith('2026-09-05');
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
    const { container } = render(
      <TimeSegments
        {...timeProps}
        seconds
        label="Captured at"
        value="10:20:59"
        onChange={onChange}
      />,
    );
    const separators = container.querySelectorAll('.ax-time-separator');
    expect(separators).toHaveLength(2);
    expect([...separators].map((node) => node.textContent)).toEqual([':', ':']);
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Seconds' }), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith('10:20:00');
  });

  it('guards Home, End, and digit entry when readOnly and exposes 1..12 range for 12-hour clocks', () => {
    const onChange = vi.fn();
    render(
      <TimeSegments {...timeProps} locale="en-US" readOnly value="09:30" onChange={onChange} />,
    );
    const hours = screen.getByRole('spinbutton', { name: 'Hours' });
    expect(hours.getAttribute('aria-valuemin')).toBe('1');
    expect(hours.getAttribute('aria-valuemax')).toBe('12');

    fireEvent.keyDown(hours, { key: 'Home' });
    fireEvent.keyDown(hours, { key: 'End' });
    fireEvent.keyDown(hours, { key: '5' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Increase/ })).toBeNull();
  });

  it.each([
    ['09:30', 'Home', '01:30', '01', 'AM'],
    ['09:30', 'End', '00:30', '12', 'AM'],
    ['14:30', 'Home', '13:30', '01', 'PM'],
    ['14:30', 'End', '12:30', '12', 'PM'],
  ] as const)(
    'keeps AM/PM and announced 1..12 endpoints consistent on %s with %s in 12-hour mode',
    (initial, keyName, expectedWire, expectedDisplay, expectedPeriod) => {
      function Harness(): ReactElement {
        const [value, setValue] = useState<string>(initial);
        return (
          <>
            <TimeSegments {...timeProps} locale="en-US" value={value} onChange={setValue} />
            <output data-testid="time-value">{value}</output>
          </>
        );
      }
      render(<Harness />);
      const hours = screen.getByRole('spinbutton', { name: 'Hours' });
      fireEvent.keyDown(hours, { key: keyName });
      expect(screen.getByTestId('time-value').textContent).toBe(expectedWire);
      expect(hours.textContent).toBe(expectedDisplay);
      expect(screen.getByRole('button', { name: expectedPeriod })).toBeDefined();
    },
  );

  it('supports pointer steppers, digit typing, and clearing back to null while retaining focus in the group', () => {
    function Harness(): ReactElement {
      const [value, setValue] = useState<string | undefined>('09:30');
      return (
        <>
          <TimeSegments
            {...timeProps}
            locale="de"
            value={value}
            onChange={(next) => setValue(next)}
            onClear={() => setValue(undefined)}
          />
          <output data-testid="time-value">{value ?? 'null'}</output>
        </>
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Stunden erhöhen' }));
    expect(screen.getByTestId('time-value').textContent).toBe('10:30');

    const minutes = screen.getByRole('spinbutton', { name: 'Minuten' });
    fireEvent.keyDown(minutes, { key: '4' });
    fireEvent.keyDown(minutes, { key: '5' });
    expect(screen.getByTestId('time-value').textContent).toBe('10:45');

    const clearButton = screen.getByRole('button', { name: 'Uhrzeit löschen' });
    clearButton.focus();
    fireEvent.click(clearButton);
    expect(screen.getByTestId('time-value').textContent).toBe('null');
    expect(screen.queryByRole('button', { name: 'Uhrzeit löschen' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: 'Stunden' }));
  });
});
