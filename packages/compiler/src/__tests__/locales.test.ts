import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import {
  cardinalCategory,
  formatCatalogueMessage,
  formatMessage,
} from '@azx-pbc/axiom-runtime/messages';
import type { LocaleCatalogue } from '@azx-pbc/axiom-runtime/messages';
import type { CompiledMessage } from '@azx-pbc/axiom-runtime';
import { canonicalLocale, compile, isLocaleTag } from '@azx-pbc/axiom-compiler';
import type { MessageLocaleReason, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { localeDiagnostics } from '../schema/catalogue.js';

/**
 * The multi-locale contract: `locales` is the author's commitment, every message entry states
 * exactly those locales, `defaultLocale` is one of them, and a message in a params-less slot
 * interpolates nothing.
 *
 * Each case mutates the complete document, so a test cannot pass by failing to find the text
 * it meant to change, and the complete document is compiled first as the control.
 */

interface LocaleDocument {
  schemaId: string;
  schemaVersion: number;
  exprVersion: number;
  titleKey?: string;
  locales?: string[];
  defaultLocale?: string;
  fields: Record<string, unknown>[];
  layout?: Record<string, unknown>[];
  messages: Record<string, Record<string, string | CompiledMessage>>;
  rules?: Record<string, unknown>[];
  primaryGateId?: string;
  primaryScreenId?: string;
}

const LOCALES = ['en', 'es', 'pt', 'fr'] as const;

/** Every message key the base document's slots name, one entry per declared locale. */
function catalogue(text: (locale: string) => string, locales: readonly string[] = LOCALES) {
  const entries: Record<string, Record<string, string>> = {};
  for (const key of ['field.choice', 'option.a', 'schema.title']) {
    entries[key] = Object.fromEntries(locales.map((locale) => [locale, text(locale)]));
  }
  return entries;
}

function baseDocument(locales: readonly string[] = LOCALES): LocaleDocument {
  return {
    schemaId: 'demo_locales',
    schemaVersion: 1,
    exprVersion: 1,
    // Locale text differs per locale so a case that swapped the wrong entry would show.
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
    messages: catalogue((locale) => `Choice (${locale})`, locales),
  };
}

function source(document: LocaleDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** One catalogue entry per declared locale, all stating the same text. */
function messages(text: string): Record<string, string> {
  return Object.fromEntries(LOCALES.map((locale) => [locale, `${text} (${locale})`]));
}

/** A document whose one rule raises a plural message, so the plural has a binding. */
function pluralDocument(locales: readonly string[]): LocaleDocument {
  const document = baseDocument(locales);
  document.rules = [
    {
      ruleId: 'r_choice_counted',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.plural',
      params: { n: '1' },
      expr: 'present(f_choice)',
    },
  ];
  document.messages['validate.plural'] = Object.fromEntries(
    locales.map((locale) => [locale, '{n, plural, one {# one} few {# few} other {# other}}']),
  );
  return document;
}

function diagnosticsOf(document: LocaleDocument): readonly SchemaDiagnostic[] {
  const result = compile(source(document));
  return result.ok ? [] : [...result.diagnostics];
}

describe('the declared locale set', () => {
  it('compiles a complete four-locale document and carries the set on the artifact', () => {
    const result = compile(source(baseDocument()));
    if (!result.ok) {
      throw new Error(
        `the complete document did not compile: ${result.diagnostics
          .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
          .join('; ')}`,
      );
    }
    expect(result.schema.locales).toEqual(['en', 'es', 'pt', 'fr']);
    expect(result.schema.defaultLocale).toBe('en');
    // The committed locale set survives compilation: re-compiling the artifact keeps it.
    const again = compile(canonicalizeRestricted(result.schema));
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.schema.locales).toEqual(['en', 'es', 'pt', 'fr']);
    expect(again.schema.defaultLocale).toBe('en');
  });

  it('compiles a valid message key that also names an Object prototype member', () => {
    const document = baseDocument(['en']);
    document.messages['constructor'] = { en: 'Plain text' };
    document.rules = [
      {
        ruleId: 'r_constructor',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'constructor',
        expr: 'present(f_choice)',
      },
    ];

    const result = compile(source(document));
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    expect(formatCatalogueMessage(result.schema, 'constructor', 'en')).toBe('Plain text');
  });

  it('refuses a compiled entry whose carried locale contradicts its catalogue key', () => {
    const document = baseDocument(['en', 'pt-PT']);
    document.messages['field.choice'] = {
      en: {
        source: 'Choice',
        nodes: [{ kind: 'content', value: 'Choice' }],
        locale: 'pt-PT',
      },
      'pt-PT': {
        source: 'Escolha',
        nodes: [{ kind: 'content', value: 'Escolha' }],
        locale: 'pt-PT',
      },
    };

    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_LOCALE $.messages["field.choice"].en',
    ]);
    expect(result.diagnostics[0]?.detail).toContain('`en`');
    expect(result.diagnostics[0]?.detail).toContain('`pt-PT`');
  });

  it('refuses a message that is missing a declared locale, naming the key and the locale', () => {
    const document = baseDocument();
    delete document.messages['option.a']?.['fr'];
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toContain(
      'MESSAGE_LOCALE $.messages["option.a"]',
    );
    const missing = diagnostics.find((entry) => entry.code === 'MESSAGE_LOCALE');
    expect(missing?.detail).toContain('`option.a`');
    expect(missing?.detail).toContain('`fr`');
    // The location is structural: a dotted key would read as two members, and the entry is
    // named again in `messageKey` so a caller need not parse the path at all.
    expect(missing).toMatchObject({ messageKey: 'option.a' });
    // The refusal can name several locales, so it claims none of them as *the* locale.
    expect(missing?.locale).toBeUndefined();
  });

  it('lists every missing locale in one diagnostic for the message', () => {
    const document = baseDocument();
    delete document.messages['option.a']?.['es'];
    delete document.messages['option.a']?.['fr'];

    const missing = diagnosticsOf(document).filter(
      (entry) => entry.code === 'MESSAGE_LOCALE' && entry.messageKey === 'option.a',
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]?.path).toBe('$.messages["option.a"]');
    expect(missing[0]?.detail).toContain('`es`');
    expect(missing[0]?.detail).toContain('`fr`');
  });

  it('refuses a locale entry the declared set does not list', () => {
    const document = baseDocument();
    document.messages['option.a'] = { ...document.messages['option.a'], de: 'Auswahl' };
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toContain(
      'MESSAGE_LOCALE $.messages["option.a"].de',
    );
    const extra = diagnostics.find((entry) => entry.code === 'MESSAGE_LOCALE');
    expect(extra?.detail).toContain('`de`');
    expect(extra).toMatchObject({ messageKey: 'option.a', locale: 'de' });
  });

  it('refuses an entry whose locale set differs even when no slot references it', () => {
    // The contract is an equality on every entry, not only the ones a slot happens to name:
    // a key that is complete today and referenced tomorrow must not start half-translated.
    const document = baseDocument();
    document.messages['unused.copy'] = { en: 'Unused' };
    expect(diagnosticsOf(document).map((entry) => entry.path)).toContain(
      '$.messages["unused.copy"]',
    );
  });

  it('refuses a catalogue split across two locales with no declared set', () => {
    // The union of the catalogue's locale keys is the set the author is stating, so one entry
    // in `en` beside another in `fr` is a two-locale document that never said so.
    const document = baseDocument();
    delete document.locales;
    delete document.defaultLocale;
    document.messages = {
      'field.choice': { en: 'Choice' },
      'option.a': { fr: 'Option' },
      'schema.title': { en: 'Title' },
    };
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_LOCALE $.locales',
    ]);
    const union = diagnostics[0];
    expect(union?.detail).toContain('`en`');
    expect(union?.detail).toContain('`fr`');
    expect(union?.detail).toContain('`locales`');
    expect(union?.detail).toContain('`defaultLocale`');
    // The defect is the document's missing declaration, not one entry, so it names no entry.
    expect(union?.messageKey).toBeUndefined();
  });

  it('accepts a catalogue stated in one locale with no declared set', () => {
    const document = baseDocument(['en']);
    delete document.locales;
    delete document.defaultLocale;
    const result = compile(source(document));
    if (!result.ok) {
      throw new Error(
        `the single-locale document did not compile: ${result.diagnostics
          .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
          .join('; ')}`,
      );
    }
    expect(result.schema.locales).toBeUndefined();
    expect(result.schema.defaultLocale).toBeUndefined();
  });

  it('refuses a default locale that is not one of the declared locales', () => {
    const document = baseDocument();
    document.defaultLocale = 'de';
    const diagnostics = diagnosticsOf(document);
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toContain(
      'MESSAGE_LOCALE $.defaultLocale',
    );
    expect(diagnostics.find((entry) => entry.code === 'MESSAGE_LOCALE')?.detail).toContain('`de`');
  });

  it('refuses a locale set without a default locale, and a default locale without a set', () => {
    const missingDefault = baseDocument();
    delete missingDefault.defaultLocale;
    const missingSet = baseDocument();
    delete missingSet.locales;
    // Both are shape rules the metaschema states, so neither reaches the semantic pass.
    expect(diagnosticsOf(missingDefault).map((entry) => entry.code)).toContain('SCHEMA_INVALID');
    expect(diagnosticsOf(missingSet).map((entry) => entry.code)).toContain('SCHEMA_INVALID');
  });

  it('refuses a locale listed twice', () => {
    const document = baseDocument();
    document.locales = ['en', 'es', 'pt', 'fr', 'es'];
    expect(diagnosticsOf(document).map((entry) => entry.code)).toContain('SCHEMA_INVALID');
  });

  it.each(['pt-PT', 'kok-Latn'])('accepts %s as a locale the CLDR registry carries', (locale) => {
    const locales = ['en', locale];
    const result = compile(source(baseDocument(locales)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.locales).toEqual(['en', locale]);
  });

  it('accepts a text-only locale the CLDR registry does not carry', () => {
    // Membership is the plural rule's requirement, not the catalogue's: a document whose text
    // never needs a rule may be complete in a tag the registry has none for.
    const textOnly = compile(source(baseDocument(['en', 'tlh'])));
    expect(textOnly.ok).toBe(true);

    // The same locale with a plural is refused at the node that needs the rules.
    const document = pluralDocument(['en', 'tlh']);
    document.messages['validate.plural'] = {
      en: '{n, plural, one {# one} other {# other}}',
      tlh: '{n, plural, one {# wa’} other {# bop}}',
    };
    const withPlural = diagnosticsOf(document);
    expect(withPlural.map((entry) => entry.code)).toContain('MESSAGE_COMPILE_ERROR');
    expect(withPlural.find((entry) => entry.code === 'MESSAGE_COMPILE_ERROR')?.detail).toContain(
      'tlh',
    );
  });

  it('refuses a plural branch no declared locale can select, and accepts it once one can', () => {
    // The compiler validates a plural branch against the categories the declared locales
    // select, so declaring `ar` (six categories, including `few`) is what makes `few` a
    // branch CLDR can reach at all.
    const document = pluralDocument(['en', 'es', 'pt', 'fr']);
    const refused = diagnosticsOf(document);
    expect(refused.map((entry) => entry.code)).toContain('MESSAGE_COMPILE_ERROR');
    // Refused per locale entry, each naming the branch no locale in the set can select.
    expect(refused.find((entry) => entry.code === 'MESSAGE_COMPILE_ERROR')?.detail).toContain(
      'few',
    );

    expect(diagnosticsOf(pluralDocument(['en', 'ar']))).toEqual([]);
  });

  it('bounds an over-long invalid plural branch key in MESSAGE_COMPILE_ERROR', () => {
    const longBranch = `=0${'0'.repeat(80)}987654321`;
    const document = pluralDocument(['en']);
    document.messages['validate.plural'] = {
      en: `{n, plural, ${longBranch} {# one} other {# other}}`,
    };
    const error = diagnosticsOf(document).find((entry) => entry.code === 'MESSAGE_COMPILE_ERROR');
    expect(error).toBeDefined();
    expect(error?.detail).toContain(`plural branch \`=0${'0'.repeat(62)}...\``);
    expect(error?.detail).not.toContain('987654321');
  });

  it('bounds a long malformed ICU parser error detail to 256 code points plus ellipsis', () => {
    const document = pluralDocument(['en']);
    document.messages['validate.plural'] = {
      en: `{x, select, a {${'q'.repeat(300)}_tail`,
    };
    const error = diagnosticsOf(document).find((entry) => entry.code === 'MESSAGE_COMPILE_ERROR');
    expect(error).toBeDefined();
    expect(error?.detail.startsWith('Unexpected message end at line 1 col ')).toBe(true);
    // 256-code-point cap plus '...'
    expect(Array.from(error?.detail ?? '')).toHaveLength(259);
    expect(error?.detail.endsWith('...')).toBe(true);
    expect(error?.detail).not.toContain('_tail');
  });
});

