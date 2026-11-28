// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { LocaleShell } from '../locale-shell';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The page's direction and language.
 *
 * The bindings resolve the direction of the locale the form actually renders and deliberately do
 * not touch the document element, so the host paints `dir` and `lang` on its own container and
 * states the same facts on the page. This holds the wiring both ways round: an RTL document
 * states `rtl` and `ar` (`ar` is declared on the artifact, not read from the device's ICU), and
 * an LTR one states `ltr`. It also holds the layout rule the direction relies on: no inline
 * physical spacing, so the same markup mirrors.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const BIDIRECTIONAL: CompiledSchema = {
  schemaId: 's_bidirectional',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'ar'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
  messages: { 'l.note': { en: message('Note'), ar: message('ملاحظة') } },
};

function mount(locale: string): HTMLElement {
  render(
    <FormProvider
      compiled={BIDIRECTIONAL}
      initialValues={{ f_note: 'x' }}
      overlay={{ accessVersion: 1, defaultAccess: 'read_write', rules: [] }}
    >
      <LocaleShell locale={locale}>
        <RenderedForm fields={BIDIRECTIONAL.fields} translate={(key) => key} />
      </LocaleShell>
    </FormProvider>,
  );
  const shell = document.querySelector<HTMLElement>('.axiom-locale');
  if (shell === null) throw new Error('the locale shell painted no container');
  return shell;
}

describe('the locale shell', () => {
  it('states the language and the right-to-left direction of the rendered locale', () => {
    const shell = mount('ar');
    expect(shell.getAttribute('lang')).toBe('ar');
    expect(shell.getAttribute('dir')).toBe('rtl');
    // The page carries one form in one locale, so the root takes both facts the form states:
    // an Arabic document is declared Arabic, not left as the shell's English. The English
    // application chrome marks itself `lang="en"` instead.
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('ar');
  });

  it('states left-to-right for a declared LTR locale', () => {
    const shell = mount('en');
    expect(shell.getAttribute('lang')).toBe('en');
    expect(shell.getAttribute('dir')).toBe('ltr');
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
  });

  it('uses no inline physical spacing, so the layout mirrors with `dir`', () => {
    mount('ar');
    for (const element of document.querySelectorAll<HTMLElement>('[style]')) {
      expect(element.style.marginLeft, element.outerHTML).toBe('');
      expect(element.style.marginRight, element.outerHTML).toBe('');
      expect(element.style.paddingLeft, element.outerHTML).toBe('');
      expect(element.style.paddingRight, element.outerHTML).toBe('');
      expect(element.style.left, element.outerHTML).toBe('');
      expect(element.style.right, element.outerHTML).toBe('');
    }
  });
});
