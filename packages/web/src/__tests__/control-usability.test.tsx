// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField, useForm, useWizard } from '@azx-pbc/axiom-react';
import type {
  CompiledMessage,
  CompiledSchema,
  OptionPage,
  TimeslotValue,
} from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DatePicker,
  ErrorSummary,
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  SignatureCapture,
  TimeSegments,
  formCopy,
} from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';
import { mountControl, storedValue } from './control-harness.js';
import type { ControlFixture } from './control-harness.js';

afterEach(cleanup);

function msgMap(
  entries: Readonly<Record<string, string>>,
): Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> {
  return Object.fromEntries(
    Object.entries(entries).map(([key, text]) => [key, { en: message(text) }]),
  );
}

describe('percentage control display and suffixes', () => {
  it('never renders undefined% for an empty decimal or integer percentage', () => {
    const { container: dec } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      {
        initialValues: { f_value: null },
      },
    );
    expect(dec.textContent).not.toContain('undefined');
    expect(dec.querySelector('[data-value-display]')).toBeNull();
    cleanup();

    const { container: int } = mountControl(
      'percentage',
      { primitive: 'integer' },
      {
        initialValues: { f_value: null },
      },
    );
    expect(int.textContent).not.toContain('undefined');
    expect(int.querySelector('[data-value-display]')).toBeNull();
  });

  it('renders the % suffix and resolves aria-describedby for an integer-backed percentage', () => {
    const { container } = mountControl(
      'percentage',
      { primitive: 'integer' },
      {
        initialValues: { f_value: 45 },
      },
    );
    const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
    const suffix = container.querySelector<HTMLElement>(
      '[data-binding="f_value"] .ax-control-suffix',
    );
    expect(input).not.toBeNull();
    expect(suffix).not.toBeNull();
    expect(suffix?.textContent).toBe('%');
    expect(suffix?.id).toBe(`${input?.id ?? ''}-unit`);
    expect((input?.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(suffix?.id);
  });

  it('appends % in read-only output only for real values, never for empty or masked placeholders', () => {
    const computedEmpty = {
      schemaId: 'pct_computed_empty',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_value',
          primitive: 'decimal' as const,
          control: 'percentage' as const,
          labelKey: 'l.value',
        },
      ],
      rules: [
        {
          ruleId: 'r_compute',
          kind: 'compute' as const,
          scope: 'field' as const,
          fieldId: 'f_value',
          evaluateOn: 'client' as const,
          expr: { kind: 'literal' as const, domain: 'null' as const, value: null },
        },
      ],
      layout: [
        {
          kind: 'section' as const,
          titleKey: 'l.value',
          columns: 1,
          children: [{ kind: 'field' as const, fieldId: 'f_value', colSpan: 1 }],
        },
      ],
      messages: msgMap({ 'l.value': 'Share' }),
    } satisfies CompiledSchema;
    const { container: empty } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      {
        schema: computedEmpty,
        initialValues: { f_value: null },
      },
    );
    expect(empty.querySelector('[data-readonly="f_value"] bdi')?.textContent).toBe('—');
    cleanup();

    const { container: masked } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      {
        initialValues: { f_value: null },
        access: [{ fieldId: 'f_value', access: 'masked' }],
        maskedDisplay: { f_value: '••••' },
      },
    );
    expect(masked.querySelector('[data-readonly="f_value"] bdi')?.textContent).toBe('••••');
    cleanup();

    const computedReal: CompiledSchema = {
      ...computedEmpty,
      schemaId: 'pct_computed_real',
      rules: [
        {
          ruleId: 'r_compute',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_value',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'decimal', value: '25' },
        },
      ],
    };
    const { container: real } = mountControl(
      'percentage',
      { primitive: 'decimal' },
      {
        schema: computedReal,
        initialValues: { f_value: null },
      },
    );
    expect(real.querySelector('[data-readonly="f_value"] bdi')?.textContent).toBe('25%');
  });
});

