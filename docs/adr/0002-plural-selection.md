# ADR 0002 — Plural selection: a vendored CLDR contract, and one authority

- **Status:** Accepted (2026-11-22)
- **Authors:** declare `locales` and `defaultLocale`, give every message exactly those entries,
  and use a cardinal `plural` for counts. Implementers read on.
- **Applies to:** plural selection in `@azx-pbc/axiom-runtime`, the ICU MF1 subset in
  `@azx-pbc/axiom-compiler`, and every locale a schema declares
- **Normative clauses:** `MODEL-6.1.1`–`MODEL-6.1.6`, `MODEL-1.1.6`

## Context

A schema declares the locales its catalogue states, an author commits to a set with `locales`, and one
document must render the same text on a Node backend, in a browser, and on an Android or iOS device —
including devices that are offline for hours. A rendered message is part of the evidence a report
carries, so two devices disagreeing about whether a count is `one` or `other` is a defect, not a
cosmetic difference.

Three facts about the runtime we ship on determine the options. All three are verifiable, and were
verified rather than assumed:

1. **React Native's Hermes does ship `Intl`.** RN 0.88.1 builds it with `-DHERMES_ENABLE_INTL=True`
   on Android (`ReactAndroid/hermes-engine/build.gradle.kts`) and with
   `-DHERMES_ENABLE_INTL:BOOLEAN=true` for the Apple framework
   (`sdks/hermes-engine/utils/build-apple-framework.sh`,
   `sdks/hermes-engine/utils/build-hermes-xcode.sh`). "Hermes has no Intl" is false.
2. **Hermes has no `Intl.PluralRules`.** Hermes implements `Intl` by projecting the platform's ICU
   (Android) or Foundation (iOS). Its ECMA-402 surface is `Collator`, `NumberFormat`,
   `DateTimeFormat`, `Locale`, `getCanonicalLocales` and the locale-aware `String`/`Array`/`Number`/
   `Date` methods — `lib/VM/JSLib/Intl.cpp` at `hermes-v260318099.0.5` (the tag RN 0.88.1 pins)
   installs exactly those, and `doc/IntlAPIs.md` lists the same set. Plural selection, the one
   service this product needs, is the one that is missing.
3. **What Hermes does answer is the device's data, not ours.** The same doc states the trade-off
   explicitly: "We decided to consume the Android and iOS platform provided facilities for space
   efficiency, but at the cost of some variance in behaviours across Android and iOS platforms. This
   also includes behavioural variations between different versions of Android." It then tabulates
   ICU/CLDR per Android version — CLDR 36.1 on Android 11, CLDR 34 on Android 10, CLDR 32.0.1 on
   Android 9 — and notes that enabling Intl costs 57–62 KB per ABI in APK size.

So the platform feature is absent where it matters and unstable where it exists. Any library that
formats ICU messages at runtime — i18next, `intl-messageformat`, `messageformat`, FormatJS
react-intl — calls `Intl.PluralRules` for plural selection, which means it needs the same CLDR data
shipped as a polyfill on this platform. The question is therefore not "library or no library", but
which library carries the data, and how much wrapper code rides with it.

## Decision

Plural categories come from **`make-plural`** (Unicode-DFS-2016, zero runtime dependencies, generated
from `cldr-core@^49` in its 8.2.0 release): the whole 225-locale cardinal registry plus the category
lists, read as the contract. A locale is resolved by its complete tag first and its language subtag
second, so `pt-PT` takes the European Portuguese rule while `pt` keeps `0 → one`.

The host's `Intl.PluralRules` is **not read**. A verified platform fast path was built and then
removed: measured on V8 it is slower than the registry (158–189 ns per plural against 65–90 ns, plus
72 µs on first touch per locale), and it reintroduces exactly the per-OS data variance the registry
exists to remove — while buying no bundle bytes, because the registry ships regardless. One
authority, one answer.

Messages are parsed once, at compile time, by **`@messageformat/parser`** (the compiler's dependency;
the device never parses). The compiler emits a closed, data-only AST, and the runtime folds it with a
~70-line interpreter (`renderNodes`) that implements exactly the subset in `MODEL-6.1.1` —
`content`, `argument`, `select`, cardinal `plural` with `=n`/`offset`/`#`, `pound`. This is the only
hand-written localization code in the product, and it exists because:
the AST is a validated contract the evaluator owns; a runtime formatter library would take that
contract away, ship a parser to the device, and depend on the missing or platform-variant `Intl`
services; and precompiling a message to a JavaScript function would require `eval`/`new Function`,
which the target forbids.

The host formats display values — money, dates — with whatever `Intl` its platform provides. Axiom
refuses to invent those formats (`MODEL-6.1.3`), so platform variance never reaches a value the engine
produces.

## Options considered

Measured on 2026-11-22 with esbuild 0.28.2, minified, gzip level 9, tree-shaken bundles of the
smallest entry that exposes the capability and retains the whole registry, so nothing is shaken out
(the same method for every row):

