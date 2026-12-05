// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import {
  FormProvider,
  UNDECIDED_VALUE_TEXT,
  seededIdFactory,
  useField,
} from '@azx-pbc/axiom-react';
import type { CompiledSchema, TimeslotValue } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, formCopy } from '../copy.js';
import { DatePicker } from '../pickers/DatePicker.js';
import { TimeSegments } from '../pickers/TimeSegments.js';
import { RenderedForm } from '../render/dom.js';
import { formatBytes } from '../format/bytes.js';
import { scheduleText } from '../schedule/timeslot.js';
import {
  LOCALES,
  formatCivilDate,
  formatDecimal,
  formatInstant,
  formatMoney,
  isCivilDateString,
  isCurrencyCode,
  isDecimalString,
  isInstantString,
} from '../format/index.js';
import { TIMESLOT_FIXTURE, mountControl } from './control-harness.js';
import { civilDate, currencyCode, decimal, moneyText } from './format-harness.js';
import { withForbiddenIntl } from './forbidden-intl.js';
import { message } from './compiled-message.js';

/**
 * Everything the package renders for a value, in every shipped language, with every host
 * formatter poisoned.
 *
 * The vendored tables are the contract: a locale-sensitive API that a dependency or a control
 * reaches would read the device's locale data instead, and the same record would then render
 * differently on Node, in a browser and on Hermes. Poisoning the APIs and rendering the real
 * controls is the only check that also covers a library's own call, which reading our own bytes
 * cannot see.
 */

const MESSAGES = {
  'l.label': { en: message('Label') },
  'l.summary': { en: message('Summary') },
};

/** A decimal, a quantity, a duration, an instant and money: one of each value a recap lists. */
const SCHEMA: CompiledSchema = {
  schemaId: 'intl_free_rendering',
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
  locales: [...LOCALES],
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

/** The record the session holds, read through the binding rather than through the markup. */
function RecordValueReader(): ReactElement {
  const field = useField('f_amount');
  return <output data-testid="stored">{JSON.stringify(field.value)}</output>;
}

/** One form over the schema above, painted in the host locale with its `display` port. */
function mountForm(locale: string): HTMLElement {
  const { container } = render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={INITIAL}
      access={ACCESS}
      showErrors="always"
      idPrefix="intl"
      idFactory={seededIdFactory('intl')}
      valueDisplay={formCopy(locale).display}
    >
      <FormCopyContext.Provider value={formCopy(locale)}>
        <RenderedForm fields={SCHEMA.fields} translate={(key) => key} locale={locale} />
      </FormCopyContext.Provider>
      <RecordValueReader />
    </FormProvider>,
  );
  return container;
}

/** The text of every summary-card readout, in declaration order. */
function readouts(container: HTMLElement): readonly string[] {
  return [...container.querySelectorAll('[data-summary] dd')].map((node) => node.textContent ?? '');
}

