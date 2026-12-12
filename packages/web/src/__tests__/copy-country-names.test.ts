import { describe, expect, it, vi } from 'vitest';
import { ALPHA2_COUNTRY_CODES } from '../countries.js';
import { COUNTRY_NAME_LOCALES, COUNTRY_NAMES } from '../format/country-names.js';
import * as countryNamesAr from '../format/country-names/ar.js';
import * as countryNamesDe from '../format/country-names/de.js';
import * as countryNamesEn from '../format/country-names/en.js';
import * as countryNamesEs from '../format/country-names/es.js';
import * as countryNamesFr from '../format/country-names/fr.js';
import * as countryNamesIt from '../format/country-names/it.js';
import * as countryNamesPt from '../format/country-names/pt.js';
import * as countryNamesRu from '../format/country-names/ru.js';
import * as countryNamesZh from '../format/country-names/zh.js';
import { LOCALES } from '../format/locale.js';
import { FORM_COPY_LOCALES, formCopy } from '../copy.js';
import * as copyAr from '../copy/ar.js';
import * as copyDe from '../copy/de.js';
import * as copyEn from '../copy/en.js';
import * as copyEs from '../copy/es.js';
import * as copyFr from '../copy/fr.js';
import * as copyIt from '../copy/it.js';
import * as copyPt from '../copy/pt.js';
import * as copyRu from '../copy/ru.js';
import * as copyZh from '../copy/zh.js';

/**
 * The vendored region tables and the copy doors that state them.
 *
 * The tables are committed data, so the shipped modules never build a host `Intl.DisplayNames`:
 * a device's ICU release would decide the words and two hosts would paint different names for one
 * code. The generator's byte comparison is its own gate
 * (`pnpm exec tsx tools/generate-country-names.ts --check`); what is asserted here is the
 * behaviour a host observes, one language at a time and through the door that publishes it.
 */

/** Three codes per locale, so a table that translated one code and left the rest English fails. */
const TRANSLATED_SAMPLES = {
  en: { DE: 'Germany', JP: 'Japan', BR: 'Brazil' },
  es: { DE: 'Alemania', JP: 'Japón', BR: 'Brasil' },
  pt: { DE: 'Alemanha', JP: 'Japão', BR: 'Brasil' },
  fr: { DE: 'Allemagne', JP: 'Japon', BR: 'Brésil' },
  ar: { DE: 'ألمانيا', JP: 'اليابان', BR: 'البرازيل' },
  de: { DE: 'Deutschland', JP: 'Japan', BR: 'Brasilien' },
  it: { DE: 'Germania', JP: 'Giappone', BR: 'Brasile' },
  ru: { DE: 'Германия', JP: 'Япония', BR: 'Бразилия' },
  zh: { DE: '德国', JP: '日本', BR: '巴西' },
} as const satisfies Readonly<
  Record<(typeof COUNTRY_NAME_LOCALES)[number], Readonly<Record<'DE' | 'JP' | 'BR', string>>>
>;

/** Each per-locale module beside the door that publishes it, in the manifest's order. */
const DOORS = [
  ['en', countryNamesEn, copyEn],
  ['es', countryNamesEs, copyEs],
  ['pt', countryNamesPt, copyPt],
  ['fr', countryNamesFr, copyFr],
  ['ar', countryNamesAr, copyAr],
  ['de', countryNamesDe, copyDe],
  ['it', countryNamesIt, copyIt],
  ['ru', countryNamesRu, copyRu],
  ['zh', countryNamesZh, copyZh],
] as const;

describe('the vendored region tables', () => {
  it('carries the same locales, in the same order, as the locale authority', () => {
    expect([...COUNTRY_NAME_LOCALES]).toEqual([...LOCALES]);
    expect([...COUNTRY_NAME_LOCALES]).toEqual([...FORM_COPY_LOCALES]);
  });

  it('names every offered code in every locale, and nothing else', () => {
    const offered = [...ALPHA2_COUNTRY_CODES].sort();
    for (const locale of COUNTRY_NAME_LOCALES) {
      const names = COUNTRY_NAMES[locale];
      expect(Object.keys(names).sort(), `${locale} codes`).toEqual(offered);
      const missing = ALPHA2_COUNTRY_CODES.filter((code) => (names[code] ?? '') === '');
      expect(missing, `${locale} missing region names`).toEqual([]);
    }
  });

  it('composes the aggregate table from the per-locale modules a door publishes', () => {
    for (const [locale, module, door] of DOORS) {
      expect(COUNTRY_NAMES[locale], `${locale} aggregate row`).toBe(module.COUNTRY_NAMES);
      expect(door.countryNames, `${locale} door table`).toBe(module.COUNTRY_NAMES);
    }
  });

  it.each(DOORS)('%s publishes a frozen table', (_locale, module) => {
    expect(Object.isFrozen(module.COUNTRY_NAMES)).toBe(true);
  });
});

