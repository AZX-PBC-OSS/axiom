// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema, DecimalString } from '@azx-pbc/axiom-runtime';
import { HostActionsContext, RenderedForm } from '../index.js';
import { FormCopyContext, formCopy } from '../copy.js';
import {
  LOCALES,
  formatDecimal,
  formatInstant,
  isDecimalString,
  isInstantString,
} from '../format/index.js';
import { DatePicker } from '../pickers/DatePicker.js';
import { LocaleContext } from '../host.js';
import { ScheduleField } from '../schedule/SchedulePicker.js';
import { scheduleText } from '../schedule/timeslot.js';

/**
 * The two halves of the nine-locale display path, and the picker path they share a locale with.
 *
 * `packages/web/src/format/` owns what a page *prints*; `packages/react/src/store/parse-print.ts`
 * owns what an entry *reads and writes back*. A control shows both at once: the entry's own text,
 * then a `data-value-display` hint or a summary-card readout beside it. These cases hold the two
 * halves to one spelling per locale, and hold the pickers to no host formatter at all.
 */

afterEach(cleanup);

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const MESSAGES = { 'l.label': { en: message('Label') }, 'l.summary': { en: message('Summary') } };

/** A decimal, a quantity, a duration and an instant, each of which a recap can list. */
const SCHEMA: CompiledSchema = {
  schemaId: 'probe_locale_display',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', labelKey: 'l.label' },
    {
      fieldId: 'f_quantity',
      primitive: 'quantity',
      control: 'quantity',
      labelKey: 'l.label',
      units: ['sqm'],
      scale: 2,
    },
    {
      fieldId: 'f_duration',
      primitive: 'duration',
      control: 'duration',
      labelKey: 'l.label',
      unit: 'minutes',
    },
    { fieldId: 'f_instant', primitive: 'instant', control: 'datetime', labelKey: 'l.label' },
    {
      fieldId: 'f_money',
      primitive: 'money',
      control: 'money',
      labelKey: 'l.label',
      currency: 'EUR',
      scale: 2,
    },
  ],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.label',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_amount', colSpan: 1 },
        { kind: 'field', fieldId: 'f_quantity', colSpan: 1 },
        { kind: 'field', fieldId: 'f_duration', colSpan: 1 },
        { kind: 'field', fieldId: 'f_money', colSpan: 1 },
        {
          kind: 'summary_card',
          titleKey: 'l.summary',
          readouts: [],
          fields: ['f_amount', 'f_quantity', 'f_duration', 'f_instant'],
        },
      ],
    },
  ],
  messages: MESSAGES,
  locales: ['en', 'de', 'ar'],
  defaultLocale: 'en',
};

const INITIAL = {
  f_amount: '1234.5',
  f_quantity: { value: '1234.5', unit: 'sqm' },
  f_duration: { amount: 90, unit: 'minutes' },
  f_instant: '2026-03-04T09:30:00.000Z',
  f_money: { minor: '123450', currency: 'EUR', scale: 2 },
};

const ACCESS = [
  { fieldId: 'f_amount', access: 'read_write' as const },
  { fieldId: 'f_quantity', access: 'read_only' as const },
  { fieldId: 'f_duration', access: 'read_only' as const },
  { fieldId: 'f_instant', access: 'read_only' as const },
  { fieldId: 'f_money', access: 'read_write' as const },
];

/** Canonical decimal text, through the door's own check rather than a cast. */
function decimal(text: string): DecimalString {
  if (!isDecimalString(text)) throw new Error(`${text} is not canonical decimal text`);
  return text;
}

const AMOUNT = decimal('1234.5');
const FIVE_DIGIT_AMOUNT = decimal('12345.67');

/** The record the session holds, read through the binding rather than through the markup. */
function StoreProbe(): ReactElement {
  const field = useField('f_amount');
  const money = useField('f_money');
  return (
    <>
      <output data-testid="stored">{JSON.stringify(field.value)}</output>
      <output data-testid="stored-money">{JSON.stringify(money.value)}</output>
    </>
  );
}

