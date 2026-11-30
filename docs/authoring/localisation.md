# Localisation

Axiom localises message text while keeping data values in a single canonical format. Your schema
declares the locales it supports, the compiler checks that every message key is translated for every
locale, and the runtime formats messages using bundled plural rules. Because the plural registry and
text-direction table ship inside the runtime (without calling the device's ICU database), Node,
browsers, and Hermes produce identical output.

## 1. Declare the set

`locales` and `defaultLocale` work together. When a schema declares `locales`, every entry in
`messages` must provide text for all of them, and `defaultLocale` must be included in that list.

```json
{
  "schemaId": "s_locales",
  "schemaVersion": 1,
  "exprVersion": 1,
  "locales": ["en", "zh-Hans", "zh-Hant", "ar"],
  "defaultLocale": "en",
  "fields": [
    { "fieldId": "f_note", "primitive": "string", "control": "text", "labelKey": "field.note" }
  ],
  "messages": {
    "field.note": {
      "en": "Note",
      "zh-Hans": "备注",
      "zh-Hant": "備註",
      "ar": "ملاحظة"
    }
  }
}
```

Single-locale schemas can omit both `locales` and `defaultLocale` and simply use one locale key in
every message entry. The compiler infers that single key as the locale set. If `messages` contains
two or more locales without declaring `locales` and `defaultLocale`, compilation fails because the
fallback locale is unspecified.

All locale tags must use canonical BCP-47 casing: lowercase language, title-case script, and
uppercase region. Non-canonical tags fail compilation with a suggestion (for example, `pt-br` to
`pt-BR`, and `zh-hant` to `zh-Hant`).

### The completeness rule

Every key in `messages` must have an entry for every declared locale. Any missing translation fails
compilation with `MESSAGE_LOCALE` at that message key's path, listing all missing locales in a
single diagnostic. `MESSAGE_LOCALE` also triggers for:

- a declared locale that is not a valid BCP-47 tag;
- a non-canonical tag casing;
- a `defaultLocale` missing from `locales`;
- a message entry containing an undeclared locale;
- a compiled entry whose stored locale differs from its catalogue key.

The authoring store computes the exact same translation gaps from the document, keeping its work
list aligned with the compiler. Use `missingTranslations(document)` to list gaps,
`exportMissingTranslations` to generate a translator batch, and `importTranslations` to apply the
translated batch back to the document.

## 2. Select the locale

Your app requests a locale in whatever BCP-47 format it has, and the runtime resolves it to one of
the schema's **declared catalogue keys** (or returns an error). Resolution follows a fixed order:

1. **Exact match:** Case-insensitive match against a declared key, returning the declared casing.
2. **Prefix fallback:** Drops trailing subtags until a declared ancestor matches (`zh-Hant-TW`
   matches `zh-Hant`, then `zh`; `en-AU` matches `en`). It stops at ancestors and skips sibling
   regions.
3. **CLDR likely script (Chinese only):** `zh-CN` and `zh-SG` resolve to a declared `zh-Hans`;
   `zh-TW`, `zh-HK`, and `zh-MO` resolve to a declared `zh-Hant`. Bare `zh` resolves to whichever
   Chinese script the schema declares, or to the script matching `defaultLocale` if both are present.
4. **Default fallback:** Falls back to `defaultLocale` if nothing above matched.

A single-locale catalogue always resolves with `single` regardless of the requested tag. Passing
`strict: true` disables the default fallback and fails with `unsupported_tag` if no match exists. A
malformed locale tag always fails with `invalid_tag`.

Region tags never automatically cross over to another region's variety: `pt-BR` will not match
`pt-PT` because they are distinct regional catalogues. Chinese is the sole exception where CLDR
defines a script mapping from region tags.

## 3. Plurals

Each message entry is written in ICU MessageFormat 1 syntax and compiled into a data-only AST. The
supported features are `plural`, `select`, `#`, exact `=n` branches, and the required `other`
branch. `selectordinal` and inline `number`, `date`, `time`, and currency formatters are rejected so
the runtime stays small and platform-independent.

Plural categories come from the bundled CLDR 49 cardinal registry (225 locales) instead of
`Intl.PluralRules`. Two examples illustrate how this works in practice:

- **Chinese always selects `other`.** In a Chinese-only schema, adding a `one` branch fails
  compilation because no number can ever match it. In a multi-locale schema where another locale
  uses `one`, the branch passes validation but remains unreachable for Chinese. Keep Chinese
  messages simple: `{n, plural, other {# 条}}`.
- **Arabic uses all six categories.** `zero`, `one`, `two`, `few`, `many`, and `other` follow the
  full CLDR modulo rules (for example, `103` is `few`, `111` is `many`, and `202` is `other`).

The compiler verifies that every plural branch is reachable by at least one declared locale and that
an `other` branch is present. `#` formats the count minus any plural offset, so `1.0` and `1` can
select different categories.

Each compiled message stores the locale it was compiled for. `formatCatalogueMessage(schema, key,
requested)` resolves the requested locale and formats the entry using that **resolved key**,
guaranteeing the text and plural rules match. Passing a mismatched locale directly to
`formatMessage` causes an error.

## 4. Direction and scripts

Text direction follows the script: `ar` is RTL, `ar-Latn` is LTR, and `sd-Deva` is LTR while `sd`
is RTL. An explicit four-letter script subtag right after the language takes precedence; otherwise
the runtime uses the language's CLDR likely script and defaults to LTR.

The direction table is generated from CLDR 49. `directionOf('ar')` returns `rtl`, and
`directionOf('zh-Hant-TW')` returns `ltr`.

Axiom leaves DOM attributes to your app. Read the direction with `useDirection(locale)` and set `dir`
and `lang` on your container element. If a page displays a single form in one locale, you can set
`dir` on the document element; if a page mixes forms in different directions, set `dir` per form
container. See [Host a form](../integration/host-a-form.md) for markup guidance on logical CSS
properties, `<bdi>` isolation for embedded opposite-script values, and non-directional icons.

## 5. A complete catalogue, executed

This schema declares three locales (`en`, `zh`, and `ar`) and a pluralised validation message. It
compiles with all three locales complete and passes evaluation.

```axiom-schema
{
  "schema": {
    "schemaId": "s_locale_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "locales": ["en", "zh", "ar"],
    "defaultLocale": "en",
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text", "labelKey": "field.note" }
    ],
    "messages": {
      "field.note": { "en": "Note", "zh": "备注", "ar": "ملاحظة" },
      "validate.counted": {
        "en": "{n, plural, one {# note} other {# notes}}",
        "zh": "{n, plural, other {# 条}}",
        "ar": "{n, plural, zero {صفر} one {واحد} two {اثنان} few {قليل} many {كثير} other {آخر}}"
      }
    },
    "rules": [
      {
        "ruleId": "r_note",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_note",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.counted",
        "params": { "n": "1" },
        "expr": "present(f_note)"
      }
    ]
  },
  "input": { "values": { "f_note": "ok" } },
  "env": { "tier": "client" },
  "expect": { "status": "PASS", "rules": { "r_note": "PASS" } }
}
```

All three locales are populated and each locale declares only plural branches it can actually reach.

## 6. What stays with the host

| Concern                                           | Owner                                                                                                                |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Message text in each declared locale              | The schema author, inside `messages`.                                                                                |
| Active user locale and locale switching           | Your app. The compiled schema resolves requests without storing user preferences.                                    |
| Formatting numbers, dates, money, and percentages | Your app, via `valueDisplay` and your preferred formatter. The runtime stores canonical data strings for values.     |
| Rich text (bold, links, line breaks)              | Plain text only inside messages. Split text across fields or use separate `sop_block` nodes per paragraph.           |
| Translation storage and review workflows          | Your app. The builder's export/import helpers provide an exchange format you can plug into any translation pipeline. |

## Where to read next

- [Model specification](../../spec/semantics/model-v1.md) §6: normative catalogue contract.
- [Host a form](../integration/host-a-form.md) §3: `dir`, `lang`, logical CSS, and `<bdi>`.
- [Fields and controls](./fields-and-controls.md): value types whose display formatting your app owns.
