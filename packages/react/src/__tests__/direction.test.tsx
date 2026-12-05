// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { FormProvider, useDirection } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

afterEach(cleanup);

/**
 * `useDirection` resolves the locale the form actually renders, then asks the runtime's vendored
 * script map. It is a host input, not a document effect: the library never sets `dir` on the
 * document, so two forms in different directions can share a page.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'direction_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'ar'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: {
    'field.note': { en: 'Note', ar: 'ملاحظة' },
  },
};

const ARABIC_ONLY: CompiledSchema = {
  schemaId: 'direction_arabic_only',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['ar'],
  defaultLocale: 'ar',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: {
    'field.note': { ar: 'ملاحظة' },
  },
};

const CATALOGUE_ONLY: CompiledSchema = {
  schemaId: 'direction_catalogue_only',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: {
    'field.note': { ar: 'ملاحظة' },
  },
};

function DirectionReader(props: {
  readonly locale?: string;
  readonly log: string[];
}): ReactElement {
  const direction = useDirection(props.locale);
  props.log.push(direction);
  return <span data-dir={direction} data-locale={props.locale ?? ''} />;
}

function mount(
  schema: CompiledSchema,
  locale?: string,
): {
  readonly container: HTMLElement;
  readonly log: string[];
} {
  const log: string[] = [];
  const { container } = render(
    <FormProvider compiled={schema} initialValues={{}} idPrefix="direction">
      <DirectionReader {...(locale === undefined ? {} : { locale })} log={log} />
    </FormProvider>,
  );
  return { container, log };
}

describe('useDirection', () => {
  it('answers the locale the host asked for', () => {
    expect(
      mount(SCHEMA, 'ar').container.querySelector('[data-dir]')?.getAttribute('data-dir'),
    ).toBe('rtl');
    expect(
      mount(SCHEMA, 'en').container.querySelector('[data-dir]')?.getAttribute('data-dir'),
    ).toBe('ltr');
  });

  it('falls back to the document default for a locale the catalogue does not carry', () => {
    expect(
      mount(SCHEMA, 'de').container.querySelector('[data-dir]')?.getAttribute('data-dir'),
    ).toBe('ltr');
    expect(mount(SCHEMA).container.querySelector('[data-dir]')?.getAttribute('data-dir')).toBe(
      'ltr',
    );
  });

  it('answers a single-locale artifact, and a catalogue-only artifact, from that locale', () => {
    expect(mount(ARABIC_ONLY).container.querySelector('[data-dir]')?.getAttribute('data-dir')).toBe(
      'rtl',
    );
    // A single-locale document may omit `locales`/`defaultLocale`; the catalogue still names one.
    expect(
      mount(CATALOGUE_ONLY).container.querySelector('[data-dir]')?.getAttribute('data-dir'),
    ).toBe('rtl');
  });

  it('does not mutate the document', () => {
    expect(document.documentElement.getAttribute('dir')).toBeNull();
    mount(SCHEMA, 'ar');
    expect(document.documentElement.getAttribute('dir')).toBeNull();
    expect(document.body.getAttribute('dir')).toBeNull();
  });
});