/** One form over the schema above, painted in the host's locale with its `display` port. */
function mountForm(locale: string): HTMLElement {
  const { container } = render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={INITIAL}
      access={ACCESS}
      showErrors="always"
      idPrefix="probe"
      idFactory={seededIdFactory('probe')}
      valueDisplay={formCopy(locale).display}
    >
      <FormCopyContext.Provider value={formCopy(locale)}>
        <RenderedForm fields={SCHEMA.fields} translate={(key) => key} locale={locale} />
      </FormCopyContext.Provider>
      <StoreProbe />
    </FormProvider>,
  );
  return container;
}

/** The text of every summary-card readout, in declaration order. */
function readouts(container: HTMLElement): readonly string[] {
  return [...container.querySelectorAll('[data-summary] dd')].map((node) => node.textContent ?? '');
}

/** An entry's own text, and the display hint the same control paints beside it. */
function entryTexts(container: HTMLElement, fieldId: string): { entry: string; hint: string } {
  const entry = container.querySelector<HTMLInputElement>(`#probe-${fieldId}`);
  const hint = entry?.closest('.ax-field')?.querySelector('[data-value-display]');
  return { entry: entry?.value ?? '', hint: hint?.textContent ?? '' };
}

describe('a summary readout of a decided value', () => {
  it('spells a decimal in the marks the display layer prints', () => {
    expect(readouts(mountForm('de'))[0]).toBe(formatDecimal(AMOUNT, 'de'));
  });

  it('spells a quantity in the marks its own control hints', () => {
    const container = mountForm('de');
    expect(readouts(container)[1]).toBe(entryTexts(container, 'f_quantity').hint);
  });
});

describe('a decided value in a recap', () => {
  it('states a duration rather than the undecided-value dash', () => {
    // `docs/authoring/layout.md` states the rule: "If a value cannot be decided, the readout is
    // absent rather than wrong." A committed duration is decided.
    expect(readouts(mountForm('de'))[2]).not.toBe('—');
  });

  it('does not paint an instant as the wire spelling in every locale', () => {
    expect(readouts(mountForm('de'))[3]).not.toContain('T09:30');
  });
});

describe('a duration control', () => {
  it('names its unit in the host locale rather than the wire code', () => {
    const affix = mountForm('de').querySelector('.ax-duration-unit');
    expect(affix?.textContent).not.toBe('minutes');
  });
});

describe('an Arabic amount', () => {
  it('is entered in the marks the same form prints', () => {
    const container = mountForm('ar');
    expect(entryTexts(container, 'f_amount').entry).toBe(formatDecimal(AMOUNT, 'ar'));
  });

  it('reads one amount one way inside one control', () => {
    // Whichever mark pair the tree settles on, a field's entry and the hint beside it state one
    // amount one way. The hint is the display layer's sentence, so its currency mark comes off
    // before the two are compared.
    const { entry, hint } = entryTexts(mountForm('ar'), 'f_money');
    expect(entry).toBe(hint.replaceAll('\u20AC', '').replaceAll('\u00A0', ' ').trim());
  });

  it('accepts the spelling the display layer prints', () => {
    const container = mountForm('ar');
    const input = container.querySelector<HTMLInputElement>('#probe-f_amount');
    if (input === null) throw new Error('no amount entry');
    fireEvent.focus(input);
    // What the display layer prints for the same amount, as a reader would retype it.
    fireEvent.change(input, { target: { value: formatDecimal(AMOUNT, 'ar') } });
    fireEvent.blur(input);
    expect(
      [...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent),
    ).toEqual([]);
    expect(container.querySelector('[data-testid="stored"]')?.textContent).toBe('"1234.5"');
  });
});

/**
 * The picker path, in every shipped language, with every `Intl` formatter a value could reach.
 *
 * `format-no-intl.test.ts` scans the package's own emitted bytes, and `picker-locale.test.tsx`
 * stubs two formatters while rendering the Chinese picker. Neither covers a language other than
 * Chinese, and neither covers `Intl.PluralRules`, `Intl.DisplayNames` or a `toLocale*String`
 * method, so a `react-day-picker` or `date-fns` path that took one of those would ship silently.
 */
