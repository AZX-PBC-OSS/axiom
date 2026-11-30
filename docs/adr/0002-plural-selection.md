# ADR 0002: Plural selection via a vendored CLDR contract

- **Status:** Accepted (2026-11-22)
- **Authors:** declare `locales` and `defaultLocale`, give every message exactly those entries,
  and use a cardinal `plural` for counts. Implementers read on.
- **Applies to:** plural selection in `@azx-pbc/axiom-runtime`, the ICU MF1 subset in
  `@azx-pbc/axiom-compiler`, and every locale a schema declares
- **Normative clauses:** `MODEL-6.1.1` to `MODEL-6.1.6`, `MODEL-1.1.6`

## Context

A schema declares its supported locales with `locales`, and one document must render identical text
on a Node backend, in a browser, and on Android or iOS devices (including devices offline for hours).
A rendered message is part of the audit record, so two devices disagreeing on whether a count selects
`one` or `other` is a defect.

Three verified runtime facts determine our options:

1. **React Native's Hermes ships `Intl`.** RN 0.88.1 builds it with `-DHERMES_ENABLE_INTL=True`
   on Android (`ReactAndroid/hermes-engine/build.gradle.kts`) and with
   `-DHERMES_ENABLE_INTL:BOOLEAN=true` for the Apple framework
   (`sdks/hermes-engine/utils/build-apple-framework.sh`,
   `sdks/hermes-engine/utils/build-hermes-xcode.sh`).
2. **Hermes has no `Intl.PluralRules`.** Hermes implements `Intl` using platform ICU (Android) or
   Foundation (iOS). Its ECMA-402 surface (`lib/VM/JSLib/Intl.cpp` at `hermes-v260318099.0.5`, and
   `doc/IntlAPIs.md`) installs `Collator`, `NumberFormat`, `DateTimeFormat`, `Locale`,
   `getCanonicalLocales`, and locale-aware `String`/`Array`/`Number`/`Date` methods. Plural selection
   is absent.
3. **Hermes reflects the device's OS CLDR version.** Its own documentation notes that relying on
   Android and iOS platform APIs introduces behavioral variance across OS versions (for example, CLDR
   36.1 on Android 11, CLDR 34 on Android 10, and CLDR 32.0.1 on Android 9) and adds 57 to 62 KB per
   ABI in APK size.

Any runtime ICU library (`i18next`, `intl-messageformat`, `messageformat`, FormatJS `react-intl`)
calls `Intl.PluralRules` and therefore needs a CLDR polyfill on Hermes anyway. The real decision is
which package ships the CLDR rules and how much wrapper code comes with it.

## Decision

Plural categories come from **`make-plural`** (Unicode-DFS-2016, zero runtime dependencies, generated
from `cldr-core@^49` in its 8.2.0 release): the full 225-locale cardinal registry plus category
lists. Locales resolve by full tag first and language subtag second, so `pt-PT` uses the European
Portuguese rule while `pt` keeps `0 -> one`.

The runtime **never reads `Intl.PluralRules`**. A platform fast path was benchmarked and removed: on
V8 it ran slower than the vendored registry (158 to 189 ns per plural vs. 65 to 90 ns, plus 72 us on
first use per locale), reintroduced per-OS CLDR drift, and saved zero bundle bytes because the
registry ships regardless.

Messages are parsed once at compile time by **`@messageformat/parser`** (a compiler dependency;
devices never parse). The compiler emits a data-only AST, and the runtime evaluates it with a ~70-line
interpreter (`renderNodes`) implementing the `MODEL-6.1.1` subset (`content`, `argument`, `select`,
cardinal `plural` with `=n`/`offset`/`#`, and `pound`). This keeps the AST under our contract, avoids
shipping a parser to devices, avoids platform-variant `Intl` APIs, and avoids `eval`/`new Function`.

Your app formats display values (money, dates) with its own formatter. Axiom does not invent locale
display formatting (`MODEL-6.1.3`), keeping platform variance out of engine outputs.

## Options considered

