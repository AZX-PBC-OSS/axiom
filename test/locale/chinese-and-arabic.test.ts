// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { FormProvider, useDirection } from '@azx-pbc/axiom-react';
import {
  canonicalizeRestricted,
  directionOf,
  parseRestrictedJson,
  readArtifact,
  resolveSchemaLocale,
} from '@azx-pbc/axiom-runtime';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cardinalCategory, formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { LocaleCatalogue, PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import { cardinalCategories } from '@azx-pbc/axiom-runtime/messages/categories';

/**
 * Chinese and Arabic through the engine, not through the host's ICU.
 *
 * The owner's contract is three readers, two scripts and one engine: Simplified/Traditional
 * Chinese and Arabic must render correctly on Node, in a browser and on Hermes, where
 * `Intl.PluralRules` may be absent and a device's CLDR data is not the artifact's. Every
 * assertion below goes through a public door — `compile` to build the artifact, then
 * `resolveSchemaLocale`, `formatCatalogueMessage`, `cardinalCategory`/`cardinalCategories`,
 * `directionOf` and `canonicalizeRestricted` — so what is proved is the engine's answer, not a
 * fixture's.
 *
 * The three facts the proof rests on:
 *
 * - `MODEL-6.1.6`: the vendored `make-plural` registry (pinned `cldr-core`) is the only plural
 *   authority. Chinese selects `other` for every count; Arabic distinguishes all six categories
 *   at 0, 1, 2, 3, 11 and 100. A render performed with `Intl.PluralRules` replaced by a
 *   throwing constructor repeats those answers, so the platform is provably not consulted.
 * - `MODEL-6.1.2`/`MODEL-6.1.4`: every catalogue entry states every declared locale and every
 *   branch names a category a declared locale selects, both refused at compile time — a missing
 *   `ar` entry is a diagnostic, never a silent English fallback.
 * - `select-locale.ts`: the request is narrowed to declared prefixes (`zh-Hant-TW` → `zh-Hant`,
 *   `ar-EG` → `ar`), then to CLDR's likely script where a region names one (`zh-CN` → `zh-Hans`,
 *   `zh-TW` → `zh-Hant`), and only then to the document default. A region that does not determine
 *   a script is never invented (`pt-BR` does not become `pt-PT`).
 *
 * The direction answer is the runtime's vendored script map (`direction.ts`), which names both
 * `ar` and its script `Arab`; `useDirection` is proved beside it because it is the hook a host
 * paints `dir` from, and it composes the same two functions.
 */

afterEach(cleanup);

// ---------------------------------------------------------------------------
// The documents the proof compiles
// ---------------------------------------------------------------------------

interface LocaleTestDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  locales: string[];
  defaultLocale: string;
  fields: Record<string, unknown>[];
  layout?: Record<string, unknown>[];
  rules?: Record<string, unknown>[];
  messages: Record<string, Record<string, string>>;
}

/** The three message keys the base document's slots name, one entry per declared locale. */
function catalogue(
  locales: readonly string[],
  text: (locale: string) => string,
): Record<string, Record<string, string>> {
  const entries: Record<string, Record<string, string>> = {};
  for (const key of ['field.choice', 'option.a', 'schema.title']) {
    entries[key] = Object.fromEntries(locales.map((locale) => [locale, text(locale)]));
  }
  return entries;
}

/** A complete document whose declared locales are `locales`, text stated by `text`. */
function baseDocument(
  locales: readonly string[],
  text: (locale: string) => string,
): LocaleTestDocument {
  return {
    schemaId: 'locale_proof',
    schemaVersion: 1,
    exprVersion: 1,
    locales: [...locales],
    defaultLocale: locales[0] ?? 'en',
    fields: [
      {
        fieldId: 'f_choice',
        primitive: 'string',
        control: 'select',
        labelKey: 'field.choice',
        options: [
          { code: 'A', labelKey: 'option.a' },
          { code: 'B', labelKey: 'option.a' },
        ],
      },
    ],
    layout: [{ kind: 'heading', titleKey: 'schema.title' }],
    messages: catalogue(locales, text),
  };
}

/** The base document plus one rule, so `validate.counted` has a binding for its `n`. */
function pluralDocument(
  locales: readonly string[],
  sources: Readonly<Record<string, string>>,
): LocaleTestDocument {
  const document = baseDocument(locales, (locale) => `Choice (${locale})`);
  document.rules = [
    {
      ruleId: 'r_counted',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.counted',
      params: { n: '1' },
      expr: 'present(f_choice)',
    },
  ];
  document.messages['validate.counted'] = { ...sources };
  return document;
}