| Option                                                                                         | Licence          | Deps | Size (gzip)  | Verdict                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------- | ---------------- | ---- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `make-plural` 8.2.0 `cardinals`: all 225 cardinal rules (device, `./messages`)                 | Unicode-DFS-2016 | 0    | **2,894 B**  | **Chosen.** Data only, deterministic, no `Intl`; the only bundle a device that renders messages carries.                                                                                                                                         |
| `make-plural` 8.2.0 `pluralCategories`: the category lists (compiler, `./messages/categories`) | Unicode-DFS-2016 | 0    | 1,877 B      | **Chosen** beside the rules: the compiler validates a branch against the categories the declared locales select. Never loaded on a device.                                                                                                       |
| `intl-pluralrules` 2.0.1 (full polyfill, same CLDR data)                                       | ISC              | 0    | 6,385 B      | Viable, +3,491 B if a host insists on the `Intl.PluralRules` API. Polyfills a global; adds an API layer we would call through a wrapper anyway.                                                                                                  |
| `@formatjs/intl-pluralrules` 7.1.0 `polyfill-force` + 4 locales' data                          | MIT              | 2    | 20,621 B     | Rejected: 7.1× the device data cost for conformance machinery we do not call, and per-locale data files must be force-loaded or the polyfill defers to the platform (a different CLDR version per OS).                                           |
| `intl-messageformat` 12.2.0 + FormatJS polyfill + 4 locales                                    | MIT              | 3    | 29,912 B     | Rejected for this contract: 10.3× the size, ships a runtime parser and ICU formatters, and changes the artifact AST from ours to FormatJS's. Reconsider only if the message contract moves to FormatJS (a compiler/artifact change, not a swap). |
| `messageformat` 4.1.0                                                                          | Apache-2.0       | 0    | MF2, not MF1 | Not applicable: MF2 is a different authoring syntax; adopting it is a specification change (`MODEL-6.1.1`).                                                                                                                                      |
| Platform `Intl.PluralRules`                                                                    | n/a              | 0    | 0 B          | Rejected: absent on Hermes, and platform CLDR varies by OS version. Measured slower than the registry on V8, and it would make the device's ICU a second answer authority.                                                                       |

Availability of the packages was checked against the npm registry at those versions; licences are
each in the repository's allow-list (MIT / Apache-2.0 / ISC / Unicode-DFS-2016).

## Consequences

- The plural registry is versioned with the runtime, so a document renders byte-identically on Node
  26, in a browser and on a device, and a future CLDR change arrives with a dependency bump rather
  than an OS upgrade. There is no platform path to bound: a count is answered by the registry rule,
  which reads the text, so a decimal spelling keeps its visible fraction digits and an integer wider
  than 2^53 keeps every digit.
- The full registry costs 2,697 B gzip more on a device than a three-locale subset (2,894 B against
  197 B). The subset was rejected because a schema may declare any CLDR locale, and a locale the
  runtime cannot resolve would be a publish-time refusal for an author who did nothing wrong.
- The category lists and the rules are two entries, and a target loads only the one it uses. The
  runtime root (`.`) carries neither, so a rule-only host loads no CLDR data; `./messages` carries
  the cardinal rules a renderer selects on; and `./messages/categories` carries the lists the
  compiler validates a branch against. Both registries resolve a locale through one key helper and
  are generated from one release, so the two doors open onto one registry: a branch is still
  validated against the rules that will select it. A device bundle therefore excludes
  `make-plural/pluralCategories` (1,877 B gzip of the registry's 4,634 B, measured the same way as
  the table above) instead of shipping lists it never calls.
- `tools/hermes-ci.sh` builds the pinned Hermes with Intl **enabled** — the configuration the device
  runs — and its probe pins the surface (`Intl` present, `Intl.PluralRules` absent,
  NumberFormat/DateTimeFormat present). The decision no longer depends on that absence: the runtime
  reads no `Intl` member, and the bundle scan refuses any it could reach.
- `test/hermes-corpus.test.ts` runs the same bundle with `Intl` deleted and with `Intl.PluralRules`
  deleted; `packages/runtime/src/__tests__/messages.test.ts` pins the CLDR categories for 2-, 3-, 4-
  and 6-category locales (including decimal spellings such as `pl`'s `1.0 → other` and negatives) and
  re-imports the module behind a throwing `Intl` proxy, so a read of any platform member fails.

## What would make us revisit this decision

- **Hermes gains `Intl.PluralRules`, backed by a pinned ICU.** Then the platform could answer
  deterministically, and a data-free path becomes possible — but only if the ICU/CLDR version is
  pinned per app (or the engine bundles ICU, as `intl-messageformat` consumers do), not per OS.
- **The message contract moves to MF2.** Then `messageformat` (Apache-2.0, the reference MF2
  implementation) becomes the obvious parser/runtime buy, and the hand-written interpreter goes away.
- **A host requires the standard `Intl.PluralRules` surface** for its own code. Then
  `intl-pluralrules` (ISC, 0 deps, +3,491 B over the rules a device already loads) is the cheapest way
  to expose it over the same data.
