import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as cardinalRules from 'make-plural/cardinals';
import * as pluralCategories from 'make-plural/pluralCategories';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AxiomError,
  asDecimalString,
  resolveSchemaLocale,
  sha256Hex,
  sumDecimalTexts,
} from '@azx-pbc/axiom-runtime';
import {
  cardinalCategory,
  formatCatalogueMessage,
  formatMessage,
} from '@azx-pbc/axiom-runtime/messages';
import { cardinalCategories } from '@azx-pbc/axiom-runtime/messages/categories';
import type { CompiledMessage, MessageNode } from '@azx-pbc/axiom-runtime';
import type {
  LocaleCatalogue,
  PluralCategory,
  SchemaLocaleResolution,
} from '@azx-pbc/axiom-runtime/messages';

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * The expected category for a locale and count, written out from the Unicode CLDR 49
 * cardinal plural-rules chart — the release `make-plural@8.2.0` is generated from
 * (`cldr-core@^49` in that package's build). It is deliberately not `Intl.PluralRules` and not
 * `make-plural` itself: a runtime asserted against the library it ships cannot catch a wrong
 * library. `pt` and `pt-PT` differ in CLDR (`pt` puts 0 in `one`, the European rule does not),
 * which is the case a language-subtag-only lookup gets wrong.
 */
const CLDR_CARDINALS: readonly {
  readonly locale: string;
  readonly categories: readonly PluralCategory[];
  readonly counts: readonly (readonly [string | number, PluralCategory])[];
}[] = [
  {
    locale: 'en',
    categories: ['one', 'other'],
    counts: [
      [0, 'other'],
      [1, 'one'],
      [2, 'other'],
    ],
  },
  {
    locale: 'fr',
    categories: ['one', 'many', 'other'],
    counts: [
      [0, 'one'],
      [1, 'one'],
      [2, 'other'],
      [1_000_000, 'many'],
    ],
  },
  {
    locale: 'es',
    categories: ['one', 'many', 'other'],
    counts: [
      [1, 'one'],
      [2, 'other'],
      [1_000_000, 'many'],
    ],
  },
  {
    locale: 'pt',
    categories: ['one', 'many', 'other'],
    counts: [
      [0, 'one'],
      [1, 'one'],
      [2, 'other'],
      [1_000_000, 'many'],
    ],
  },
  {
    locale: 'pt-PT',
    categories: ['one', 'many', 'other'],
    counts: [
      [0, 'other'],
      [1, 'one'],
      [2, 'other'],
    ],
  },
  {
    locale: 'pl',
    categories: ['one', 'few', 'many', 'other'],
    counts: [
      [1, 'one'],
      [2, 'few'],
      [5, 'many'],
      [12, 'many'],
      ['1.5', 'other'],
      // CLDR reads the visible fraction digits: `1.0` has `v = 1`, so it is not `one`.
      ['1.0', 'other'],
      ['2.0', 'other'],
    ],
  },
  {
    locale: 'ru',
    categories: ['one', 'few', 'many', 'other'],
    counts: [
      [1, 'one'],
      [2, 'few'],
      [5, 'many'],
      ['1.5', 'other'],
      ['1.0', 'other'],
    ],
  },
  {
    locale: 'ar',
    categories: ['zero', 'one', 'two', 'few', 'many', 'other'],
    counts: [
      [0, 'zero'],
      [1, 'one'],
      [2, 'two'],
      [3, 'few'],
      [11, 'many'],
      [100, 'other'],
    ],
  },
  {
    // A language with a script subtag the registry spells `kok_Latn`.
    locale: 'kok-Latn',
    categories: ['one', 'other'],
    counts: [
      [0, 'one'],
      [1, 'one'],
      [2, 'other'],
    ],
  },
  {
    locale: 'de',
    categories: ['one', 'other'],
    counts: [
      [1, 'one'],
      [2, 'other'],
    ],
  },
];

describe('cardinal plural categories', () => {
  it.each(CLDR_CARDINALS)('answers $locale from the CLDR registry', (entry) => {
    for (const [count, category] of entry.counts) {
      expect(cardinalCategory(entry.locale, count), `${entry.locale} ${String(count)}`).toBe(
        category,
      );
    }
    expect([...cardinalCategories(entry.locale)]).toEqual([...entry.categories]);
  });

  it('resolves the full tag before the language, so a regional rule wins', () => {
    // The language-only lookup this replaces answered `one` for both; CLDR does not.
    expect(cardinalCategory('pt', 0)).toBe('one');
    expect(cardinalCategory('pt-PT', 0)).toBe('other');
    expect(cardinalCategories('pt-PT')).toEqual(cardinalCategories('pt'));
  });

  it('falls back to the language for a tag the registry gives no rule of its own', () => {
    expect(cardinalCategory('en-AU', 1)).toBe('one');
    expect(cardinalCategory('en-AU', 2)).toBe('other');
    expect(cardinalCategories('de-CH')).toEqual(cardinalCategories('de'));
  });

  /**
   * The CLDR-release commitment: the whole registry, not the ten locales sampled here.
   *
   * One digest covers every locale `make-plural/pluralCategories` carries. The table is the
   * locale keys in UTF-16 code-unit order, each row written `locale:cardinal-categories` with
   * the categories comma-separated, rows joined by `|`, hashed as UTF-8 bytes. A dependency
   * bump that changes one unsampled locale — a locale added, dropped, or given a different
   * category list — changes this digest, so a CLDR release cannot move under the runtime
   * without a reviewer seeing this line change with the version pin.
   */
  it('pins the whole 225-locale CLDR 49 category table by one digest', () => {
    const registry: Readonly<Record<string, { readonly cardinal: readonly PluralCategory[] }>> =
      pluralCategories;
    const rows = Object.entries(registry)
      .map(([locale, entry]) => [locale, entry.cardinal.join(',')] as const)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

    expect(rows).toHaveLength(225);
    expect(sha256Hex(rows.map(([locale, categories]) => `${locale}:${categories}`).join('|'))).toBe(
      '8bd34583bd32bd64be80a46d3a08c612656424d2f94ef419539dafff9e80ab90',
    );
  });

  it('accepts a canonical decimal count', () => {
    expect(cardinalCategory('en', '1.5')).toBe('other');
    expect(cardinalCategory('pt', '1.0')).toBe('one');
    expect(cardinalCategory('pl', '1.5')).toBe('other');
  });

  /**
   * The two registries are separately imported packages: the device renders from
   * `make-plural/cardinals` and the compiler admits branches from `make-plural/pluralCategories`.
   * A locale whose rule returns a category its list does not declare makes the compiler refuse a
   * branch the renderer would select; a listed category no rule can return admits dead text; a
   * locale only one side carries refuses authoring of text the other side renders. The spot tables
   * above cover ten locales, so this holds the rest of the release to the same contract.
   */
  it("agrees with the compiler's category lists for every registry locale", () => {
    const counts: (string | number)[] = [];
    for (let n = 0; n <= 300; n += 1) counts.push(n);
    for (const large of [1000, 100_000, 1_000_000]) counts.push(large);
    for (const spelling of ['0.0', '1.0', '1.5', '2.0', '11.0']) counts.push(spelling);

    const registry: Readonly<Record<string, { readonly cardinal: readonly PluralCategory[] }>> =
      pluralCategories;
    const locales = Object.keys(registry).sort();
    // Key completeness first: a rule the lists do not carry is a locale an author cannot state a
    // plural in, and a list the rules do not carry is a branch check with no renderer behind it.
    expect(Object.keys(cardinalRules).sort()).toEqual(locales);
    expect(locales).toHaveLength(225);

    for (const locale of locales) {
      const declared = new Set<string>(registry[locale]?.cardinal ?? []);
      const seen = new Set<string>();
      for (const count of counts) seen.add(cardinalCategory(locale, count));
      expect({
        locale,
        undeclared: [...seen].filter((category) => !declared.has(category)),
        unreachable: [...declared].filter((category) => !seen.has(category)),
      }).toEqual({ locale, undeclared: [], unreachable: [] });
    }
  });

  it('pins make-plural to exact version 8.2.0 in the workspace catalog and lockfile', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../../../..');
    const workspace = readFileSync(path.join(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
    const lockfile = readFileSync(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8');
    expect(workspace).toMatch(/^\s*make-plural:\s*8\.2\.0\s*$/mu);
    expect(lockfile).toMatch(/make-plural:\n\s*specifier:\s*8\.2\.0\n\s*version:\s*8\.2\.0\b/u);
  });

  it('keeps cardinal category answers consistent across more than 256 distinct regional tags', () => {
    for (let index = 1; index <= 300; index += 1) {
      const region = String(index).padStart(3, '0');
      expect(cardinalCategory(`en-${region}`, 1)).toBe('one');
      expect(cardinalCategory(`en-${region}`, 2)).toBe('other');
    }
    expect(cardinalCategory('pt-PT', 0)).toBe('other');
    expect(cardinalCategory('en_US', 1)).toBe('one');
    expect(() => cardinalCategory('tlh', 1)).toThrow(/no CLDR plural rules for locale tlh/);
  });

  it('refuses a locale it carries no rules for instead of falling back to English', () => {
    expect(() => cardinalCategory('tlh', 1)).toThrow(/no CLDR plural rules for locale tlh/);
    expect(() => cardinalCategories('tlh')).toThrow(/no CLDR plural rules for locale tlh/);
  });
});

/**
 * Counts whose CLDR category is decided by the magnitude of the number. CLDR defines the
 * operand it rules over as the "absolute value of the source number" (UTS #35 Part 3), so `-1`
 * and `1` are the same input to the rules, and `Intl.PluralRules.select` answers for the
 * magnitude too. A rule function that reads the sign out of the text it is handed does not, so
 * the two engines only agree when the count reaches both as a magnitude.
 */
const NEGATIVE_COUNTS: readonly (readonly [string, number, PluralCategory])[] = [
  ['en', -1, 'one'],
  ['fr', -1, 'one'],
  ['pt-PT', -1, 'one'],
  ['pl', -1, 'one'],
  ['pl', -2, 'few'],
  ['pl', -12, 'many'],
  ['ru', -5, 'many'],
  ['ar', -1, 'one'],
  ['ar', -2, 'two'],
  ['ar', -3, 'few'],
];

/** The runtime imported behind a host with no `Intl` at all. */
/** The whole messages surface, freshly instantiated so no earlier answer can hide a locale. */
async function freshMessageSurface(): Promise<{
  readonly cardinalCategory: typeof cardinalCategory;
  readonly cardinalCategories: typeof cardinalCategories;
  readonly formatMessage: typeof formatMessage;
}> {
  vi.resetModules();
  const messages = await import('@azx-pbc/axiom-runtime/messages');
  const categories = await import('@azx-pbc/axiom-runtime/messages/categories');
  return {
    cardinalCategory: messages.cardinalCategory,
    cardinalCategories: categories.cardinalCategories,
    formatMessage: messages.formatMessage,
  };
}

async function registryShapedRuntime() {
  // A fresh module instance, so the answer cannot come from a previously resolved locale.
  vi.stubGlobal('Intl', undefined);
  return freshMessageSurface();
}

/** The runtime imported behind an `Intl` that throws on any read. */
async function runtimeBehindHostileIntl() {
  vi.stubGlobal(
    'Intl',
    new Proxy(
      {},
      {
        get(): never {
          throw new Error('the plural contract must not read a host locale database');
        },
      },
    ),
  );
  return freshMessageSurface();
}

describe('a negative count', () => {
  it('takes the category of its magnitude', async () => {
    const registry = await registryShapedRuntime();
    for (const [locale, count, expected] of NEGATIVE_COUNTS) {
      expect(registry.cardinalCategory(locale, count), `${locale} ${String(count)}`).toBe(expected);
    }
    // The fold a rule's message goes through: `offset: 1` with count 0 selects on -1, so the
    // message a record reaches is decided by that count's magnitude.
    const offsetPlural: CompiledMessage = {
      source: '{count, plural, offset:1 one {# selected} other {# selected}}',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 1,
          cases: {
            one: [{ kind: 'pound' }, { kind: 'content', value: ' singular' }],
            other: [{ kind: 'pound' }, { kind: 'content', value: ' plural' }],
          },
        },
      ],
    };
    expect(registry.formatMessage(offsetPlural, 'en', { count: 0 })).toBe('-1 singular');
  });
});

describe('formatMessage', () => {
  const plural: CompiledMessage = {
    source: '{count, plural, =0 {none} one {# item} other {# items}}',
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset: 0,
        cases: {
          '=0': [{ kind: 'content', value: 'none' }],
          one: [{ kind: 'pound' }, { kind: 'content', value: ' item' }],
          other: [{ kind: 'pound' }, { kind: 'content', value: ' items' }],
        },
      },
    ],
  };

  const select: CompiledMessage = {
    source: '{band, select, low {low band} other {band {band}}}',
    nodes: [
      {
        kind: 'select',
        name: 'band',
        cases: {
          low: [{ kind: 'content', value: 'low band' }],
          other: [
            { kind: 'content', value: 'band ' },
            { kind: 'argument', name: 'band' },
          ],
        },
      },
    ],
  };

  it('answers every pinned locale from the registry with no Intl at all', async () => {
    // A fresh module instance is imported for each shape, so no earlier answer can hide a locale
    // the registry lost. Every pinned CLDR row is answered again here.
    const fresh = await registryShapedRuntime();
    for (const entry of CLDR_CARDINALS) {
      for (const [count, category] of entry.counts) {
        expect(
          fresh.cardinalCategory(entry.locale, count),
          `${entry.locale} ${String(count)}`,
        ).toBe(category);
      }
    }
  });

  it('never reads a host Intl member, even when the host has one', async () => {
    const fresh = await runtimeBehindHostileIntl();
    expect(fresh.cardinalCategory('en-AU', 1)).toBe('one');
    expect(fresh.cardinalCategories('pt-PT')).toEqual(['one', 'many', 'other']);
    expect(fresh.formatMessage(plural, 'pl', { count: 2 })).toBe('2 items');
  });

  it('renders with no Intl available at all', () => {
    vi.stubGlobal('Intl', undefined);
    expect(cardinalCategory('pt', 0)).toBe('one');
    expect(cardinalCategory('es', 1_000_000)).toBe('many');
    expect(formatMessage(plural, 'en', { count: 1 })).toBe('1 item');
    expect(formatMessage(plural, 'en', { count: 2 })).toBe('2 items');
    expect(formatMessage(plural, 'pt', { count: 0 })).toBe('none');
    expect(formatMessage(configuredOffset(), 'en', { count: 3 })).toBe('2 left');
  });

  it('renders a plural branch a four- and six-category locale selects, with no Intl', () => {
    vi.stubGlobal('Intl', undefined);
    const manyCategories: CompiledMessage = {
      source: '{count, plural, one {# one} few {# few} many {# many} other {# other}}',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 0,
          cases: {
            one: [{ kind: 'pound' }, { kind: 'content', value: ' one' }],
            few: [{ kind: 'pound' }, { kind: 'content', value: ' few' }],
            many: [{ kind: 'pound' }, { kind: 'content', value: ' many' }],
            other: [{ kind: 'pound' }, { kind: 'content', value: ' other' }],
          },
        },
      ],
    };
    expect(formatMessage(manyCategories, 'pl', { count: 2 })).toBe('2 few');
    expect(formatMessage(manyCategories, 'pl', { count: 5 })).toBe('5 many');
    expect(formatMessage(manyCategories, 'ru', { count: 3 })).toBe('3 few');
    expect(formatMessage(manyCategories, 'ar', { count: 3 })).toBe('3 few');
    expect(formatMessage(manyCategories, 'ar', { count: 11 })).toBe('11 many');
  });

  it('chooses the keyword branch from the offset-adjusted count, not the original', () => {
    // ICU MF1: `=n` matches the original count, but the keyword is the plural category
    // of count - offset. count=2 with offset:1 is category `one`, not `other`.
    const offsetPlural: CompiledMessage = {
      source: '{count, plural, offset:1 one {singular #} other {plural #}}',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 1,
          cases: {
            one: [{ kind: 'content', value: 'singular ' }, { kind: 'pound' }],
            other: [{ kind: 'content', value: 'plural ' }, { kind: 'pound' }],
          },
        },
      ],
    };
    expect(formatMessage(offsetPlural, 'en', { count: 2 })).toBe('singular 1');
    expect(formatMessage(offsetPlural, 'en', { count: 3 })).toBe('plural 2');
    // An explicit `=n` key still matches the original count, before the offset.
    const withExact: CompiledMessage = {
      source: '{count, plural, offset:1 =2 {exactly two} other {# left}}',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 1,
          cases: {
            '=2': [{ kind: 'content', value: 'exactly two' }],
            other: [{ kind: 'pound' }, { kind: 'content', value: ' left' }],
          },
        },
      ],
    };
    expect(formatMessage(withExact, 'en', { count: 2 })).toBe('exactly two');
  });

  it('matches an exact branch by amount, not by the count spelling', () => {
    // ICU compares amounts, so `=1` is the branch a count of `1.0` takes. The category is a
    // different question and still reads the visible fraction digit: `pl` puts `1.0` in `other`.
    const exact: CompiledMessage = {
      source: '{count, plural, =1 {exactly one} other {# items}}',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 0,
          cases: {
            '=1': [{ kind: 'content', value: 'exactly one' }],
            other: [{ kind: 'pound' }, { kind: 'content', value: ' items' }],
          },
        },
      ],
    };
    expect(cardinalCategory('pl', '1.0')).toBe('other');
    expect(formatMessage(exact, 'pl', { count: '1.0' })).toBe('exactly one');
    expect(formatMessage(exact, 'pl', { count: '1' })).toBe('exactly one');
    expect(formatMessage(exact, 'pl', { count: '2.0' })).toBe('2.0 items');
    expect(formatMessage(exact, 'pl', { count: '1.5' })).toBe('1.5 items');
  });

  it('compares an exact branch digit by digit, so a count beyond 2^53 stays exact', () => {
    // `Number('9007199254740993')` is 9007199254740992, so a numeric compare would take the
    // exact branch for the neighbouring count and never for this one.
    const exact: CompiledMessage = {
      source: '{count, plural, =9007199254740993 {found} other {missing}}',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 0,
          cases: {
            '=9007199254740993': [{ kind: 'content', value: 'found' }],
            other: [{ kind: 'content', value: 'missing' }],
          },
        },
      ],
    };
    expect(formatMessage(exact, 'en', { count: '9007199254740993.0' })).toBe('found');
    expect(formatMessage(exact, 'en', { count: '9007199254740992.0' })).toBe('missing');
  });

  it('falls back to the other branch and survives a select', () => {
    vi.stubGlobal('Intl', undefined);
    expect(formatMessage(select, 'en', { band: 'low' })).toBe('low band');
    expect(formatMessage(select, 'en', { band: 'high' })).toBe('band high');
    // A select value is author data, not a property path: inherited names must reach `other`,
    // never a function or object on Object.prototype.
    expect(formatMessage(select, 'en', { band: 'toString' })).toBe('band toString');
    expect(formatMessage(select, 'en', { band: '__proto__' })).toBe('band __proto__');
  });

  it('does not read a missing argument from Object.prototype', () => {
    const argument: CompiledMessage = {
      source: '{constructor}',
      nodes: [{ kind: 'argument', name: 'constructor' }],
    };
    expect(() => formatMessage(argument, 'en', {})).toThrow(
      /no argument named `constructor` was supplied/,
    );
    expect(formatMessage(argument, 'en', { constructor: 'bound' })).toBe('bound');
  });

  it('refuses a missing argument and a value it cannot format without a locale database', () => {
    vi.stubGlobal('Intl', undefined);
    expect(() => formatMessage(plural, 'en', {})).toThrow(/no argument named `count` was supplied/);
    expect(() =>
      formatMessage(plural, 'en', { count: { minor: '1', currency: 'AUD', scale: 2 } as never }),
    ).toThrow(/must be text or a decimal/);
  });

  it('keeps the missing placeholder name in AxiomError.detail alongside a structured reason', () => {
    const taxMessage: CompiledMessage = {
      source: 'Missing {taxId}.',
      locale: 'en',
      nodes: [
        { kind: 'content', value: 'Missing ' },
        { kind: 'argument', name: 'taxId' },
        { kind: 'content', value: '.' },
      ],
    };
    let caught: unknown;
    try {
      formatMessage(taxMessage, 'en', {});
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AxiomError);
    if (!(caught instanceof AxiomError)) return;
    expect(caught.code).toBe('ENGINE_ERROR');
    expect(caught.detail).toContain('{taxId}');
    expect(Object.getOwnPropertyDescriptor(caught, 'reason')?.value).toBe(
      'missing_message_argument',
    );
  });
});

