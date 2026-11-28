// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';

/**
 * The adapter hands the active locale to a buffered money entry.
 *
 * `1.234,56` is one thousand two hundred and thirty-four and fifty-six hundredths under `de`.
 * The entry is read with that locale's marks and stored canonically; an ambiguous spelling stays
 * on screen with a refusal beside it instead of losing characters.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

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
