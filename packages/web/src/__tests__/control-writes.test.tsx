// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField, useFormHandle } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  Control,
  OptionPage,
  Primitive,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * Every editable primitive × control pair writes a value the wire accepts.
 *
 * The blocker this table exists for: a plan keyed only by the control hint silently lost data for
 * an integer `percentage` (the decimal buffer wrote a string the integer wire refused) and a
 * boolean `select`/`radio` (the choice path wrote the code `"true"` where the wire requires a
 * boolean). `writeTo` absorbs a `WriteRefusedError`, so both looked like a dead control.
 *
 * Each case mounts the real adapter, performs the user's interaction, and asserts the record
 * through `useField`, not through the markup that agrees with itself. The two pairs the reference
 * host cannot write (`media_ref`/`media_capture` and `signature_ref`/`signature_capture`) are
 * asserted as read-only outputs when access is read-only, because a capture port is a capability,
 * not a plan.
 */

afterEach(cleanup);

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.section': {
    en: { source: 'Record', nodes: [{ kind: 'content', value: 'Record' }], locale: 'en' },
  },
  'l.value': {
    en: { source: 'Value', nodes: [{ kind: 'content', value: 'Value' }], locale: 'en' },
  },
  'l.a': { en: { source: 'A', nodes: [{ kind: 'content', value: 'A' }], locale: 'en' } },
  'l.b': { en: { source: 'B', nodes: [{ kind: 'content', value: 'B' }], locale: 'en' } },
};

const SLOT: TimeslotValue = {
  slotId: 'slot-1',
  localDate: '2026-09-01',
  start: '2026-09-01T09:00:00.000Z',
  end: '2026-09-01T10:00:00.000Z',
};

function page(items: readonly { labelKey: string; value: WireValue }[]): OptionPage {
  return { items, nextCursor: null };
}

/** The value reader reads the record, so a test cannot pass because the markup and the write agree. */
function FieldValueReader(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

function input(container: HTMLElement): HTMLInputElement {
  const element = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
  if (element === null) throw new Error('no input');
  return element;
}

function textEntry(container: HTMLElement): HTMLInputElement | HTMLTextAreaElement {
  const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '[data-binding="f_value"] input, [data-binding="f_value"] textarea',
  );
  if (element === null) throw new Error('no text entry');
  return element;
}

function select(container: HTMLElement): HTMLSelectElement {
  const element = container.querySelector<HTMLSelectElement>('[data-binding="f_value"] select');
  if (element === null) throw new Error('no select');
  return element;
}

function change(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  fireEvent.change(element, { target: { value } });
}

/** A buffered entry writes a complete value; blur commits the one on screen. */
function typeBuffer(container: HTMLElement, value: string): void {
  const element = textEntry(container);
  change(element, value);
  fireEvent.blur(element);
}

interface Case {
  readonly label: string;
  readonly primitive: Primitive;
  readonly control: Control;
  readonly field?: Omit<Partial<CompiledField>, 'fieldId' | 'primitive' | 'control'>;
  readonly initial?: WireValue;
  readonly access?: 'read_write' | 'read_only';
  readonly interact?: (container: HTMLElement) => void | Promise<void>;
  readonly expected?: WireValue;
  readonly readOnly?: boolean;
}

const STRING_OPTIONS = [
  { code: 'a', labelKey: 'l.a' },
  { code: 'b', labelKey: 'l.b' },
];
const INTEGER_OPTIONS = [
  { code: 1, labelKey: 'l.a' },
  { code: 2, labelKey: 'l.b' },
];
const BOOLEAN_OPTIONS = [
  { code: 'true', labelKey: '' },
  { code: 'false', labelKey: '' },
];

const changeSelect =
  (value: string) =>
  (container: HTMLElement): void => {
    change(select(container), value);
  };

/**
 * Choose one entry of a filtering combobox.
 *
 * The domain is filtered by the visible label, so the options are addressed by position: the
 * fixture's labels are message keys here (`translate` echoes them) and a position is the stable
 * fact the interaction can name.
 */