describe('message arguments in a params-less slot', () => {
  it.each([
    [
      'field labelKey',
      '$.fields[0].labelKey',
      (document: LocaleDocument) => {
        document.messages['field.choice'] = messages('Choice {n}');
      },
    ],
    [
      'field descriptionKey',
      '$.fields[0].descriptionKey',
      (document: LocaleDocument) => {
        document.fields[0]!['descriptionKey'] = 'field.help';
        document.messages['field.help'] = messages('Help {n}');
      },
    ],
    [
      'field placeholderKey',
      '$.fields[0].placeholderKey',
      (document: LocaleDocument) => {
        document.fields[0]!['placeholderKey'] = 'field.hint';
        document.messages['field.hint'] = messages('Hint {n}');
      },
    ],
    [
      'option labelKey',
      '$.fields[0].options[1].labelKey',
      (document: LocaleDocument) => {
        document.messages['option.b'] = messages('Option {n}');
        const options = document.fields[0]!['options'] as { code: string; labelKey: string }[];
        options[1]!['labelKey'] = 'option.b';
      },
    ],
    [
      'rule withheldMessageKey',
      '$.rules[0].withheldMessageKey',
      (document: LocaleDocument) => {
        document.rules = [
          {
            ruleId: 'r_choice_noted',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_choice',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.choice',
            params: { n: '1' },
            withheldMessageKey: 'validate.withheld',
            expr: 'present(f_choice)',
          },
        ];
        document.messages['validate.choice'] = messages('Choice {n}');
        document.messages['validate.withheld'] = messages('Withheld {n}');
      },
    ],
    [
      'gate item withheldMessageKey',
      '$.rules[0].gate.items[0].withheldMessageKey',
      (document: LocaleDocument) => {
        document.rules = [
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'gate.plain',
            expr: 'true',
            gate: {
              hard: true,
              items: [
                {
                  itemId: 'i_choice',
                  messageKey: 'gate.choice',
                  params: { n: '1' },
                  withheldMessageKey: 'gate.withheld',
                  expr: 'present(f_choice)',
                },
              ],
            },
          },
        ];
        document.primaryGateId = 'r_gate';
        document.messages['gate.plain'] = messages('Gate');
        document.messages['gate.choice'] = messages('Choice {n}');
        document.messages['gate.withheld'] = messages('Withheld {n}');
      },
    ],
    [
      'screen reason withheldMessageKey',
      '$.rules[0].reasons[0].withheldMessageKey',
      (document: LocaleDocument) => {
        document.rules = [
          {
            ruleId: 'r_screen',
            kind: 'screen',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'screen.plain',
            expr: 'true',
            reasons: [
              {
                code: 'REVIEW_CHOICE',
                messageKey: 'screen.choice',
                params: { n: '1' },
                withheldMessageKey: 'screen.withheld',
                when: 'true',
              },
            ],
          },
        ];
        document.primaryScreenId = 'r_screen';
        document.messages['screen.plain'] = messages('Screen');
        document.messages['screen.choice'] = messages('Choice {n}');
        document.messages['screen.withheld'] = messages('Withheld {n}');
      },
    ],
    [
      'option unavailableWithheldMessageKey',
      '$.fields[0].options[1].unavailableWithheldMessageKey',
      (document: LocaleDocument) => {
        document.fields[0] = {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.choice',
          options: [
            { code: 'A', labelKey: 'option.a' },
            {
              code: 'B',
              labelKey: 'option.a',
              availableWhen: 'false',
              unavailableMessageKey: 'option.unavailable',
              unavailableParams: { n: '1' },
              unavailableWithheldMessageKey: 'option.withheld',
            },
          ],
        };
        document.messages['option.unavailable'] = messages('Unavailable {n}');
        document.messages['option.withheld'] = messages('Withheld {n}');
      },
    ],
    [
      'document titleKey',
      '$.titleKey',
      (document: LocaleDocument) => {
        document.titleKey = 'schema.own_title';
        document.messages['schema.own_title'] = messages('Own title {n}');
      },
    ],
    [
      'layout titleKey',
      '$.layout[0].titleKey',
      (document: LocaleDocument) => {
        document.messages['schema.title'] = messages('Title {n}');
      },
    ],
    [
      'layout textKey',
      '$.layout[1].textKey',
      (document: LocaleDocument) => {
        document.messages['section.hint'] = messages('Hint {n}');
        document.layout = [
          { kind: 'heading', titleKey: 'schema.title' },
          { kind: 'callout', textKey: 'section.hint' },
        ];
      },
    ],
  ] as const)('refuses {param} in a %s, naming that slot', (_label, expected, place) => {
    const document = baseDocument();
    place(document);
    const diagnostics = diagnosticsOf(document);
    const binding = diagnostics.filter((entry) => entry.code === 'MESSAGE_BINDING');
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      `MESSAGE_BINDING ${expected}`,
    ]);
    // The path is the assertion that matters: a row missing from `MESSAGE_SLOTS` would let the
    // other slots of the same message refuse, so "some refusal happened" would stay green.
    expect(binding.map((entry) => entry.path)).toEqual([expected]);
    expect(binding[0]?.detail).toContain('declares no `params`');
    expect(binding[0]?.detail).toContain('`n`');
  });

  it('refuses an unbound argument whose name is an Object prototype member', () => {
    const document = baseDocument();
    document.rules = [
      {
        ruleId: 'r_choice_noted',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_choice',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.choice',
        expr: 'present(f_choice)',
      },
    ];
    document.messages['validate.choice'] = Object.fromEntries(
      LOCALES.map((locale) => [locale, `Value (${locale}): {constructor}`]),
    );

    expect(diagnosticsOf(document).map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_BINDING $.rules[0].messageKey',
    ]);
  });

  it('binds an argument whose name is an Object prototype member', () => {
    const document = baseDocument(['en']);
    document.rules = [
      {
        ruleId: 'r_choice_noted',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_choice',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.choice',
        params: { constructor: 'f_choice' },
        expr: 'present(f_choice)',
      },
    ];
    document.messages['validate.choice'] = { en: 'Value: {constructor}' };

    const result = compile(source(document));
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const compiled = result.schema.messages?.['validate.choice']?.['en'];
    if (typeof compiled !== 'object') throw new Error('the bound message did not compile');
    expect(formatMessage(compiled, 'en', { constructor: 'A' })).toBe('Value: A');
  });

  it('binds the arguments of a params-bearing slot and refuses the ones it leaves out', () => {
    const document = baseDocument();
    document.rules = [
      {
        ruleId: 'r_choice_noted',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_choice',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.choice',
        params: { n: 'f_choice' },
        expr: 'present(f_choice)',
      },
    ];
    document.messages['validate.choice'] = Object.fromEntries(
      LOCALES.map((locale) => [locale, `Fields (${locale}) with {n} and {other}`]),
    );
    const unbound = diagnosticsOf(document);
    expect(unbound.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_BINDING $.rules[0].messageKey',
    ]);
    expect(unbound[0]?.detail).toContain('`other`');

    for (const locale of LOCALES) {
      document.messages['validate.choice']![locale] = `Fields (${locale}) with {n}`;
    }
    expect(diagnosticsOf(document)).toEqual([]);
  });
});