describe('quantity stepper bounds and empty stepping', () => {
  const fixture: ControlFixture = {
    primitive: 'quantity',
    field: { units: ['kg', 'g'], scale: 0, minimum: 0, maximum: 10, step: 5 },
  };

  it('steps up from an empty quantity honoring minimum and step and disables at bounds', () => {
    const { container } = mountControl('quantity', fixture, {
      initialValues: { f_value: null },
    });
    const decrease = container.querySelector<HTMLButtonElement>(
      'button.ax-quantity-step[aria-label*="Decrease"]',
    );
    const increase = container.querySelector<HTMLButtonElement>(
      'button.ax-quantity-step[aria-label*="Increase"]',
    );
    expect(decrease).not.toBeNull();
    expect(increase).not.toBeNull();
    // From empty with minimum 0 and step 5: decrease is below minimum (disabled), increase steps to 5.
    expect(decrease?.disabled).toBe(true);
    expect(increase?.disabled).toBe(false);

    if (increase === null || decrease === null) throw new Error('missing quantity steppers');
    fireEvent.click(increase);
    expect(storedValue(container)).toEqual({ value: '5', unit: 'kg' });
    expect(decrease.disabled).toBe(false);
    expect(increase.disabled).toBe(false);

    fireEvent.click(increase);
    expect(storedValue(container)).toEqual({ value: '10', unit: 'kg' });
    expect(increase.disabled).toBe(true);
    expect(decrease.disabled).toBe(false);

    fireEvent.click(decrease);
    expect(storedValue(container)).toEqual({ value: '5', unit: 'kg' });
  });
});

