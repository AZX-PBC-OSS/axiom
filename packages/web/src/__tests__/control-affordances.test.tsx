// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { ValueDisplay } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  OptionPage,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { FormCopy, HostActions } from '@azx-pbc/axiom-web';
import { messagesOf } from './compiled-message.js';

/**
 * The control-level findings from the adapter audit, one case each.
 *
 * Every assertion reads the record through `useField` or a real DOM relation (a name, a role, a
 * focus target), never the markup agreeing with itself: the findings were wrong writes, lost
 * focus and controls that collapsed into one another, and a snapshot would agree with all three.
 */

afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

function schemaOf(
  field: CompiledField,
  labels: Readonly<Record<string, string>>,
  rules: readonly CompiledRule[],
): CompiledSchema {
  return {
    schemaId: `findings_${field.fieldId}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    ...(rules.length === 0 ? {} : { rules }),
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: field.fieldId, colSpan: 1 }],
      },
    ],
    messages: messagesOf({ ...labels, 'l.section': 'Record' }),
  };
}

interface MountOptions {
  readonly field: CompiledField;
  readonly initial?: WireValue;
  readonly rules?: readonly CompiledRule[];
  readonly access?: 'read_write' | 'read_only';
  readonly redacted?: readonly string[];
  readonly actions?: HostActions;
  readonly labels?: Readonly<Record<string, string>>;
  readonly locale?: string;
  readonly copy?: FormCopy;
  readonly valueDisplay?: ValueDisplay;
}

/** The stored value, so a test reads the record rather than the markup that agrees with it. */
function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return (
    <output data-testid={`value:${fieldId}`}>{canonicalizeRestricted(field.value ?? null)}</output>
  );
}

function mount(options: MountOptions): HTMLElement {
  const {
    field,
    initial = null,
    rules = [],
    access = 'read_write',
    redacted,
    actions = {},
    labels = {},
    locale,
    copy,
    valueDisplay,
  } = options;
  const compiled = schemaOf(field, labels, rules);
  const { container } = render(
    <FormCopyContext.Provider value={copy ?? formCopy(locale)}>
      <HostActionsContext.Provider value={actions}>
        <FormProvider
          compiled={compiled}
          initialValues={{ [field.fieldId]: initial }}
          access={[{ fieldId: field.fieldId, access }]}
          showErrors="always"
          idPrefix="findings"
          idFactory={seededIdFactory('findings')}
          {...(redacted === undefined
            ? {}
            : { redacted: redacted.map((fieldId) => ({ fieldId })) })}
          {...(valueDisplay === undefined ? {} : { valueDisplay })}
        >
          <RenderedForm
            fields={compiled.fields}
            translate={(key) => labels[key] ?? key}
            {...(locale === undefined ? {} : { locale })}
          />
          <FieldValueReader fieldId={field.fieldId} />
        </FormProvider>
      </HostActionsContext.Provider>
    </FormCopyContext.Provider>,
  );
  return container;
}

/** The record as the value reader serialised it, parsed without asserting its shape. */
function stored(container: HTMLElement, fieldId: string): unknown {
  const output = container.querySelector(`[data-testid="value:${fieldId}"]`);
  if (output === null) throw new Error('no value output');
  const parsed: unknown = JSON.parse(output.textContent ?? 'null');
  return parsed;
}

function element<T extends Element>(container: HTMLElement, selector: string): T {
  const found = container.querySelector<T>(selector);
  if (found === null) throw new Error(`no element for ${selector}`);
  return found;
}

function focusedLabel(): string | null {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.getAttribute('aria-label') : null;
}

function statusText(container: HTMLElement): string {
  return element<HTMLElement>(container, '[data-rank-status]').textContent ?? '';
}

const SLOT_A: TimeslotValue = {
  slotId: 'slot-a',
  localDate: '2026-09-01',
  start: '2026-09-01T09:00:00.000Z',
  end: '2026-09-01T10:00:00.000Z',
};
const SLOT_B: TimeslotValue = {
  slotId: 'slot-b',
  localDate: '2026-09-01',
  start: '2026-09-01T10:00:00.000Z',
  end: '2026-09-01T11:00:00.000Z',
};

const TIMESLOT_FIELD: CompiledField = {
  fieldId: 'f_slot',
  primitive: 'timeslot',
  control: 'timeslot',
  labelKey: 'l.slot',
  optionSource: { kind: 'host', sourceId: 's_slot' },
};

describe('a placeholder is a no-choice gesture', () => {
  it('clears a timeslot instead of selecting the first slot', async () => {
    const page: OptionPage = {
      items: [
        { labelKey: '', value: SLOT_A },
        { labelKey: '', value: SLOT_B },
      ],
      nextCursor: null,
    };
    const compiled = schemaOf(TIMESLOT_FIELD, { 'l.slot': 'Slot' }, []);
    const { container } = render(
      <HostActionsContext.Provider value={{ nativeTimeslot: true }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_slot: null }}
          access={[{ fieldId: 'f_slot', access: 'read_write' }]}
          optionSources={{ s_slot: async () => page }}
          idPrefix="times"
          idFactory={seededIdFactory('times')}
        >
          <RenderedForm fields={compiled.fields} translate={(key) => key} />
          <FieldValueReader fieldId="f_slot" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const select = element<HTMLSelectElement>(container, '[data-binding="f_slot"] select');
    // The picker is disabled while its first page is in flight; the domain has to arrive first.
    await waitFor(() => expect(select.options).toHaveLength(3));
    fireEvent.change(select, { target: { value: '1' } });
    expect(stored(container, 'f_slot')).toEqual(SLOT_B);
    // The placeholder shares the empty value with no slot: `Number('')` is `0`, so choosing the
    // placeholder used to book the first slot. It must clear the choice instead.
    fireEvent.change(select, { target: { value: '' } });
    expect(stored(container, 'f_slot')).toBeNull();
    expect(select.value).toBe('');
  });

  it('appends nothing when the rank picker’s "add" placeholder is chosen', () => {
    const field: CompiledField = {
      fieldId: 'f_rank',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.rank',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'alpha', labelKey: 'l.alpha' },
        { code: 'beta', labelKey: 'l.beta' },
      ],
    };
    const container = mount({
      field,
      initial: ['alpha'],
      labels: { 'l.rank': 'Rank them', 'l.alpha': 'Alpha', 'l.beta': 'Beta' },
    });
    const picker = element<HTMLSelectElement>(container, 'select.ax-control--rank');
    fireEvent.change(picker, { target: { value: '' } });
    expect(stored(container, 'f_rank')).toEqual(['alpha']);
    // The placeholder is still the picker's value: the no-op left the stored value visible.
    expect(picker.value).toBe('');
    expect(picker.getAttribute('aria-label')).toBe('Add an option to Rank them');
  });

  it('clears an optional select instead of leaving it unclearable', () => {
    const field: CompiledField = {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.choice',
      options: [
        { code: 'a', labelKey: 'l.a' },
        { code: 'b', labelKey: 'l.b' },
      ],
    };
    const container = mount({
      field,
      initial: 'a',
      labels: { 'l.choice': 'Choice', 'l.a': 'A', 'l.b': 'B' },
    });
    const select = element<HTMLSelectElement>(container, '[data-binding="f_choice"] select');
    fireEvent.change(select, { target: { value: '' } });
    expect(stored(container, 'f_choice')).toBeNull();
  });
});

const RANK_FIELD: CompiledField = {
  fieldId: 'f_rank',
  primitive: 'array',
  control: 'rank',
  labelKey: 'l.rank',
  rowKey: { mode: 'assigned' },
  items: { primitive: 'string' },
  options: [
    { code: 'alpha', labelKey: 'l.alpha' },
    { code: 'beta', labelKey: 'l.beta' },
    { code: 'gamma', labelKey: 'l.gamma' },
  ],
};

const RANK_LABELS = {
  'l.rank': 'Rank them',
  'l.alpha': 'Alpha',
  'l.beta': 'Beta',
  'l.gamma': 'Gamma',
};

describe('a rank writes the order and keeps the keyboard in place', () => {
  it('focuses the moved row’s handle and announces its new position', () => {
    const container = mount({ field: RANK_FIELD, initial: ['alpha', 'beta'], labels: RANK_LABELS });
    const down = element<HTMLButtonElement>(container, 'button[aria-label="Move Alpha down"]');
    down.focus();
    fireEvent.click(down);
    expect(stored(container, 'f_rank')).toEqual(['beta', 'alpha']);
    // Alpha is now last, so its "down" handle is disabled; the same row's "up" handle takes the
    // keyboard rather than `<body>`, which is where a remount would have dropped it.
    expect(focusedLabel()).toBe('Move Alpha up');
    expect(statusText(container)).toBe('Alpha is now at position 2 of 2.');
  });

  it('focuses the next row after a removal and announces how many remain', () => {
    const container = mount({
      field: RANK_FIELD,
      initial: ['alpha', 'beta', 'gamma'],
      labels: RANK_LABELS,
    });
    const remove = element<HTMLButtonElement>(container, 'button[aria-label="Remove Beta"]');
    remove.focus();
    fireEvent.click(remove);
    expect(stored(container, 'f_rank')).toEqual(['alpha', 'gamma']);
    expect(focusedLabel()).toBe('Remove Gamma');
    expect(statusText(container)).toBe('Beta removed. 2 options remain.');
  });

  it('focuses the add picker when the last row is removed', () => {
    const container = mount({ field: RANK_FIELD, initial: ['alpha'], labels: RANK_LABELS });
    fireEvent.click(element<HTMLButtonElement>(container, 'button[aria-label="Remove Alpha"]'));
    expect(stored(container, 'f_rank')).toEqual([]);
    expect(focusedLabel()).toBe('Add an option to Rank them');
    expect(statusText(container)).toBe('Alpha removed. No options remain.');
  });
});

describe('a quantity names the two controls it paints', () => {
  const field: CompiledField = {
    fieldId: 'f_area',
    primitive: 'quantity',
    control: 'quantity',
    labelKey: 'l.area',
    units: ['sqm', 'lm'],
    scale: 0,
  };

  it('gives the amount and the unit distinct names joined to the field label', () => {
    const container = mount({
      field,
      initial: { value: '1200', unit: 'sqm' },
      labels: { 'l.area': 'Area' },
    });
    const amount = element<HTMLInputElement>(container, '[data-binding="f_area"] input');
    const unit = element<HTMLSelectElement>(container, '[data-binding="f_area"] select');
    expect(amount.getAttribute('aria-label')).toBe('Area, amount');
    expect(unit.getAttribute('aria-label')).toBe('Area, unit');
    expect(amount.getAttribute('aria-label')).not.toBe(unit.getAttribute('aria-label'));
    // Both steppers are named for the field they step, not by a bare symbol.
    expect(screen.getByRole('button', { name: 'Decrease Area' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Increase Area' })).toBeDefined();
  });

  it('states the unit beside the amount and steps a whole quantity', () => {
    const container = mount({
      field,
      initial: { value: '1200', unit: 'sqm' },
      labels: { 'l.area': 'Area' },
    });
    const display = element<HTMLElement>(container, '[data-binding="f_area"] [data-value-display]');
    expect(display.textContent).toBe('1,200 sqm');
    fireEvent.click(screen.getByRole('button', { name: 'Increase Area' }));
    expect(stored(container, 'f_area')).toEqual({ value: '1201', unit: 'sqm' });
    expect(
      element<HTMLElement>(container, '[data-binding="f_area"] [data-value-display]').textContent,
    ).toBe('1,201 sqm');
  });
});

const PICK_LABELS = { 'l.pick': 'Pick one', 'l.alpha': 'Alpha', 'l.beta': 'Beta' };

const PICK_OPTIONS = [
  { code: 'alpha', labelKey: 'l.alpha' },
  { code: 'beta', labelKey: 'l.beta' },
];

describe('a declared control paints its own affordance', () => {
  it('paints a non-boolean radio as native radios with one name and a legend', () => {
    const container = mount({
      field: {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.pick',
        options: PICK_OPTIONS,
      },
      initial: 'alpha',
      labels: PICK_LABELS,
    });
    expect(container.querySelector('[data-binding="f_pick"] select')).toBeNull();
    const group = element<HTMLFieldSetElement>(container, '[data-binding="f_pick"] fieldset');
    expect(group.querySelector('legend')?.textContent).toBe('Pick one');
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((radio) => radio.value)).toEqual(['alpha', 'beta']);
    expect(radios.map((radio) => radio.name)).toEqual(['findings-f_pick', 'findings-f_pick']);
    const beta = radios[1];
    if (beta === undefined) throw new Error('the radio group painted one option');
    fireEvent.click(beta);
    expect(stored(container, 'f_pick')).toBe('beta');
  });

  it('paints a combobox as a filtering listbox that writes only a chosen option', () => {
    const container = mount({
      field: {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'combobox',
        labelKey: 'l.pick',
        options: PICK_OPTIONS,
      },
      initial: 'alpha',
      labels: PICK_LABELS,
    });
    expect(container.querySelector('[data-binding="f_pick"] select')).toBeNull();
    const input = element<HTMLInputElement>(container, '[data-binding="f_pick"] input');
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const options = [
      ...container.querySelectorAll<HTMLElement>('[data-binding="f_pick"] [role="option"]'),
    ];
    expect(options.map((option) => option.textContent)).toEqual(['Alpha', 'Beta']);
    // A prefix narrows the domain but writes nothing: only Enter on an option chooses a value.
    fireEvent.change(input, { target: { value: 'Bet' } });
    expect(stored(container, 'f_pick')).toBe('alpha');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(stored(container, 'f_pick')).toBe('beta');
    expect(input.value).toBe('Beta');
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('paints a rating as a radio group of stars, not a dropdown', () => {
    const container = mount({
      field: {
        fieldId: 'f_rate',
        primitive: 'integer',
        control: 'rating',
        labelKey: 'l.rate',
        options: [
          { code: 1, labelKey: 'l.one' },
          { code: 2, labelKey: 'l.two' },
        ],
      },
      initial: 1,
      labels: { 'l.rate': 'Rate it', 'l.one': '1', 'l.two': '2' },
    });
    expect(container.querySelector('[data-binding="f_rate"] select')).toBeNull();
    const group = element<HTMLFieldSetElement>(container, '[data-binding="f_rate"] fieldset');
    expect(group.querySelector('legend')?.textContent).toBe('Rate it');
    expect(group.querySelectorAll('.ax-rating-star')).toHaveLength(2);
    const two = element<HTMLInputElement>(group, 'input[type="radio"][value="2"]');
    fireEvent.click(two);
    expect(stored(container, 'f_rate')).toBe(2);
  });
});

describe('a number states its domain', () => {
  it('groups money and states its currency', () => {
    const container = mount({
      field: {
        fieldId: 'f_price',
        primitive: 'money',
        control: 'money',
        labelKey: 'l.price',
        currency: 'AUD',
        scale: 2,
      },
      initial: { minor: '120000', currency: 'AUD', scale: 2 },
      labels: { 'l.price': 'Price' },
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_price"] input');
    // The entry keeps the canonical spelling the buffer reads; the domain lives beside it.
    expect(input.value).toBe('1,200.00');
    const currency = element<HTMLElement>(container, '[data-binding="f_price"] .ax-money-prefix');
    expect(currency.textContent).toBe('$');
    expect(currency.getAttribute('aria-hidden')).toBeNull();
    expect(input.getAttribute('aria-describedby') ?? '').toContain(`${input.id}-currency`);
    const formatted =
      element<HTMLElement>(container, '[data-binding="f_price"] [data-value-display]')
        .textContent ?? '';
    // The copy layer's own output: `$` before the amount with no gap, exactly as `formCopy`
    // renders the same wire value.
    expect(formatted).toBe('$1,200.00');
  });

  it('describes the committed amount with the port the provider was given', () => {
    const container = mount({
      field: {
        fieldId: 'f_price',
        primitive: 'money',
        control: 'money',
        labelKey: 'l.price',
        currency: 'AUD',
        scale: 2,
      },
      initial: { minor: '120000', currency: 'AUD', scale: 2 },
      labels: { 'l.price': 'Price' },
      valueDisplay: (value) =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? 'A$1,200.00'
          : undefined,
    });

    expect(
      element<HTMLElement>(container, '[data-binding="f_price"] [data-value-display]').textContent,
    ).toBe('A$1,200.00');
    // The mark beside the entry still comes from the copy layer's table: the port words the
    // amount, it does not restate the currency placement.
    expect(
      element<HTMLElement>(container, '[data-binding="f_price"] .ax-money-prefix').textContent,
    ).toBe('$');
  });

  it('places and groups a money amount exactly as the copy layer does', () => {
    const container = mount({
      field: {
        fieldId: 'f_price',
        primitive: 'money',
        control: 'money',
        labelKey: 'l.price',
        currency: 'EUR',
        scale: 2,
      },
      initial: { minor: '120000', currency: 'EUR', scale: 2 },
      labels: { 'l.price': 'Price' },
      locale: 'es',
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_price"] input');
    const marker = element<HTMLElement>(container, '[data-binding="f_price"] .ax-money-prefix');
    // Spanish writes the mark after the amount, so the span follows the entry and carries the
    // same no-break gap `formCopy` prints.
    expect(marker.previousElementSibling).toBe(input);
    expect(marker.textContent).toBe('\u00A0€');
    expect(
      element<HTMLElement>(container, '[data-binding="f_price"] [data-value-display]').textContent,
    ).toBe('1200,00\u00A0€');
  });

  it('places a code it has no symbol for on the locale side with its gap', () => {
    const cases = [
      { locale: 'en', display: 'XYZ\u00A01,200.00', mark: 'XYZ\u00A0', side: 'before' },
      { locale: 'es', display: '1200,00\u00A0XYZ', mark: '\u00A0XYZ', side: 'after' },
    ] as const;
    for (const { locale, display, mark, side } of cases) {
      cleanup();
      const container = mount({
        field: {
          fieldId: 'f_price',
          primitive: 'money',
          control: 'money',
          labelKey: 'l.price',
          currency: 'XYZ',
          scale: 2,
        },
        initial: { minor: '120000', currency: 'XYZ', scale: 2 },
        labels: { 'l.price': 'Price' },
        locale,
      });
      const input = element<HTMLInputElement>(container, '[data-binding="f_price"] input');
      const marker = element<HTMLElement>(container, '[data-binding="f_price"] .ax-money-prefix');
      expect(marker.textContent).toBe(mark);
      expect(marker.textContent?.trim()).not.toBe('');
      expect(side === 'before' ? marker.nextElementSibling : marker.previousElementSibling).toBe(
        input,
      );
      expect(
        element<HTMLElement>(container, '[data-binding="f_price"] [data-value-display]')
          .textContent,
      ).toBe(display);
    }
  });

  it('honours a host copy for the value and sign, packaging only the affix', () => {
    const custom: FormCopy = {
      ...formCopy('en'),
      display: () => 'CUSTOM',
      percentageSign: () => '％',
    };
    const money = mount({
      field: {
        fieldId: 'f_price',
        primitive: 'money',
        control: 'money',
        labelKey: 'l.price',
        currency: 'AUD',
        scale: 2,
      },
      initial: { minor: '120000', currency: 'AUD', scale: 2 },
      labels: { 'l.price': 'Price' },
      copy: custom,
    });
    expect(
      element<HTMLElement>(money, '[data-binding="f_price"] [data-value-display]').textContent,
    ).toBe('CUSTOM');
    // A custom display that does not expose placement still gets the packaged marker rather
    // than an unexplained amount; the value text above remains the host's.
    expect(
      element<HTMLElement>(money, '[data-binding="f_price"] .ax-money-prefix').textContent,
    ).toBe('$');

    cleanup();
    const share = mount({
      field: {
        fieldId: 'f_share',
        primitive: 'decimal',
        control: 'percentage',
        labelKey: 'l.share',
      },
      initial: '12.5',
      labels: { 'l.share': 'Share' },
      copy: custom,
    });
    expect(
      element<HTMLElement>(share, '[data-binding="f_share"] [data-value-display]').textContent,
    ).toBe('12.5％');
    expect(
      element<HTMLElement>(share, '[data-binding="f_share"] .ax-control-suffix').textContent,
    ).toBe('％');
  });

  it.each([
    { locale: 'pt', currency: 'EUR', mark: '€\u00A0' },
    { locale: 'en', currency: 'XYZ', mark: 'XYZ\u00A0' },
  ] as const)(
    'keeps the packaged prefix gap in $locale when a custom display cannot expose placement',
    ({ locale, currency, mark }) => {
      const custom: FormCopy = { ...formCopy(locale), display: () => 'CUSTOM' };
      const container = mount({
        field: {
          fieldId: 'f_price',
          primitive: 'money',
          control: 'money',
          labelKey: 'l.price',
          currency,
          scale: 2,
        },
        initial: { minor: '120000', currency, scale: 2 },
        labels: { 'l.price': 'Price' },
        locale,
        copy: custom,
      });

      expect(
        element<HTMLElement>(container, '[data-binding="f_price"] .ax-money-prefix').textContent,
      ).toBe(mark);
      expect(
        element<HTMLElement>(container, '[data-binding="f_price"] [data-value-display]')
          .textContent,
      ).toBe('CUSTOM');
    },
  );

  it('shows the percentage sign beside and inside the entry’s description', () => {
    const container = mount({
      field: {
        fieldId: 'f_share',
        primitive: 'decimal',
        control: 'percentage',
        labelKey: 'l.share',
      },
      initial: '12.5',
      labels: { 'l.share': 'Share' },
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_share"] input');
    const suffix = element<HTMLElement>(container, '[data-binding="f_share"] .ax-control-suffix');
    expect(suffix.textContent).toBe('%');
    expect(input.getAttribute('aria-describedby') ?? '').toContain(`${input.id}-unit`);
    expect(
      element<HTMLElement>(container, '[data-binding="f_share"] [data-value-display]').textContent,
    ).toBe('12.5%');
  });
});

describe('the accessible relations a control carries', () => {
  it('describes a control by its hint and its failure together', () => {
    const field: CompiledField = {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.note',
      descriptionKey: 'l.help',
    };
    const container = mount({
      field,
      initial: null,
      labels: { 'l.note': 'Note', 'l.help': 'Help text' },
      rules: [
        {
          ruleId: 'r_note',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: TRUE,
        },
      ],
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_note"] input');
    const hint = element<HTMLElement>(container, '[data-binding="f_note"] p.ax-hint');
    const error = element<HTMLElement>(container, '[data-binding="f_note"] .ax-error');
    const errorGroup = error.parentElement;
    if (errorGroup === null) throw new Error('the failure has no group');
    const describedBy = (input.getAttribute('aria-describedby') ?? '').split(' ');
    // The hint stays announced when the field fails: it is exactly when the reader needs it.
    expect(describedBy).toContain(hint.id);
    expect(describedBy).toContain(errorGroup.id);
    expect(container.querySelector(`[id="${hint.id}"]`)).not.toBeNull();
    expect(container.querySelector(`[id="${errorGroup.id}"]`)).not.toBeNull();
  });

  it('makes a read-only value focusable and names the deferral beside it', () => {
    const field: CompiledField = {
      fieldId: 'f_where',
      primitive: 'string',
      control: 'address',
      labelKey: 'l.where',
      descriptionKey: 'l.help',
    };
    const container = mount({
      field,
      initial: null,
      access: 'read_only',
      redacted: ['f_where'],
      labels: { 'l.where': 'Where', 'l.help': 'Help text' },
    });
    const output = element<HTMLOutputElement>(container, '[data-binding="f_where"] output');
    expect(output.getAttribute('tabindex')).toBe('-1');
    output.focus();
    expect(document.activeElement).toBe(output);
    const describedBy = (output.getAttribute('aria-describedby') ?? '').split(' ');
    const note = element<HTMLElement>(container, '[data-binding="f_where"] [data-deferred-note]');
    expect(describedBy).toContain(note.id);
    const hint = element<HTMLElement>(container, '[data-binding="f_where"] p.ax-hint');
    expect(describedBy).toContain(hint.id);
  });
});

describe('the catalogue words for the new affordances', () => {
  const LOCALES = ['en', 'es', 'pt', 'ar', 'fr'] as const;

  it('carries every new sentence in every fixture locale', () => {
    for (const locale of LOCALES) {
      const copy = formCopy(locale);
      expect(copy.quantityAmount('Area').length).toBeGreaterThan(0);
      expect(copy.quantityUnit('Area').length).toBeGreaterThan(0);
      expect(copy.quantityStep('Area', 'increase').length).toBeGreaterThan(0);
      expect(copy.quantityStep('Area', 'decrease').length).toBeGreaterThan(0);
      expect(copy.percentageSign().length).toBeGreaterThan(0);
      expect(copy.rankAddTo('Rank them')).toContain('Rank them');
      expect(copy.rankMoved('Alpha', 2, 3)).toContain('Alpha');
      expect(copy.rankRemoved('Alpha', 0).length).toBeGreaterThan(0);
    }
    // The Spanish and Arabic catalogues own their words rather than falling back to English.
    expect(formCopy('es').quantityUnit('Area')).not.toBe(formCopy('en').quantityUnit('Area'));
    expect(formCopy('ar').quantityUnit('Area')).not.toBe(formCopy('en').quantityUnit('Area'));
    expect(formCopy('ar').percentageSign()).not.toBe(formCopy('en').percentageSign());
  });
});

describe('an integer states and honours its declared bounds', () => {
  const field: CompiledField = {
    fieldId: 'f_count',
    primitive: 'integer',
    control: 'integer',
    labelKey: 'l.count',
    minimum: 0,
    maximum: 10,
  };
  const labels = { 'l.count': 'Count' };

  it('puts the bounds on the input and states them in words', () => {
    const container = mount({ field, initial: 3, labels });
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    expect(input.getAttribute('min')).toBe('0');
    expect(input.getAttribute('max')).toBe('10');
    const bounds = element<HTMLElement>(container, '[data-binding="f_count"] p.ax-hint');
    expect(bounds.textContent).toBe('Enter 0 to 10.');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(bounds.id);
  });

  it('disables the stepper at the declared maximum', () => {
    const container = mount({ field, initial: 10, labels });
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-binding="f_count"] .ax-stepper__button',
      ),
    ];
    expect(buttons).toHaveLength(2);
    expect(buttons[1]?.disabled).toBe(true);
    expect(buttons[0]?.disabled).toBe(false);
  });

  it('states a lone minimum in words', () => {
    const container = mount({
      field: {
        fieldId: 'f_count',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'l.count',
        minimum: 0,
      },
      initial: 3,
      labels,
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    expect(input.getAttribute('min')).toBe('0');
    expect(input.getAttribute('max')).toBeNull();
    expect(container.querySelector('[data-binding="f_count"] p.ax-hint')?.textContent).toBe(
      'Enter 0 or more.',
    );
  });

  it('states a lone maximum in words', () => {
    const container = mount({
      field: {
        fieldId: 'f_count',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'l.count',
        maximum: 10,
      },
      initial: 3,
      labels,
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    expect(input.getAttribute('min')).toBeNull();
    expect(input.getAttribute('max')).toBe('10');
    expect(container.querySelector('[data-binding="f_count"] p.ax-hint')?.textContent).toBe(
      'Enter 10 or less.',
    );
  });

  it('adds no bounds where the declaration states none', () => {
    const container = mount({
      field: {
        fieldId: 'f_count',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'l.count',
      },
      initial: 3,
      labels,
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    expect(input.getAttribute('min')).toBeNull();
    expect(input.getAttribute('max')).toBeNull();
    expect(container.querySelector('[data-binding="f_count"] p.ax-hint')).toBeNull();
  });
});

describe('an over-scale quantity names the quantity', () => {
  it('refuses under the quantity key rather than the money key', () => {
    const container = mount({
      field: {
        fieldId: 'f_area',
        primitive: 'quantity',
        control: 'quantity',
        labelKey: 'l.area',
        units: ['sqm'],
        scale: 2,
      },
      initial: { value: '24', unit: 'sqm' },
      labels: { 'l.area': 'Area' },
    });
    const amount = element<HTMLInputElement>(container, '[data-binding="f_area"] input');
    fireEvent.change(amount, { target: { value: '24.555' } });
    const refusal = element<HTMLElement>(container, '[data-binding="f_area"] [role="alert"]');
    expect(refusal.textContent).toBe('Use at most 2 decimal places.');
    expect(stored(container, 'f_area')).toEqual({ value: '24', unit: 'sqm' });
  });
});

describe('an integer with a fractional declared step', () => {
  const field: CompiledField = {
    fieldId: 'f_count',
    primitive: 'integer',
    control: 'integer',
    labelKey: 'l.count',
    minimum: 0,
    maximum: 10,
    step: 0.5,
  };
  const labels = { 'l.count': 'Count' };

  it('disables the stepper and states how to enter a multiple', () => {
    const container = mount({ field, initial: 3, labels });
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-binding="f_count"] .ax-stepper__button',
      ),
    ];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    const step = screen.getByText('Enter a multiple of 0.5, or type the answer.');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(step.id);
  });

  it('leaves typing exact values to the engine', () => {
    const container = mount({ field, initial: 3, labels });
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    fireEvent.change(input, { target: { value: '4' } });
    expect(stored(container, 'f_count')).toBe(4);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(stored(container, 'f_count')).toBe(4);
  });

  it('keeps the stepper for a usable declared step and states no step', () => {
    const container = mount({
      field: { ...field, step: 5 },
      initial: 0,
      labels,
    });
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-binding="f_count"] .ax-stepper__button',
      ),
    ];
    const increase = buttons[1];
    if (increase === undefined) throw new Error('the stepper painted no increase button');
    expect(increase.disabled).toBe(false);
    fireEvent.click(increase);
    expect(stored(container, 'f_count')).toBe(5);
    expect(screen.queryByText(/Enter a multiple of/)).toBeNull();
  });
});

describe('an unparseable entry resets on Escape', () => {
  it('restores the committed value, keeps focus and keeps the refusal pattern', () => {
    const container = mount({
      field: {
        fieldId: 'f_count',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'l.count',
      },
      initial: 3,
      labels: { 'l.count': 'Count' },
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    fireEvent.change(input, { target: { value: 'abc' } });
    expect(input.value).toBe('abc');
    expect(
      element<HTMLElement>(container, '[data-binding="f_count"] [role="alert"]').textContent,
    ).toBe('Use whole digits only.');
    input.focus();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('3');
    expect(container.querySelector('[data-binding="f_count"] [role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(stored(container, 'f_count')).toBe(3);
    fireEvent.change(input, { target: { value: 'xyz' } });
    expect(
      element<HTMLElement>(container, '[data-binding="f_count"] [role="alert"]').textContent,
    ).toBe('Use whole digits only.');
  });
});

describe('an integer percentage names the percent', () => {
  it('restates a whole-number refusal as a percentage refusal', () => {
    const container = mount({
      field: {
        fieldId: 'f_share',
        primitive: 'integer',
        control: 'percentage',
        labelKey: 'l.share',
      },
      initial: 25,
      labels: { 'l.share': 'Share' },
    });
    const input = element<HTMLInputElement>(container, '[data-binding="f_share"] input');
    fireEvent.change(input, { target: { value: '25.5' } });
    const refusal = element<HTMLElement>(container, '[data-binding="f_share"] [role="alert"]');
    expect(refusal.textContent).toBe('A percentage has no decimal point.');
    expect(input.value).toBe('25.5');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(refusal.id);
    expect(stored(container, 'f_share')).toBe(25);
  });
});

describe('a time of day carried by the stored value', () => {
  const TIME: CompiledField = {
    fieldId: 'f_time',
    primitive: 'time',
    control: 'time',
    labelKey: 'l.time',
  };

  it('shows a seconds segment only when the stored reading carries non-zero seconds', () => {
    mount({ field: TIME, initial: '09:30:45', labels: { 'l.time': 'Start time' } });
    const seconds = screen.getByRole('spinbutton', { name: 'Seconds' });
    expect(seconds.getAttribute('aria-valuenow')).toBe('45');
  });

  it('keeps the stored seconds when another segment changes', () => {
    const container = mount({
      field: TIME,
      initial: '09:30:45',
      labels: { 'l.time': 'Start time' },
    });
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Minutes' }), { key: 'ArrowUp' });
    expect(stored(container, 'f_time')).toBe('09:31:45');
  });

  it('paints no seconds segment for a reading whose seconds are zero', () => {
    const container = mount({
      field: TIME,
      initial: '09:30',
      labels: { 'l.time': 'Start time' },
    });
    expect(screen.queryByRole('spinbutton', { name: 'Seconds' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Minutes' }), { key: 'ArrowUp' });
    expect(stored(container, 'f_time')).toBe('09:31');
  });
});

describe('the catalogue words for the restated refusals', () => {
  const LOCALES = ['en', 'es', 'pt', 'ar', 'fr'] as const;

  it('carries every restated sentence in every fixture locale', () => {
    for (const locale of LOCALES) {
      const copy = formCopy(locale);
      expect(copy.buffer('buffer.quantity.scale_exceeded', { scale: 2 }).length).toBeGreaterThan(0);
      expect(copy.buffer('buffer.percentage.digits', undefined).length).toBeGreaterThan(0);
      expect(copy.buffer('buffer.percentage.no_point', undefined).length).toBeGreaterThan(0);
      expect(copy.buffer('buffer.percentage.not_safe', undefined).length).toBeGreaterThan(0);
      expect(copy.buffer('buffer.integer.minimum', { minimum: 0 }).length).toBeGreaterThan(0);
      expect(copy.buffer('buffer.integer.maximum', { maximum: 10 }).length).toBeGreaterThan(0);
      expect(
        copy.buffer('buffer.integer.range', { minimum: 0, maximum: 10 }).length,
      ).toBeGreaterThan(0);
      expect(copy.buffer('buffer.integer.step', { step: '0.5' }).length).toBeGreaterThan(0);
    }
    expect(formCopy('es').buffer('buffer.quantity.scale_exceeded', { scale: 2 })).not.toBe(
      formCopy('en').buffer('buffer.quantity.scale_exceeded', { scale: 2 }),
    );
    expect(formCopy('ar').buffer('buffer.percentage.no_point', undefined)).not.toBe(
      formCopy('en').buffer('buffer.percentage.no_point', undefined),
    );
  });
});
