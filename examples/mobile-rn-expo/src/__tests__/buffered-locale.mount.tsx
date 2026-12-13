import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { HostCopyContext, RenderedForm, hostCopy } from '@azx-pbc/axiom-native';
import {
  controlOf,
  inputOf,
  mountCompiled,
  schemaOf,
  translate,
  valueOf,
} from '../../native/device-controls-support';

afterEach(() => {
  cleanup();
});

/**
 * The buffered numeric controls a reader types into, in the session's language.
 *
 * A locale decides which marks a keystroke is read under and which marks a committed value prints
 * with; it never decides the value. These cases mount the real renderer with a `locale` and drive
 * the real entries, so the printing, the parsing and the refusal wording are the ones a device
 * shows with no second translation step.
 */
describe('a buffered numeric entry in the session locale', () => {
  /**
   * The printed spelling of `12345.67` and the entry naming `23456.78`, per locale.
   *
   * Spanish and Italian leave a four-digit integer ungrouped, so every case here uses five whole
   * digits: the grouping mark is part of what a locale prints, not only the decimal mark.
   */
  const MARKS_CASES = [
    { locale: 'en', printed: '12,345.67', typed: '23,456.78' },
    { locale: 'de', printed: '12.345,67', typed: '23.456,78' },
    { locale: 'es', printed: '12.345,67', typed: '23.456,78' },
    { locale: 'fr', printed: '12 345,67', typed: '23 456,78' },
  ] as const;

  const DECIMAL_FIELD: CompiledField = {
    fieldId: 'f_rate',
    primitive: 'decimal',
    control: 'decimal',
    labelKey: 'l.rate',
  };

  /** A whole-number percentage, whose refusals name the percent rather than a bare integer. */
  const WHOLE_PERCENTAGE_FIELD: CompiledField = {
    fieldId: 'f_pct',
    primitive: 'integer',
    control: 'percentage',
    labelKey: 'l.pct',
  };

  /** One form whose language the case changes without unmounting the controls. */
  function LocaleSwitch({
    fields,
    locales,
  }: {
    readonly fields: readonly CompiledField[];
    readonly locales: readonly string[];
  }): ReactElement {
    const [locale, setLocale] = useState(locales[0] ?? 'en');
    return (
      <>
        {locales.map((option) => (
          <button key={option} type="button" onClick={() => setLocale(option)}>
            {`locale:${option}`}
          </button>
        ))}
        {/* The language switch a host performs: the copy and the tree's marks change together. */}
        <HostCopyContext.Provider value={hostCopy(locale)}>
          <RenderedForm fields={fields} translate={translate} locale={locale} />
        </HostCopyContext.Provider>
      </>
    );
  }

  it.each(MARKS_CASES)(
    'prints a clean decimal and reads its marks in $locale',
    ({ locale, printed, typed }) => {
      mountCompiled({
        compiled: schemaOf([DECIMAL_FIELD]),
        initialValues: { f_rate: '12345.67' },
        observedFieldId: 'f_rate',
        locale,
      });

      const input = inputOf('f_rate');
      expect(input.value).toBe(printed);

      fireEvent.change(input, { target: { value: typed } });
      // The committed value is canonical text whatever marks the reader typed it with.
      expect(JSON.parse(valueOf('f_rate'))).toBe('23456.78');
    },
  );

  it('follows the session locale when the rendered form omits its locale prop', () => {
    const compiled: CompiledSchema = {
      ...schemaOf([DECIMAL_FIELD]),
      locales: ['de'],
      defaultLocale: 'de',
    };
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_rate: '1234.5' }}
        access={[{ fieldId: 'f_rate', access: 'read_write' }]}
        idFactory={seededIdFactory('session-locale-buffer')}
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
      </FormProvider>,
    );

    expect(inputOf('f_rate').value).toBe('1.234,5');
  });

  it.each([
    { kind: 'a no-break space', pasted: '12\u00A0345,67' },
    { kind: 'a narrow no-break space', pasted: '12\u202F345,67' },
  ])('reads $kind pasted from a spreadsheet as the French group mark', ({ pasted }) => {
    mountCompiled({
      compiled: schemaOf([DECIMAL_FIELD]),
      initialValues: {},
      observedFieldId: 'f_rate',
      locale: 'fr',
    });

    fireEvent.change(inputOf('f_rate'), { target: { value: pasted } });
    expect(JSON.parse(valueOf('f_rate'))).toBe('12345.67');
  });

  it('refuses an ambiguous grouped entry without writing a value', () => {
    mountCompiled({
      compiled: schemaOf([DECIMAL_FIELD]),
      initialValues: { f_rate: '1.5' },
      observedFieldId: 'f_rate',
      locale: 'de',
    });

    const input = inputOf('f_rate');
    fireEvent.change(input, { target: { value: '1,2,3' } });
    // The entry stays as typed and the committed value is untouched.
    expect(input.value).toBe('1,2,3');
    expect(JSON.parse(valueOf('f_rate'))).toBe('1.5');
    const refusal = hostCopy('de').buffer('buffer.decimal.one_point', undefined);
    expect(controlOf('f_rate').textContent).toContain(refusal);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const descriptions = (input.getAttribute('aria-describedby') ?? '')
      .split(/\s+/u)
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent);
    expect(descriptions).toContain(refusal);
  });

  it.each(MARKS_CASES)(
    'writes a localized money entry as one canonical amount in $locale',
    ({ locale, printed, typed }) => {
      mountCompiled({
        compiled: schemaOf([
          {
            fieldId: 'f_price',
            primitive: 'money',
            control: 'money',
            currency: 'EUR',
            scale: 2,
            labelKey: 'l.price',
          },
        ]),
        initialValues: { f_price: { minor: '1234567', currency: 'EUR', scale: 2 } },
        observedFieldId: 'f_price',
        locale,
      });

      const input = inputOf('f_price');
      expect(input.value).toBe(printed);

      fireEvent.change(input, { target: { value: typed } });
      expect(JSON.parse(valueOf('f_price'))).toEqual({
        minor: '2345678',
        currency: 'EUR',
        scale: 2,
      });
    },
  );

  it.each([
    { locale: 'en', entry: '1.5', reason: 'buffer.percentage.no_point' },
    { locale: 'es', entry: '1,5', reason: 'buffer.percentage.no_point' },
    { locale: 'de', entry: 'viele', reason: 'buffer.percentage.digits' },
    { locale: 'fr', entry: '99999999999999999999', reason: 'buffer.percentage.not_safe' },
  ] as const)(
    'restates a whole-number refusal as $reason on a percentage in $locale',
    ({ locale, entry, reason }) => {
      mountCompiled({
        compiled: schemaOf([WHOLE_PERCENTAGE_FIELD]),
        initialValues: {},
        observedFieldId: 'f_pct',
        locale,
      });

      fireEvent.change(inputOf('f_pct'), { target: { value: entry } });
      expect(controlOf('f_pct').textContent).toContain(hostCopy(locale).buffer(reason, undefined));
      expect(JSON.parse(valueOf('f_pct'))).toBeNull();
    },
  );

  it('keeps a decimal percentage on the decimal wording', () => {
    mountCompiled({
      compiled: schemaOf([
        { fieldId: 'f_pct', primitive: 'decimal', control: 'percentage', labelKey: 'l.pct' },
      ]),
      initialValues: {},
      observedFieldId: 'f_pct',
      locale: 'es',
    });

    fireEvent.change(inputOf('f_pct'), { target: { value: '1,2,3' } });
    expect(controlOf('f_pct').textContent).toContain(
      hostCopy('es').buffer('buffer.decimal.one_point', undefined),
    );
    expect(JSON.parse(valueOf('f_pct'))).toBeNull();
  });

  it('steps a decimal slider onto canonical wire values in a comma-decimal locale', () => {
    mountCompiled({
      compiled: schemaOf([
        {
          fieldId: 'f_step',
          primitive: 'decimal',
          control: 'slider',
          labelKey: 'l.price',
          minimum: '0',
          maximum: '10',
          step: '0.5',
        },
      ]),
      initialValues: { f_step: '0' },
      observedFieldId: 'f_step',
      locale: 'de',
    });

    const input = inputOf('f_step');
    expect(input.value).toBe('0');

    fireEvent.change(input, { target: { value: '0,5' } });
    expect(JSON.parse(valueOf('f_step'))).toBe('0.5');
    expect(input.value).toBe('0,5');

    fireEvent.click(
      screen.getByRole('button', { name: hostCopy('de').integerStep('Price', 'increase') }),
    );
    expect(JSON.parse(valueOf('f_step'))).toBe('1');
    // The stepper writes the value itself, so the canonical text never returns to a localised
    // entry that a comma-decimal locale would refuse.
    expect(controlOf('f_step').querySelector('[role="alert"]')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: hostCopy('de').integerStep('Price', 'decrease') }),
    );
    expect(JSON.parse(valueOf('f_step'))).toBe('0.5');
    expect(input.value).toBe('0,5');
  });

  it('writes a whole-number slider step as the number the wire holds', () => {
    mountCompiled({
      compiled: schemaOf([
        {
          fieldId: 'f_whole',
          primitive: 'integer',
          control: 'slider',
          labelKey: 'l.price',
          minimum: 0,
          maximum: 10,
          step: 1,
        },
      ]),
      initialValues: { f_whole: 2 },
      observedFieldId: 'f_whole',
      locale: 'es',
    });

    fireEvent.click(
      screen.getByRole('button', { name: hostCopy('es').integerStep('Price', 'increase') }),
    );
    // The wire holds a number for an integer control, not the text the stepper displays.
    const written: unknown = JSON.parse(valueOf('f_whole'));
    expect(written).toBe(3);
    expect(inputOf('f_whole').value).toBe('3');
  });

  it('commits and canonicalizes a quantity draft that becomes valid in a new locale', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_qty',
        primitive: 'quantity',
        control: 'quantity',
        units: ['kg', 'g'],
        scale: 2,
        labelKey: 'l.qty',
      },
    ];
    mountCompiled({
      compiled: schemaOf(fields),
      initialValues: {},
      observedFieldId: 'f_qty',
      form: <LocaleSwitch fields={fields} locales={['en', 'de']} />,
    });

    const input = inputOf('f_qty');
    fireEvent.change(input, { target: { value: '01,50' } });
    expect(valueOf('f_qty')).toBe('null');
    fireEvent.click(screen.getByRole('button', { name: 'locale:de' }));
    expect(input.value).toBe('01,50');

    fireEvent.blur(input);
    expect(valueOf('f_qty')).toBe('{"value":"1.5","unit":"kg"}');
    expect(input.value).toBe('1,5');
  });

  it('reprints a clean entry in a new locale and keeps a half-typed one as typed', () => {
    const fields: readonly CompiledField[] = [DECIMAL_FIELD];
    mountCompiled({
      compiled: schemaOf(fields),
      initialValues: { f_rate: '1234.56' },
      observedFieldId: 'f_rate',
      form: <LocaleSwitch fields={fields} locales={['en', 'de']} />,
    });

    expect(inputOf('f_rate').value).toBe('1,234.56');

    fireEvent.click(screen.getByRole('button', { name: 'locale:de' }));
    // The committed amount is the buffer's baseline, so the switch reprints it in the new marks.
    expect(inputOf('f_rate').value).toBe('1.234,56');

    fireEvent.change(inputOf('f_rate'), { target: { value: '-' } });
    fireEvent.click(screen.getByRole('button', { name: 'locale:en' }));
    // A half-typed entry is the reader's, not the committed value, so no switch rewrites it.
    expect(inputOf('f_rate').value).toBe('-');
    expect(JSON.parse(valueOf('f_rate'))).toBe('1234.56');
  });
});
