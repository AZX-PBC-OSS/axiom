// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { directionOf, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import { cardinalCategory, formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import { FormProvider, useFormatMessage, useLocaleAttributes } from '@azx-pbc/axiom-react';

/**
 * The underscore spelling a host forwards is a locale the door places consistently, while genuine
 * formatting failures surface explicitly instead of degrading into raw message keys.
 *
 * Hosts on Android, Java, and POSIX commonly forward underscore-delimited tags such as `en_US`.
 * `directionOf`, `cardinalCategory`, `resolveSchemaLocale`, `formatCatalogueMessage`, and the
 * React hooks all agree on `en_US`, producing translated copy and canonical BCP-47 hyphenated
 * `lang` attributes. At the same time, the React message-formatting fallback only absorbs missing
 * message arguments and unformattable structured values; invalid locale tags, malformed plural
 * ASTs, missing `other` branches, and runtime count/argument failures throw instead of leaking
 * raw message keys into the UI.
 */

const TEXT = (locale: string, value: string): CompiledMessage => ({
  source: value,
  locale,
  nodes: [{ kind: 'content', value }],
});

const SCHEMA: CompiledSchema = {
  schemaId: 'review_probe_underscore_locale',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' }],
  messages: {
    'field.note': { en: TEXT('en', 'Note'), fr: TEXT('fr', 'Nota') },
    'field.count': {
      en: {
        source: '{count, plural, one {# item} other {# items}}',
        locale: 'en',
        nodes: [
          {
            kind: 'plural',
            name: 'count',
            offset: 0,
            cases: {
              one: [{ kind: 'pound' }, { kind: 'content', value: ' item' }],
              other: [{ kind: 'pound' }, { kind: 'content', value: ' items' }],
            },
          },
        ],
      },
      fr: {
        source: '{count, plural, one {# element} other {# elements}}',
        locale: 'fr',
        nodes: [
          {
            kind: 'plural',
            name: 'count',
            offset: 0,
            cases: {
              one: [{ kind: 'pound' }, { kind: 'content', value: ' element' }],
              other: [{ kind: 'pound' }, { kind: 'content', value: ' elements' }],
            },
          },
        ],
      },
    },
  },
};

const NO_CATALOGUE_SCHEMA: CompiledSchema = {
  schemaId: 'review_probe_underscore_no_catalogue',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
};

const ACCESS = [{ fieldId: 'f_note', access: 'read_write' }] as const;

afterEach(cleanup);

function Note({ locale }: { readonly locale: string }): ReactElement {
  const translate = useFormatMessage(locale);
  const { lang, dir } = useLocaleAttributes(locale);
  return (
    <span data-testid="note" lang={lang} dir={dir}>
      {translate('field.note')}
    </span>
  );
}

function AttrsOnly({ locale }: { readonly locale: string }): ReactElement {
  const { lang, dir } = useLocaleAttributes(locale);
  return <div data-testid="attrs" lang={lang} dir={dir} />;
}

describe('a host locale spelled with an underscore', () => {
  it('is a locale the sibling readers place', () => {
    expect(directionOf('en_US')).toBe('ltr');
    expect(cardinalCategory('en_US', 1)).toBe('one');
  });

  it('is accepted by the selector and message door, returning the catalogue text', () => {
    expect(resolveSchemaLocale({ ...SCHEMA }, 'en_US')).toEqual({
      ok: true,
      locale: 'en',
      match: 'prefix',
    });
    expect(formatCatalogueMessage({ ...SCHEMA }, 'field.note', 'en_US')).toBe('Note');
  });

  it('renders the catalogue text instead of the raw key in the render path', () => {
    render(
      <FormProvider compiled={SCHEMA} initialValues={{}} access={ACCESS}>
        <Note locale="en_US" />
      </FormProvider>,
    );
    const note = document.querySelector<HTMLElement>('[data-testid="note"]');
    expect(note?.textContent).toBe('Note');
    expect(note?.getAttribute('lang')).toBe('en');
    expect(note?.getAttribute('dir')).toBe('ltr');
  });

  it('emits canonical BCP-47 hyphenated lang even when the schema has no catalogue', () => {
    render(
      <FormProvider compiled={NO_CATALOGUE_SCHEMA} initialValues={{}} access={ACCESS}>
        <AttrsOnly locale="ar_EG" />
      </FormProvider>,
    );
    const attrs = document.querySelector<HTMLElement>('[data-testid="attrs"]');
    expect(attrs?.getAttribute('lang')).toBe('ar-EG');
    expect(attrs?.getAttribute('dir')).toBe('rtl');
  });
});

describe('non-underscore formatting failures surface instead of leaking raw keys', () => {
  it('throws on an invalid locale tag rather than rendering the message key', () => {
    function InvalidLocale(): ReactElement {
      const translate = useFormatMessage('not a locale');
      return <span>{translate('field.note')}</span>;
    }
    expect(() =>
      render(
        <FormProvider compiled={SCHEMA} initialValues={{}} access={ACCESS}>
          <InvalidLocale />
        </FormProvider>,
      ),
    ).toThrow(/invalid_tag/);
  });

  it('throws on a malformed plural count rather than rendering the message key', () => {
    function BadCount(): ReactElement {
      const translate = useFormatMessage('en');
      return <span>{translate('field.count', { count: 'not-a-number' })}</span>;
    }
    expect(() =>
      render(
        <FormProvider compiled={SCHEMA} initialValues={{}} access={ACCESS}>
          <BadCount />
        </FormProvider>,
      ),
    ).toThrow(/not a decimal message count/);
  });

  it('throws on a plural AST missing its other branch rather than rendering the key', () => {
    const brokenPlural: CompiledSchema = {
      ...SCHEMA,
      messages: {
        'field.broken': {
          en: {
            source: '{count, plural, one {# item}}',
            locale: 'en',
            nodes: [
              {
                kind: 'plural',
                name: 'count',
                offset: 0,
                cases: {
                  one: [{ kind: 'pound' }, { kind: 'content', value: ' item' }],
                },
              },
            ],
          },
          fr: TEXT('fr', 'Ok'),
        },
      },
    };
    function BrokenPlural(): ReactElement {
      const translate = useFormatMessage('en');
      return <span>{translate('field.broken', { count: 2 })}</span>;
    }
    expect(() =>
      render(
        <FormProvider compiled={brokenPlural} initialValues={{}} access={ACCESS}>
          <BrokenPlural />
        </FormProvider>,
      ),
    ).toThrow(/has no `other` branch/);
  });

  it('throws on a malformed plural AST with a negative offset', () => {
    const negativeOffset: CompiledSchema = {
      ...SCHEMA,
      messages: {
        'field.bad_offset': {
          en: {
            source: '{count, plural, offset:-1 other {#}}',
            locale: 'en',
            nodes: [
              {
                kind: 'plural',
                name: 'count',
                offset: -1,
                cases: { other: [{ kind: 'pound' }] },
              },
            ],
          },
          fr: TEXT('fr', 'Ok'),
        },
      },
    };
    function BadOffset(): ReactElement {
      const translate = useFormatMessage('en');
      return <span>{translate('field.bad_offset', { count: 2 })}</span>;
    }
    expect(() =>
      render(
        <FormProvider compiled={negativeOffset} initialValues={{}} access={ACCESS}>
          <BadOffset />
        </FormProvider>,
      ),
    ).toThrow(/plural offset is not a non-negative integer/);
  });
});