describe('a select branch needs a declared option domain', () => {
  function selectDocument(): LocaleDocument {
    const document = baseDocument();
    document.fields.push({ fieldId: 'f_note', primitive: 'string', control: 'text' });
    document.rules = [
      {
        ruleId: 'r_select',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.select',
        params: { pick: 'f_note' },
        expr: 'present(f_note)',
      },
    ];
    document.messages['validate.select'] = Object.fromEntries(
      LOCALES.map((locale) => [
        locale,
        `{pick, select, A {A (${locale})} other {Other (${locale})}}`,
      ]),
    );
    return document;
  }

  it('refuses a select bound to a field with no options', () => {
    const diagnostics = diagnosticsOf(selectDocument());
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'MESSAGE_BINDING $.rules[0].messageKey',
    ]);
    expect(diagnostics[0]?.detail).toContain('`f_note`');
    expect(diagnostics[0]?.detail).toContain('neither `options` nor `optionSource`');
  });

  it('accepts a select branch for an integer option code', () => {
    const document = selectDocument();
    document.fields[0] = {
      fieldId: 'f_choice',
      primitive: 'integer',
      control: 'select',
      options: [
        { code: 1, labelKey: 'option.a' },
        { code: 2, labelKey: 'option.a' },
      ],
    };
    const rule = document.rules?.[0];
    if (rule !== undefined) rule['params'] = { pick: 'f_choice' };
    document.messages['validate.select'] = Object.fromEntries(
      LOCALES.map((locale) => [locale, `{pick, select, 1 {One (${locale})} other {Other}}`]),
    );

    const result = compile(source(document));
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const compiled = result.schema.messages?.['validate.select']?.['en'];
    if (typeof compiled !== 'object') throw new Error('the integer select did not compile');
    expect(formatMessage(compiled, 'en', { pick: 1 })).toBe('One (en)');
  });

  it('renders a select branch whose option code is __proto__', () => {
    const document = selectDocument();
    document.fields[0] = {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      options: [
        { code: '__proto__', labelKey: 'option.a' },
        { code: 'B', labelKey: 'option.a' },
      ],
    };
    const rule = document.rules?.[0];
    if (rule !== undefined) rule['params'] = { pick: 'f_choice' };
    document.messages['validate.select'] = Object.fromEntries(
      LOCALES.map((locale) => [
        locale,
        `{pick, select, __proto__ {Special (${locale})} other {Other}}`,
      ]),
    );

    const result = compile(source(document));
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const again = compile(canonicalizeRestricted(result.schema));
    expect(again.ok, again.ok ? '' : JSON.stringify(again.diagnostics)).toBe(true);
    if (!again.ok) return;
    const compiled = again.schema.messages?.['validate.select']?.['en'];
    if (typeof compiled !== 'object') throw new Error('the __proto__ select did not compile');
    expect(formatMessage(compiled, 'en', { pick: '__proto__' })).toBe('Special (en)');
  });

  it('accepts a select bound to an expression, which states no field domain', () => {
    // The language admits this, and the `other` branch keeps a value outside the written
    // branches renderable; refusing would narrow a capability the contract already had.
    const document = selectDocument();
    const rule = document.rules?.[0];
    if (rule !== undefined) rule['params'] = { pick: 'f_note + "x"' };
    expect(diagnosticsOf(document)).toEqual([]);
  });

  it('accepts a select bound to a field whose options come from the host', () => {
    // A host-sourced domain has codes only at run time: the domain is real, so the branches are
    // admitted unverified rather than refused as if the field declared nothing.
    const document = selectDocument();
    document.fields.push({
      fieldId: 'f_hosted',
      primitive: 'string',
      control: 'combobox',
      optionSource: { kind: 'host', sourceId: 's_products' },
    });
    const rule = document.rules?.[0];
    if (rule !== undefined) rule['params'] = { pick: 'f_hosted' };
    expect(diagnosticsOf(document)).toEqual([]);
  });

  it('accepts a select whose branches are all codes of an option field', () => {
    const document = selectDocument();
    const rule = document.rules?.[0];
    if (rule !== undefined) rule['params'] = { pick: 'f_choice' };
    expect(diagnosticsOf(document)).toEqual([]);
  });

  it('caps wide unknown select branch lists in MESSAGE_BINDING and names the remainder', () => {
    const document = selectDocument();
    const rule = document.rules?.[0];
    if (rule !== undefined) rule['params'] = { pick: 'f_choice' };
    const branches = Array.from({ length: 25 }, (_, index) =>
      index === 24 ? 'branch_24_tail' : `branch_${String(index).padStart(2, '0')}`,
    );
    const body = branches.map((branch) => `${branch} {${branch}}`).join(' ');
    document.messages['validate.select'] = Object.fromEntries(
      LOCALES.map((locale) => [locale, `{pick, select, ${body} other {Other}}`]),
    );
    const binding = diagnosticsOf(document).find((entry) => entry.code === 'MESSAGE_BINDING');
    expect(binding).toBeDefined();
    expect(binding?.detail).toContain('`branch_00`');
    expect(binding?.detail).toContain('`branch_11`');
    expect(binding?.detail).toContain('and 13 more');
    expect(binding?.detail).not.toContain('branch_12');
    expect(binding?.detail).not.toContain('branch_24_tail');
  });
});

