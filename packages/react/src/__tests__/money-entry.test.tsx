// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useBufferedInput, useField } from '@azx-pbc/axiom-react';
import type { BufferedFormat, FormatContract } from '@azx-pbc/axiom-react';
import { formatContractOf, parseEntry } from '../store/parse-print.js';

afterEach(cleanup);

const PRICE: CompiledField = {
  fieldId: 'f_price',
  primitive: 'money',
  control: 'money',
  currency: 'EUR',
  scale: 2,
};

const MONEY = { kind: 'money' } as const satisfies BufferedFormat;

const SCHEMA: CompiledSchema = {
  schemaId: 'react_money_entry',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [PRICE],
};

const AMOUNT = { minor: '12345', currency: 'EUR', scale: 2 } as const;

function contract(locale: string): FormatContract {
  return formatContractOf(PRICE, MONEY, locale);
}

function money(minor: string): unknown {
  return { minor, currency: 'EUR', scale: 2 };
}

describe('a money entry reads the locale marks', () => {
  it.each([
    ['en', '1,234.56'],
    ['de', '1.234,56'],
  ] as const)('commits %s %j as 123456 minor units', (locale, text) => {
    expect(parseEntry(text, contract(locale))).toEqual({ kind: 'value', value: money('123456') });
  });

  it('strips a currency symbol around a pasted amount', () => {
    expect(parseEntry('$1,234.56', contract('en'))).toEqual({
      kind: 'value',
      value: money('123456'),
    });
    expect(parseEntry('1.234,56 €', contract('de'))).toEqual({
      kind: 'value',
      value: money('123456'),
    });
  });

  it('refuses a space inside the digits, because a space is no declared mark', () => {
    expect(parseEntry('1 234,56', contract('de'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });

  it('commits a negative amount as negative minor units', () => {
    expect(parseEntry('-12.50', contract('en'))).toEqual({
      kind: 'value',
      value: money('-1250'),
    });
  });

  it('refuses a fraction past the declared scale instead of rounding it', () => {
    expect(parseEntry('12.345', contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.money.scale_exceeded',
      params: { scale: 2 },
    });
  });

  it('reads a pasted leading plus as the amount it names', () => {
    expect(parseEntry('+12.50', contract('en'))).toEqual({
      kind: 'value',
      value: money('1250'),
    });
    expect(parseEntry('+$1,234.56', contract('en'))).toEqual({
      kind: 'value',
      value: money('123456'),
    });
    expect(parseEntry('+1.234,56 €', contract('de'))).toEqual({
      kind: 'value',
      value: money('123456'),
    });
  });

  it('refuses a plus followed by another sign', () => {
    expect(parseEntry('+-12.50', contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
    expect(parseEntry('++12.50', contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });

  it('reads pasted grouping spaces under a space grouped locale', () => {
    expect(parseEntry('1\u00A0234,56', contract('fr'))).toEqual({
      kind: 'value',
      value: money('123456'),
    });
    expect(parseEntry('1\u202F234,56', contract('fr'))).toEqual({
      kind: 'value',
      value: money('123456'),
    });
  });

  it('still refuses a pasted space where the locale groups with a dot', () => {
    expect(parseEntry('1\u00A0234,56', contract('de'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });

  it.each([
    ['en', '-$12.50', money('-1250')],
    ['en', '$-12.50', money('-1250')],
    ['en', '+$1,234.56', money('123456')],
    ['en', '$ 12.50', money('1250')],
    ['en', '- $12.50', money('-1250')],
    ['en', '12.50 €', money('1250')],
    ['en', '-12.50 €', money('-1250')],
    ['en', '\u{1E2FF}12.50', money('1250')],
    ['en', '-\u{1E2FF}12.50', money('-1250')],
    ['en', '12.50 \u{1E2FF}', money('1250')],
  ] as const)(
    'strips one leading or trailing currency symbol from %s %j',
    (locale, text, expected) => {
      expect(parseEntry(text, contract(locale))).toEqual({ kind: 'value', value: expected });
    },
  );

  it.each(['€', '-€', '+€', '\u{1E2FF}'] as const)(
    'treats a standalone currency symbol %j as a partial entry',
    (text) => {
      expect(parseEntry(text, contract('en'))).toEqual({ kind: 'partial' });
    },
  );

  it.each([
    ['12 € 34', 'buffer.decimal.digits'],
    ['$$12.50', 'buffer.decimal.digits'],
    ['12.50 €€', 'buffer.decimal.fraction_digits'],
    ['$12.50 €', 'buffer.decimal.fraction_digits'],
    ['- 12.50', 'buffer.decimal.digits'],
  ] as const)(
    'refuses interior, duplicate, conflicting symbols, or sign-space without symbol (%j)',
    (text, reason) => {
      expect(parseEntry(text, contract('en'))).toEqual({
        kind: 'invalid',
        reason,
      });
    },
  );

  it('refuses pasted money amounts whose minor units exceed the decimal precision budget', () => {
    expect(parseEntry(`${'1'.repeat(40)}.50`, contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.money.not_amount',
    });
    expect(parseEntry(`${'1'.repeat(34)}.50`, contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.money.not_amount',
    });
    expect(parseEntry(`${'1'.repeat(32)}.50`, contract('en'))).toEqual({
      kind: 'value',
      value: money(`${'1'.repeat(32)}50`),
    });
  });

  it('handles large whitespace-heavy inputs without currency symbols in linear time', () => {
    expect(parseEntry(`1${' '.repeat(100_000)}2`, contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
    expect(parseEntry(`${' '.repeat(100_000)}1`, contract('en'))).toEqual({
      kind: 'value',
      value: money('100'),
    });
    expect(parseEntry(`${' '.repeat(100_000)}-${' '.repeat(100_000)}1`, contract('en'))).toEqual({
      kind: 'invalid',
      reason: 'buffer.decimal.digits',
    });
  });
});

function MoneyReader({ locale }: { readonly locale: string }): ReactElement {
  const buffer = useBufferedInput('f_price', MONEY, undefined, { locale });
  const field = useField('f_price');
  return (
    <div>
      <input
        aria-label="amount"
        value={buffer.text}
        onChange={(event) => buffer.setText(event.target.value)}
        onBlur={buffer.onBlur}
        onKeyDown={(event) => {
          if (event.key === 'Enter') buffer.commit();
        }}
      />
      <span data-testid="value">{JSON.stringify(field.value)}</span>
      <span data-testid="kind">{buffer.parseKind}</span>
      <span data-testid="dirty">{buffer.dirty ? 'dirty' : 'clean'}</span>
      <span data-testid="error">{buffer.parseError ?? ''}</span>
      <span data-testid="params">{JSON.stringify(buffer.parseErrorParams ?? null)}</span>
    </div>
  );
}

function Harness({ locale }: { readonly locale: string }): ReactElement {
  return (
    <FormProvider
      compiled={SCHEMA}
      initialValues={{ f_price: AMOUNT }}
      access={[{ fieldId: 'f_price', access: 'read_write' }]}
    >
      <MoneyReader locale={locale} />
    </FormProvider>
  );
}

function input(): HTMLInputElement {
  return screen.getByRole('textbox', { name: 'amount' }) as HTMLInputElement;
}

function at(testId: string): string {
  return document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '';
}

function stored(): unknown {
  return JSON.parse(at('value')) as unknown;
}

function type(value: string): void {
  fireEvent.change(input(), { target: { value } });
}

describe('a buffered money control', () => {
  it('re-prints a clean buffer in the new marks when the locale changes', () => {
    const { rerender } = render(<Harness locale="en" />);
    expect(input().value).toBe('123.45');

    rerender(<Harness locale="de" />);

    // The text the control printed under `en` is read under `de`'s marks: `.` is a group mark
    // there, so leaving the old text would show a refusal over the library's own print.
    expect(input().value).toBe('123,45');
    expect(at('kind')).toBe('value');
    expect(at('dirty')).toBe('clean');
    expect(at('error')).toBe('');
    expect(stored()).toEqual(AMOUNT);

    fireEvent.blur(input());
    expect(input().value).toBe('123,45');
    expect(at('error')).toBe('');
    expect(stored()).toEqual(AMOUNT);
  });

  it('keeps a dirty entry exactly as typed across a locale change', () => {
    const { rerender } = render(<Harness locale="en" />);
    type('12.');
    expect(input().value).toBe('12.');

    rerender(<Harness locale="de" />);

    expect(input().value).toBe('12.');
    expect(at('kind')).toBe('invalid');
    expect(at('dirty')).toBe('dirty');
    expect(stored()).toEqual(AMOUNT);
  });

  it('keeps a trailing decimal mark while it is typed and writes nothing yet', () => {
    render(<Harness locale="de" />);
    type('12,');
    expect(input().value).toBe('12,');
    expect(at('kind')).toBe('partial');
    expect(at('dirty')).toBe('dirty');
    expect(stored()).toEqual(AMOUNT);

    type('12,5');
    expect(input().value).toBe('12,5');
    expect(at('kind')).toBe('value');
    expect(stored()).toEqual(money('1250'));
  });

  it('clears the committed value to null for an empty entry', () => {
    render(<Harness locale="en" />);
    type('');
    expect(input().value).toBe('');
    expect(stored()).toBeNull();
  });

  it('commits a negative amount as negative minor units', () => {
    render(<Harness locale="en" />);
    type('-12.50');
    expect(input().value).toBe('-12.50');
    expect(stored()).toEqual(money('-1250'));
  });

  it('commits the entry on both blur and Enter', () => {
    render(<Harness locale="de" />);
    type('12,5');
    expect(stored()).toEqual(money('1250'));

    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(stored()).toEqual(money('1250'));
    expect(at('error')).toBe('');

    fireEvent.blur(input());
    expect(stored()).toEqual(money('1250'));
    expect(at('error')).toBe('');
  });

  it('commits a pasted amount with a currency symbol through the buffered control', () => {
    render(<Harness locale="en" />);
    type('$1,234.56');

    expect(input().value).toBe('$1,234.56');
    expect(at('kind')).toBe('value');
    expect(at('error')).toBe('');
    expect(stored()).toEqual(money('123456'));
  });

  it('refuses a fraction past the declared scale and names the scale', () => {
    render(<Harness locale="en" />);
    type('12.345');

    expect(input().value).toBe('12.345');
    expect(at('kind')).toBe('invalid');
    expect(at('error')).toBe('buffer.money.scale_exceeded');
    expect(at('params')).toBe('{"scale":2}');
    // The refused entry never becomes a rounded amount.
    expect(stored()).toEqual(AMOUNT);
  });
});