const chooseCombobox =
  (position: number) =>
  (container: HTMLElement): void => {
    const combobox = container.querySelector<HTMLInputElement>(
      '[data-binding="f_value"] input[role="combobox"]',
    );
    if (combobox === null) throw new Error('no combobox');
    fireEvent.focus(combobox);
    const options = container.querySelectorAll<HTMLElement>(
      '[data-binding="f_value"] [role="option"]',
    );
    const option = options[position];
    if (option === undefined) throw new Error('the combobox painted no such option');
    fireEvent.mouseDown(option);
  };

const chooseRadio =
  (value: string) =>
  (container: HTMLElement): void => {
    const radio = container.querySelector<HTMLInputElement>(
      `[data-binding="f_value"] input[type="radio"][value="${value}"]`,
    );
    if (radio === null) throw new Error('no radio');
    fireEvent.click(radio);
  };

const changeMulti =
  (values: readonly string[]) =>
  (container: HTMLElement): void => {
    const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    for (const box of boxes) {
      const checked = values.includes(box.value);
      if (box.checked !== checked) fireEvent.click(box);
    }
  };

const type =
  (value: string) =>
  (container: HTMLElement): void => {
    change(textEntry(container), value);
  };

const buffer =
  (value: string) =>
  (container: HTMLElement): void => {
    typeBuffer(container, value);
  };

const click = (container: HTMLElement): void => {
  fireEvent.click(input(container));
};

