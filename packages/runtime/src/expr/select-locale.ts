import type { CompiledSchema } from '../model/schema.js';
import type { CompiledMessage } from '../model/types.js';
import { asciiLower, compareCodePoints } from './strings.js';

/**
 * Which catalogue key a host's locale request selects.
 *
 * A compiled artifact's catalogue is keyed by locale, and the artifact declares the set it is
 * complete in. A host asks in its own spelling — `pt-BR`, `en-AU`, `zh-Hant-TW` — and the
 * renderer must answer with a key the catalogue actually has, or with the document's default.
 * This module is that one decision, and it is pure: it reads the artifact and nothing else, so
 * two hosts with different ICU data select the same key.
 *
 * The resolution order, in one place:
 *
 * 1. An exact declared key, compared case-insensitively because a host spells a tag its own
 *    way (`pt-pt`); the answer is always the declared spelling.
 * 2. Repeatedly drop the right-most subtag and look again, but only ever accept a **declared**
 *    key: `zh-Hant-TW` reaches `zh-Hant`, then `zh`, and `en-AU` reaches `en`. A tag with no
 *    declared ancestor (`en-AU` against `en-US`) never picks a sibling region, because that
 *    would render text the author never wrote for that reader.
 * 3. The script CLDR's likely-subtags name for a script-decomposed language. A region that
 *    determines it does: `zh-CN` and `zh-SG` reach a declared `zh-Hans`; `zh-TW`, `zh-HK` and
 *    `zh-MO` reach a declared `zh-Hant`. A bare `zh` reaches the one script the document declares,
 *    or the script its `defaultLocale` names when it declares both. The table is vendored below
 *    and no other language is inferred: `pt-BR` never becomes `pt-PT`, because a region does not
 *    determine which Portuguese the author wrote.
 * 4. The document's `defaultLocale` when the request names nothing the set carries. A strict
 *    caller may refuse this substitution instead of rendering text for another locale.
 *
 * A catalogue with one locale answers `single` whatever is asked: there is nothing to choose
 * between, and the state is worth naming so a renderer can say so.
 *
 * The tag grammar is the one `spec/metaschema/schema.v1.json` states for `localeCode`; the
 * compiler's `messages/locale.ts` carries the same pattern, because the compiler cannot reach
 * this module's home without loading the renderer and this module must not depend on the
 * compiler. The compiler's locale test holds the two to the same verdicts on one table, so a
 * change to either pattern without the other fails there.
 */

/** The locale tag shape `schema.v1.json` `localeCode` states, as an anchored check. */
const LOCALE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z]{4})?(-([A-Za-z]{2}|[0-9]{3}))?$/u;

/** A four-letter script subtag, which BCP-47 places immediately after the language. */
const SCRIPT_SUBTAG = /^[A-Za-z]{4}$/u;

/** How a resolved locale relates to the request that was answered. */
export type SchemaLocaleMatch =
  /** The request named a declared locale, up to case. */
  | 'exact'
  /** The request named a more specific tag than the declared locale it resolved to. */
  | 'prefix'
  /** The request named no script, and CLDR's likely script reached a declared locale. */
  | 'likely'
  /** The request named no declared locale, and the document's default answers instead. */
  | 'default'
  /** The catalogue declares one locale, which answers every request. */
  | 'single';

/** Why no catalogue key answers a request. */
export type SchemaLocaleRefusal =
  /** The artifact has no catalogue locale to select from, or no default to substitute. */
  | 'no_catalogue'
  /** The request is not a locale tag at all, so no entry could ever be filed under it. */
  | 'invalid_tag'
  /** A strict caller refused the default substitution: the request is simply not carried. */
  | 'unsupported_tag';

/**
 * The catalogue key a message should be rendered with, or why there is none.
 *
 * `locale` is a key of the artifact's catalogue — never the caller's spelling — so a caller
 * that forwards it to `formatMessage`, or reads the entry with it, cannot miss.
 */
export type SchemaLocaleResolution =
  | { readonly ok: true; readonly locale: string; readonly match: SchemaLocaleMatch }
  | { readonly ok: false; readonly reason: SchemaLocaleRefusal };

/** How a caller wants the default substitution handled. */
export interface SchemaLocaleOptions {
  /**
   * Refuse a `default` match instead of substituting.
   *
   * A form that ships in one language can tell a reader of another that the text is not
   * theirs rather than show them a language they cannot read: the refusal is
   * `unsupported_tag`, which the caller reports.
   */
  readonly strict?: boolean | undefined;
}