/**
 * A plural whose every branch names its category and appends the offset-adjusted `#`, so one
 * assertion covers both the branch the rule selected and the amount the branch rendered.
 */
function labelledPlural(
  locale: string,
  offset: number,
  categories: readonly string[],
): CompiledMessage {
  return {
    source: '{count, plural, other {#}}',
    locale,
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset,
        cases: Object.fromEntries(
          categories.map((category): [string, readonly MessageNode[]] => [
            category,
            [{ kind: 'content', value: `${category} ` }, { kind: 'pound' }],
          ]),
        ),
      },
    ],
  };
}

/** A plural with only the `=n` branches given, plus an `other` that renders `#`. */
function exactPlural(
  locale: string,
  offset: number,
  exact: Readonly<Record<string, readonly MessageNode[]>>,
): CompiledMessage {
  return {
    source: '{count, plural, other {#}}',
    locale,
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset,
        cases: { ...exact, other: [{ kind: 'pound' }] },
      },
    ],
  };
}

describe('a plural offset over a visible-fraction count', () => {
  // Polish's four categories keep a wrong branch visible instead of collapsing into `other`.
  const PL_CATEGORIES = ['one', 'few', 'many', 'other'] as const;
  const EN_CATEGORIES = ['one', 'other'] as const;
  const AR_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;

  it.each([
    // `1.0 - 1` is `0.0`: Polish reads the visible fraction digit, so `0.0` is `other`, and
    // `#` renders what the rule read rather than canonicalising it to `0`.
    ['1.0', 'other 0.0'],
    // The sign belongs to the amount, and the fraction width survives it.
    ['-1.0', 'other -2.0'],
    ['2.00', 'other 1.00'],
    // With no visible fraction, Polish puts `0` in `many`.
    ['1', 'many 0'],
    ['1.5', 'other 0.5'],
  ])('selects on count - offset for %s and renders # with its fraction', (count, expected) => {
    expect(formatMessage(labelledPlural('pl', 1, PL_CATEGORIES), 'pl', { count })).toBe(expected);
  });

  it('matches an exact branch on the original amount, before the offset', () => {
    const message = exactPlural('pl', 1, {
      '=1': [{ kind: 'content', value: 'exactly one' }],
    });
    expect(formatMessage(message, 'pl', { count: '1.0' })).toBe('exactly one');
  });

  it('renders # in an exact branch as the offset-adjusted count', () => {
    const message = exactPlural('pl', 1, {
      '=2': [{ kind: 'content', value: 'exactly ' }, { kind: 'pound' }],
    });
    expect(formatMessage(message, 'pl', { count: '2.0' })).toBe('exactly 1.0');
  });

  it('does not match an exact branch on the offset-adjusted amount', () => {
    // `1.0 - 1` is `0.0`, but `=0` matches the original count only, so this renders the
    // `other` branch and its `#`.
    const message = exactPlural('pl', 1, {
      '=0': [{ kind: 'content', value: 'nothing' }],
    });
    expect(formatMessage(message, 'pl', { count: '1.0' })).toBe('0.0');
  });

  it.each([0, 1])('matches an exact key spelled with a visible fraction at offset %d', (offset) => {
    // The direct key is compared as a spelling first; admission already accepted `1.0`, and
    // the offset arithmetic never runs before the match.
    const message = exactPlural('pl', offset, {
      '=1.0': [{ kind: 'content', value: 'exactly one point zero' }],
    });
    expect(formatMessage(message, 'pl', { count: '1.0' })).toBe('exactly one point zero');
  });

  it('keeps every digit of a count beyond 2^53 through the offset', () => {
    expect(
      formatMessage(labelledPlural('en', 1, EN_CATEGORIES), 'en', {
        count: '9007199254740993.0',
      }),
    ).toBe('other 9007199254740992.0');
    const exact = exactPlural('en', 1, {
      '=9007199254740993': [{ kind: 'content', value: 'exact wide' }],
    });
    expect(formatMessage(exact, 'en', { count: '9007199254740993.0' })).toBe('exact wide');
  });

  it.each([
    ['1.0', 'zero 0.0'],
    ['2.0', 'one 1.0'],
    ['3.0', 'two 2.0'],
    ['4.0', 'few 3.0'],
    ['12.0', 'many 11.0'],
    ['101.0', 'other 100.0'],
  ])('selects the six-form Arabic category of %s at offset 1', (count, expected) => {
    expect(formatMessage(labelledPlural('ar', 1, AR_CATEGORIES), 'ar', { count })).toBe(expected);
  });

  it('renders a negative adjusted count when the offset exceeds it', () => {
    expect(formatMessage(labelledPlural('en', 5, EN_CATEGORIES), 'en', { count: '1' })).toBe(
      'other -4',
    );
    expect(formatMessage(labelledPlural('en', 1, EN_CATEGORIES), 'en', { count: '0.5' })).toBe(
      'other -0.5',
    );
  });

  const MALFORMED_COUNTS = [
    'abc',
    '1.0.0',
    '1.',
    '01',
    '1e3',
    ' 1',
    '+1',
    '-0',
    '-0.0',
    '',
  ] as const;

  it.each([0, 1].flatMap((offset) => MALFORMED_COUNTS.map((count) => [count, offset] as const)))(
    'refuses the malformed count %j at offset %d',
    (count, offset) => {
      expect(() =>
        formatMessage(labelledPlural('pl', offset, PL_CATEGORIES), 'pl', { count }),
      ).toThrow(/not a decimal message count/);
    },
  );

  it.each([0, 1])(
    'refuses a malformed count at offset %d even when an exact branch matches its amount',
    (offset) => {
      // The exact branch compares amounts, and `01` names the amount one; admission must refuse
      // the spelling on every plural path before that comparison runs.
      const message = exactPlural('pl', offset, {
        '=1': [{ kind: 'content', value: 'exactly one' }],
      });
      expect(() => formatMessage(message, 'pl', { count: '01' })).toThrow(
        /not a decimal message count/,
      );
    },
  );

  it.each([-1, 1.5])('refuses the non-integer or negative offset %s', (offset) => {
    expect(() =>
      formatMessage(labelledPlural('pl', offset, PL_CATEGORIES), 'pl', { count: '2' }),
    ).toThrow(/plural offset is not a non-negative integer/);
  });

  it('leaves an offset of zero as the count spelled it', () => {
    const message = labelledPlural('pl', 0, PL_CATEGORIES);
    expect(formatMessage(message, 'pl', { count: '1.0' })).toBe('other 1.0');
    expect(formatMessage(message, 'pl', { count: '2.00' })).toBe('other 2.00');
    expect(formatMessage(message, 'pl', { count: '1' })).toBe('one 1');
    expect(formatMessage(message, 'pl', { count: '-1.0' })).toBe('other -1.0');
    expect(formatMessage(message, 'pl', { count: 2 })).toBe('few 2');
  });
});