function compileOrThrow(document: LocaleTestDocument): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the proof document did not compile: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

function diagnosticsOf(document: LocaleTestDocument): readonly SchemaDiagnostic[] {
  const result = compile(JSON.stringify(document));
  return result.ok ? [] : [...result.diagnostics];
}

// ---------------------------------------------------------------------------
// The plural texts: exact rendered bytes per category and count
// ---------------------------------------------------------------------------

const ENGLISH_PLURAL = '{n, plural, one {# item} other {# items}}';
const CHINESE_PLURAL = '{n, plural, one {一件} other {# 件}}';
const ARABIC_PLURAL =
  '{n, plural, zero {صفر: #} one {واحد: #} two {اثنان: #} few {قليل: #} many {كثير: #} other {آخر: #}}';

/** CLDR's Arabic cardinal chart, with the text each branch must render. */
const ARABIC_CHART: readonly (readonly [number, PluralCategory, string])[] = [
  [0, 'zero', 'صفر: 0'],
  [1, 'one', 'واحد: 1'],
  [2, 'two', 'اثنان: 2'],
  [3, 'few', 'قليل: 3'],
  [11, 'many', 'كثير: 11'],
  [100, 'other', 'آخر: 100'],
];

/**
 * Chinese selects `other` for every count, so the `other` branch — and only it — renders. The
 * `one` branch exists in the catalogue but is unreachable for `zh`, which is the point.
 */
const CHINESE_CHART: readonly (readonly [number, string])[] = [
  [0, '0 件'],
  [1, '1 件'],
  [2, '2 件'],
  [3, '3 件'],
  [11, '11 件'],
  [100, '100 件'],
];

// ---------------------------------------------------------------------------
// The platform guard: a render must survive with no Intl.PluralRules
// ---------------------------------------------------------------------------

/**
 * Runs `run` with `Intl.PluralRules` replaced by a constructor that throws.
 *
 * `MODEL-6.1.6` says the vendored registry is the only answer a renderer consults, so a render
 * that read the platform would fail here instead of quietly answering from the host's ICU data.
 * The sabotage is restored even when the render throws.
 */
function withoutIntlPluralRules<T>(run: () => T): T {
  const original = Intl.PluralRules;
  Object.defineProperty(Intl, 'PluralRules', {
    configurable: true,
    writable: true,
    value: class {
      constructor() {
        throw new Error(
          'a renderer read Intl.PluralRules; the vendored CLDR registry is the contract',
        );
      }
    },
  });
  try {
    return run();
  } finally {
    Object.defineProperty(Intl, 'PluralRules', {
      configurable: true,
      writable: true,
      value: original,
    });
  }
}

// ---------------------------------------------------------------------------
// 1. Locale selection: declared prefixes, declared spelling, document default
// ---------------------------------------------------------------------------