/** The part of a compiled document locale selection reads. */
export type LocaleCatalogue = Pick<CompiledSchema, 'locales' | 'defaultLocale' | 'messages'>;

/**
 * The locale `tag` names among `locales`, up to case, as the declared spelling.
 *
 * Declared keys are canonical, so the comparison is case-insensitive only because a host
 * forwards its own spelling; the answer is always the declared string, which is the key.
 */
function declaredLocaleMatching(locales: readonly string[], tag: string): string | undefined {
  const wanted = asciiLower(tag);
  return locales.find((locale) => asciiLower(locale) === wanted);
}

type MessageCatalogue = NonNullable<LocaleCatalogue['messages']>;
type MessageEntry = Readonly<Record<string, CompiledMessage | string>>;

interface CatalogueSnapshot {
  readonly locales: readonly string[];
  readonly entries: ReadonlyMap<string, MessageEntry>;
}

/**
 * Memoized locale union and entry snapshot for catalogues that omit declared `locales`.
 *
 * Keyed by the catalogue object itself so a `WeakMap` releases it with the artifact and callers
 * that wrap the same `messages` object in a fresh `LocaleCatalogue` still share one walk.
 */
const CATALOGUE_SNAPSHOTS: WeakMap<MessageCatalogue, CatalogueSnapshot> = new WeakMap();

function catalogueSnapshot(catalogue: MessageCatalogue): CatalogueSnapshot {
  const cached = CATALOGUE_SNAPSHOTS.get(catalogue);
  if (cached !== undefined) return cached;
  const union = new Set<string>();
  const entries = new Map<string, MessageEntry>();
  for (const [key, entry] of Object.entries(catalogue)) {
    if (entry === undefined) continue;
    entries.set(key, entry);
    for (const locale of Object.keys(entry)) union.add(locale);
  }
  const snapshot: CatalogueSnapshot = {
    locales: [...union].sort(compareCodePoints),
    entries,
  };
  CATALOGUE_SNAPSHOTS.set(catalogue, snapshot);
  return snapshot;
}

/**
 * Reads one catalogue entry without triggering a second walk when the document omits `locales`.
 *
 * When `schema.locales` is declared, no catalogue walk happens and the single key is read
 * directly. When `schema.locales` is omitted, `catalogueSnapshot` walks every entry once to
 * derive the locale set and retains the entries it read, so rendering all N messages reads each
 * entry once instead of twice.
 */
export function catalogueEntry(
  schema: LocaleCatalogue,
  key: string,
): Readonly<Record<string, CompiledMessage | string>> | undefined {
  const catalogue = schema.messages;
  if (catalogue === undefined || !Object.hasOwn(catalogue, key)) return undefined;
  if (schema.locales !== undefined) return catalogue[key];
  return catalogueSnapshot(catalogue).entries.get(key);
}

/**
 * The set the catalogue is complete in: `locales` when the document declares it, otherwise the
 * union of the catalogue's own keys.
 *
 * The second case is the documented single-locale state. The compiler refuses a union above
 * one there, so this reads one locale for every artifact it produced; a hand-assembled
 * artifact that states several is still total here: it gets a set, and no default to fall
 * back on.
 */
function catalogueLocales(schema: LocaleCatalogue): readonly string[] {
  if (schema.locales !== undefined) return schema.locales;
  const catalogue = schema.messages;
  if (catalogue === undefined) return [];
  return catalogueSnapshot(catalogue).locales;
}

/**
 * The locales a request is narrowed to, most specific first: every proper prefix of `tag` that
 * still has a language subtag. `zh-Hant-TW` yields `zh-Hant`, then `zh`.
 */
function truncationsOf(tag: string): readonly string[] {
  const parts = tag.split('-');
  const truncated: string[] = [];
  for (let count = parts.length - 1; count >= 1; count -= 1) {
    truncated.push(parts.slice(0, count).join('-'));
  }
  return truncated;
}

/**
 * CLDR 49.0.0 `supplemental/likelySubtags.json`, restricted to the one script-decomposed
 * language this resolver infers: `zh` maximises to `zh-Hans-CN` and its region defaults state
 * `zh-TW` as `zh-Hant-TW`, so a region can name the script a host left out.
 *
 * The table holds only the regions CLDR itself states a script for, and only the script is read:
 * a region that does not determine a script has no entry. `pt-BR` therefore never reaches
 * `pt-PT`, and no `sr` pair is inferred here, because the table would have to invent a region or
 * a script the request did not name.
 */
