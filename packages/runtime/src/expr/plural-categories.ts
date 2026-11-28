import * as pluralCategoryLists from 'make-plural/pluralCategories';
import { resolveLocaleEntry, unresolvedLocale } from './plural-keys.js';
import type { PluralCategory } from './plural.js';

/**
 * The cardinal category lists, the compiler half of the CLDR contract.
 *
 * The lists come from the same pinned `cldr-core` release as the rules the device renders
 * with, which is what lets a branch be refused at publish time against the categories that
 * will actually select it. They are a separate entry from `./plural.js` because only the
 * compiler reads them: a device bundle that renders messages must not carry ~1.8 KB of lists
 * it never calls, and a module that imports them beside the rules keeps a namespace import
 * from being tree-shaken away.
 *
 * A locale resolves through the same key helper as the rules, so both sides answer for the
 * same locale; `packages/runtime/src/__tests__/messages.test.ts` holds the two registries to
 * identical keys and to agreement between each locale's list and the categories its rule can
 * return, so a branch the compiler admits is a branch the renderer can select.
 */

/** One locale's category lists, reduced to the cardinal list this product selects on. */
interface CategoryLists {
  readonly cardinal: readonly PluralCategory[];
}

const CARDINAL_CATEGORIES: Readonly<Record<string, CategoryLists>> = pluralCategoryLists;

/**
 * The cardinal categories `locale` distinguishes, from the registry the renderer reads. The
 * compiler checks a plural branch against this set at publish time, so a branch no
 * locale can ever select is refused rather than kept as dead message text.
 */
export function cardinalCategories(locale: string): readonly PluralCategory[] {
  const resolved = resolveLocaleEntry(CARDINAL_CATEGORIES, locale);
  if (resolved === undefined) throw unresolvedLocale(locale);
  return resolved.entry.cardinal;
}