const CASES: readonly Case[] = [
  {
    label: 'string/text',
    primitive: 'string',
    control: 'text',
    initial: '',
    interact: type('Ada'),
    expected: 'Ada',
  },
  {
    label: 'string/textarea',
    primitive: 'string',
    control: 'textarea',
    initial: '',
    interact: type('Note'),
    expected: 'Note',
  },
  {
    label: 'string/email',
    primitive: 'string',
    control: 'email',
    initial: '',
    interact: type('ada@example.test'),
    expected: 'ada@example.test',
  },
  {
    label: 'string/phone accepts a national spelling',
    primitive: 'string',
    control: 'phone',
    initial: '',
    interact: type('(415) 555-0123'),
    expected: '(415) 555-0123',
  },
  {
    label: 'string/url',
    primitive: 'string',
    control: 'url',
    initial: '',
    interact: type('https://example.test/a'),
    expected: 'https://example.test/a',
  },
  {
    label: 'string/password keeps the string write',
    primitive: 'string',
    control: 'password',
    initial: '',
    interact: type('s3cret'),
    expected: 's3cret',
  },
  {
    label: 'string/barcode keeps the code the reader enters',
    primitive: 'string',
    control: 'barcode',
    initial: '',
    interact: type('TR-4471'),
    expected: 'TR-4471',
  },
  {
    label: 'quantity/quantity writes both members',
    primitive: 'quantity',
    control: 'quantity',
    field: { units: ['sqm', 'lm'], scale: 2 },
    initial: { value: '24', unit: 'sqm' },
    interact: buffer('24.5'),
    expected: { value: '24.5', unit: 'sqm' },
  },
  {
    label: 'quantity/quantity moves the unit with the amount',
    primitive: 'quantity',
    control: 'quantity',
    field: { units: ['sqm', 'lm'], scale: 2 },
    initial: { value: '24.5', unit: 'sqm' },
    interact: changeSelect('lm'),
    expected: { value: '24.5', unit: 'lm' },
  },
  {
    label: 'string/select',
    primitive: 'string',
    control: 'select',
    field: { options: STRING_OPTIONS },
    initial: 'a',
    interact: changeSelect('b'),
    expected: 'b',
  },
  {
    label: 'string/radio',
    primitive: 'string',
    control: 'radio',
    field: { options: STRING_OPTIONS },
    initial: 'a',
    interact: chooseRadio('b'),
    expected: 'b',
  },
  {
    label: 'string/checkbox keeps a string write',
    primitive: 'string',
    control: 'checkbox',
    initial: '',
    interact: type('yes'),
    expected: 'yes',
  },
  {
    label: 'string/combobox',
    primitive: 'string',
    control: 'combobox',
    field: { options: STRING_OPTIONS },
    initial: 'a',
    interact: chooseCombobox(1),
    expected: 'b',
  },
  {
    label: 'boolean/checkbox',
    primitive: 'boolean',
    control: 'checkbox',
    initial: false,
    interact: click,
    expected: true,
  },
  {
    label: 'boolean/switch',
    primitive: 'boolean',
    control: 'switch',
    initial: false,
    interact: click,
    expected: true,
  },
  {
    label: 'boolean/radio writes a JSON boolean',
    primitive: 'boolean',
    control: 'radio',
    field: { options: BOOLEAN_OPTIONS },
    initial: false,
    interact: chooseRadio('true'),
    expected: true,
  },
  {
    label: 'boolean/select writes a JSON boolean',
    primitive: 'boolean',
    control: 'select',
    field: { options: BOOLEAN_OPTIONS },
    initial: true,
    interact: changeSelect('false'),
    expected: false,
  },
  {
    label: 'integer/integer',
    primitive: 'integer',
    control: 'integer',
    initial: 0,
    interact: buffer('42'),
    expected: 42,
  },
  {
    label: 'integer/select',
    primitive: 'integer',
    control: 'select',
    field: { options: INTEGER_OPTIONS },
    initial: 1,
    interact: changeSelect('2'),
    expected: 2,
  },
  {
    label: 'integer/radio',
    primitive: 'integer',
    control: 'radio',
    field: { options: INTEGER_OPTIONS },
    initial: 1,
    interact: chooseRadio('2'),
    expected: 2,
  },
  {
    label: 'integer/combobox',
    primitive: 'integer',
    control: 'combobox',
    field: { options: INTEGER_OPTIONS },
    initial: 1,
    interact: chooseCombobox(1),
    expected: 2,
  },
  {
    label: 'integer/rating',
    primitive: 'integer',
    control: 'rating',
    field: { options: INTEGER_OPTIONS },
    initial: 1,
    interact: chooseRadio('2'),
    expected: 2,
  },
  {
    label: 'integer/likert',
    primitive: 'integer',
    control: 'likert',
    field: { options: INTEGER_OPTIONS },
    initial: 1,
    interact: changeSelect('2'),
    expected: 2,
  },
  {
    label: 'integer/percentage writes an integer',
    primitive: 'integer',
    control: 'percentage',
    initial: 0,
    interact: buffer('25'),
    expected: 25,
  },
  {
    label: 'decimal/decimal',
    primitive: 'decimal',
    control: 'decimal',
    initial: '0',
    interact: buffer('2.5'),
    expected: '2.5',
  },
  {
    label: 'decimal/percentage writes a decimal',
    primitive: 'decimal',
    control: 'percentage',
    initial: '0',
    interact: buffer('25.5'),
    expected: '25.5',
  },
  {
    label: 'money/money',
    primitive: 'money',
    control: 'money',
    field: { currency: 'USD', scale: 2 },
    initial: null,
    interact: buffer('12.34'),
    expected: { minor: '1234', currency: 'USD', scale: 2 },
  },
  {
    label: 'date/date',
    primitive: 'date',
    control: 'date',
    initial: null,
    interact: buffer('2026-09-01'),
    expected: '2026-09-01',
  },
  {
    label: 'duration/duration',
    primitive: 'duration',
    control: 'duration',
    field: { unit: 'minutes' },
    initial: null,
    interact: buffer('45'),
    expected: { amount: 45, unit: 'minutes' },
  },
  {
    label: 'timeslot/timeslot',
    primitive: 'timeslot',
    control: 'timeslot',
    field: { optionSource: { kind: 'host', sourceId: 's_slot' } },
    initial: null,
    interact: async (container) => {
      await waitFor(() =>
        expect(container.querySelector('[data-binding="f_value"] [role="option"]')).not.toBeNull(),
      );
      const slot = container.querySelector<HTMLElement>('[data-binding="f_value"] [role="option"]');
      if (slot === null) throw new Error('no offered slot');
      fireEvent.click(slot);
    },
    expected: SLOT,
  },
  {
    label: 'instant/datetime',
    primitive: 'instant',
    control: 'datetime',
    initial: null,
    interact: (container) => {
      const element = textEntry(container);
      fireEvent.focus(element);
      change(element, '2026-09-01');
      fireEvent.blur(element);
    },
    expected: new Date(2026, 8, 1, 9, 0, 0).toISOString(),
  },
  {
    label: 'array/multiselect',
    primitive: 'array',
    control: 'multiselect',
    field: {
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      options: STRING_OPTIONS,
    },
    initial: ['a'],
    interact: changeMulti(['a', 'b']),
    expected: ['a', 'b'],
  },
  {
    label: 'array/rank writes the order on screen',
    primitive: 'array',
    control: 'rank',
    field: {
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      options: STRING_OPTIONS,
    },
    initial: ['a'],
    interact: (container) => {
      const add = container.querySelector<HTMLSelectElement>('select.ax-control--rank');
      if (add === null) throw new Error('no rank add picker');
      change(add, '0');
    },
    expected: ['a', 'b'],
  },
  {
    label: 'array/tags',
    primitive: 'array',
    control: 'tags',
    field: {
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      options: STRING_OPTIONS,
    },
    initial: ['a'],
    interact: changeMulti(['a', 'b']),
    expected: ['a', 'b'],
  },
];

