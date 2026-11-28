// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useLocaleAttributes } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The language and direction of the locale the form renders, resolved together.
 *
 * `useDirection` already answers the direction of the resolved catalogue key; this holds the
 * language beside it, so a screen reader voices the entry the text came from rather than the
 * host's request spelling. The component below is the typechecked usage example: it paints
 * both facts on the element that holds the text.
 */

const TRILINGUAL: CompiledSchema = {
  schemaId: 'react_locale_attributes',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'fr', 'ar'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
};

const ACCESS = [{ fieldId: 'f_note', access: 'read_write' }] as const;

function Tagged({ locale }: { readonly locale: string | undefined }): ReactElement {
  const { lang, dir } = useLocaleAttributes(locale);
  return (
    <div data-testid="tagged" lang={lang} dir={dir}>
      {lang}
    </div>
  );
}

function mount(locale: string | undefined): HTMLElement {
  render(
    <FormProvider compiled={TRILINGUAL} initialValues={{}} access={ACCESS}>
      <Tagged locale={locale} />
    </FormProvider>,
  );
  const tagged = document.querySelector<HTMLElement>('[data-testid="tagged"]');
  if (tagged === null) throw new Error('the tagged element never rendered');
  return tagged;
}

describe('the locale attributes', () => {
  it('states the default language left to right when the host names none', () => {
    const tagged = mount(undefined);
    expect(tagged.getAttribute('lang')).toBe('en');
    expect(tagged.getAttribute('dir')).toBe('ltr');
  });

  it('states the resolved language rather than the requested spelling', () => {
    const tagged = mount('fr-CA');
    expect(tagged.getAttribute('lang')).toBe('fr');
    expect(tagged.getAttribute('dir')).toBe('ltr');
  });

  it('states Arabic right to left for a regional request', () => {
    const tagged = mount('ar-EG');
    expect(tagged.getAttribute('lang')).toBe('ar');
    expect(tagged.getAttribute('dir')).toBe('rtl');
  });

  it('falls back to the document default for a language the catalogue lacks', () => {
    const tagged = mount('de');
    expect(tagged.getAttribute('lang')).toBe('en');
    expect(tagged.getAttribute('dir')).toBe('ltr');
  });
});
