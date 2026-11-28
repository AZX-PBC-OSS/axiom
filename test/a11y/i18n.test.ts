import { describe, expect, it } from 'vitest';
import { directionOf, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import { cardinalCategory, formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import { cardinalCategories } from '@azx-pbc/axiom-runtime/messages/categories';
import { compile } from '../../packages/compiler/dist/index.js';
import { compilePreview } from '../../packages/builder/dist/index.js';
import * as reactLayer from '@azx-pbc/axiom-react';
import { LOCALE_SCHEMA, POUND, pluralMessage, textMessage } from './support.js';

/**
 * Locale selection, the CLDR registry, and the layer boundary a translated form sits on.
 *
 * The values here are written from the Unicode CLDR 49 cardinal chart, not read back from the
 * library: a suite that asserts `make-plural` against itself cannot catch a wrong registry. The
 * 225-locale case is the whole registry the runtime ships, because a locale sampled only in
 * `en` and `ar` is no evidence about the other 223.
 */

/** The cardinal counts each locale's rules distinguish, from the CLDR chart. */
const SPOT_CHECKS: readonly {
  readonly locale: string;
  readonly cases: readonly (readonly [string | number, string])[];
}[] = [
  {
    locale: 'ar',
    cases: [
      [0, 'zero'],
      [1, 'one'],
      [2, 'two'],
      [3, 'few'],
      [11, 'many'],
      [100, 'other'],
    ],
  },
  {
    locale: 'ru',
    cases: [
      [1, 'one'],
      [2, 'few'],
      [5, 'many'],
      [21, 'one'],
      ['1.5', 'other'],
      ['1.0', 'other'],
    ],
  },
  {
    locale: 'pl',
    cases: [
      [1, 'one'],
      [2, 'few'],
      [5, 'many'],
      [12, 'many'],
      ['1.5', 'other'],
      ['1.0', 'other'],
    ],
  },
  {
    locale: 'ja',
    cases: [
      [1, 'other'],
      [2, 'other'],
      [5, 'other'],
      [100, 'other'],
    ],
  },
];

/** Counts that reach every category the 225-locale registry declares. */
const REACHING_COUNTS: readonly (string | number)[] = [
  0,
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  10,
  11,
  12,
  20,
  21,
  22,
  23,
  25,
  100,
  1000,
  1000000,
  '1.5',
  '2.5',
  '1.0',
];

const REGISTRY: Readonly<Record<string, { readonly cardinal: readonly string[] }>> = (await import(
  'make-plural/pluralCategories'
).then((module) => (module as { readonly default?: unknown }).default ?? module)) as Readonly<
  Record<string, { readonly cardinal: readonly string[] }>
>;

describe('the CLDR cardinal registry', () => {
  it('carries 225 locales, and each locale’s list is the one the renderer selects from', () => {
    const locales = Object.keys(REGISTRY);
    expect(locales).toHaveLength(225);
    const mismatched: string[] = [];
    for (const key of locales) {
      const tag = key.replaceAll('_', '-');
      const declared = REGISTRY[key]?.cardinal ?? [];
      if (JSON.stringify(cardinalCategories(tag)) !== JSON.stringify(declared)) {
        mismatched.push(tag);
      }
    }
    expect(mismatched).toEqual([]);
  });

  it('can select every declared category in all 225 locales', () => {
    // A category the compiler admits but the renderer can never return is a plural branch no
    // reader will ever hear. The registry is the contract, so every list entry must be reachable.
    const unreachable: string[] = [];
    for (const [key, entry] of Object.entries(REGISTRY)) {
      const tag = key.replaceAll('_', '-');
      const reached = new Set(REACHING_COUNTS.map((count) => cardinalCategory(tag, count)));
      for (const category of entry.cardinal) {
        if (!reached.has(category as never)) unreachable.push(`${tag}:${category}`);
      }
    }
    expect(unreachable).toEqual([]);
  });

  it.each(SPOT_CHECKS)('answers $locale from the CLDR chart', (entry) => {
    for (const [count, category] of entry.cases) {
      expect(cardinalCategory(entry.locale, count), `${entry.locale} ${String(count)}`).toBe(
        category,
      );
    }
  });

  it('renders all six Arabic branches, one per category', () => {
    const text = (count: number): string =>
      formatCatalogueMessage(LOCALE_SCHEMA, 'rule.count', 'ar', { count });
    expect(text(0)).toBe('0 ملاحظة');
    expect(text(1)).toBe('1 ملاحظة واحدة');
    expect(text(2)).toBe('2 ملاحظتان');
    expect(text(3)).toBe('3 ملاحظات');
    expect(text(11)).toBe('11 ملاحظة');
    expect(text(100)).toBe('100 ملاحظة');
    // Six categories, six spoken results: no branch is silently folded into another.
    expect(new Set([0, 1, 2, 3, 11, 100].map(text)).size).toBe(6);
  });
});

describe('locale selection and the fallback it is allowed to take', () => {
  it('answers an undeclared request with the document default, and says so', () => {
    const resolution = resolveSchemaLocale(LOCALE_SCHEMA, 'de');
    expect(resolution).toEqual({ ok: true, locale: 'en', match: 'default' });
    expect(formatCatalogueMessage(LOCALE_SCHEMA, 'field.note', 'de')).toBe('Note');
  });

  it('narrows a regional request to a declared language, never a sibling region', () => {
    expect(resolveSchemaLocale(LOCALE_SCHEMA, 'es-MX')).toEqual({
      ok: true,
      locale: 'es',
      match: 'prefix',
    });
    expect(formatCatalogueMessage(LOCALE_SCHEMA, 'field.note', 'es-MX')).toBe('Nota');
    // `en-AU` against a catalogue that carries `en` must render `en`, not `es` or an invented tag.
    expect(resolveSchemaLocale(LOCALE_SCHEMA, 'en-AU')).toEqual({
      ok: true,
      locale: 'en',
      match: 'prefix',
    });
  });

  it('refuses the default substitution when the caller is strict', () => {
    expect(resolveSchemaLocale(LOCALE_SCHEMA, 'de', { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
  });

  it('refuses a tag no catalogue entry could be filed under', () => {
    expect(resolveSchemaLocale(LOCALE_SCHEMA, 'not a locale')).toEqual({
      ok: false,
      reason: 'invalid_tag',
    });
  });

  it('answers every request from a single-locale catalogue without inventing a choice', () => {
    const single = {
      locales: ['en'],
      defaultLocale: 'en',
      messages: { 'field.note': { en: textMessage('en', 'Note') } },
    };
    expect(resolveSchemaLocale(single, 'fr')).toEqual({ ok: true, locale: 'en', match: 'single' });
    expect(formatCatalogueMessage(single, 'field.note', 'fr')).toBe('Note');
  });

  it('refuses a declared locale whose entry is missing rather than leaking another language', () => {
    // The compiler refuses this document, so no artifact in the wild should reach here. The
    // runtime refuses loudly rather than rendering English under a Spanish selection: a silent
    // substitution would be a language the reader did not ask for, with no signal to the host.
    const partial = {
      locales: ['en', 'es'],
      defaultLocale: 'en',
      messages: { 'field.note': { en: textMessage('en', 'Note') } },
    };
    expect(resolveSchemaLocale(partial, 'es')).toEqual({ ok: true, locale: 'es', match: 'exact' });
    expect(() => formatCatalogueMessage(partial, 'field.note', 'es')).toThrow(/no `es` entry/);
  });
});

describe('the missing-translation fallback the product actually offers', () => {
  const document = {
    schemaId: 'a11y_partial',
    schemaVersion: 1,
    exprVersion: 1,
    titleKey: 'form.title',
    locales: ['en', 'es'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.note',
      },
    ],
    layout: [],
    messages: {
      'form.title': { en: 'Note form' },
      'field.note': { en: 'Note' },
    },
  };

  it('refuses the document in a strict compile, naming the gaps', () => {
    const compiled = compile(JSON.stringify(document));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics.some((diagnostic) => diagnostic.code === 'MESSAGE_LOCALE')).toBe(
      true,
    );
  });

  it('previews it in the requested locale by falling back, and reports the gaps', () => {
    const preview = compilePreview(document as never, { locale: 'es' });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.translationGaps.map((gap) => gap.locale)).toEqual(['es', 'es']);
    expect(preview.translationGaps.map((gap) => gap.messageKey).sort()).toEqual([
      'field.note',
      'form.title',
    ]);
  });

  it('refuses a strict preview of a locale the catalogue does not carry', () => {
    const preview = compilePreview(document as never, { locale: 'de', strict: true });
    expect(preview.ok).toBe(false);
    if (preview.ok) return;
    expect(preview.diagnostics[0]?.code).toBe('MESSAGE_LOCALE');
  });
});

describe('right-to-left text', () => {
  it('selects Arabic and renders its text in order, as data', () => {
    expect(resolveSchemaLocale(LOCALE_SCHEMA, 'ar')).toEqual({
      ok: true,
      locale: 'ar',
      match: 'exact',
    });
    expect(formatCatalogueMessage(LOCALE_SCHEMA, 'field.note', 'ar')).toBe('ملاحظة');
  });

  it('answers direction from the runtime and exposes the React hook that paints it', () => {
    // Direction is a script fact the runtime vendors, and `useDirection` resolves it for the
    // locale a form renders. A host still owns the element: the library never mutates `dir`.
    expect(directionOf('ar')).toBe('rtl');
    expect(directionOf('he')).toBe('rtl');
    expect(directionOf('fa')).toBe('rtl');
    expect(directionOf('ur')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
    expect(directionOf('fr')).toBe('ltr');
    expect(directionOf('de')).toBe('ltr');
    expect(directionOf('ja')).toBe('ltr');
    expect(directionOf('zz')).toBe('ltr');
    // The script wins over the language: `ar` is RTL, `ar-Latn` is LTR, and a four-letter
    // extension subtag is not a script.
    expect(directionOf('ar-Latn')).toBe('ltr');
    expect(directionOf('sd-Deva')).toBe('ltr');
    expect(directionOf('en-Arab')).toBe('rtl');
    expect(directionOf('ar-u-nu-arab')).toBe('rtl');
    expect(directionOf('en-x-fooo')).toBe('ltr');
    expect(Object.keys(reactLayer)).toContain('useDirection');
  });
});

describe('plural messages the compiler can carry', () => {
  it('uses the argument branch, not the raw message, for a count that reaches `many`', () => {
    const message = pluralMessage('ru', {
      one: POUND(' запись'),
      few: POUND(' записи'),
      many: POUND(' записей'),
      other: POUND(' записи'),
    });
    const schema = {
      locales: ['ru'],
      defaultLocale: 'ru',
      messages: { 'rule.count': { ru: message } },
    };
    expect(formatCatalogueMessage(schema, 'rule.count', 'ru', { count: 1 })).toBe('1 запись');
    expect(formatCatalogueMessage(schema, 'rule.count', 'ru', { count: 3 })).toBe('3 записи');
    expect(formatCatalogueMessage(schema, 'rule.count', 'ru', { count: 5 })).toBe('5 записей');
  });
});