describe('a message slot inside a nested declaration', () => {
  it('resolves a key a nested field group names', () => {
    // The slot table expresses nesting with a trailing `*` (`fields*`, `layout.children*`), so a
    // walker that matched only one level would leave a nested declaration's key unresolved.
    const document = baseDocument();
    document.fields[0] = {
      fieldId: 'f_group',
      primitive: 'record',
      fields: [
        { fieldId: 'f_inner', primitive: 'string', control: 'text', labelKey: 'field.absent' },
      ],
    };
    expect(diagnosticsOf(document).map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'UNRESOLVED_MESSAGE_KEY $.fields[0].fields[0].labelKey',
    ]);
  });

  it("refuses an argument in a nested group's help text and a nested layout child's text", () => {
    // The same nesting, checked on the params-less refusal rather than the unresolved-key check:
    // a walker matching one level would let a `{param}` through on every record.
    const document = baseDocument();
    document.fields[0] = {
      fieldId: 'f_group',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_inner',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.choice',
          descriptionKey: 'field.deep',
        },
      ],
      labelKey: 'field.choice',
    };
    document.messages['field.deep'] = messages('Deep {n}');
    document.layout = [
      {
        kind: 'section',
        titleKey: 'schema.title',
        children: [
          {
            kind: 'group',
            titleKey: 'schema.title',
            children: [{ kind: 'callout', textKey: 'section.deep' }],
          },
        ],
      },
    ];
    document.messages['section.deep'] = messages('Nested {n}');
    const binding = diagnosticsOf(document).filter((entry) => entry.code === 'MESSAGE_BINDING');
    expect(binding.map((entry) => entry.path)).toEqual([
      '$.fields[0].fields[0].descriptionKey',
      '$.layout[0].children[0].children[0].textKey',
    ]);
  });
});

