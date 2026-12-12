// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useBufferedInput } from '@azx-pbc/axiom-react';
import type { BufferedFormat } from '@azx-pbc/axiom-react';
import { formatContractOf, parseEntry, printEntry } from '../store/parse-print.js';

afterEach(cleanup);

/**
 * A decimal the locale writes with a comma.
 *
 * `125,50` is one hundred and twenty-five and a half in most of the locales this product
 * declares. The parse reads the host locale's marks and writes the canonical wire text; an
 * ambiguous entry is refused visibly rather than having characters dropped from it.
 */

const PRICE: CompiledField = {
  fieldId: 'f_price',
  primitive: 'money',
  control: 'money',
  currency: 'EUR',
  scale: 2,
};

const DECIMAL: BufferedFormat = { kind: 'decimal' };
const MONEY: BufferedFormat = { kind: 'money' };

function decimal(locale: string): ReturnType<typeof formatContractOf> {
  return formatContractOf(
    { fieldId: 'f_line', primitive: 'decimal', control: 'decimal' },
    DECIMAL,
    locale,
  );
}

function money(locale: string): ReturnType<typeof formatContractOf> {
  return formatContractOf(PRICE, MONEY, locale);
}

describe('a decimal entry in the locale punctuation', () => {
  it.each([
    ['es', '125,50', { kind: 'value', value: '125.5' }],
    ['es', '1.234,56', { kind: 'value', value: '1234.56' }],
    ['de', '1.234,56', { kind: 'value', value: '1234.56' }],
    ['en', '125.5', { kind: 'value', value: '125.5' }],
    ['en', '125.50', { kind: 'value', value: '125.5' }],
    ['en', '1,234.56', { kind: 'value', value: '1234.56' }],
  ] as const)('reads %s %j as %j', (locale, text, expected) => {
    expect(parseEntry(text as string, decimal(locale))).toEqual(expected);
  });

  it('refuses a second decimal mark instead of reading the digits as one number', () => {
    expect(parseEntry('12,3,4', decimal('es'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.one_point',
    });
    expect(parseEntry('12.3.4', decimal('de'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });

  it('refuses a comma decimal where the locale groups with a comma', () => {
    // `125,50` is not a grouped thousand under `en`: the second group is two digits.
    expect(parseEntry('125,50', decimal('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });
});

describe('the locale tag a host forwards', () => {
  it.each([
    ['es', 'ES-MX'],
    ['es', 'es_MX'],
    ['pt', 'PT_BR'],
    ['fr', ' fr '],
  ] as const)('reads %s marks from the tag %j', (canonical, tag) => {
    expect(printEntry('1234.5', decimal(tag))).toBe(printEntry('1234.5', decimal(canonical)));
  });

  it.each(['ES-MX', 'es_MX'] as const)('prints Spanish marks for %j', (tag) => {
    // Spanish groups only from five digits, so a four-digit amount stays ungrouped.
    expect(printEntry('1234.5', decimal(tag))).toBe('1234,5');
    expect(parseEntry('1.234,56', decimal(tag))).toEqual({ kind: 'value', value: '1234.56' });
  });

  it('prints French marks for a padded tag', () => {
    expect(printEntry('1234.5', decimal(' fr '))).toBe('1 234,5');
  });

  it.each(['constructor', 'toString', 'valueOf', '__proto__'] as const)(
    'reads the canonical marks for the prototype-shaped tag %j',
    (tag) => {
      expect(printEntry('1234.5', decimal(tag))).toBe('1,234.5');
      expect(parseEntry('1,234.5', decimal(tag))).toEqual({ kind: 'value', value: '1234.5' });
    },
  );

  it.each(['ja-JP', ''] as const)('reads the canonical marks for the tag %j', (tag) => {
    expect(printEntry('1234.5', decimal(tag))).toBe('1,234.5');
    expect(parseEntry('1234.5', decimal(tag))).toEqual({ kind: 'value', value: '1234.5' });
  });

  it('lets an explicit separators override win over the locale', () => {
    const overridden = formatContractOf(
      { fieldId: 'f_line', primitive: 'decimal', control: 'decimal' },
      DECIMAL,
      'es',
      { decimal: '.', group: ',' },
    );
    expect(printEntry('1234.5', overridden)).toBe('1,234.5');
    expect(parseEntry('1,234.5', overridden)).toEqual({ kind: 'value', value: '1234.5' });
  });
});

describe('a decimal entry in the remaining shipped locales', () => {
  it.each([
    ['it', '1.234,56'],
    ['ru', '1 234,56'],
    ['zh', '1,234.56'],
    ['ar', '1,234.56'],
  ] as const)('reads %s %j as 1234.56', (locale, text) => {
    expect(parseEntry(text as string, decimal(locale))).toEqual({
      kind: 'value',
      value: '1234.56',
    });
  });

  it.each([
    ['en', '1,234.5', '12,345.5'],
    ['es', '1234,5', '12.345,5'],
    ['pt', '1.234,5', '12.345,5'],
    ['fr', '1 234,5', '12 345,5'],
    ['ar', '1,234.5', '12,345.5'],
    ['de', '1.234,5', '12.345,5'],
    ['it', '1234,5', '12.345,5'],
    ['ru', '1 234,5', '12 345,5'],
    ['zh', '1,234.5', '12,345.5'],
  ] as const)(
    'prints and round-trips 4-digit (%j) and 5-digit (%j) decimals in %s matching CLDR minimumGroupingDigits',
    (locale, fourDigit, fiveDigit) => {
      const contract = decimal(locale);
      expect(printEntry('1234.5', contract)).toBe(fourDigit);
      expect(parseEntry(fourDigit, contract)).toEqual({ kind: 'value', value: '1234.5' });
      expect(printEntry('12345.5', contract)).toBe(fiveDigit);
      expect(parseEntry(fiveDigit, contract)).toEqual({ kind: 'value', value: '12345.5' });
    },
  );

  it('reads the dotted and spaced groupings as the same decimal', () => {
    expect(parseEntry('1.234,56', decimal('it'))).toEqual({
      kind: 'value',
      value: '1234.56',
    });
    expect(parseEntry('1 234,56', decimal('ru'))).toEqual(parseEntry('1.234,56', decimal('it')));
  });

  it.each([
    ['it', '12,3,4'],
    ['ru', '12,3,4'],
    ['zh', '12.3.4'],
  ] as const)('refuses an ambiguous %s %j instead of guessing', (locale, text) => {
    expect(parseEntry(text as string, decimal(locale))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.one_point',
    });
  });
});

describe('a pasted grouping space', () => {
  it.each(['\u00A0', '\u202F'] as const)(
    'reads a pasted 1%s234,56 under ru as 1234.56',
    (space) => {
      expect(parseEntry(`1${space}234,56`, decimal('ru'))).toEqual({
        kind: 'value',
        value: '1234.56',
      });
    },
  );

  it('still refuses the space where the locale groups with a dot', () => {
    expect(parseEntry('1\u00A0234,56', decimal('it'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });

  it('keeps reading a non-breaking group a host override names', () => {
    const narrow = formatContractOf(
      { fieldId: 'f_line', primitive: 'decimal', control: 'decimal' },
      { kind: 'decimal' },
      undefined,
      { decimal: ',', group: '\u00A0' },
    );
    expect(parseEntry('1\u00A0234,56', narrow)).toEqual({
      kind: 'value',
      value: '1234.56',
    });
  });
});

describe('a money entry in the locale punctuation', () => {
  it.each([
    ['es', '125,50', { minor: '12550', currency: 'EUR', scale: 2 }],
    ['de', '1.234,56', { minor: '123456', currency: 'EUR', scale: 2 }],
    ['en', '1,234.56', { minor: '123456', currency: 'EUR', scale: 2 }],
  ] as const)('reads %s %j as %j', (locale, text, minor) => {
    expect(parseEntry(text as string, money(locale))).toEqual({ kind: 'value', value: minor });
  });

  it('prints the committed amount with the locale decimal mark', () => {
    const value = { minor: '12550', currency: 'EUR', scale: 2 };
    expect(printEntry(value, money('es'))).toBe('125,50');
    expect(printEntry(value, money('en'))).toBe('125.50');
  });
});

function BufferReader({ locale }: { readonly locale: string }): ReactElement {
  const buffer = useBufferedInput('f_price', MONEY, undefined, { locale });
  return (
    <div>
      <input
        aria-label="price"
        value={buffer.text}
        onChange={(event) => buffer.setText(event.target.value)}
      />
      {buffer.parseError === undefined ? null : (
        <p role="alert" data-testid="refusal">
          {buffer.parseError}
        </p>
      )}
    </div>
  );
}

const SCHEMA: CompiledSchema = {
  schemaId: 'react_buffer_locale',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [PRICE],
};

describe('a refused entry reaches the control', () => {
  it('stores the locale amount, and paints an ambiguous one as a refusal', () => {
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_price', access: 'read_write' }]}
      >
        <BufferReader locale="es" />
      </FormProvider>,
    );
    const input = screen.getByRole('textbox', { name: 'price' });

    fireEvent.change(input, { target: { value: '125,50' } });
    expect(screen.queryByTestId('refusal')).toBeNull();

    fireEvent.change(input, { target: { value: '12,3,4' } });
    expect(screen.getByTestId('refusal').textContent).toBe('buffer.decimal.one_point');
    // The ambiguous text stays on screen, so the user can correct it instead of losing digits.
    expect((input as HTMLInputElement).value).toBe('12,3,4');
  });
});
