import { compareCodePoints, isRecord } from '@azx-pbc/axiom-runtime';
import { documentPath } from '../document-path.js';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import { canonicalLocale, isLocaleTag } from '../messages/locale.js';
import { messageKeyUses } from '../messages/slots.js';
import type { SchemaDiagnostic } from './diagnostic.js';
import { listAt, textAt } from '../document-read.js';

/**
 * One declared locale a catalogue entry does not state: the unit an authoring store hands a
 * translator and the unit the completeness check is built from.
 */
export interface TranslationGap {
  /** The catalogue key the entry is filed under, exactly as the document spells it. */
  readonly messageKey: string;
  /** The declared locale the entry has no text in. */
  readonly locale: string;
  /** The catalogue entry's document path, so a caller can report where the text is missing. */
  readonly path: string;
}

/**
 * Every declared locale a message entry does not state, derived from the document's `locales`
 * and its catalogue and nothing else.
 *
 * A document that declares no `locales` states its locale set one entry at a time, so there is
 * no locale to be missing from it and the answer is empty. The completeness check below is this
 * derivation rendered as diagnostics, which is what keeps an authoring store's gap list and a
 * compile's refusal from ever disagreeing about which text is missing.
 */
export function missingTranslations(document: Record<string, unknown>): readonly TranslationGap[] {
  const declared = listAt(document, 'locales').filter(
    (locale): locale is string => typeof locale === 'string',
  );
  if (declared.length === 0) return [];
  const catalogue = document['messages'];
  if (!isRecord(catalogue)) return [];
  const gaps: TranslationGap[] = [];
  for (const [key, entry] of Object.entries(catalogue)) {
    if (!isRecord(entry)) continue;
    const path = catalogueLocation(document, key);
    for (const locale of declared) {
      if (Object.hasOwn(entry, locale)) continue;
      gaps.push({ messageKey: key, locale, path });
    }
  }
  return gaps;
}

/**
 * The locale contract: `locales` is the author's commitment to a set of locales, so every
 * catalogue entry states exactly those locales and nothing else, and `defaultLocale` is one of
 * them. Both members are optional as a pair, because a single-locale document is the simplest
 * document there is and states its one locale in every entry; the metaschema requires
 * `defaultLocale` once `locales` is declared.
 *
 * Without the pair the author is still stating a set, one entry at a time: the **union** of the
 * catalogue's locale keys. That union, not each entry on its own, is what must be one locale —
 * `{A: en}` beside `{B: fr}` is a two-locale catalogue however evenly each entry is spelled,
 * and nothing names its default. A union of one is the documented single-locale state.
 *
 * JSON Schema can hold a member to an enum but not one entry's members to another member's
 * list, so this is the compiler's check rather than the metaschema's. Paths are document paths
 * built from segments, never dotted key text: a message key may contain a dot (`option.a`), so
 * `$.messages["option.a"]` is the only spelling of that location that cannot be read as
 * `messages.option.a`. Each diagnostic also names its `messageKey` and `locale` structurally,
 * so a caller need not parse the path at all.
 */
export function localeDiagnostics(document: Record<string, unknown>): readonly SchemaDiagnostic[] {
  const catalogue = document['messages'];
  const entries = isRecord(catalogue) ? Object.entries(catalogue) : [];
  const declared = listAt(document, 'locales').filter(
    (locale): locale is string => typeof locale === 'string',
  );
  const defaultLocale = textAt(document, 'defaultLocale');
  const diagnostics: SchemaDiagnostic[] = [];

  if (declared.length === 0) {
    const union = new Set<string>();
    for (const [, entry] of entries) {
      if (!isRecord(entry)) continue;
      for (const locale of Object.keys(entry)) union.add(locale);
    }
    const stated = [...union].sort(compareCodePoints);
    if (stated.length > 1) {
      diagnostics.push({
        code: 'MESSAGE_LOCALE',
        localeReason: 'undeclared_multi_locale',
        path: '$.locales',
        detail: `the catalogue states ${quotedList(stated)}, but the document declares no \`locales\` and no \`defaultLocale\`; declare both: \`locales\` is the set every entry is complete in, and \`defaultLocale\` is the one a renderer shows`,
      });
    }
    for (const [key, entry] of entries) {
      if (!isRecord(entry)) continue;
      diagnostics.push(...catalogueKeyDiagnostics(document, key, entry, undefined));
    }
    return diagnostics;
  }

  const locales = new Set(declared);
  const list = [...locales].join(', ');
  const gapsByKey = new Map<string, string[]>();
  for (const gap of missingTranslations(document)) {
    const locales = gapsByKey.get(gap.messageKey);
    if (locales === undefined) gapsByKey.set(gap.messageKey, [gap.locale]);
    else locales.push(gap.locale);
  }

  // Raw locale tags echoed below are capped at 12 characters by `$defs.localeCode` before this pass runs.
  declared.forEach((locale, index) => {
    const at = documentPath(`#/locales/${String(index)}`, document);
    if (!isLocaleTag(locale)) {
      diagnostics.push({
        code: 'MESSAGE_LOCALE',
        localeReason: 'invalid_tag',
        path: at,
        locale,
        detail: `\`${locale}\` is not a locale tag; write a language, an optional script and an optional region, as \`pt-BR\` or \`es-419\``,
      });
      return;
    }
    const canonical = canonicalLocale(locale);
    if (canonical === locale) return;
    diagnostics.push({
      code: 'MESSAGE_LOCALE',
      localeReason: 'non_canonical_tag',
      path: at,
      locale,
      expected: canonical,
      detail: `locale \`${locale}\` is not in canonical form; write \`${canonical}\` so the catalogue keys and the declared set compare as exact strings`,
    });
  });

  if (defaultLocale !== undefined && !locales.has(defaultLocale)) {
    diagnostics.push({
      code: 'MESSAGE_LOCALE',
      localeReason: 'default_not_declared',
      path: '$.defaultLocale',
      locale: defaultLocale,
      detail: `default locale \`${defaultLocale}\` is not one of the declared locales (${list}); write \`defaultLocale\` as one of them`,
    });
  }

  for (const [key, entry] of entries) {
    if (!isRecord(entry)) continue;
    const missing = gapsByKey.get(key) ?? [];
    if (missing.length > 0) {
      // One refusal per message, naming every missing locale: a diagnostic per locale would
      // repeat the same location and code, leaving a repair loop with four identical findings.
      diagnostics.push({
        code: 'MESSAGE_LOCALE',
        localeReason: 'missing_translation',
        path: catalogueLocation(document, key),
        messageKey: key,
        detail: `message \`${boundedDiagnosticLabel(key)}\` has no ${quotedList(missing)} ${
          missing.length === 1 ? 'entry' : 'entries'
        }, and the document declares \`locales\` [${list}]; write the missing entry under each declared locale`,
      });
    }
    diagnostics.push(...catalogueKeyDiagnostics(document, key, entry, { locales, list }));
  }
  return diagnostics;
}