describe('a plural with an offset', () => {
  it('compiles the offset form and carries the count the fold selects on', () => {
    // `offset` is part of the supported ICU subset and the fold selects the branch from
    // `count - offset`, which is `-1` for a count of 0. Nothing else pins that the parser and
    // compiler emit the node with its offset, so a count that reaches selection as a negative
    // number would silently stop being reachable from an authored message.
    const document = pluralDocument(['en', 'es']);
    document.messages['validate.plural'] = {
      en: '{n, plural, offset:1 one {# case left} other {# cases left}}',
      es: '{n, plural, offset:1 one {# caso} other {# casos}}',
    };
    const result = compile(source(document));
    if (!result.ok) {
      throw new Error(
        `the offset plural did not compile: ${result.diagnostics
          .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
          .join('; ')}`,
      );
    }
    const compiled = result.schema.messages?.['validate.plural']?.['en'];
    if (typeof compiled !== 'object') {
      throw new Error('the artifact did not carry a compiled message for `en`');
    }
    expect(compiled.nodes[0]).toMatchObject({ kind: 'plural', name: 'n', offset: 1 });
    expect(formatMessage(compiled, 'en', { n: 0 })).toBe('-1 case left');
  });
});

describe('an unbound interpolated argument', () => {
  it('states the shape of `params` with an example naming the argument', () => {
    // A plural's count is the argument an author most often assumes the runtime supplies. The
    // refusal has to show that `params` is one member per interpolated name, bound to a field
    // path or expression, or the author adds nothing and is refused again.
    // Every declared locale has to select the message's branches, or the message fails to
    // compile and the binding check never sees an argument to refuse.
    const document = pluralDocument(['en', 'es', 'pt', 'fr']);
    // `one` and `other` are the two categories every declared locale selects, so the message
    // compiles and the only refusal left is the missing binding.
    document.messages['validate.plural'] = Object.fromEntries(
      ['en', 'es', 'pt', 'fr'].map((locale) => [
        locale,
        '{n, plural, one {# line} other {# lines}}',
      ]),
    );
    const rule = document.rules?.[0];
    if (rule === undefined) throw new Error('the fixture rule is gone');
    delete rule['params'];
    const binding = diagnosticsOf(document).filter((entry) => entry.code === 'MESSAGE_BINDING');
    expect(binding).toHaveLength(1);
    const detail = binding[0]?.detail ?? '';
    expect(detail).toContain('`params` holds one member per interpolated name');
    expect(detail).toContain('"n": "f_n"');
    expect(detail).toContain('remove `{n}`');
  });

  it('bounds over-long message keys and unbound interpolation names without quoting a truncated repair example', () => {
    const longKey = `msg.${'k'.repeat(80)}.tail`;
    const longParam = `${'p'.repeat(80)}tail`;
    const document = baseDocument(['en']);
    document.messages[longKey] = { en: `Value: {${longParam}}` };
    document.rules = [
      {
        ruleId: 'r_choice_noted',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_choice',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: longKey,
        expr: 'present(f_choice)',
      },
    ];
    const binding = diagnosticsOf(document).filter((entry) => entry.code === 'MESSAGE_BINDING');
    expect(binding).toHaveLength(1);
    const detail = binding[0]?.detail ?? '';
    expect(detail).toContain(`message \`msg.${'k'.repeat(60)}...\``);
    expect(detail).toContain(`interpolates \`${'p'.repeat(64)}...\``);
    expect(detail).not.toContain('tail');
    expect(detail).toContain(
      'bind the interpolated name there, or remove that placeholder from the message',
    );
    expect(detail).not.toMatch(/"[^"]*\.\.\."/);
  });
});