function withAllIntlForbidden(check: (calls: readonly string[]) => void): void {
  const calls: string[] = [];
  const restore: (() => void)[] = [];
  const forbidden = (name: string): (() => never) => {
    const call = function forbiddenHostFormatter(): never {
      calls.push(name);
      throw new Error(`${name} was called on a shipped path`);
    };
    return call;
  };
  const replace = (holder: object, key: string, label: string): void => {
    const previous = Object.getOwnPropertyDescriptor(holder, key);
    if (previous === undefined) return;
    Object.defineProperty(holder, key, {
      configurable: true,
      writable: true,
      value: forbidden(label),
    });
    restore.push(() => Object.defineProperty(holder, key, previous));
  };
  for (const key of [
    'DateTimeFormat',
    'NumberFormat',
    'PluralRules',
    'RelativeTimeFormat',
    'ListFormat',
    'DisplayNames',
    'Collator',
    'Segmenter',
    'DurationFormat',
  ]) {
    replace(Intl, key, `Intl.${key}`);
  }
  replace(Date.prototype, 'toLocaleDateString', 'toLocaleDateString');
  replace(Date.prototype, 'toLocaleTimeString', 'toLocaleTimeString');
  replace(Date.prototype, 'toLocaleString', 'Date#toLocaleString');
  replace(Number.prototype, 'toLocaleString', 'Number#toLocaleString');
  replace(Array.prototype, 'toLocaleString', 'Array#toLocaleString');
  try {
    check(calls);
  } finally {
    for (const undo of restore.reverse()) undo();
  }
}

const pickerBase = {
  controlId: 'd1',
  descriptionId: undefined,
  errorId: 'd1-error',
  label: 'Visit date',
  required: false,
  invalid: false,
  disabled: false,
  readOnly: false,
  minimum: undefined,
  maximum: undefined,
  onBlur: () => undefined,
} as const;

const SCHEDULE_SLOT = JSON.stringify({
  slotId: 'slot-a',
  localDate: '2026-03-04',
  start: '2026-03-04T09:00:00Z',
  end: '2026-03-04T11:00:00Z',
});

const scheduleBase = {
  fieldId: 'f_slot',
  label: 'Slot',
  value: undefined,
  hasHostSource: false,
  controlId: 's1',
  describedBy: undefined,
  required: false,
  invalid: false,
  busy: false,
  disabled: false,
  readOnly: false,
  onBlur: () => undefined,
  onChange: () => undefined,
  declaredOptions: [{ code: SCHEDULE_SLOT }],
} as const;

describe('the picker path in every shipped language', () => {
  it.each(LOCALES)('%s opens its calendar without any Intl formatter', (locale) => {
    withAllIntlForbidden((calls) => {
      render(
        <DatePicker
          {...pickerBase}
          locale={locale}
          value="2026-03-04"
          setValue={() => undefined}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: scheduleText(locale).chooseDate }));
      expect(screen.getByRole('dialog')).toBeDefined();
      expect(calls).toEqual([]);
      cleanup();
    });
  });

  it.each(LOCALES)('%s paints its schedule calendar without any Intl formatter', (locale) => {
    withAllIntlForbidden((calls) => {
      render(
        <LocaleContext.Provider value={locale}>
          <ScheduleField {...scheduleBase} />
        </LocaleContext.Provider>,
      );
      expect(screen.getByRole('grid')).toBeDefined();
      expect(calls).toEqual([]);
      cleanup();
    });
  });
});

/** Extracts the group and decimal marks from a formatted five-digit decimal `12<group>345<dec>67`. */
function extractMarks(formatted: string): { readonly group: string; readonly decimal: string } {
  const match = /^12(.)345(.)67$/u.exec(formatted);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new Error(`unexpected five-digit decimal spelling: ${JSON.stringify(formatted)}`);
  }
  return { group: match[1], decimal: match[2] };
}