describe('TimeSegments usability and guards', () => {
  const baseProps = {
    seconds: false,
    locale: 'en-US',
    disabled: false,
    readOnly: false,
    label: 'Start time',
    describedBy: undefined,
    invalid: false,
    required: false,
    onBlur: () => undefined,
  } as const;

  it('guards Home and End when readOnly and sets aria-valuemin=1 for 12-hour clocks', () => {
    const onChange = vi.fn();
    render(<TimeSegments {...baseProps} readOnly value="09:30" onChange={onChange} />);
    const hours = screen.getByRole('spinbutton', { name: 'Hours' });
    expect(hours.getAttribute('aria-valuemin')).toBe('1');
    expect(hours.getAttribute('aria-valuemax')).toBe('12');

    fireEvent.keyDown(hours, { key: 'Home' });
    fireEvent.keyDown(hours, { key: 'End' });
    fireEvent.keyDown(hours, { key: '5' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Increase/ })).toBeNull();
  });

  it('renders both colons for HH:MM:SS', () => {
    const { container } = render(
      <TimeSegments
        {...baseProps}
        locale="de"
        seconds
        value="14:05:30"
        onChange={() => undefined}
      />,
    );
    const separators = container.querySelectorAll('.ax-time-separator');
    expect(separators).toHaveLength(2);
    expect([...separators].map((node) => node.textContent)).toEqual([':', ':']);
  });

  it('supports pointer steppers, direct digit typing, and clearing back to null', () => {
    function Harness(): ReactElement {
      const [value, setValue] = useState<string | undefined>('09:30');
      return (
        <>
          <TimeSegments
            {...baseProps}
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

    fireEvent.click(screen.getByRole('button', { name: 'Uhrzeit löschen' }));
    expect(screen.getByTestId('time-value').textContent).toBe('null');
  });
});

describe('DatePicker and DateTimeEntry clearing, Enter commit, and instant bounds', () => {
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

  it('enforces compiled ISO instant bounds on the DateTimeEntry calendar and clears to null', () => {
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

  it('still supports direct DatePicker calls without onClear', () => {
    const setValue = vi.fn();
    render(
      <DatePicker
        controlId="d1"
        descriptionId={undefined}
        errorId="d1-err"
        label="Date"
        value="2026-09-01"
        setValue={setValue}
        required={false}
        invalid={false}
        disabled={false}
        readOnly={false}
        locale="en"
        minimum={undefined}
        maximum={undefined}
        onBlur={() => undefined}
      />,
    );
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '2026-09-05' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(setValue).toHaveBeenCalledWith('2026-09-05');
  });
});

describe('host-sourced radio control', () => {
  it('renders interactive radio inputs when all host options are available', async () => {
    const fixture: ControlFixture = {
      primitive: 'string',
      field: { optionSource: { kind: 'host', sourceId: 's_modes' } },
    };
    const { container } = mountControl('radio', fixture, {
      initialValues: { f_value: null },
      translate: (key) => ({ 'l.a': 'Standard', 'l.b': 'Express' })[key] ?? key,
      optionSources: {
        s_modes: async (): Promise<OptionPage> => ({
          items: [
            { value: 'std', labelKey: 'l.a' },
            { value: 'exp', labelKey: 'l.b' },
          ],
          nextCursor: null,
        }),
      },
    });
    await waitFor(() => {
      expect(screen.getAllByRole('radio')).toHaveLength(2);
    });
    // Legend names the group; no dangling external `<label htmlFor>` exists.
    expect(container.querySelector('[data-binding="f_value"] > label')).toBeNull();
    expect(container.querySelector('[data-readonly="f_value"]')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Express' }));
    expect(storedValue(container)).toBe('exp');
  });
});

describe('ErrorSummary jump-to-field across collapsed sections and wizard steps', () => {
  const COLLAPSIBLE_SCHEMA: CompiledSchema = {
    schemaId: 'collapsible_jump',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_notes', primitive: 'string', control: 'text', labelKey: 'l.notes' }],
    rules: [
      {
        ruleId: 'r_notes_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_notes',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.extra',
        columns: 1,
        collapsible: true,
        defaultExpanded: false,
        children: [{ kind: 'field', fieldId: 'f_notes', colSpan: 1 }],
      },
    ],
    messages: msgMap({ 'l.extra': 'Extra details', 'l.notes': 'Notes' }),
  };

  function SubmitTrigger(): ReactElement {
    const form = useForm();
    return (
      <button type="button" onClick={() => void form.handleSubmit(() => undefined)}>
        Submit
      </button>
    );
  }

  it('auto-expands a collapsed section and focuses the target on summary click and post-submit', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={COLLAPSIBLE_SCHEMA}
          initialValues={{ f_notes: null }}
          access={[{ fieldId: 'f_notes', access: 'read_write' }]}
          showErrors="always"
          idPrefix="col"
          idFactory={seededIdFactory('col')}
        >
          <ErrorSummary
            fields={COLLAPSIBLE_SCHEMA.fields}
            translate={(key) => ({ 'l.extra': 'Extra details', 'l.notes': 'Notes' })[key] ?? key}
          />
          <RenderedForm
            fields={COLLAPSIBLE_SCHEMA.fields}
            translate={(key) => ({ 'l.extra': 'Extra details', 'l.notes': 'Notes' })[key] ?? key}
          />
          <SubmitTrigger />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const toggle = screen.getByRole('button', { name: /Show Extra details/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    const link = screen.getByRole('link', { name: /Notes/ });
    fireEvent.click(link);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const notesInput = document.querySelector<HTMLInputElement>('[data-binding="f_notes"] input');
    expect(document.activeElement).toBe(notesInput);

    // Collapse again and verify post-submit focus auto-expands and focuses the invalid field.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(notesInput);
  });

  const WIZARD_SCHEMA: CompiledSchema = {
    schemaId: 'wizard_jump',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
      { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
    ],
    rules: [
      {
        ruleId: 'r_first_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_first',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
      {
        ruleId: 'r_second_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_second',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 's_one',
            titleKey: 'l.s1',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_first', colSpan: 1 }],
          },
          {
            kind: 'step',
            stepId: 's_two',
            titleKey: 'l.s2',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_second', colSpan: 1 }],
          },
        ],
      },
    ],
    messages: msgMap({
      'l.s1': 'Step one',
      'l.s2': 'Step two',
      'l.first': 'First name',
      'l.second': 'Second name',
    }),
  };

  function StepNav(): ReactElement {
    const wizard = useWizard();
    return (
      <button type="button" onClick={() => wizard.next()}>
        Next step
      </button>
    );
  }

  it('switches to a reachable wizard step and focuses the target control from ErrorSummary', () => {
    const labels: Readonly<Record<string, string>> = {
      'l.s1': 'Step one',
      'l.s2': 'Step two',
      'l.first': 'First name',
      'l.second': 'Second name',
    };
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={WIZARD_SCHEMA}
          initialValues={{ f_first: null, f_second: null }}
          access={[
            { fieldId: 'f_first', access: 'read_write' },
            { fieldId: 'f_second', access: 'read_write' },
          ]}
          showErrors="always"
          idPrefix="wiz"
          idFactory={seededIdFactory('wiz')}
        >
          <ErrorSummary fields={WIZARD_SCHEMA.fields} translate={(key) => labels[key] ?? key} />
          <RenderedForm fields={WIZARD_SCHEMA.fields} translate={(key) => labels[key] ?? key} />
          <StepNav />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    // Step 1 is currently blocked; clicking Step 2's summary link must not bypass gating.
    const secondLink = screen.getByRole('link', { name: /Second name/ });
    fireEvent.click(secondLink);
    expect(document.querySelector('[data-step="s_one"]')).not.toBeNull();

    // Fill Step 1 so Step 2 becomes reachable, then jump directly to Step 2 via the summary link.
    const firstInput = document.querySelector<HTMLInputElement>('[data-binding="f_first"] input');
    if (firstInput === null) throw new Error('missing f_first input');
    fireEvent.change(firstInput, { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('link', { name: /Second name/ }));
    expect(document.querySelector('[data-step="s_two"]')).not.toBeNull();
    const secondInput = document.querySelector<HTMLInputElement>('[data-binding="f_second"] input');
    expect(document.activeElement).toBe(secondInput);
  });
});

describe('repeating record row reordering', () => {
  const ROWS_SCHEMA: CompiledSchema = {
    schemaId: 'row_reorder',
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
    messages: msgMap({ 'l.rooms': 'Rooms', 'l.name': 'Room' }),
  };

  function RowsReader(): ReactElement {
    const field = useField('f_rooms');
    return <output data-testid="rooms">{JSON.stringify(field.value ?? null)}</output>;
  }

  it('reorders rows, keeps focus on the moved row action, and announces the move', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={ROWS_SCHEMA}
          initialValues={{ f_rooms: [{ f_name: 'Kitchen' }, { f_name: 'Garage' }] }}
          access={[
            { fieldId: 'f_rooms', access: 'read_write' },
            { fieldId: 'f_name', access: 'read_write' },
          ]}
          idPrefix="ord"
          idFactory={seededIdFactory('ord')}
        >
          <RenderedForm
            fields={ROWS_SCHEMA.fields}
            translate={(key) => ({ 'l.rooms': 'Rooms', 'l.name': 'Room' })[key] ?? key}
          />
          <RowsReader />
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
    expect(JSON.parse(screen.getByTestId('rooms').textContent ?? '[]')).toEqual([
      { f_name: 'Garage' },
      { f_name: 'Kitchen' },
    ]);
    // Garage reached index 0 so its up button is now disabled; focus falls back to Move Garage down.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Garage down' }));
    expect(document.querySelector('[data-rows-status]')?.textContent).toBe(
      'Garage is now at position 1 of 2.',
    );
  });

  it('omits move buttons when there is only one row or the list is read-only', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={ROWS_SCHEMA}
          initialValues={{ f_rooms: [{ f_name: 'Kitchen' }] }}
          access={[
            { fieldId: 'f_rooms', access: 'read_write' },
            { fieldId: 'f_name', access: 'read_write' },
          ]}
          idPrefix="single"
          idFactory={seededIdFactory('single')}
        >
          <RenderedForm
            fields={ROWS_SCHEMA.fields}
            translate={(key) => ({ 'l.rooms': 'Rooms', 'l.name': 'Room' })[key] ?? key}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: /Move / })).toBeNull();
  });
});