/** A `locales` declaration, as the set used for comparison and the text a diagnostic quotes. */
interface DeclaredLocales {
  readonly locales: ReadonlySet<string>;
  readonly list: string;
}

/**
 * The location of one catalogue entry, or of one locale key inside it, as a document path.
 *
 * The segments are joined as an RFC 6901 pointer and rendered by `documentPath`, which quotes a
 * member name that is not an identifier — so a key such as `option.a` renders `["option.a"]`
 * rather than a dotted path a reader could mistake for two members. The message compiler reports
 * its refusals at the same location, so both halves of the catalogue name a member one way.
 */
export function catalogueLocation(
  document: Record<string, unknown>,
  key: string,
  locale?: string,
): string {
  const segments = locale === undefined ? ['messages', key] : ['messages', key, locale];
  const pointer = segments
    .map((segment) => encodeURIComponent(segment.replaceAll('~', '~0').replaceAll('/', '~1')))
    .join('/');
  return documentPath(`#/${pointer}`, document);
}

/**
 * One diagnostic per locale-key or carried-locale defect of one catalogue entry.
 *
 * A declared set is optional here because a document without one still states a locale in each
 * key; the spelling is a defect in either state, so both report it at the key's own location. A
 * compiled AST's carried locale must agree with that key for the same reason: it selects the
 * plural rules for the text filed there.
 */
function catalogueKeyDiagnostics(
  document: Record<string, unknown>,
  key: string,
  entry: Record<string, unknown>,
  declared: DeclaredLocales | undefined,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const label = boundedDiagnosticLabel(key);
  for (const locale of Object.keys(entry)) {
    const at = catalogueLocation(document, key, locale);
    const compiled = entry[locale];
    if (isRecord(compiled)) {
      const carried = compiled['locale'];
      if (typeof carried === 'string' && carried !== locale) {
        diagnostics.push({
          code: 'MESSAGE_LOCALE',
          localeReason: 'carried_locale_mismatch',
          path: at,
          messageKey: key,
          locale: carried,
          expected: locale,
          detail: `message \`${label}\` is filed under \`${locale}\` but its compiled entry carries \`${boundedDiagnosticLabel(carried)}\`; the entry's locale must be its catalogue key so its text and plural rules cannot disagree`,
        });
      }
    }
    if (!isLocaleTag(locale)) {
      diagnostics.push({
        code: 'MESSAGE_LOCALE',
        localeReason: 'invalid_tag',
        path: at,
        messageKey: key,
        locale,
        detail: `locale key \`${boundedDiagnosticLabel(locale)}\` is not a locale tag; write a language, an optional script and an optional region, as \`pt-BR\` or \`es-419\``,
      });
      continue;
    }
    const canonical = canonicalLocale(locale);
    if (locale !== canonical) {
      diagnostics.push({
        code: 'MESSAGE_LOCALE',
        localeReason: 'non_canonical_tag',
        path: at,
        messageKey: key,
        locale,
        expected: canonical,
        detail: `locale key \`${locale}\` is not in canonical form; write \`${canonical}\`${
          declared === undefined ? '' : ' so it matches the declared locale'
        }`,
      });
      continue;
    }
    if (declared === undefined || declared.locales.has(locale)) continue;
    diagnostics.push({
      code: 'MESSAGE_LOCALE',
      localeReason: 'undeclared_locale',
      path: at,
      messageKey: key,
      locale,
      detail: `message \`${label}\` declares locale \`${locale}\`, which \`locales\` does not list ([${declared.list}]); remove the locale from this entry, or add it to \`locales\``,
    });
  }
  return diagnostics;
}

/** `a`, `b`, `c` — the spelling every locale list in a diagnostic uses. */
function quotedList(values: readonly string[]): string {
  return values.map((value) => `\`${value}\``).join(', ');
}

export function unresolvedMessageKeys(
  document: Record<string, unknown>,
): readonly SchemaDiagnostic[] {
  const catalogue = document['messages'];
  const declared = new Set(isRecord(catalogue) ? Object.keys(catalogue) : []);
  return messageKeyUses(document)
    .filter((use) => !declared.has(use.key))
    .map((use) => ({
      code: 'UNRESOLVED_MESSAGE_KEY',
      path: use.path,
      detail: `message key \`${boundedDiagnosticLabel(use.key)}\` is not declared in \`messages\`; declare the key in \`messages\`, or point \`messageKey\` at a declared key`,
    }));
}