/**
 * One constant, two surfaces: `MAX_DECIMAL_EXPONENT` is exported by `expr/decimal.ts` and read
 * by both the arithmetic primitives and the message count grammar. Each case fails if either
 * side keeps a private copy that drifts from the other.
 */
describe('the decimal exponent budget shared with message counts', () => {
  // A 4096-digit integer is the widest value either surface carries: `1` followed by 4095
  // zeros. One more zero is over budget.
  const WIDEST = `1${'0'.repeat(4095)}`;
  const TOO_WIDE = `1${'0'.repeat(4096)}`;

  it('admits a message count at the budget and refuses one digit wider', () => {
    const message = labelledPlural('en', 0, ['other']);
    expect(formatMessage(message, 'en', { count: WIDEST })).toBe(`other ${WIDEST}`);
    expect(() => formatMessage(message, 'en', { count: TOO_WIDE })).toThrow(
      /message count exceeds 4096 digits before or after the point/,
    );
  });

  it('admits an arithmetic operand at the budget and refuses one digit wider', () => {
    expect(sumDecimalTexts([asDecimalString(WIDEST), asDecimalString('0')])).toBe(WIDEST);
    expect(() => sumDecimalTexts([asDecimalString(TOO_WIDE), asDecimalString('0')])).toThrow(
      /exceeds 4096 digits before or after the point/,
    );
  });
});