describe('a country name through the copy port', () => {
  it.each(DOORS)('%s names three regions', (locale, _module, door) => {
    const samples = TRANSLATED_SAMPLES[locale];
    expect(door.formCopy().countryName('DE')).toBe(samples.DE);
    expect(door.formCopy().countryName('JP')).toBe(samples.JP);
    expect(door.formCopy().countryName('BR')).toBe(samples.BR);
  });

  it('paints a code the table does not carry, and a value that is not a code, as itself', () => {
    expect(formCopy('de').countryName('ZZ')).toBe('ZZ');
    expect(formCopy('de').countryName('de')).toBe('de');
    expect(formCopy('de').countryName('')).toBe('');
  });

  it('paints region names without reading a host formatter', async () => {
    // The vendored table is the contract, so a device's ICU release decides nothing. Poison the
    // host's `Intl` and load the copy doors afresh: a display-names formatter built at module
    // scope or inside the lookup would throw instead of quietly agreeing with this runner's ICU.
    const poisoned = new Proxy(
      {},
      {
        get: () => {
          throw new Error('the shipped copy door read the host Intl');
        },
      },
    );
    vi.stubGlobal('Intl', poisoned);
    try {
      vi.resetModules();
      const fresh: typeof import('../copy/de.js') = await import('../copy/de.js');
      expect(fresh.formCopy().countryName('DE')).toBe('Deutschland');
      expect(fresh.formCopy().countryName('ZZ')).toBe('ZZ');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a host-composed catalogue', () => {
  it.each(DOORS)(
    '%s is country-free when the host states no region table',
    (locale, _module, door) => {
      const copy = door.createFormCopy();
      expect(copy.countryName('DE'), `${locale} falls back to the code`).toBe('DE');
      // Every other word is the shipped catalogue's: the door composed one language, not a blank.
      expect(copy.summaryHeading()).toBe(door.formCopy().summaryHeading());
      expect(copy.display('2026-09-01')).toBe(door.formCopy().display('2026-09-01'));
    },
  );

  it.each(DOORS)('%s uses the region table a host supplies', (locale, _module, door) => {
    const copy = door.createFormCopy({ countryNames: { DE: 'Alemania Federal' } });
    expect(copy.countryName('DE')).toBe('Alemania Federal');
    expect(copy.countryName('JP'), `${locale} keeps the code outside the host table`).toBe('JP');
  });

  it.each(DOORS)(
    '%s is a fresh catalogue rather than the shipped singleton',
    (_locale, _module, door) => {
      const composed = door.createFormCopy({ countryNames: { DE: 'X' } });
      expect(composed).not.toBe(door.formCopy());
      expect(door.createFormCopy()).not.toBe(door.createFormCopy());
    },
  );

  it('addresses a record with the host table and no region table alike', () => {
    const address = { line1: '1 Main St', city: 'Springfield', country: 'US' };
    expect(copyDe.createFormCopy({ countryNames: { US: 'USA' } }).display(address)).toBe(
      '1 Main St, Springfield, USA',
    );
    expect(copyDe.createFormCopy().display(address)).toBe('1 Main St, Springfield, US');
    expect(copyDe.formCopy().display(address)).toBe('1 Main St, Springfield, Vereinigte Staaten');
  });
});

describe('the aggregate copy door', () => {
  it.each(DOORS)('%s answers the locale door’s own singleton', (locale, _module, door) => {
    const shipped = door.formCopy();
    expect(formCopy(locale), locale).toBe(shipped);
    expect(door.formCopy(), `${locale} is a singleton`).toBe(shipped);
  });
});