describe('a non-canonical locale spelling', () => {
  it('refuses a misspelled declared locale and the catalogue key that matches it', () => {
    // `pt-br` satisfies the metaschema's tag pattern, so only the compiler's canonical form
    // can refuse it: the declared member and the key that spells it the same way.
    const diagnostics = diagnosticsOf(baseDocument(['en', 'pt-br']));
    const canonical = diagnostics.filter((entry) => entry.detail.includes('`pt-BR`'));
    expect(canonical.some((entry) => entry.detail.includes('locale `pt-br`'))).toBe(true);
    expect(canonical.some((entry) => entry.detail.includes('locale key `pt-br`'))).toBe(true);
    for (const entry of canonical) expect(entry.code).toBe('MESSAGE_LOCALE');
  });

  it('names the declaration, the key and the spelling to write, structurally', () => {
    const diagnostics = diagnosticsOf(baseDocument(['en', 'pt-br']));
    // The declared member is located by its index, so two misspelled locales are two findings
    // at two locations rather than one location reported twice.
    expect(diagnostics.find((entry) => entry.path === '$.locales[1]')).toMatchObject({
      code: 'MESSAGE_LOCALE',
      locale: 'pt-br',
      expected: 'pt-BR',
    });
    // A key that is not an identifier is quoted, so the path cannot be read as two members.
    expect(
      diagnostics.find((entry) => entry.path === '$.messages["option.a"]["pt-br"]'),
    ).toMatchObject({
      code: 'MESSAGE_LOCALE',
      messageKey: 'option.a',
      locale: 'pt-br',
      expected: 'pt-BR',
    });
  });

  it('refuses a misspelled key in a document that declares no locale set', () => {
    const document = baseDocument(['pt-br']);
    delete document.locales;
    delete document.defaultLocale;
    const diagnostics = diagnosticsOf(document);
    // The spelling is the document's only defect, and every refusal names the form to write.
    expect(diagnostics).toHaveLength(3);
    for (const entry of diagnostics) {
      expect(entry.code).toBe('MESSAGE_LOCALE');
      expect(entry.detail).toContain('`pt-BR`');
      expect(entry).toMatchObject({ locale: 'pt-br', expected: 'pt-BR' });
    }
  });
});