/** Normalizes non-breaking grouping spaces (`\u00A0`, `\u202F`) to the ASCII space a reader types. */
function normalizeSpaceGroup(mark: string): string {
  return mark === '\u00A0' || mark === '\u202F' ? ' ' : mark;
}

describe('nine-locale separator-table parity between entry and display', () => {
  it.each(LOCALES)(
    '%s keeps LOCALE_SEPARATORS and NUMBER_MECHANICS aligned and accepts printed amounts',
    (locale) => {
      const container = render(
        <FormProvider
          compiled={SCHEMA}
          initialValues={{
            ...INITIAL,
            f_amount: FIVE_DIGIT_AMOUNT,
            f_money: { minor: '1234567', currency: 'EUR', scale: 2 },
          }}
          access={ACCESS}
          showErrors="always"
          idPrefix="parity"
          idFactory={seededIdFactory('parity')}
          valueDisplay={formCopy(locale).display}
        >
          <FormCopyContext.Provider value={formCopy(locale)}>
            <RenderedForm fields={SCHEMA.fields} translate={(key) => key} locale={locale} />
          </FormCopyContext.Provider>
          <StoreProbe />
        </FormProvider>,
      ).container;

      const displayMarks = extractMarks(formatDecimal(FIVE_DIGIT_AMOUNT, locale));
      const amountInput = container.querySelector<HTMLInputElement>('#parity-f_amount');
      const moneyInput = container.querySelector<HTMLInputElement>('#parity-f_money');
      if (amountInput === null || moneyInput === null) {
        throw new Error('missing buffered numeric inputs');
      }
      const entryMarks = extractMarks(amountInput.value);

      expect(entryMarks.decimal).toBe(displayMarks.decimal);
      expect(entryMarks.group).toBe(normalizeSpaceGroup(displayMarks.group));

      // Re-typing the exact string printed by `formatDecimal` must be accepted with no alert.
      fireEvent.focus(amountInput);
      fireEvent.change(amountInput, {
        target: { value: formatDecimal(FIVE_DIGIT_AMOUNT, locale) },
      });
      fireEvent.blur(amountInput);
      expect([...container.querySelectorAll('[role="alert"]')]).toEqual([]);
      expect(container.querySelector('[data-testid="stored"]')?.textContent).toBe('"12345.67"');

      // Re-typing the exact money hint printed by `formCopy(locale).display` must also round-trip.
      const moneyHint =
        moneyInput.closest('.ax-field')?.querySelector('[data-value-display]')?.textContent ?? '';
      expect(moneyHint).not.toBe('');
      fireEvent.focus(moneyInput);
      fireEvent.change(moneyInput, { target: { value: moneyHint } });
      fireEvent.blur(moneyInput);
      expect([...container.querySelectorAll('[role="alert"]')]).toEqual([]);
      expect(container.querySelector('[data-testid="stored-money"]')?.textContent).toBe(
        JSON.stringify({ minor: '1234567', currency: 'EUR', scale: 2 }),
      );
      cleanup();
    },
  );
});