describe('a message that carries its own locale', () => {
  const ptPt: CompiledMessage = {
    source: '{count, plural, one {# item} other {# items}}',
    locale: 'pt-PT',
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset: 0,
        cases: {
          one: [{ kind: 'pound' }, { kind: 'content', value: ' item' }],
          other: [{ kind: 'pound' }, { kind: 'content', value: ' items' }],
        },
      },
    ],
  };

  it('renders in the locale it was compiled for when no locale is passed', () => {
    // `pt-PT` puts 0 in `other` where `pt` puts it in `one`; the carried key decides.
    expect(formatMessage(ptPt, undefined, { count: 0 })).toBe('0 items');
  });

  it('accepts the locale it was compiled for', () => {
    expect(formatMessage(ptPt, 'pt-PT', { count: 0 })).toBe('0 items');
  });

  it("refuses a different locale instead of rendering another one's grammar", () => {
    // A renderer forwarding the device's language reaches this state; choosing the argument
    // would render `pt-PT` text through `pt` rules ("0 item") with no diagnostic.
    expect(() => formatMessage(ptPt, 'pt', { count: 0 })).toThrow(/compiled for `pt-PT`/);
  });

  it('refuses when neither the message nor the caller states a locale', () => {
    const withoutLocale: CompiledMessage = { source: ptPt.source, nodes: ptPt.nodes };
    expect(() => formatMessage(withoutLocale)).toThrow(/needs a locale/);
  });
});

