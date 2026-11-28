import { AxiomError } from '../model/errors.js';

/**
 * Locale-key resolution shared by the two `make-plural` registries the product reads.
 *
 * A CLDR entry is addressed by the registry's own spelling (`pt_PT`), which is not the
 * spelling a document uses (`pt-PT`). Both readers resolve through this module so the
 * device's rules and the compiler's category lists answer for the same locale, and so a
 * tag that a rule resolves to is the identity the rule cache is keyed by.
 */

/**
 * The keys `locale` is looked up under, most specific first: the full tag as the registry
 * spells it, then the language subtag. A tag with no entry of its own (`en-AU`) still
 * resolves to its language.
 */
export function localeKeys(locale: string): readonly string[] {
  const tag = locale.replaceAll('-', '_');
  const separator = tag.indexOf('_');
  return separator === -1 ? [tag] : [tag, tag.slice(0, separator)];
}

/** One registry entry, beside the key it was found under. */
export interface ResolvedLocale<Entry> {
  /** The key the entry was found under, which is the bounded identity of that entry. */
  readonly key: string;
  readonly entry: Entry;
}

/**
 * The first entry `locale` resolves to, or `undefined` when the registry carries none.
 *
 * The read is behind `Object.hasOwn` because the two shapes a registry arrives in disagree:
 * Node hands a module namespace, whose prototype is null, while a bundler inlines the same
 * module into an object literal that carries `Object.prototype`. Without the guard, a host
 * that passes `toString` as a locale resolves to an inherited member in the bundled build
 * and to nothing in Node — so one target refuses the locale and the other renders a branch
 * the registry never named.
 */
export function resolveLocaleEntry<Entry>(
  registry: Readonly<Record<string, Entry>>,
  locale: string,
): ResolvedLocale<Entry> | undefined {
  for (const key of localeKeys(locale)) {
    const entry = Object.hasOwn(registry, key) ? registry[key] : undefined;
    if (entry !== undefined) return { key, entry };
  }
  return undefined;
}

/**
 * The refusal both registries report for a locale neither carries. A declared locale must
 * name a CLDR locale, and the compiler turns this text into the diagnostic that says so,
 * so it is stated once rather than per registry.
 */
export function unresolvedLocale(locale: string): AxiomError {
  return new AxiomError(
    'ENGINE_ERROR',
    `no CLDR plural rules for locale ${locale}; a declared locale must be one the CLDR cardinal registry carries`,
  );
}