const pickerBase = {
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

const HELD_SLOT: TimeslotValue = {
  slotId: 'slot-a',
  localDate: '2026-03-04',
  start: '2026-03-04T09:00:00.000Z',
  end: '2026-03-04T11:00:00.000Z',
};

/** Equal starts make the scheduler's stable slot-id tie-break part of the rendered path. */
const TIED_SLOTS: readonly TimeslotValue[] = ['slot-b', 'slot-a'].map((slotId) => ({
  slotId,
  localDate: '2026-09-01',
  start: '2026-09-01T09:00:00.000Z',
  end: '2026-09-01T10:00:00.000Z',
}));

describe('the formatting door', () => {
  it.each(LOCALES)('%s formats every value kind without a host formatter', async (locale) => {
    await withForbiddenIntl((calls) => {
      const amount = decimal('1234.5');
      expect(isDecimalString('1234.5')).toBe(true);
      expect(formatDecimal(amount, locale)).not.toBe('');
      expect(isCurrencyCode('EUR')).toBe(true);
      const money = formatMoney(moneyText('1234.50'), locale, currencyCode('EUR'));
      expect(money.amount).not.toBe('');
      expect(money.currency).toBe('EUR');
      expect(isCivilDateString('2026-03-04')).toBe(true);
      expect(formatCivilDate(civilDate('2026-03-04'), locale)).not.toBe('');
      expect(isInstantString('2026-03-04T09:30:00.000Z')).toBe(true);
      const instant = '2026-03-04T09:30:00.000Z';
      if (!isInstantString(instant)) throw new Error('the fixture instant is invalid');
      expect(formatInstant(instant, locale)).not.toBe('');
      expect(formCopy(locale).display(1234.5, 'decimal')).not.toBe('');
      expect(formCopy(locale).countryName('DE')).not.toBe('');
      expect(formCopy(locale).display([], 'array', 'record')).not.toBe(UNDECIDED_VALUE_TEXT);
      expect(formatBytes(5_100_000_000, locale)).toContain('5');
      expect(calls).toEqual([]);
    });
  });
});

describe('the value readouts a recap paints', () => {
  it.each(LOCALES)(
    '%s formats decimal, quantity, duration and instant readouts without a host formatter',
    async (locale) => {
      await withForbiddenIntl((calls) => {
        const container = mountForm(locale);
        const cells = readouts(container);
        const expectedDecimal = formatDecimal(decimal('1234.5'), locale);
        const instant = INITIAL.f_instant;

        expect(cells[0]).toBe(expectedDecimal);
        expect(cells[1]).toBe(`${expectedDecimal} sqm`);
        // The summary and the control state one amount one way: the readout is the same
        // sentence the entry is described by, not a second spelling of the same record.
        expect(cells[1]).toBe(
          container.querySelector('[data-binding="f_quantity"] [data-value-display]')?.textContent,
        );
        expect(cells[2]).toContain('90');
        expect(cells[2]).not.toBe(UNDECIDED_VALUE_TEXT);
        if (!isInstantString(instant)) throw new Error('the fixture instant is invalid');
        expect(cells[3]).toBe(formatInstant(instant, locale));
        expect(cells[3]).not.toContain('T09:30');

        // The unit affix is the locale's word, connected to the entry by the relation it states.
        const affix = container.querySelector('.ax-duration-unit');
        const entry = container.querySelector<HTMLInputElement>('#intl-f_duration');
        expect(affix?.textContent).toBe(formCopy(locale).durationUnit('minutes'));
        expect((entry?.getAttribute('aria-describedby') ?? '').split(' ')).toContain(affix?.id);
        expect(calls).toEqual([]);
      });
    },
  );
});

describe('the pickers', () => {
  it.each(LOCALES)('%s opens its date picker without a host formatter', async (locale) => {
    await withForbiddenIntl((calls) => {
      render(
        <DatePicker
          {...pickerBase}
          controlId="d1"
          locale={locale}
          value="2026-03-04"
          setValue={() => undefined}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: scheduleText(locale).chooseDate }));
      expect(screen.getByRole('dialog')).toBeDefined();
      expect(calls).toEqual([]);
    });
  });

  it.each(LOCALES)('%s edits its time segments without a host formatter', async (locale) => {
    await withForbiddenIntl((calls) => {
      const changes: string[] = [];
      render(
        <TimeSegments
          controlId="t1"
          value="09:30:45"
          onChange={(value) => changes.push(value)}
          seconds
          locale={locale}
          disabled={false}
          readOnly={false}
          label="Visit time"
          describedBy={undefined}
          invalid={false}
          required={false}
          onBlur={() => undefined}
        />,
      );
      fireEvent.keyDown(screen.getByRole('spinbutton', { name: scheduleText(locale).minutes }), {
        key: 'ArrowUp',
      });
      expect(changes).toEqual(['09:31:45']);
      expect(calls).toEqual([]);
    });
  });

  it.each(LOCALES)('%s paints its schedule calendar without a host formatter', async (locale) => {
    await withForbiddenIntl(async (calls) => {
      mountControl('timeslot', TIMESLOT_FIXTURE, {
        locale,
        initialValues: { f_value: HELD_SLOT },
        optionSources: {
          s_slot: async () => ({
            items: TIED_SLOTS.map((value) => ({ labelKey: 'l.value', value })),
            nextCursor: null,
          }),
        },
      });
      const opened = screen.getByRole('grid').getAttribute('aria-label');
      // The availability page arrives after the first paint, and the calendar repaints on the
      // month it states. The poison must last through that settling, not stop at frame zero.
      expect(await screen.findAllByRole('option', { name: /l\.value/u })).toHaveLength(2);
      expect(screen.getByRole('grid').getAttribute('aria-label')).not.toBe(opened);
      expect(calls).toEqual([]);
    });
  });
});