/**
 * A compiled entry for `locale` whose text names the locale it was compiled for, so a test can
 * see which catalogue entry rendered rather than inferring it from a branch.
 */
function entryFor(locale: string): CompiledMessage {
  return {
    source: '{count, plural, one {# item} other {# items}}',
    locale,
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset: 0,
        cases: {
          one: [{ kind: 'pound' }, { kind: 'content', value: ` item (${locale})` }],
          other: [{ kind: 'pound' }, { kind: 'content', value: ` items (${locale})` }],
        },
      },
    ],
  };
}

/** One message key, complete in `locales`, with the document's default where it states one. */
function catalogueOf(locales: readonly string[], defaultLocale?: string): LocaleCatalogue {
  return {
    locales: [...locales],
    ...(defaultLocale === undefined ? {} : { defaultLocale }),
    messages: {
      'count.items': Object.fromEntries(locales.map((locale) => [locale, entryFor(locale)])),
    },
  };
}

/**
 * Every state of the selection decision, each row asserted whole.
 *
 * The table is the contract: a case cannot pass by resolving to a plausible locale, because
 * the `match` says how it got there and a wrong route is a wrong answer even when the key
 * happens to agree.
 */
const LOCALE_RESOLUTIONS: readonly {
  readonly label: string;
  readonly locales: readonly string[];
  readonly defaultLocale: string | undefined;
  readonly request: string | undefined;
  readonly expected: SchemaLocaleResolution;
}[] = [
  {
    label: 'answers the declared default when the host states none',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: undefined,
    expected: { ok: true, locale: 'en', match: 'default' },
  },
  {
    label: 'resolves a regional tag to the declared language',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-AU',
    expected: { ok: true, locale: 'en', match: 'prefix' },
  },
  {
    label: 'resolves a region for a language it does not declare alone',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'fr-CA',
    expected: { ok: true, locale: 'fr', match: 'prefix' },
  },
  {
    label: 'never picks a sibling region, and substitutes the default instead',
    locales: ['en-US', 'fr-FR'],
    defaultLocale: 'fr-FR',
    request: 'en-AU',
    expected: { ok: true, locale: 'fr-FR', match: 'default' },
  },
  {
    label: 'answers a declared key however the host cases it',
    locales: ['en-US', 'fr-FR'],
    defaultLocale: 'fr-FR',
    request: 'fr-fr',
    expected: { ok: true, locale: 'fr-FR', match: 'exact' },
  },
  {
    label: 'drops one subtag at a time until a declared locale answers',
    locales: ['zh', 'zh-Hant', 'zh-Hant-TW'],
    defaultLocale: 'zh',
    request: 'zh-Hant-HK',
    expected: { ok: true, locale: 'zh-Hant', match: 'prefix' },
  },
  {
    label: 'reaches the language through a script the catalogue does not declare',
    locales: ['zh', 'zh-Hant', 'zh-Hant-TW'],
    defaultLocale: 'zh',
    request: 'zh-TW',
    expected: { ok: true, locale: 'zh', match: 'prefix' },
  },
  {
    label: 'answers a declared full tag exactly',
    locales: ['zh', 'zh-Hant', 'zh-Hant-TW'],
    defaultLocale: 'zh',
    request: 'zh-Hant-TW',
    expected: { ok: true, locale: 'zh-Hant-TW', match: 'exact' },
  },
  {
    label: 'substitutes the default for a language the catalogue does not carry',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'pt-PT',
    expected: { ok: true, locale: 'en', match: 'default' },
  },
  {
    label: 'names the single-locale state rather than claiming a match',
    locales: ['en'],
    defaultLocale: 'en',
    request: 'fr',
    expected: { ok: true, locale: 'en', match: 'single' },
  },
  {
    label: 'answers a single-locale catalogue with no request at all',
    locales: ['en'],
    defaultLocale: undefined,
    request: undefined,
    expected: { ok: true, locale: 'en', match: 'single' },
  },
  {
    label: 'normalizes an underscore-delimited regional tag to its declared language',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en_US',
    expected: { ok: true, locale: 'en', match: 'prefix' },
  },
  {
    label: 'normalizes an underscore-delimited tag to an exact declared BCP-47 key',
    locales: ['en-US', 'fr'],
    defaultLocale: 'fr',
    request: 'en_US',
    expected: { ok: true, locale: 'en-US', match: 'exact' },
  },
  {
    label: 'normalizes an underscore-delimited script-and-region tag to a declared key',
    locales: ['zh', 'zh-Hant', 'zh-Hant-TW'],
    defaultLocale: 'zh',
    request: 'zh_Hant_TW',
    expected: { ok: true, locale: 'zh-Hant-TW', match: 'exact' },
  },
  {
    label: 'normalizes an underscore-delimited region tag through likely script resolution',
    locales: ['en', 'zh-Hans', 'zh-Hant'],
    defaultLocale: 'en',
    request: 'zh_TW',
    expected: { ok: true, locale: 'zh-Hant', match: 'likely' },
  },
  {
    label: 'refuses a tag with a slash separator',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en/US',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a tag with a doubled underscore separator',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en__US',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a tag that ends in an underscore separator',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en_',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses an empty request',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: '',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a language name that is not a tag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'english',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a tag that ends in a separator',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'accepts the shortest language subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'fr',
    request: 'en',
    expected: { ok: true, locale: 'en', match: 'exact' },
  },
  {
    label: 'accepts a three-letter language subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'fr',
    request: 'eng',
    expected: { ok: true, locale: 'fr', match: 'default' },
  },
  {
    label: 'accepts a four-letter script subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'fr',
    request: 'en-Latn',
    expected: { ok: true, locale: 'en', match: 'prefix' },
  },
  {
    label: 'accepts a two-letter region subtag',
    locales: ['zh', 'zh-Hant', 'zh-Hant-TW'],
    defaultLocale: 'zh',
    request: 'zh-Hant-TW',
    expected: { ok: true, locale: 'zh-Hant-TW', match: 'exact' },
  },
  {
    label: 'accepts a three-digit numeric region subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'fr',
    request: 'en-419',
    expected: { ok: true, locale: 'en', match: 'prefix' },
  },
  {
    label: 'refuses a one-letter language subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'e',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a four-letter language subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'engl',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a one-letter script subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-L',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a one-letter region subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-U',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a two-digit region subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-12',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a one-digit numeric region subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-1',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a trailing extension subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: 'en-US-x-foo',
    expected: { ok: false, reason: 'invalid_tag' },
  },
  {
    label: 'refuses a digit in the language subtag',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    request: '1n',
    expected: { ok: false, reason: 'invalid_tag' },
  },
];