const LIKELY_CHINESE_SCRIPT: ReadonlyMap<string, string> = new Map([
  ['cn', 'zh-Hans'],
  ['sg', 'zh-Hans'],
  ['tw', 'zh-Hant'],
  ['hk', 'zh-Hant'],
  ['mo', 'zh-Hant'],
]);

/** The declared locales that state one Chinese script, as the catalogue spells them. */
function declaredChineseScripts(locales: readonly string[]): readonly string[] {
  return locales.filter((locale) => {
    const lower = asciiLower(locale);
    return lower === 'zh-hans' || lower === 'zh-hant';
  });
}

/**
 * The declared locale CLDR's likely script reaches from `tag`, or `undefined`.
 *
 * A request that states a script already answered in the exact or prefix step, so nothing is
 * inferred over it. A request whose region the table does not name has no likely script. A bare
 * `zh` uses `fallback` only when the document declares both scripts: with one declared there is
 * nothing to choose, and with neither declared the document carries no script key to reach.
 */
function likelyScriptLocale(
  locales: readonly string[],
  tag: string,
  fallback: string | undefined,
): string | undefined {
  const [language, second] = tag.split('-');
  if (language === undefined || asciiLower(language) !== 'zh') return undefined;
  if (second !== undefined && SCRIPT_SUBTAG.test(second)) return undefined;

  if (second !== undefined) {
    const likely = LIKELY_CHINESE_SCRIPT.get(asciiLower(second));
    return likely === undefined ? undefined : declaredLocaleMatching(locales, likely);
  }

  const scripts = declaredChineseScripts(locales);
  if (scripts.length === 1) return scripts[0];
  return scripts.find(
    (locale) => fallback !== undefined && asciiLower(locale) === asciiLower(fallback),
  );
}

/** The document's default locale, as the catalogue spells it, when it names one the set holds. */
function defaultLocaleOf(schema: LocaleCatalogue, locales: readonly string[]): string | undefined {
  const declared = schema.defaultLocale;
  return declared === undefined ? undefined : declaredLocaleMatching(locales, declared);
}

/**
 * The catalogue key `requested` selects, or why none does.
 *
 * A request that names no declared locale is answered with the document default unless the
 * caller is strict; a request that is not a tag is refused even then, because it is a caller
 * defect rather than an untranslated reader.
 */
export function resolveSchemaLocale(
  schema: LocaleCatalogue,
  requested?: string,
  options: SchemaLocaleOptions = {},
): SchemaLocaleResolution {
  const locales = catalogueLocales(schema);
  if (locales.length === 0) return { ok: false, reason: 'no_catalogue' };

  // Hosts on Android, Java, and POSIX commonly forward underscore-delimited tags (`en_US`,
  // `zh_Hant_TW`), which `directionOf` and `cardinalCategory` already normalize. Normalize at the
  // request boundary while always answering in the catalogue's declared BCP-47 hyphenated key.
  const normalized = requested === undefined ? undefined : requested.replaceAll('_', '-');
  if (normalized !== undefined && !LOCALE_TAG.test(normalized)) {
    return { ok: false, reason: 'invalid_tag' };
  }

  const sole = locales.length === 1 ? locales[0] : undefined;
  if (sole !== undefined) return { ok: true, locale: sole, match: 'single' };

  const fallback = defaultLocaleOf(schema, locales);

  if (normalized !== undefined) {
    const exact = declaredLocaleMatching(locales, normalized);
    if (exact !== undefined) return { ok: true, locale: exact, match: 'exact' };
    for (const truncation of truncationsOf(normalized)) {
      const broadened = declaredLocaleMatching(locales, truncation);
      if (broadened !== undefined) return { ok: true, locale: broadened, match: 'prefix' };
    }
    const likely = likelyScriptLocale(locales, normalized, fallback);
    if (likely !== undefined) return { ok: true, locale: likely, match: 'likely' };
  }

  // A multi-locale set with no declared default is a state the compiler refuses: there is no
  // order among locales, and inventing one (the first declared, say) would make the artifact's
  // rendering depend on how its author happened to list them.
  if (fallback === undefined) return { ok: false, reason: 'no_catalogue' };
  if (options.strict === true) return { ok: false, reason: 'unsupported_tag' };
  return { ok: true, locale: fallback, match: 'default' };
}