describe('SchedulePicker focus stability, controlId presence, and clearing', () => {
  const SLOT_A: TimeslotValue = {
    slotId: 's1',
    localDate: '2026-09-02',
    start: '2026-09-02T09:00:00.000Z',
    end: '2026-09-02T10:00:00.000Z',
  };
  const SLOT_B: TimeslotValue = {
    slotId: 's2',
    localDate: '2026-09-03',
    start: '2026-09-03T11:00:00.000Z',
    end: '2026-09-03T12:00:00.000Z',
  };
  const fixture: ControlFixture = {
    primitive: 'timeslot',
    field: { optionSource: { kind: 'host', sourceId: 's_slot' } },
  };

  it('keeps controlId mounted while loading and clears selection to null', async () => {
    let resolvePage: ((page: OptionPage) => void) | undefined;
    const { container } = mountControl('timeslot', fixture, {
      initialValues: { f_value: null },
      optionSources: {
        s_slot: () =>
          new Promise<OptionPage>((resolve) => {
            resolvePage = resolve;
          }),
      },
    });
    const labelFor = container.querySelector('label.ax-label')?.getAttribute('for') ?? '';
    expect(labelFor).not.toBe('');
    expect(document.getElementById(labelFor)).not.toBeNull();

    await waitFor(() => {
      expect(resolvePage).toBeDefined();
    });
    await act(async () => {
      resolvePage?.({
        items: [
          { labelKey: '', value: SLOT_A },
          { labelKey: '', value: SLOT_B },
        ],
        nextCursor: null,
      });
    });

    await waitFor(() => {
      expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    });
    expect(document.getElementById(labelFor)?.getAttribute('role')).toBe('listbox');

    // Selecting a different day keeps DayPicker mounted (same button element stays in DOM and focused).
    const day3 = screen.getByRole('button', { name: /^3, / });
    day3.focus();
    fireEvent.click(day3);
    expect(day3.isConnected).toBe(true);
    expect(document.activeElement).toBe(day3);

    // Choose a slot, then clear it back to null.
    const option = within(container).getByRole('option');
    fireEvent.click(option);
    expect(storedValue(container)).toEqual(SLOT_B);

    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(storedValue(container)).toBeNull();
  });
});