describe('rendering the entry a regional request resolves to', () => {
  it('renders the `pt` entry under `pt` rules for a `pt-PT` request', () => {
    // `pt` puts 0 in `one`; `pt-PT` puts it in `other`. Rendering the `pt` text with the
    // requested tag would take the `other` branch and show the wrong plural.
    const document = pluralDocument(['pt', 'fr']);
    document.messages['validate.plural'] = {
      pt: '{n, plural, one {# caso} other {# casos}}',
      fr: '{n, plural, one {# cas} other {# cas}}',
    };
    const result = compile(source(document));
    if (!result.ok) {
      throw new Error(
        `the catalogue did not compile: ${result.diagnostics
          .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
          .join('; ')}`,
      );
    }
    expect(formatCatalogueMessage(result.schema, 'validate.plural', 'pt-PT', { n: 0 })).toBe(
      '0 caso',
    );
    expect(cardinalCategory('pt-PT', 0)).toBe('other');
    // A request the catalogue does not carry renders the document's default entry.
    expect(formatCatalogueMessage(result.schema, 'validate.plural', 'de', { n: 1 })).toBe('1 caso');
  });
});

/**
 * The tag grammar exists twice because the modules that read it cannot share a home: the
 * compiler's `messages/locale.ts` is what `schema.v1.json`'s `localeCode` pattern is held to,
 * and the runtime selector must not depend on the compiler. This table is the binding: a tag
 * one admits and the other refuses, or one spelling they canonicalise differently, fails here.
 */
