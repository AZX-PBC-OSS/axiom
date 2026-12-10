import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  RELEASE_ICU,
  RELEASE_NODE,
  countryNamesHeader,
  renderCountryNames,
  writeRefusal,
} from '../../../../tools/generate-country-names.js';
import { COUNTRY_NAME_LOCALES, COUNTRY_NAMES } from '../format/country-names.js';
import { LOCALES } from '../format/locale.js';
import { ALPHA2_COUNTRY_CODES } from '../countries.js';
import { FORM_COPY_LOCALES, formCopy } from '../copy.js';

/**
 * The committed region table is a pinned ICU release's answer, as a data file.
 *
 * The shipped module must not call `Intl`: a device's ICU release would decide the words and two
 * hosts would paint different names for one code. The generator is therefore the whole rule.
 *
 * The header pins the release lane's Node patch and the ICU that answered, and it is written from
 * the generator's constants, so a Node patch bump does not move a byte. The data is decided by
 * ICU, not by the Node patch. The gate therefore has two parts:
 *
 * - The header names the pin, and the table names more than one code in every copy locale, on
 *   every runner.
 * - The byte-for-byte comparison runs whenever the running ICU is the pin, whatever Node patch
 *   runs it. A different ICU is the only reason to skip, and that skip is evidence about the
 *   runner, not about the table.
 */

const COMMITTED = readFileSync(new URL('../format/country-names.ts', import.meta.url), 'utf8');
const RUNNING_ICU = process.versions['icu'] ?? 'unknown';

/** True only where the committed bytes are reproducible: the ICU that decided them. */
const RUNS_PINNED_ICU = RUNNING_ICU === RELEASE_ICU;

/**
 * Three codes per locale, so a table that translated one code and left the rest English fails.
 *
 * `DE` is the code the shipped port's own example names; `JP` and `BR` are a second and third
 * region, which makes a partial table visible on the floor lane where the byte comparison cannot
 * run. `de:JP` legitimately reads as English (`Japan`), which is why more than one extra code is
 * stated.
 */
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

describe('the vendored region names', () => {
  it('records the pinned Node and ICU release in its header', () => {
    expect(COMMITTED).toContain(countryNamesHeader(RELEASE_NODE, RELEASE_ICU));
  });

  it('carries the same locales, in the same order, as the copy catalogue and the locale authority', () => {
    expect([...COUNTRY_NAME_LOCALES]).toEqual([...FORM_COPY_LOCALES]);
    expect([...LOCALES]).toEqual([...COUNTRY_NAME_LOCALES]);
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

  it('paints region names without reading a host formatter', async () => {
    // The vendored table is the contract, so a device's ICU release decides nothing. Poison the
    // host's `Intl` and load the copy port afresh: a display-names formatter built at module
    // scope or inside the lookup would throw instead of quietly agreeing with this runner's ICU.
    const poisoned = new Proxy(
      {},
      {
        get: () => {
          throw new Error('the shipped copy port read the host Intl');
        },
      },
    );
    vi.stubGlobal('Intl', poisoned);
    vi.resetModules();
    const fresh: typeof import('../copy.js') = await import('../copy.js');
    expect(fresh.formCopy('de').countryName('DE')).toBe('Deutschland');
    expect(fresh.formCopy('de').countryName('ZZ')).toBe('ZZ');
  });

  it.each([...COUNTRY_NAME_LOCALES])('%s names three regions through the copy port', (locale) => {
    const samples = TRANSLATED_SAMPLES[locale];
    expect(formCopy(locale).countryName('DE')).toBe(samples.DE);
    expect(formCopy(locale).countryName('JP')).toBe(samples.JP);
    expect(formCopy(locale).countryName('BR')).toBe(samples.BR);
  });

  it('paints a code the table does not carry as its code', () => {
    expect(formCopy('de').countryName('ZZ')).toBe('ZZ');
    expect(formCopy('de').countryName('de')).toBe('de');
  });

  it('refuses to write a table under an ICU the header does not pin', () => {
    expect(writeRefusal(RELEASE_ICU)).toBeUndefined();
    const refusal = writeRefusal('77.1');
    expect(refusal).toContain('this runner reports ICU 77.1');
    expect(refusal).toContain(`pinned to ICU ${RELEASE_ICU}`);
    expect(refusal).toContain(`Node ${RELEASE_NODE}`);
  });

  // The byte comparison needs the ICU that decided the bytes. A Node patch release keeps the ICU
  // release, so the patch is not part of the condition; off the ICU pin the case is skipped with
  // the reason in its own title, because a mismatch there reports the runner, not the table.
  it.skipIf(!RUNS_PINNED_ICU)(
    'matches the committed table byte for byte; the comparison needs the pinned ICU release, because a different ICU is evidence about the runner, not the table',
    () => {
      expect(COMMITTED).toBe(renderCountryNames());
    },
  );
});