describe('composite onBlur guard and MediaEntry valid ARIA', () => {
  it('does not trigger touched validation while tabbing inside composite groups', () => {
    const schema: CompiledSchema = {
      schemaId: 'composite_blur',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_addr', primitive: 'address', control: 'address', labelKey: 'l.addr' },
        { fieldId: 'f_loc', primitive: 'coordinate', control: 'map', labelKey: 'l.loc' },
        {
          fieldId: 'f_radio',
          primitive: 'string',
          control: 'radio',
          labelKey: 'l.radio',
          options: [
            { code: 'a', labelKey: 'l.a' },
            { code: 'b', labelKey: 'l.b' },
          ],
        },
        {
          fieldId: 'f_check',
          primitive: 'array',
          control: 'multiselect',
          labelKey: 'l.check',
          items: { primitive: 'string' },
          options: [
            { code: 'a', labelKey: 'l.a' },
            { code: 'b', labelKey: 'l.b' },
          ],
        },
        {
          fieldId: 'f_rank',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.rank',
          items: { primitive: 'string' },
          options: [
            { code: 'a', labelKey: 'l.a' },
            { code: 'b', labelKey: 'l.b' },
          ],
        },
        { fieldId: 'f_bool', primitive: 'boolean', control: 'radio', labelKey: 'l.bool' },
        {
          fieldId: 'f_photos',
          primitive: 'array',
          control: 'tags',
          labelKey: 'l.photos',
          items: { primitive: 'media_ref' },
          minItems: 1,
        },
      ],
      rules: ['f_addr', 'f_loc', 'f_radio', 'f_check', 'f_rank', 'f_bool'].map((fieldId) => ({
        ruleId: `req_${fieldId}`,
        kind: 'required' as const,
        scope: 'field' as const,
        fieldId,
        evaluateOn: 'client' as const,
        expr: { kind: 'literal' as const, domain: 'boolean' as const, value: true },
      })),
      layout: [
        {
          kind: 'section',
          titleKey: 'l.addr',
          columns: 1,
          children: ['f_addr', 'f_loc', 'f_radio', 'f_check', 'f_rank', 'f_bool', 'f_photos'].map(
            (fieldId) => ({
              kind: 'field' as const,
              fieldId,
              colSpan: 1,
            }),
          ),
        },
      ],
      messages: msgMap({
        'l.addr': 'Address',
        'l.loc': 'Location',
        'l.radio': 'Choice',
        'l.check': 'Checks',
        'l.rank': 'Ranking',
        'l.bool': 'Confirm',
        'l.photos': 'Photos',
        'l.a': 'Alpha',
        'l.b': 'Beta',
      }),
    };
    const { container } = render(
      <HostActionsContext.Provider value={{ captureMedia: async () => undefined }}>
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={schema}
            initialValues={{
              f_addr: null,
              f_loc: null,
              f_radio: null,
              f_check: null,
              f_rank: null,
              f_bool: null,
              f_photos: [],
            }}
            access={schema.fields.map((field) => ({
              fieldId: field.fieldId,
              access: 'read_write',
            }))}
            showErrors="touched"
            idPrefix="blur"
            idFactory={seededIdFactory('blur')}
          >
            <RenderedForm fields={schema.fields} translate={(key) => key} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );

    const checkComposite = (fieldId: string): void => {
      const wrapper = container.querySelector<HTMLElement>(`[data-binding="${fieldId}"]`);
      if (wrapper === null) throw new Error(`missing ${fieldId}`);
      const focusables = [...wrapper.querySelectorAll<HTMLElement>('input, select, button')];
      expect(focusables.length, fieldId).toBeGreaterThanOrEqual(2);
      const first = focusables[0];
      const second = focusables[1];
      if (first === undefined || second === undefined) throw new Error('missing focusables');

      // Tabbing within the same fieldset must not reveal touched errors prematurely.
      fireEvent.focusOut(first, { relatedTarget: second });
      expect(wrapper.querySelector('.ax-error'), `${fieldId} internal blur`).toBeNull();

      // Leaving the fieldset reveals the touched error.
      fireEvent.focusOut(second, { relatedTarget: document.body });
      expect(wrapper.querySelector('.ax-error'), `${fieldId} external blur`).not.toBeNull();
    };

    for (const fieldId of ['f_addr', 'f_loc', 'f_radio', 'f_check', 'f_bool']) {
      checkComposite(fieldId);
    }
    // Rank starts with 1 select when empty; verify blurring between fieldset and select stays clean.
    const rankWrapper = container.querySelector<HTMLElement>('[data-binding="f_rank"]');
    const rankFieldset = rankWrapper?.querySelector('fieldset');
    const rankSelect = rankWrapper?.querySelector('select');
    if (rankFieldset == null || rankSelect == null) throw new Error('missing rank elements');
    fireEvent.focusOut(rankFieldset, { relatedTarget: rankSelect });
    expect(rankWrapper?.querySelector('.ax-error')).toBeNull();
    fireEvent.focusOut(rankSelect, { relatedTarget: document.body });
    expect(rankWrapper?.querySelector('.ax-error')).not.toBeNull();

    // MediaListEntry: moving focus between fieldset and Attach button must not trigger premature blur.
    const photosWrapper = container.querySelector<HTMLElement>('[data-binding="f_photos"]');
    const photosFieldset = photosWrapper?.querySelector('fieldset');
    const photosButton = photosWrapper?.querySelector('button');
    if (photosFieldset == null || photosButton == null) throw new Error('missing photos elements');
    fireEvent.focusOut(photosFieldset, { relatedTarget: photosButton });
    expect(photosWrapper?.querySelector('.ax-error')).toBeNull();
    fireEvent.focusOut(photosButton, { relatedTarget: document.body });
    expect(photosWrapper?.querySelector('.ax-error')).not.toBeNull();
  });

  it('omits aria-invalid on generic action wrappers in MediaEntry', () => {
    const schema: CompiledSchema = {
      schemaId: 'media_aria',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture', labelKey: 'l.p' },
      ],
      rules: [
        {
          ruleId: 'r_p',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_photo',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.p',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_photo', colSpan: 1 }],
        },
      ],
      messages: msgMap({ 'l.p': 'Photo' }),
    };
    const { container } = render(
      <HostActionsContext.Provider value={{ captureMedia: async () => undefined }}>
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={schema}
            initialValues={{ f_photo: null }}
            access={[{ fieldId: 'f_photo', access: 'read_write' }]}
            showErrors="always"
            idPrefix="m"
            idFactory={seededIdFactory('m')}
          >
            <RenderedForm fields={schema.fields} translate={() => 'Photo'} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );
    const actions = container.querySelector('[data-binding="f_photo"] .ax-actions');
    expect(actions).not.toBeNull();
    expect(actions?.hasAttribute('aria-invalid')).toBe(false);
    expect(
      container.querySelector('[data-binding="f_photo"] output')?.getAttribute('aria-invalid'),
    ).toBe('true');
  });
});

describe('SignatureCapture responsive canvas sizing', () => {
  it('scales canvas width and 8:3 height to match a narrow container', () => {
    const originalRO = globalThis.ResizeObserver;
    let resizeCallback: (() => void) | undefined;
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(320);
    try {
      const { container } = render(
        <SignatureCapture name="Consent" store={async () => undefined} />,
      );
      const canvas = container.querySelector<HTMLCanvasElement>('canvas[data-signature-canvas]');
      expect(canvas).not.toBeNull();
      expect(canvas?.style.width).toBe('320px');
      expect(canvas?.style.height).toBe('120px');

      // Resize narrower and verify ResizeObserver updates cleanly.
      clientWidthSpy.mockReturnValue(240);
      act(() => {
        resizeCallback?.();
      });
      expect(canvas?.style.width).toBe('240px');
      expect(canvas?.style.height).toBe('90px');
    } finally {
      clientWidthSpy.mockRestore();
      globalThis.ResizeObserver = originalRO;
    }
  });
});
