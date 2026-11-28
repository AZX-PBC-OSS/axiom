/**
 * Locale resolution and message rendering, with no `Intl` anywhere.
 *
 * A catalogue declares the locales it is complete in, and a host asks in its own spelling. The
 * resolution is the whole decision: `pt-PT` must render the `pt` entry under *`pt`* plural
 * rules — the requested tag itself would take `pt-PT` rules, which select a different category
 * for zero — and a tag the catalogue does not carry falls back to the document's default. Two
 * hosts with different ICU data therefore render the same text, because neither reads any.
 */
import { resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface LocalesProof {
  readonly claims: readonly ClaimResult[];
}

/** The message key whose text carries a plural branch in every declared locale. */
const PLURAL_KEY = 'count.visits';

/** The title key every declared locale carries. */
const TITLE_KEY = 'form.title';

export function proveLocales(fixture: Fixture): LocalesProof {
  const { artifact } = fixture;
  const declared = artifact.locales ?? [];
  const portuguese = resolveSchemaLocale(artifact, 'pt-PT');
  const australian = resolveSchemaLocale(artifact, 'en-AU');
  const german = resolveSchemaLocale(artifact, 'de-DE');
  const strictGerman = resolveSchemaLocale(artifact, 'de-DE', { strict: true });

  const ptZero = formatCatalogueMessage(artifact, PLURAL_KEY, 'pt-PT', { count: 0 });
  const ptOne = formatCatalogueMessage(artifact, PLURAL_KEY, 'pt-PT', { count: 1 });
  const ptMany = formatCatalogueMessage(artifact, PLURAL_KEY, 'pt-PT', { count: 3 });
  const frZero = formatCatalogueMessage(artifact, PLURAL_KEY, 'fr', { count: 0 });

  return {
    claims: [
      claim(
        'the catalogue declares the five locales it is complete in, with one of them as the default',
        declared.join(',') === 'en,es,pt,fr,ar' &&
          artifact.defaultLocale === 'en' &&
          declared.includes(artifact.defaultLocale ?? ''),
      ),
      claim(
        'a requested tag resolves to the declared entry it truncates to, and never to a sibling',
        portuguese.ok &&
          portuguese.locale === 'pt' &&
          portuguese.match === 'prefix' &&
          australian.ok &&
          australian.locale === 'en' &&
          australian.match === 'prefix',
      ),
      claim(
        'a tag the catalogue does not carry renders the default locale, or refuses when the caller is strict',
        german.ok &&
          german.locale === artifact.defaultLocale &&
          german.match === 'default' &&
          !strictGerman.ok &&
          strictGerman.reason === 'unsupported_tag',
      ),
      claim(
        'the pt entry renders under pt plural rules, not under the requested pt-PT ones',
        ptZero === '0 visita' && ptOne === '1 visita' && ptMany === '3 visitas',
      ),
      claim(
        'a French zero takes the singular branch its own rules select, so no locale borrowed another’s',
        frZero === '0 visite',
      ),
      claim(
        'every declared locale renders the title in its own words',
        declared.map((locale) => formatCatalogueMessage(artifact, TITLE_KEY, locale)).join('|') ===
          'Sign up|Registro|Inscrição|Inscription|التسجيل',
      ),
    ],
  };
}