describe('resolving a requested locale', () => {
  it.each(LOCALE_RESOLUTIONS)('$label', ({ locales, defaultLocale, request, expected }) => {
    expect(resolveSchemaLocale(catalogueOf(locales, defaultLocale), request)).toEqual(expected);
  });

  it('reads the union of catalogue keys when the document declares no set', () => {
    // The single-locale state, as the compiler admits it. A hand-assembled artifact that
    // states several locales still gets a set, and the default it names answers.
    const undeclared: LocaleCatalogue = {
      defaultLocale: 'fr',
      messages: {
        'count.items': { en: entryFor('en'), fr: entryFor('fr') },
      },
    };
    expect(resolveSchemaLocale(undeclared, 'en-GB')).toEqual({
      ok: true,
      locale: 'en',
      match: 'prefix',
    });
    expect(resolveSchemaLocale(undeclared, 'de')).toEqual({
      ok: true,
      locale: 'fr',
      match: 'default',
    });
  });

  it('refuses to choose among several locales with no default to fall back on', () => {
    // The compiler refuses this artifact. Inventing an order here would make the rendering
    // depend on how its author happened to list the locales.
    const schema = catalogueOf(['en', 'fr']);
    expect(resolveSchemaLocale(schema, 'de')).toEqual({ ok: false, reason: 'no_catalogue' });
  });

  it('refuses a document with no catalogue at all', () => {
    expect(resolveSchemaLocale({}, 'en')).toEqual({ ok: false, reason: 'no_catalogue' });
    expect(resolveSchemaLocale({ messages: {} }, 'en')).toEqual({
      ok: false,
      reason: 'no_catalogue',
    });
  });

  it('answers the declared spelling, never the host spelling', () => {
    const resolution = resolveSchemaLocale(catalogueOf(['pt-BR', 'en'], 'en'), 'PT-br');
    expect(resolution).toEqual({ ok: true, locale: 'pt-BR', match: 'exact' });
  });
});