const TAG_GRAMMAR_CASES: readonly (readonly [string, boolean])[] = [
  ['en', true],
  ['pt-BR', true],
  ['es-419', true],
  ['kok-Latn', true],
  ['zh-Hant-TW', true],
  ['tlh', true],
  ['pt-br', true],
  ['en/US', false],
  ['english', false],
  ['e', false],
  ['en-', false],
  ['-en', false],
  ['zh-Hants', false],
  ['en-GB-oed', false],
  ['', false],
];

describe('the locale tag grammar', () => {
  it.each(TAG_GRAMMAR_CASES)(
    'agrees with the runtime selector about %j (a tag: %s)',
    (tag, wellFormed) => {
      expect(isLocaleTag(tag)).toBe(wellFormed);
      const declared = wellFormed ? canonicalLocale(tag) : 'en';
      const schema: LocaleCatalogue = {
        locales: [declared, 'de'],
        defaultLocale: declared,
        messages: {},
      };
      const resolution = resolveSchemaLocale(schema, tag);
      // `exact` is the assertion that matters: a runtime that canonicalised the tag
      // differently would still answer `declared`, but by the default route.
      expect(resolution).toEqual(
        wellFormed
          ? { ok: true, locale: declared, match: 'exact' }
          : { ok: false, reason: 'invalid_tag' },
      );
    },
  );

  it('refuses underscore tags in declared schemas while normalizing them on host requests', () => {
    expect(isLocaleTag('en_US')).toBe(false);
    const schema: LocaleCatalogue = {
      locales: ['en-US', 'de'],
      defaultLocale: 'de',
      messages: {},
    };
    expect(resolveSchemaLocale(schema, 'en_US')).toEqual({
      ok: true,
      locale: 'en-US',
      match: 'exact',
    });
  });
});

describe('SchemaDiagnostic.localeReason structured classification', () => {
  it('tags every MESSAGE_LOCALE diagnostic with its exact MessageLocaleReason', () => {
    const missingDoc = baseDocument();
    delete missingDoc.messages['option.a']?.['fr'];
    expect(
      diagnosticsOf(missingDoc).find((entry) => entry.messageKey === 'option.a'),
    ).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'missing_translation' satisfies MessageLocaleReason,
    });

    const extraDoc = baseDocument();
    extraDoc.messages['option.a'] = { ...extraDoc.messages['option.a'], de: 'Auswahl' };
    expect(diagnosticsOf(extraDoc).find((entry) => entry.locale === 'de')).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'undeclared_locale' satisfies MessageLocaleReason,
    });

    const splitDoc = baseDocument();
    delete splitDoc.locales;
    delete splitDoc.defaultLocale;
    splitDoc.messages = {
      'field.choice': { en: 'Choice' },
      'option.a': { fr: 'Option' },
      'schema.title': { en: 'Title' },
    };
    expect(diagnosticsOf(splitDoc)).toContainEqual(
      expect.objectContaining({
        code: 'MESSAGE_LOCALE',
        path: '$.locales',
        localeReason: 'undeclared_multi_locale' satisfies MessageLocaleReason,
      }),
    );

    const badDefaultDoc = baseDocument();
    badDefaultDoc.defaultLocale = 'de';
    expect(
      diagnosticsOf(badDefaultDoc).find((entry) => entry.path === '$.defaultLocale'),
    ).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'default_not_declared' satisfies MessageLocaleReason,
    });

    const nonCanonical = diagnosticsOf(baseDocument(['en', 'pt-br']));
    expect(nonCanonical.find((entry) => entry.path === '$.locales[1]')).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'non_canonical_tag' satisfies MessageLocaleReason,
    });
    expect(
      nonCanonical.find((entry) => entry.path === '$.messages["option.a"]["pt-br"]'),
    ).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'non_canonical_tag' satisfies MessageLocaleReason,
    });

    const mismatchDoc = baseDocument(['en']);
    mismatchDoc.messages['field.choice'] = {
      en: {
        source: 'Choice',
        nodes: [{ kind: 'content', value: 'Choice' }],
        locale: 'pt-PT',
      },
    };
    const mismatchResult = compile(source(mismatchDoc));
    expect(mismatchResult.ok).toBe(false);
    if (!mismatchResult.ok) {
      expect(mismatchResult.diagnostics[0]).toMatchObject({
        code: 'MESSAGE_LOCALE',
        localeReason: 'carried_locale_mismatch' satisfies MessageLocaleReason,
      });
    }

    const invalidTagDiagnostics = localeDiagnostics({
      locales: ['en_US'],
      defaultLocale: 'en_US',
      messages: { 'field.choice': { bad_tag: 'Choice' } },
    });
    expect(invalidTagDiagnostics.find((entry) => entry.path === '$.locales[0]')).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'invalid_tag' satisfies MessageLocaleReason,
    });
    expect(
      invalidTagDiagnostics.find((entry) => entry.path === '$.messages["field.choice"].bad_tag'),
    ).toMatchObject({
      code: 'MESSAGE_LOCALE',
      localeReason: 'invalid_tag' satisfies MessageLocaleReason,
    });
  });
});
