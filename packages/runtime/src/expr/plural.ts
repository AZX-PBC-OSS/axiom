import * as pluralRules from 'make-plural/cardinals';
import { resolveLocaleEntry, unresolvedLocale } from './plural-keys.js';

/**
 * Cardinal plural selection, the device half of the CLDR contract.
 *
 * The vendored CLDR registry is the contract, and the only source: a document must render the
 * same text on every host, and a device's ICU data changes with its OS. `make-plural` is
 * generated from a pinned `cldr-core` release and shipped with the runtime, so a platform
 * upgrade cannot change a message. `pt-PT` is resolved before `pt`, because CLDR gives them
 * different rules.
 *
 * Only the rules are imported here. The category lists — which the compiler reads to refuse a
 * branch no locale can select — live on `./plural-categories.js` and reach the device only
 * through the compiler-facing subpath, so a bundle that renders messages never carries them.
 *
 * There is no platform call. `Intl.PluralRules` is absent on Hermes, its CLDR data is the
 * device's rather than the artifact's, and measured on V8 a verified platform path is slower
 * than reading the registry — so a second authority would buy nothing and cost determinism.
 *
 * A count reaches the rule as its magnitude, because CLDR defines the operand its rules read as
 * the absolute value of the source number (`n` in UTS #35 Part 3), and a rule that takes the
 * sign from the text it is handed would answer for a question CLDR never asks. The text is
 * passed through otherwise, so the rule sees the visible fraction digits (`pl` puts `1` in
 * `one` and `1.0` in `other`).
 */

/** A CLDR cardinal plural category. */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

type CardinalRule = (count: string | number) => PluralCategory;

/** Every CLDR cardinal rule `make-plural` carries, keyed as that package spells a locale. */
const CARDINALS: Readonly<Record<string, CardinalRule>> = pluralRules;

/**
 * Bounded cache of resolved rules keyed by the caller's tag.
 *
 * Checking the cache before `resolveLocaleEntry` avoids per-call string replacement and registry
 * lookup on hot paths, while the cap keeps a host that forwards arbitrary tags (`en-001`,
 * `en-002`, ...) from growing the map without bound. Unresolved tags throw and are never stored.
 */
const MAX_CACHED_LOCALES = 256;
const LOCALE_RULES: Map<string, CardinalRule> = new Map();

/** The CLDR rule for `locale`, cached by tag under a bounded capacity. */
function localeRule(locale: string): CardinalRule {
  const cached = LOCALE_RULES.get(locale);
  if (cached !== undefined) return cached;
  const resolved = resolveLocaleEntry(CARDINALS, locale);
  if (resolved === undefined) throw unresolvedLocale(locale);
  if (LOCALE_RULES.size >= MAX_CACHED_LOCALES) {
    const oldest = LOCALE_RULES.keys().next().value;
    if (oldest !== undefined) LOCALE_RULES.delete(oldest);
  }
  LOCALE_RULES.set(locale, resolved.entry);
  return resolved.entry;
}

/**
 * The count as CLDR defines the operand of its rules: the absolute value of the source number.
 *
 * `-1` and `1` select the same branch, and the decimal spelling is preserved (`-1.0` reaches the
 * rule as `1.0`, whose visible fraction digit still decides the category).
 */
function magnitudeOf(count: string | number): string | number {
  if (typeof count === 'number') return Math.abs(count);
  return count.startsWith('-') ? count.slice(1) : count;
}

/**
 * The cardinal category for `count` in `locale`.
 *
 * The vendored rule answers every count: integer, decimal, or an integer wider than 2^53, which
 * a platform call would have to round.
 */
export function cardinalCategory(locale: string, count: string | number): PluralCategory {
  return localeRule(locale)(magnitudeOf(count));
}