describe('a strict caller that refuses substitution', () => {
  const english = catalogueOf(['en', 'fr'], 'en');

  it('refuses the default rather than rendering text for another reader', () => {
    expect(resolveSchemaLocale(english, 'de-DE', { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
  });

  it('still resolves a tag the catalogue reaches, exactly or by prefix', () => {
    expect(resolveSchemaLocale(english, 'fr-CA', { strict: true })).toEqual({
      ok: true,
      locale: 'fr',
      match: 'prefix',
    });
  });

  it('still answers a single-locale catalogue, which substitutes nothing', () => {
    expect(resolveSchemaLocale(catalogueOf(['en'], 'en'), 'de', { strict: true })).toEqual({
      ok: true,
      locale: 'en',
      match: 'single',
    });
  });

  it('refuses a request that states no preference either, since the answer is the default', () => {
    expect(resolveSchemaLocale(english, undefined, { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
  });
});

describe('formatCatalogueMessage', () => {
  /** `pt` puts 0 in `one`; `pt-PT` puts it in `other`, so the key decides the branch. */
  const portuguese = catalogueOf(['pt', 'fr'], 'pt');

  it("renders the entry the request resolved to, with that entry's plural rules", () => {
    // The request is `pt-PT` and the catalogue carries `pt`: the `pt` entry renders "0 um",
    // where `pt-PT` rules would answer "other" and render "0 item (pt)".
    expect(formatCatalogueMessage(portuguese, 'count.items', 'pt-PT', { count: 0 })).toBe(
      '0 item (pt)',
    );
    expect(cardinalCategory('pt', 0)).toBe('one');
    expect(cardinalCategory('pt-PT', 0)).toBe('other');
  });

  it('renders a different entry when the request resolves into it', () => {
    expect(formatCatalogueMessage(portuguese, 'count.items', 'fr-CA', { count: 1 })).toBe(
      '1 item (fr)',
    );
  });

  it('renders the default entry for a language the catalogue does not carry', () => {
    expect(formatCatalogueMessage(portuguese, 'count.items', 'de', { count: 2 })).toBe(
      '2 items (pt)',
    );
  });

  it('refuses a key the catalogue does not declare instead of rendering nothing', () => {
    expect(() => formatCatalogueMessage(portuguese, 'field.absent', 'pt', {})).toThrow(
      /not in the catalogue/,
    );
  });

  it('refuses authored source text, which a runtime never parses', () => {
    const authored: LocaleCatalogue = {
      locales: ['en'],
      defaultLocale: 'en',
      messages: { 'field.label': { en: 'Choice' } },
    };
    expect(() => formatCatalogueMessage(authored, 'field.label', 'en', {})).toThrow(
      /authored source text/,
    );
  });

  it('refuses a catalogue entry the selection promises and the catalogue lacks', () => {
    const incomplete: LocaleCatalogue = {
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      messages: { 'field.label': { en: entryFor('en') } },
    };
    expect(() => formatCatalogueMessage(incomplete, 'field.label', 'fr', { count: 1 })).toThrow(
      /no `fr` entry/,
    );
  });
});

function configuredOffset(): CompiledMessage {
  return {
    source: '{count, plural, offset:1 one {# left} other {# left}}',
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset: 1,
        cases: {
          one: [{ kind: 'pound' }, { kind: 'content', value: ' left' }],
          other: [{ kind: 'pound' }, { kind: 'content', value: ' left' }],
        },
      },
    ],
  };
}

describe('message AST', () => {
  it('refuses a node kind it does not understand instead of rendering nothing', () => {
    const message = {
      source: 'x',
      nodes: [{ kind: 'selection' }],
    } as unknown as CompiledMessage;
    expect(() => formatMessage(message, 'en')).toThrow(/selection/);
  });
});