describe('the locale a Chinese or Arabic request selects', () => {
  const locales = ['en', 'zh', 'ar'] as const;
  const schema = compileOrThrow(
    baseDocument(locales, (locale) => ({ en: 'Choice', zh: '选择', ar: 'اختيار' })[locale] ?? '?'),
  );

  const SELECTION: readonly (readonly [string, string, string, string])[] = [
    ['en', 'en', 'exact', 'Choice'],
    ['zh-Hans', 'zh', 'prefix', '选择'],
    ['zh-Hant-TW', 'zh', 'prefix', '选择'],
    ['zh-CN', 'zh', 'prefix', '选择'],
    ['ar-EG', 'ar', 'prefix', 'اختيار'],
    // A host forwards its own spelling; the answer is the declared key.
    ['ZH-hant-tw', 'zh', 'prefix', '选择'],
    ['AR', 'ar', 'exact', 'اختيار'],
  ];

  it.each(SELECTION)(
    'resolves %s to the declared `%s` entry (%s)',
    (tag, declared, match, text) => {
      expect(resolveSchemaLocale(schema, tag)).toEqual({
        ok: true,
        locale: declared,
        match,
      });
      expect(formatCatalogueMessage(schema, 'field.choice', tag)).toBe(text);
    },
  );

  it('falls back to `defaultLocale` for a language the set does not carry', () => {
    for (const tag of ['fr', 'fr-CA', 'es-419', 'pt-BR']) {
      expect(resolveSchemaLocale(schema, tag), tag).toEqual({
        ok: true,
        locale: 'en',
        match: 'default',
      });
      expect(formatCatalogueMessage(schema, 'field.choice', tag), tag).toBe('Choice');
    }
    // A strict caller refuses the substitution rather than showing English to a French reader.
    expect(resolveSchemaLocale(schema, 'fr-CA', { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
    // Underscore-delimited host tags normalize to BCP-47 hyphenated keys on lookup.
    expect(resolveSchemaLocale(schema, 'zh_Hans')).toEqual({
      ok: true,
      locale: 'zh',
      match: 'prefix',
    });
    // A tag no entry could ever be filed under is a caller defect, not a missing translation.
    expect(resolveSchemaLocale(schema, 'zh/Hans')).toEqual({ ok: false, reason: 'invalid_tag' });
  });

  it('keeps Simplified and Traditional apart when the document declares both scripts', () => {
    const scripts = ['en', 'zh-Hans', 'zh-Hant', 'ar'] as const;
    const split = compileOrThrow(
      baseDocument(scripts, (locale) => {
        const text: Readonly<Record<string, string>> = {
          en: 'Choice',
          'zh-Hans': '选择',
          'zh-Hant': '選擇',
          ar: 'اختيار',
        };
        return text[locale] ?? '?';
      }),
    );

    // A request that states the script is exact, and a longer tag truncates to it.
    expect(resolveSchemaLocale(split, 'zh-Hans')).toEqual({
      ok: true,
      locale: 'zh-Hans',
      match: 'exact',
    });
    expect(resolveSchemaLocale(split, 'zh-Hans-SG')).toEqual({
      ok: true,
      locale: 'zh-Hans',
      match: 'prefix',
    });
    expect(resolveSchemaLocale(split, 'zh-Hant')).toEqual({
      ok: true,
      locale: 'zh-Hant',
      match: 'exact',
    });
    expect(resolveSchemaLocale(split, 'zh-Hant-TW')).toEqual({
      ok: true,
      locale: 'zh-Hant',
      match: 'prefix',
    });
    expect(formatCatalogueMessage(split, 'field.choice', 'zh-Hant-TW')).toBe('選擇');
    expect(formatCatalogueMessage(split, 'field.choice', 'zh-Hant-HK')).toBe('選擇');

    // A host sends a region, not a script. CLDR's likely-subtags name the script the region
    // determines, so a Mandarin reader gets the text written for their script rather than the
    // document default. Simplified and Traditional are never swapped.
    const LIKELY: readonly (readonly [string, string, string])[] = [
      ['zh-CN', 'zh-Hans', '选择'],
      ['zh-SG', 'zh-Hans', '选择'],
      ['zh-TW', 'zh-Hant', '選擇'],
      ['zh-HK', 'zh-Hant', '選擇'],
      ['zh-MO', 'zh-Hant', '選擇'],
    ];
    for (const [tag, declared, text] of LIKELY) {
      expect(resolveSchemaLocale(split, tag), tag).toEqual({
        ok: true,
        locale: declared,
        match: 'likely',
      });
      expect(formatCatalogueMessage(split, 'field.choice', tag), tag).toBe(text);
    }

    // `strict` refuses the default substitution, not an inference into a declared script.
    expect(resolveSchemaLocale(split, 'zh-CN', { strict: true })).toEqual({
      ok: true,
      locale: 'zh-Hans',
      match: 'likely',
    });

    // A bare `zh` names no script and no region. With both scripts declared and an English
    // default there is nothing CLDR or the document can use to pick, so the default answers.
    expect(resolveSchemaLocale(split, 'zh')).toEqual({
      ok: true,
      locale: 'en',
      match: 'default',
    });
  });

  it('answers a bare `zh` with the one script the document declares', () => {
    const simplified = compileOrThrow(
      baseDocument(
        ['en', 'zh-Hans'],
        (locale) => ({ en: 'Choice', 'zh-Hans': '选择' })[locale] ?? '?',
      ),
    );
    expect(resolveSchemaLocale(simplified, 'zh')).toEqual({
      ok: true,
      locale: 'zh-Hans',
      match: 'likely',
    });
    expect(formatCatalogueMessage(simplified, 'field.choice', 'zh')).toBe('选择');

    // When both scripts are declared, the document's own default picks the one a bare `zh`
    // reaches: the author stated which Chinese an unqualified request should read.
    const traditionalDefault = compileOrThrow(
      baseDocument(
        ['zh-Hant', 'zh-Hans', 'en'],
        (locale) => ({ 'zh-Hant': '選擇', 'zh-Hans': '选择', en: 'Choice' })[locale] ?? '?',
      ),
    );
    expect(resolveSchemaLocale(traditionalDefault, 'zh')).toEqual({
      ok: true,
      locale: 'zh-Hant',
      match: 'likely',
    });
  });

  it('never invents a sibling region where region does not determine a script', () => {
    const portuguese = compileOrThrow(
      baseDocument(
        ['en', 'pt-PT'],
        (locale) => ({ en: 'Choice', 'pt-PT': 'Escolha' })[locale] ?? '?',
      ),
    );
    // `pt-BR` names no declared key and no declared ancestor, and CLDR's likely-subtags do not
    // turn a Brazilian tag into the European text the author wrote.
    expect(resolveSchemaLocale(portuguese, 'pt-BR')).toEqual({
      ok: true,
      locale: 'en',
      match: 'default',
    });
    expect(resolveSchemaLocale(portuguese, 'pt-BR', { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
    // The European tag still answers exactly.
    expect(resolveSchemaLocale(portuguese, 'pt-PT')).toEqual({
      ok: true,
      locale: 'pt-PT',
      match: 'exact',
    });
  });
});

// ---------------------------------------------------------------------------
// 2. CLDR plurals: Chinese `other` only, Arabic's six categories
// ---------------------------------------------------------------------------

describe('cardinal selection for Chinese and Arabic', () => {
  const locales = ['en', 'zh', 'ar'] as const;
  const schema = compileOrThrow(
    pluralDocument(locales, {
      en: ENGLISH_PLURAL,
      zh: CHINESE_PLURAL,
      ar: ARABIC_PLURAL,
    }),
  );

  it('reads the vendored registry, which names one Chinese category and six Arabic ones', () => {
    expect(cardinalCategories('zh')).toEqual(['other']);
    expect(cardinalCategories('ar')).toEqual(['zero', 'one', 'two', 'few', 'many', 'other']);
    for (const count of [0, 1, 2, 3, 11, 100, '1.0', '3.5']) {
      expect(cardinalCategory('zh', count), String(count)).toBe('other');
    }
  });

  it.each(CHINESE_CHART)(
    'renders Chinese count %s as `%s` through the `other` branch',
    (n, text) => {
      expect(cardinalCategory('zh', n)).toBe('other');
      expect(formatCatalogueMessage(schema, 'validate.counted', 'zh', { n })).toBe(text);
    },
  );

  it('never reaches the Chinese `one` branch, because CLDR gives `zh` no such category', () => {
    const rendered = formatCatalogueMessage(schema, 'validate.counted', 'zh', { n: 1 });
    expect(rendered).toBe('1 件');
    expect(rendered).not.toBe('一件');
    // A zh-only document refuses a `one` branch outright instead of keeping dead text.
    const zhOnly = pluralDocument(['zh'], { zh: CHINESE_PLURAL });
    const refusal = diagnosticsOf(zhOnly).find((entry) => entry.code === 'MESSAGE_COMPILE_ERROR');
    expect(refusal?.detail).toContain('`one`');
    expect(refusal?.detail).toContain('(other)');
  });

  it.each(ARABIC_CHART)(
    'renders Arabic count %s from the `%s` branch as `%s`',
    (n, category, text) => {
      expect(cardinalCategory('ar', n)).toBe(category);
      expect(formatCatalogueMessage(schema, 'validate.counted', 'ar', { n })).toBe(text);
    },
  );

  it('selects Arabic by the CLDR mod rules, not by a table of the six sample counts', () => {
    expect(cardinalCategory('ar', 103)).toBe('few');
    expect(cardinalCategory('ar', 111)).toBe('many');
    expect(cardinalCategory('ar', 202)).toBe('other');
    expect(cardinalCategory('ar', '3.0')).toBe('few');
    expect(cardinalCategory('ar', '3.5')).toBe('other');
    // The magnitude is the operand, so a negative count takes the branch its absolute value names.
    expect(cardinalCategory('ar', -3)).toBe('few');
    expect(formatCatalogueMessage(schema, 'validate.counted', 'ar', { n: -3 })).toBe('قليل: -3');
  });

  it('renders every Arabic and Chinese count with Intl.PluralRules removed', () => {
    const rendered = withoutIntlPluralRules(() => {
      // The guard is only meaningful if the platform really is gone for this call.
      expect(() => new Intl.PluralRules('ar')).toThrow(/vendored CLDR registry is the contract/);
      return {
        ar: ARABIC_CHART.map(([n]) =>
          formatCatalogueMessage(schema, 'validate.counted', 'ar', { n }),
        ),
        zh: CHINESE_CHART.map(([n]) =>
          formatCatalogueMessage(schema, 'validate.counted', 'zh', { n }),
        ),
      };
    });
    expect(rendered.ar).toEqual(ARABIC_CHART.map(([, , text]) => text));
    expect(rendered.zh).toEqual(CHINESE_CHART.map(([, text]) => text));
  });
});

// ---------------------------------------------------------------------------
// 3. Direction, and an RTL message that keeps its bytes
// ---------------------------------------------------------------------------

/** A component that records the direction `useDirection` answers for one request. */
function DirectionObserver(props: {
  readonly locale?: string;
  readonly answered: string[];
}): ReactElement {
  const direction = useDirection(props.locale);
  props.answered.push(direction);
  return createElement('span', { 'data-dir': direction });
}

function mountedDirection(schema: CompiledSchema, locale?: string): string | null {
  const answered: string[] = [];
  const { container } = render(
    createElement(
      FormProvider,
      { compiled: schema, initialValues: {}, idPrefix: 'locale-proof' },
      createElement(DirectionObserver, {
        answered,
        ...(locale === undefined ? {} : { locale }),
      }),
    ),
  );
  return container.querySelector('[data-dir]')?.getAttribute('data-dir') ?? null;
}

describe('text direction for Chinese and Arabic', () => {
  it.each([
    ['ar', 'rtl'],
    ['ar-EG', 'rtl'],
    ['AR', 'rtl'],
    ['ar-Arab-EG', 'rtl'],
    ['zh', 'ltr'],
    ['zh-CN', 'ltr'],
    ['zh-Hans', 'ltr'],
    ['zh-Hant-TW', 'ltr'],
  ] as const)('answers %s as %s from the vendored script map', (tag, expected) => {
    expect(directionOf(tag), tag).toBe(expected);
  });

  it('answers through `useDirection`, resolving the request the way a message is', () => {
    const schema = compileOrThrow(
      baseDocument(
        ['en', 'zh', 'ar'],
        (locale) => ({ en: 'Choice', zh: '选择', ar: 'اختيار' })[locale] ?? '?',
      ),
    );
    expect(mountedDirection(schema, 'ar')).toBe('rtl');
    expect(mountedDirection(schema, 'ar-EG')).toBe('rtl');
    expect(mountedDirection(schema, 'zh')).toBe('ltr');
    expect(mountedDirection(schema, 'zh-Hant-TW')).toBe('ltr');
    // An undeclared request resolves to the default first, then to that locale's direction.
    expect(mountedDirection(schema, 'fr-CA')).toBe('ltr');
    // No locale stated: the document default answers.
    expect(mountedDirection(schema)).toBe('ltr');
  });

  it('renders an Arabic label with the exact code points it was authored with', () => {
    const arabicLabel = 'دفعة ABC-123 رقم';
    const schema = compileOrThrow(
      baseDocument(['en', 'ar'], (locale) =>
        locale === 'ar' ? arabicLabel : 'Batch ABC-123 number',
      ),
    );
    const rendered = formatCatalogueMessage(schema, 'field.choice', 'ar');
    // No bidi isolate, embedding, override or mark may be inserted by the fold.
    expect(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(rendered)).toBe(false);
    expect(rendered).toBe(arabicLabel);
    expect(rendered.length).toBe(arabicLabel.length);
    // The default-locale request renders the Latin text, so the two entries are really distinct.
    expect(formatCatalogueMessage(schema, 'field.choice', 'en')).toBe('Batch ABC-123 number');
  });
});

// ---------------------------------------------------------------------------
// 4. Fallback and completeness: a declared locale is not optional
// ---------------------------------------------------------------------------

describe('a declared Arabic locale must be complete', () => {
  it('refuses a message missing its `ar` entry, naming the key and the locale', () => {
    const document = baseDocument(['en', 'zh', 'ar'], (locale) => `Choice (${locale})`);
    delete document.messages['field.choice']?.['ar'];

    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_LOCALE $.messages["field.choice"]',
    ]);
    const missing = diagnostics[0];
    expect(missing?.messageKey).toBe('field.choice');
    expect(missing?.detail).toContain('`ar`');
  });

  it('refuses a key that exists only in `en` once `ar` is declared', () => {
    const document = baseDocument(['en', 'zh', 'ar'], (locale) => `Choice (${locale})`);
    // No slot names the key: the equality is on every entry, not only the ones used today.
    document.messages['only.english'] = { en: 'Only English' };

    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_LOCALE $.messages["only.english"]',
    ]);
    const missing = diagnostics[0];
    expect(missing?.messageKey).toBe('only.english');
    expect(missing?.detail).toContain('`zh`');
    expect(missing?.detail).toContain('`ar`');
  });

  it('refuses to render a half-translated catalogue instead of borrowing English', () => {
    const halfTranslated: CompiledMessage = {
      source: 'Choice',
      locale: 'en',
      nodes: [{ kind: 'content', value: 'Choice' }],
    };
    const catalogue: LocaleCatalogue = {
      locales: ['en', 'zh', 'ar'],
      defaultLocale: 'en',
      messages: { 'field.choice': { en: halfTranslated } },
    };
    expect(() => formatCatalogueMessage(catalogue, 'field.choice', 'ar')).toThrow(
      /has no `ar` entry/,
    );
    expect(() => formatCatalogueMessage(catalogue, 'field.choice', 'zh')).toThrow(
      /has no `zh` entry/,
    );
    // The refusal is scoped to a *declared* locale: a request the set does not carry still
    // takes the complete default entry, as `MODEL-6.1.6` and the selector document.
    expect(formatCatalogueMessage(catalogue, 'field.choice', 'de')).toBe('Choice');
  });
});

// ---------------------------------------------------------------------------
// 5. Mixed scripts survive canonicalisation and the formatter byte for byte
// ---------------------------------------------------------------------------

describe('a label mixing scripts round-trips unchanged', () => {
  const HAN_LATIN = '批号 Batch';
  const ARABIC_DIGITS = 'دفعة 42';
  const LATIN_HAN = 'Batch 批号';

  const schema = compileOrThrow(
    baseDocument(
      ['en', 'zh', 'ar'],
      (locale) => ({ en: LATIN_HAN, zh: HAN_LATIN, ar: ARABIC_DIGITS })[locale] ?? '?',
    ),
  );

  it('writes non-ASCII as UTF-8 text rather than escapes', () => {
    // RFC 8785 quotes with `JSON.stringify`, which escapes control characters and not script.
    expect(canonicalizeRestricted(HAN_LATIN)).toBe(JSON.stringify(HAN_LATIN));
    expect(canonicalizeRestricted(ARABIC_DIGITS)).toBe(JSON.stringify(ARABIC_DIGITS));
    expect(canonicalizeRestricted(LATIN_HAN)).toBe(JSON.stringify(LATIN_HAN));
  });

  it('carries both labels through the canonical artefact and the wire reader unchanged', () => {
    const canonical = canonicalizeRestricted(schema);
    expect(canonical).toContain(HAN_LATIN);
    expect(canonical).toContain(ARABIC_DIGITS);
    expect(canonical).toContain(LATIN_HAN);

    const admission = readArtifact(parseRestrictedJson(canonical));
    expect(admission.ok, admission.ok ? '' : JSON.stringify(admission.refusal)).toBe(true);
    if (!admission.ok) return;

    expect(formatCatalogueMessage(admission.artifact, 'field.choice', 'zh')).toBe(HAN_LATIN);
    expect(formatCatalogueMessage(admission.artifact, 'field.choice', 'ar')).toBe(ARABIC_DIGITS);
    expect(formatCatalogueMessage(admission.artifact, 'field.choice', 'en')).toBe(LATIN_HAN);
    // Recompiling the canonical text is the same artifact, and the same rendered text.
    const again = compile(canonical);
    expect(again.ok, again.ok ? '' : JSON.stringify(again.diagnostics)).toBe(true);
    if (!again.ok) return;
    expect(formatCatalogueMessage(again.schema, 'field.choice', 'zh')).toBe(HAN_LATIN);
    expect(formatCatalogueMessage(again.schema, 'field.choice', 'ar')).toBe(ARABIC_DIGITS);
  });
});