/** The pairs with no user write in the reference host; asserted as a static value instead. */
const READ_ONLY_CASES: readonly Case[] = [
  {
    label: 'media_ref/media_capture',
    primitive: 'media_ref',
    control: 'media_capture',
    readOnly: true,
  },
  {
    label: 'signature_ref/signature_capture',
    primitive: 'signature_ref',
    control: 'signature_capture',
    readOnly: true,
  },
];

function compileCase(testCase: Case): CompiledSchema {
  const field: CompiledField = {
    fieldId: 'f_value',
    primitive: testCase.primitive,
    control: testCase.control,
    labelKey: 'l.value',
    ...testCase.field,
  };
  return {
    schemaId: `write_${testCase.label.replaceAll('/', '_')}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_value', colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
  };
}

function mount(testCase: Case): HTMLElement {
  const compiled = compileCase(testCase);
  const { container } = render(
    <FormProvider
      compiled={compiled}
      initialValues={{ f_value: testCase.initial ?? null }}
      access={[{ fieldId: 'f_value', access: testCase.access ?? 'read_write' }]}
      optionSources={{ s_slot: async () => page([{ labelKey: '', value: SLOT }]) }}
      idPrefix="writes"
      idFactory={seededIdFactory('writes')}
    >
      <RenderedForm fields={compiled.fields} translate={(key) => key} />
      <FieldValueReader />
    </FormProvider>,
  );
  return container;
}

function stored(container: HTMLElement): WireValue {
  const output = container.querySelector('[data-testid="value"]');
  if (output === null) throw new Error('no value output');
  return JSON.parse(output.textContent ?? 'null') as WireValue;
}

describe('every editable primitive × control pair', () => {
  it.each(CASES)('$label writes the primitive’s wire value', async (testCase) => {
    const container = mount(testCase);
    await testCase.interact?.(container);
    expect(stored(container)).toEqual(testCase.expected);
  });
});

describe('a duration entry the wire cannot hold', () => {
  it('keeps the committed duration and states why the entry is refused', () => {
    const container = mount({
      label: 'duration refusal',
      primitive: 'duration',
      control: 'duration',
      field: { unit: 'minutes' },
      initial: { amount: 15, unit: 'minutes' },
    });
    const element = input(container);

    // `MODEL-2.1.24` makes the amount a whole number at least zero, so the record keeps 15 and
    // the entry says why instead of silently replacing what the reader typed.
    change(element, '-5');
    expect(stored(container)).toEqual({ amount: 15, unit: 'minutes' });
    expect(element.value).toBe('-5');
    expect(element.getAttribute('aria-invalid')).toBe('true');
    expect(
      container.querySelector('[data-binding="f_value"] [role="alert"]')?.textContent ?? '',
      'a refused duration entry is explained',
    ).not.toBe('');

    change(element, '1.5');
    expect(stored(container)).toEqual({ amount: 15, unit: 'minutes' });
    expect(
      container.querySelector('[data-binding="f_value"] [role="alert"]')?.textContent ?? '',
      'a fractional duration entry is explained',
    ).not.toBe('');
  });
});

describe('a password control', () => {
  it('masks the entry and asks the credential manager not to autocomplete or correct it', () => {
    const container = mount({
      label: 'password',
      primitive: 'string',
      control: 'password',
      initial: '',
    });
    const element = input(container);
    expect(element.type).toBe('password');
    expect(element.autocomplete).toBe('current-password');
    expect(element.getAttribute('autocorrect')).toBe('off');
    expect(element.getAttribute('autocapitalize')).toBe('none');
  });
});

describe('a barcode control', () => {
  it('paints a manual text entry that never autofills, corrects or capitalises the code', () => {
    const container = mount({
      label: 'barcode',
      primitive: 'string',
      control: 'barcode',
      initial: '',
    });
    const element = input(container);
    expect(element.type).toBe('text');
    expect(element.inputMode).toBe('text');
    expect(element.autocomplete).toBe('off');
    expect(element.getAttribute('autocorrect')).toBe('off');
    expect(element.getAttribute('autocapitalize')).toBe('none');
  });

  it('keeps manual entry when a declared code is unavailable', () => {
    const container = mount({
      label: 'barcode with an unavailable declared code',
      primitive: 'string',
      control: 'barcode',
      initial: '',
      field: {
        options: [
          {
            code: 'TR-4471',
            labelKey: 'l.a',
            availableWhen: { kind: 'literal', domain: 'boolean', value: false },
          },
        ],
      },
    });

    const element = input(container);
    expect(element.type).toBe('text');
    change(element, 'TR-4471');
    expect(stored(container)).toBe('TR-4471');
  });
});

describe('the pairs the reference host cannot write', () => {
  it.each(READ_ONLY_CASES)('$label paints a static value, not a dead affordance', (testCase) => {
    const container = mount({ ...testCase, access: 'read_only' });
    expect(container.querySelector('[data-binding="f_value"] output')).not.toBeNull();
    expect(container.querySelector('[data-binding="f_value"] input')).toBeNull();
    expect(container.querySelector('[data-binding="f_value"] select')).toBeNull();
  });
});

describe('a quantity after the record is reset', () => {
  const QUANTITY: Case = {
    label: 'quantity reset',
    primitive: 'quantity',
    control: 'quantity',
    field: { units: ['sqm', 'lm'], scale: 0 },
    initial: { value: '5', unit: 'sqm' },
  };

  it('paints and writes the committed unit, not a stale local choice', () => {
    const compiled = compileCase(QUANTITY);
    const handle: { current: ReturnType<typeof useFormHandle> | undefined } = {
      current: undefined,
    };
    function Capture(): null {
      const captured = useFormHandle();
      useLayoutEffect(() => {
        handle.current = captured;
      }, [captured]);
      return null;
    }
    const { container } = render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_value: QUANTITY.initial ?? null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        idPrefix="reset"
        idFactory={seededIdFactory('reset')}
      >
        <RenderedForm fields={compiled.fields} translate={(key) => key} />
        <FieldValueReader />
        <Capture />
      </FormProvider>,
    );
    const unitPicker = (): HTMLSelectElement => {
      const element = container.querySelector<HTMLSelectElement>('[data-binding="f_value"] select');
      if (element === null) throw new Error('no unit picker');
      return element;
    };

    change(unitPicker(), 'lm');
    expect(stored(container)).toEqual({ value: '5', unit: 'lm' });

    // The reset re-baselines the record to a square-metre measurement while the entry is still
    // mounted, so a local choice of `lm` must not survive it.
    act(() => {
      handle.current?.reset({ f_value: { value: '5', unit: 'sqm' } });
    });
    expect(unitPicker().value).toBe('sqm');
    expect(container.querySelector('[data-value-display]')?.textContent).toBe('5 sqm');

    typeBuffer(container, '6');
    expect(stored(container)).toEqual({ value: '6', unit: 'sqm' });
  });
});