describe('nine-locale readout and duration coverage without Intl', () => {
  it.each(LOCALES)(
    '%s formats decimal, quantity, duration, and UTC instant readouts without Intl',
    (locale) => {
      withAllIntlForbidden((calls) => {
        const container = mountForm(locale);
        const cells = readouts(container);
        const expectedDecimal = formatDecimal(AMOUNT, locale);
        expect(cells[0]).toBe(expectedDecimal);
        expect(cells[1]).toBe(`${expectedDecimal} sqm`);
        expect(cells[2]).not.toBe('—');
        expect(cells[2]).toContain('90');
        const instant = INITIAL.f_instant;
        if (!isInstantString(instant)) throw new Error('fixture instant is invalid');
        expect(cells[3]).toBe(formatInstant(instant, locale));
        expect(cells[3]).not.toContain('T09:30');

        const durationAffix = container.querySelector('.ax-duration-unit');
        const durationInput = container.querySelector<HTMLInputElement>('#probe-f_duration');
        expect(durationAffix?.textContent).toBe(formCopy(locale).durationUnit('minutes'));
        expect(durationAffix?.getAttribute('aria-hidden')).toBeNull();
        expect(durationAffix?.id).toBeTruthy();
        expect((durationInput?.getAttribute('aria-describedby') ?? '').split(' ')).toContain(
          durationAffix?.id,
        );
        expect(calls).toEqual([]);
        cleanup();
      });
    },
  );

  it('formats captured coordinate accuracy in the host locale', async () => {
    const schema: CompiledSchema = {
      schemaId: 'probe_coordinate_accuracy',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_loc', primitive: 'coordinate', control: 'map', labelKey: 'l.label' }],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.label',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_loc', colSpan: 1 }],
        },
      ],
      messages: MESSAGES,
      locales: ['en', 'de'],
      defaultLocale: 'en',
    };
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        access={[{ fieldId: 'f_loc', access: 'read_write' }]}
        idPrefix="coord"
        idFactory={seededIdFactory('coord')}
        valueDisplay={formCopy('de').display}
      >
        <HostActionsContext.Provider
          value={{
            capturePosition: async () => ({
              outcome: 'granted',
              latitude: 52.52,
              longitude: 13.405,
              accuracy: 12.5,
              capturedAt: '2026-03-04T09:30:00.000Z',
            }),
          }}
        >
          <FormCopyContext.Provider value={formCopy('de')}>
            <RenderedForm fields={schema.fields} translate={(key) => key} locale="de" />
          </FormCopyContext.Provider>
        </HostActionsContext.Provider>
      </FormProvider>,
    );
    const button = container.querySelector<HTMLButtonElement>('.ax-location-capture button');
    if (button === null) throw new Error('missing capture button');
    fireEvent.click(button);
    await waitFor(() => {
      expect(container.querySelector('.ax-position-summary')?.textContent).toContain('12,5 m');
    });
    expect(container.querySelector('.ax-position-summary')?.textContent).not.toContain('12.5 m');
  });

  it('keeps plain string fields like years and references ungrouped while formatting decimals', () => {
    const schema: CompiledSchema = {
      schemaId: 'probe_string_vs_decimal',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_year', primitive: 'string', control: 'text', labelKey: 'l.label' },
        { fieldId: 'f_ref', primitive: 'string', control: 'text', labelKey: 'l.label' },
        { fieldId: 'f_dec', primitive: 'decimal', control: 'decimal', labelKey: 'l.label' },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.label',
          columns: 1,
          children: [
            {
              kind: 'summary_card',
              titleKey: 'l.summary',
              readouts: [],
              fields: ['f_year', 'f_ref', 'f_dec'],
            },
          ],
        },
      ],
      messages: MESSAGES,
      locales: ['en', 'de'],
      defaultLocale: 'en',
    };
    const mountFor = (locale: 'en' | 'de'): readonly string[] => {
      const { container } = render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_year: '2026', f_ref: '1234567', f_dec: '1234.5' }}
          access={[
            { fieldId: 'f_year', access: 'read_only' },
            { fieldId: 'f_ref', access: 'read_only' },
            { fieldId: 'f_dec', access: 'read_only' },
          ]}
          idPrefix={`strdec-${locale}`}
          idFactory={seededIdFactory(`strdec-${locale}`)}
          valueDisplay={formCopy(locale).display}
        >
          <FormCopyContext.Provider value={formCopy(locale)}>
            <RenderedForm fields={schema.fields} translate={(key) => key} locale={locale} />
          </FormCopyContext.Provider>
        </FormProvider>,
      );
      const texts = readouts(container);
      cleanup();
      return texts;
    };

    expect(mountFor('en')).toEqual(['2026', '1234567', '1,234.5']);
    expect(mountFor('de')).toEqual(['2026', '1234567', '1.234,5']);
  });
});
