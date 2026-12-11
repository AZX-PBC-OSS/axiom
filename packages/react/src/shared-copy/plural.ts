import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import type { CopyLocale } from './locales.js';

/** A count's forms, keyed by the CLDR category the vendored registry selects. */
export type PluralForms = Readonly<Partial<Record<PluralCategory, string>>> & {
  readonly other: string;
};

/**
 * The form a count selects in one locale.
 *
 * The registry is the runtime's own vendored CLDR contract, never the host's `Intl.PluralRules`:
 * a device upgrade cannot move a branch, and a language whose rules the registry carries is read
 * with the same answer on Node, in a browser and on Hermes. `other` is the fallback a category the
 * sentence does not list reads, which is CLDR's own closure rule.
 */
export function countForm(locale: CopyLocale, count: number, forms: PluralForms): string {
  return forms[cardinalCategory(locale, count)] ?? forms.other;
}

/**
 * A count with the noun it counts.
 *
 * Arabic's dual already means two, so a formal sentence writes `صفان` or `صفين` and never the
 * numeral before it; every other category keeps the numeral. The helper reads the same category
 * the form does, so the frames that name a count state one convention rather than two.
 */
export function countedText(locale: CopyLocale, count: number, forms: PluralForms): string {
  const noun = countForm(locale, count, forms);
  return locale === 'ar' && cardinalCategory(locale, count) === 'two'
    ? noun
    : `${String(count)} ${noun}`;
}
