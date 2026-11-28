# Localisation

Axiom localises text, not values. The document declares the locales its catalogue is complete in,
the compiler checks that completeness, and the runtime renders the declared entry with the plural
rules of the locale the entry belongs to. The device's ICU database is never consulted: the
plural registry and the text-direction map travel with the runtime, so Node, a browser and Hermes
produce the same bytes.

## 1. Declare the set

`locales` and `defaultLocale` are a pair. When a document declares `locales`, every catalogue
entry must state every one of them, and `defaultLocale` must be one of them.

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

A single-locale document may omit both members and state its one locale in every entry. That is
the only state in which the pair is optional: the union of the catalogue's own keys is then the
declared set, and that union must hold exactly one locale. A catalogue that states two locales
without declaring the pair is refused, because nothing names its default.

Locale tags are BCP-47 in canonical spelling: lower-case language, title-case script, upper-case
region. The metaschema accepts any case; the compiler refuses a non-canonical spelling and names
the canonical form (`pt-br` → `pt-BR`, `zh-hant` → `zh-Hant`). The compiler's locale test holds the
metaschema pattern and the compiler's own pattern to the same verdicts.

### The completeness rule

For every entry in `messages`, every declared locale needs text. A missing entry is
`MESSAGE_LOCALE` at the entry's own path, naming every missing locale in one refusal rather than
one diagnostic per locale. The same code refuses:

- a declared locale that is not a locale tag;
- a tag that is not in canonical form;
- a `defaultLocale` outside the declared set;
- an entry that states a locale the declared set does not list;
- a compiled entry whose carried locale differs from the catalogue key it is filed under.

The authoring store derives the same gaps from the same document, so its work list and the
compiler's refusal cannot disagree. `missingTranslations(document)` is the derivation,
`exportMissingTranslations` is the batch a translator edits, and `importTranslations` is the
command that writes it back.

## 2. Select the locale

A host asks in its own spelling; the runtime answers with a **declared catalogue key** or a
refusal, never with the request itself. The order is fixed:

1. An exact declared key, compared case-insensitively; the answer is the declared spelling.
2. A declared prefix, dropping right-most subtags: `zh-Hant-TW` reaches `zh-Hant`, then `zh`;
   `en-AU` reaches `en`. A tag with no declared ancestor never picks a sibling region.
3. CLDR's likely script, for Chinese only: `zh-CN` and `zh-SG` reach a declared `zh-Hans`;
   `zh-TW`, `zh-HK` and `zh-MO` reach a declared `zh-Hant`. A bare `zh` reaches the one script
   the document declares, or the script its default names when both are declared.
4. The document's `defaultLocale` when the request names nothing the set carries.

A catalogue with one locale answers `single` whatever is asked. `strict: true` refuses the default
substitution with `unsupported_tag` instead of showing a reader a language they may not read; a
request that is not a locale tag is always `invalid_tag`.

The rule that keeps this honest: a region does not determine a language's variety. `pt-BR` does
not become `pt-PT`, because the author wrote one Portuguese, not the other. Chinese is the one
language whose region CLDR states a script for, so it is the one inference the resolver makes.

## 3. Plurals

A catalogue entry is ICU MessageFormat 1 source, compiled by the compiler into a data-only AST.
The supported subset is `plural`, `select`, `#`, exact `=n` branches and the required `other`
branch. `selectordinal` and the `number`, `date`, `time` and currency formatters are refused: the
engine will not put a locale database on the device.

Plural selection reads the vendored CLDR 49 cardinal registry (225 locales), never
`Intl.PluralRules`. Two consequences a test pins:

- **Chinese selects `other` for every count.** A `one` branch in a Chinese-only document is
  refused, because no count can select it. When another declared locale selects `one`, the branch
  is admitted but still unreachable for Chinese text.
- **Arabic distinguishes all six categories.** `zero`, `one`, `two`, `few`, `many` and `other`
  select at 0, 1, 2, 3, 11 and 100; the rule is the CLDR mod rule, not a table of sample counts,
  so 103 is `few`, 111 is `many` and 202 is `other`.

The compiler checks every plural branch against the categories the **declared** locales can
select. A branch no declared locale selects is a compile error at its own path; a missing `other`
is refused. `#` renders the count minus the plural offset, so `1.0` and `1` can select different
branches.

A message entry carries the locale it was compiled for. `formatCatalogueMessage(schema, key,
requested)` resolves the request and renders the entry with the **resolved key**, so the text and
the plural rules always belong to the same locale. Passing a different locale to `formatMessage`
beside a carried one is refused rather than silently preferred.

## 4. Direction and scripts

Direction is a property of the script, not the language: `ar` is RTL, `ar-Latn` is LTR, `sd-Deva`
is LTR while `sd` is RTL. A four-letter script subtag immediately after the language wins over the
language's likely script. Everything else falls back to the language's likely script, then to LTR.

The map is CLDR 49, derived from the release rather than typed from memory, and a test holds it to
the derivation over CLDR's whole inventory. `directionOf('ar')` is `rtl`; `directionOf('zh-Hant-TW')`
is `ltr`.

The library never paints a direction. `useDirection(locale)` is the hook a host reads, and the
host sets `dir` and `lang` on its own container. A page with one form in one locale may put `dir`
on the document element; a page with two forms in different directions keeps the root alone and
sets each container. The reference page in [Host a form](../integration/host-a-form.md) states the
markup rules: logical CSS properties, `<bdi>` isolation for a value whose script differs from the
line, and no flipping of glyphs that are not direction-bearing.

## 5. A complete catalogue, executed

The block declares three locales and one counted message. It compiles, checks that every entry is
complete in all three, and evaluates a record whose validation passes.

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
        "zh": "{n, plural, one {# 条} other {# 条}}",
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

The block proves the document compiles and the rule passes. The rendering claims are proved by
the executable locale suite: `test/locale/chinese-and-arabic.test.ts` compiles the same shapes and
asserts the exact bytes for every selected count, with `Intl.PluralRules` replaced by a throwing
constructor.

## 6. What stays with the host

| Concern                                             | Who owns it                                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The message text in each declared locale            | The author, in `messages`.                                                                                            |
| Which locale a person sees, and switching it        | The host. The artifact resolves a request; it does not remember a preference.                                         |
| Number, date, money and percentage display text     | The host, through `valueDisplay` and its own formatter. The engine has canonical wire text, not locale display prose. |
| Rich text — bold, links, line breaks                | No markup in the message subset. Split the sentence, or use one `sop_block` per paragraph.                            |
| Server-side translation storage and review workflow | The host. The builder's export/import batch is a format, not a service.                                               |

## Where to read next

- [`spec/semantics/model-v1.md`](../../spec/semantics/model-v1.md) § 6 — the catalogue contract.
- [`test/locale/chinese-and-arabic.test.ts`](../../test/locale/chinese-and-arabic.test.ts) — the
  executed Chinese, Arabic, plural and direction proof.
- [`test/a11y/i18n.test.ts`](../../test/a11y/i18n.test.ts) — the 225-locale CLDR registry and the
  layer boundary.
- [Host a form](../integration/host-a-form.md) § 3 — `dir`, `lang`, logical CSS and `<bdi>`.
- [Fields and controls](./fields-and-controls.md) — value types whose display text the host owns.
