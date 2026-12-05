// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import { LOCALES, formatDecimal } from '../format/index.js';
import { decimal } from './format-harness.js';
import { message } from './compiled-message.js';

/**
 * The adapter hands the active locale to a buffered money entry.
 *
 * `1.234,56` is one thousand two hundred and thirty-four and fifty-six hundredths under `de`.
 * The entry is read with that locale's marks and stored canonically; an ambiguous spelling stays
 * on screen with a refusal beside it instead of losing characters.
 */

afterEach(cleanup);

const DOCUMENT: CompiledSchema = {
  schemaId: 'shared_locale_entry',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_price',
      primitive: 'money',
      control: 'money',
      currency: 'EUR',
      scale: 2,
      labelKey: 'l.price',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_price', colSpan: 1 }],
    },
  ],
  messages: {
    'l.section': { en: message('Price') },
    'l.price': { en: message('Price') },
  },
};

const ACCESS = [{ fieldId: 'f_price', access: 'read_write' as const }];

/** The display hint a control names in its own description, read through the relation it states. */
function describedHint(control: HTMLElement): string {
  const describedBy = control.getAttribute('aria-describedby') ?? '';
  for (const id of describedBy.split(' ')) {
    const node = control.ownerDocument.getElementById(id);
    if (node?.hasAttribute('data-value-display')) return node.textContent ?? '';
  }
  throw new Error('no display hint describes the money entry');
}

describe('a money entry the host locale writes with a comma', () => {
  it('writes the canonical amount and paints an ambiguous entry as a refusal', () => {
    let handle: FormHandle | undefined;
    function Capture(): ReactElement {
      handle = useForm();
      return <span />;
    }
    render(
      <FormProvider compiled={DOCUMENT} initialValues={{}} access={ACCESS} idPrefix="locale">
        <Capture />
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} locale="de" />
      </FormProvider>,
    );
    const input = document.querySelector<HTMLInputElement>('input.ax-control--money');
    if (input === null) throw new Error('the money control did not render');

    fireEvent.change(input, { target: { value: '1.234,56' } });
    expect(handle?.getValues()['f_price']).toEqual({
      minor: '123456',
      currency: 'EUR',
      scale: 2,
    });
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.change(input, { target: { value: '12,3,4' } });
    const refusal = screen.getByRole('alert');
    expect(refusal.textContent).toBe('Use one decimal point.');
    // The ambiguous text is still the user's to correct.
    expect(input.value).toBe('12,3,4');
    act(() => {
      fireEvent.blur(input);
    });
    // A refused entry writes nothing: the record still holds the last complete amount.
    expect(handle?.getValues()['f_price']).toEqual({
      minor: '123456',
      currency: 'EUR',
      scale: 2,
    });
  });

  it('prints and accepts Arabic money amounts in the same ASCII marks the display layer prints', () => {
    let handle: FormHandle | undefined;
    function Capture(): ReactElement {
      handle = useForm();
      return <span />;
    }
    const initial = { minor: '123450', currency: 'EUR', scale: 2 };
    render(
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_price: initial }}
        access={ACCESS}
        idPrefix="ar-locale"
        valueDisplay={formCopy('ar').display}
      >
        <FormCopyContext.Provider value={formCopy('ar')}>
          <Capture />
          <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} locale="ar" />
        </FormCopyContext.Provider>
      </FormProvider>,
    );
    const input = document.querySelector<HTMLInputElement>('input.ax-control--money');
    if (input === null) throw new Error('the money control did not render');
    expect(input.value).toBe('1,234.50');

    fireEvent.change(input, { target: { value: '2,500.75' } });
    expect(handle?.getValues()['f_price']).toEqual({
      minor: '250075',
      currency: 'EUR',
      scale: 2,
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/** A five-digit decimal, so a locale's grouping and decimal marks are both visible. */
const DECIMAL_SCHEMA: CompiledSchema = {
  schemaId: 'shared_locale_decimal',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', labelKey: 'l.amount' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.amount',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_amount', colSpan: 1 }],
    },
  ],
  messages: {
    'l.amount': { en: message('Amount') },
    'l.section': { en: message('Amount') },
  },
};

describe('a decimal entry in every shipped locale', () => {
  it.each(LOCALES)('%s prints and accepts the marks the display layer prints', (locale) => {
    let handle: FormHandle | undefined;
    function Capture(): ReactElement {
      handle = useForm();
      return <span />;
    }
    const { container } = render(
      <FormProvider
        compiled={DECIMAL_SCHEMA}
        initialValues={{ f_amount: '12345.67' }}
        access={[{ fieldId: 'f_amount', access: 'read_write' }]}
        idPrefix="parity"
        valueDisplay={formCopy(locale).display}
      >
        <FormCopyContext.Provider value={formCopy(locale)}>
          <Capture />
          <RenderedForm fields={DECIMAL_SCHEMA.fields} translate={(key) => key} locale={locale} />
        </FormCopyContext.Provider>
      </FormProvider>,
    );
    const input = container.querySelector<HTMLInputElement>('#parity-f_amount');
    if (input === null) throw new Error('the decimal control did not render');

    // What the entry holds at rest is what the display layer prints for the same value: one
    // amount has one spelling inside one control, whichever layer is asked. A locale that groups
    // with a non-breaking space is compared on the space a reader actually types.
    const printed = formatDecimal(decimal('12345.67'), locale);
    const typed = (text: string): string => text.replace(/[\u00A0\u202F]/gu, ' ');
    expect(typed(input.value)).toBe(typed(printed));

    // Retyping exactly that spelling is accepted and stores the canonical amount, so a reader
    // who copies what they see cannot lose precision to a grouping mark.
    fireEvent.change(input, { target: { value: typed(printed) } });
    act(() => {
      fireEvent.blur(input);
    });
    expect(handle?.getValues()['f_amount']).toBe('12345.67');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/**
 * The money half of the same contract.
 *
 * A decimal keeps its spelling in the entry itself; a money amount is printed as a hint beside
 * the entry, carrying the currency the wire value names. Retyping that hint is the reader's
 * shortest path from what the page shows to what the record holds, so it must round-trip in
 * every shipped locale without the amount drifting by a mark or a scale.
 */
describe('a money entry in every shipped locale', () => {
  it.each(LOCALES)(
    '%s describes its amount as the display layer prints it, and accepts that',
    (locale) => {
      let handle: FormHandle | undefined;
      function Capture(): ReactElement {
        handle = useForm();
        return <span />;
      }
      const stored = { minor: '1234567', currency: 'EUR', scale: 2 };
      const replacement = { minor: '9876543', currency: 'EUR', scale: 2 };
      render(
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_price: stored }}
          access={ACCESS}
          idPrefix="money-parity"
          valueDisplay={formCopy(locale).display}
        >
          <FormCopyContext.Provider value={formCopy(locale)}>
            <Capture />
            <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} locale={locale} />
          </FormCopyContext.Provider>
        </FormProvider>,
      );
      const input = screen.getByRole('textbox');
      if (!(input instanceof HTMLInputElement)) throw new Error('the money entry is not an input');
      // One amount has one sentence: the hint beside the entry is the display layer's spelling of
      // the value the record holds.
      expect(describedHint(input)).toBe(formCopy(locale).display(stored));

      // That spelling is an entry a reader can type back, so it writes the amount it names rather
      // than lying beside an entry that refuses it.
      const printed = formCopy(locale).display(replacement);
      if (printed === undefined) throw new Error(`the ${locale} display has no money sentence`);
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: printed } });
      act(() => {
        fireEvent.blur(input);
      });
      expect(handle?.getValues()['f_price']).toEqual(replacement);
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );
});