Measured on 2026-11-22 with esbuild 0.28.2 (minified, gzip level 9, retaining the full registry):

| Option                                                                                         | Licence          | Deps | Size (gzip)  | Verdict                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | ---------------- | ---- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make-plural` 8.2.0 `cardinals`: all 225 cardinal rules (device, `./messages`)                 | Unicode-DFS-2016 | 0    | **2,894 B**  | **Chosen.** Data only, deterministic, no `Intl`; the only bundle a device rendering messages loads.                                                             |
| `make-plural` 8.2.0 `pluralCategories`: the category lists (compiler, `./messages/categories`) | Unicode-DFS-2016 | 0    | 1,877 B      | **Chosen** for the compiler: validates plural branches against the declared locales. Never loaded on a device.                                                  |
| `intl-pluralrules` 2.0.1 (full polyfill, same CLDR data)                                       | ISC              | 0    | 6,385 B      | Viable (+3,491 B) if an app requires the `Intl.PluralRules` API. Adds a global polyfill wrapper we do not need.                                                 |
| `@formatjs/intl-pluralrules` 7.1.0 `polyfill-force` + 4 locales' data                          | MIT              | 2    | 20,621 B     | Rejected: 7.1x the device data cost for unused conformance machinery, and requires force-loading per-locale data to avoid falling back to per-OS CLDR versions. |
| `intl-messageformat` 12.2.0 + FormatJS polyfill + 4 locales                                    | MIT              | 3    | 29,912 B     | Rejected: 10.3x the size, ships a runtime parser and ICU formatters, and replaces our artifact AST with FormatJS's.                                             |
| `messageformat` 4.1.0                                                                          | Apache-2.0       | 0    | MF2, not MF1 | Not applicable: MF2 is a different authoring syntax; adopting it requires a specification change (`MODEL-6.1.1`).                                               |
| Platform `Intl.PluralRules`                                                                    | n/a              | 0    | 0 B          | Rejected: absent on Hermes, varies by OS CLDR version, slower than the vendored registry on V8, and introduces a second authority.                              |

All licences are in the repository's allow-list (`MIT`, `Apache-2.0`, `ISC`, `Unicode-DFS-2016`).

## Consequences

- The plural registry is versioned with the runtime, so documents render byte-identically on Node,
  browsers, and Hermes. Future CLDR updates arrive through dependency bumps, not OS upgrades.
  Decimal text preserves visible fraction digits, and integers wider than `2^53` keep every digit.
- Shipping all 225 locales costs 2,697 B gzip more than a three-locale subset (2,894 B vs. 197 B).
  We rejected a subset so schemas can declare any CLDR locale without hitting runtime resolution
  errors.
- Category lists and runtime rules live behind separate subpath exports: `@azx-pbc/axiom-runtime`
  (root) loads neither, `./messages` loads cardinal rules for renderers, and `./messages/categories`
  loads category lists for the compiler. Both resolve locales through one helper from the same
  `make-plural` release, keeping device bundles free of the 1,877 B `pluralCategories` table.
- `tools/hermes-ci.sh` builds the pinned Hermes with Intl enabled (matching real devices) and probes
  its surface (`Intl` present, `Intl.PluralRules` absent, `NumberFormat`/`DateTimeFormat` present).
  The runtime reads no `Intl` member, and CI bundle scans reject any `Intl` reference.
- `test/hermes-corpus.test.ts` runs the corpus bundle with `Intl` and `Intl.PluralRules` deleted;
  `packages/runtime/src/__tests__/messages.test.ts` tests 2-, 3-, 4-, and 6-category locales behind
  a throwing `Intl` proxy.

## What would make us revisit this decision

- **Hermes adds `Intl.PluralRules` backed by a pinned ICU.** A data-free path only works if the
  ICU/CLDR version is pinned per app, not per OS.
- **The message contract moves to MF2.** `messageformat` (Apache-2.0) would become the standard
  parser/runtime choice.
- **An app requires the standard `Intl.PluralRules` surface** for its own code (`intl-pluralrules`
  adds +3,491 B over the rules already loaded).
