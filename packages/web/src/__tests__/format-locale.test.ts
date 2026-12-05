import { describe, expect, it } from 'vitest';
import { LOCALES, resolveLocale } from '../format/index.js';
import { COUNTRY_NAME_LOCALES } from '../format/country-names.js';

/**
 * Nine languages, one resolver, one fallback.
 *
 * A region or script narrows to its language and changes no mechanic; a script stays on the
 * answer so `zh-Hant` is not mistaken for `zh-Hans`. A tag this module does not carry reads
 * English, the same fallback the copy catalogue already takes.
 */
describe('locale resolution', () => {
  it('carries exactly the nine languages the tables cover', () => {
    expect(LOCALES).toEqual(['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh']);
    expect(new Set(LOCALES).size).toBe(LOCALES.length);
  });

  it('carries the same languages, in the same order, as the vendored region table', () => {
    expect([...LOCALES]).toEqual([...COUNTRY_NAME_LOCALES]);
  });

  it.each(LOCALES)('resolves %s to itself, with no region and no script', (locale) => {
    expect(resolveLocale(locale)).toEqual({ language: locale });
    expect(resolveLocale(locale.toUpperCase())).toEqual({ language: locale });
    expect(resolveLocale(`  ${locale}  `)).toEqual({ language: locale });
  });

  it.each([
    ['en-US', { language: 'en' }],
    ['es-MX', { language: 'es' }],
    ['fr-CA', { language: 'fr' }],
    ['de-AT', { language: 'de' }],
    ['ru-RU', { language: 'ru' }],
    ['it-CH', { language: 'it' }],
    ['zh-CN', { language: 'zh' }],
    ['zh-Hant', { language: 'zh', script: 'Hant' }],
    ['zh-Hans', { language: 'zh', script: 'Hans' }],
    ['zh_hant_tw', { language: 'zh', script: 'Hant' }],
    ['ar-EG', { language: 'ar' }],
    ['pt-BR', { language: 'pt' }],
    ['pt_PT', { language: 'pt' }],
  ] as const)('reads %s as a language and optional script', (tag, expected) => {
    expect(resolveLocale(tag)).toEqual(expected);
  });

  it.each([undefined, '', 'nl', 'ja', 'xx-YY', 42, null] as const)(
    'falls back to English for %s',
    (tag) => {
      expect(resolveLocale(tag)).toEqual({ language: 'en' });
    },
  );
});
