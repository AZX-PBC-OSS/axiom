# Working in this repository

Axiom is a TypeScript monorepo that ships to Node, browsers, and Hermes. The standard below is
the code we intend to read in five years. The toolchain enforces the floor; this document names
the conventions the toolchain cannot check.

## The floor

`tsconfig.base.json` is not negotiable: `strict`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`,
`noImplicitReturns`, `noPropertyAccessFromIndexSignature`, `noUncheckedSideEffectImports`,
`isolatedModules`, `isolatedDeclarations`, `verbatimModuleSyntax`, `erasableSyntaxOnly`.
No published package under `packages/*` lowers any of the twelve. Non-emitting example, tool, and
test projects (`tsconfig.tools.json`, `tsconfig.hermes-tools.json`,
`test/a11y/tsconfig.copy-parity.json`, and the non-library example apps) set
`isolatedDeclarations: false` only because they never emit `.d.ts`
declaration surfaces for external consumers (`tsconfig.tools.json` emits cache-only declarations
into `node_modules/.cache/tsconfig.tools` for project-reference builds). For the native example,
`examples/mobile-rn-expo/tsconfig.json` is the shipped application floor (`lib: ["es2022"]`,
`types: []`), while `examples/mobile-rn-expo/tsconfig.native.json` adds DOM and Node types solely
for the mounted-device jsdom test lane and `examples/mobile-rn-expo/tsconfig.bench.json` adds
Node types solely for the benchmark harness.

`oxlint.config.ts` sets `correctness` at `error`, `denyWarnings`, `reportUnusedDisableDirectives`
at `error`, and type awareness; `biome` owns formatting. Never weaken a flag or a rule, and never
spend an `any`, `as`, `@ts-ignore`, or disable directive where a boundary parse or a better type
exists. `import/no-nodejs-modules` runs at `error` across every published package and Hermes tool
(relaxed only on `packages/compiler/src/cli.ts` and `packages/compiler/src/cli/**`, which import
Node built-ins explicitly), and those portable sources inherit one shared floor of 20 banned globals
and 4 restricted clock properties composed through `withHtmlSinks`, so an override that restricts
properties can never clobber the HTML-sink bans; there are zero per-file global exemptions. The
layer ladder is stated once in `tools/layer-policy.json`: the lint config derives one
`no-restricted-imports` override per workspace from it, and `tools/check-layer-manifests.ts`
(`pnpm architecture:check`, run by `prelint`) holds every manifest's installing dependencies, its
`sideEffects` shape and its default-component peers to the same policy, and
`tools/import-time-effects.ts` (`pnpm side-effects:check`, in CI's static-checks and the release
verify job) proves each `sideEffects` claim against the modules the build emitted: a module-scope
statement may not run, and a module-scope declaration may not reach the host — a timer, the console,
`process`, `globalThis`, the clock, the DOM — only the module's own bindings and the language's
intrinsics.

The `typescript` plugin must be named explicitly: listing `plugins` replaces oxlint's default set,
of which `typescript` is a member, so an array without it runs no `typescript/*` rule at all.
Twenty-one TypeScript rules run at `error`: the eleven idiom rules (`ban-ts-comment`,
`no-explicit-any`, `no-this-alias`, `no-duplicate-type-constituents`,
`no-redundant-type-constituents`, `no-useless-default-assignment`, `await-thenable`,
`no-floating-promises`, `no-misused-promises`, `only-throw-error`, `restrict-plus-operands`), the
nine type-aware families (`no-unsafe-*`, `no-deprecated`, `no-base-to-string`,
`require-array-sort-compare`, `unbound-method`) which resolve types (`typeAware` is part of the
gate, not an optimisation), and `consistent-type-imports` (with `disallowTypeAnnotations: true`)
on production sources.

Two deliberate relaxations narrow that gate, each scoped to files where the production floor is
deliberately not applied. Test and spec files (`**/__tests__/**`, `*.test.*`, `*.spec.*`) and the
plain-JS worker scripts (`test/**/*.mjs`, which sit outside every TypeScript project) may take the
`any`-typed fixtures, method calls on mocks, and stringified diagnostics the eight deep type-aware
families police, so those eight are relaxed there and nowhere else — `require-array-sort-compare`
(with its default `ignoreStringArrays: true`) stays global everywhere except
`examples/*/metro.config.js` because a comparator-less non-string sort is a defect in a test too.
All TypeScript support helpers under `test/` and the e2e helper modules each Playwright suite
imports (`journeys.ts`, `contrast-audit.ts`, `serve.ts`, `inspection.ts`) match no test glob and
hold the production floor, while the `*.spec.ts` journeys themselves are tests.
`examples/*/metro.config.js` is CommonJS outside every TypeScript project
(it would leak Node globals into the app to type it), so all nine families are off there; every
other rule still runs. The HTML-sink rules relax in the test narrowing for the same kind of reason:
a suite assigns `innerHTML` to read what React serialised, which is the opposite direction from
writing a record value as markup, and no production source may do the latter.

```sh
pnpm typecheck   # tsc -b
pnpm lint        # oxlint --deny-warnings (prelint builds the stylesheets and the manifests gate)
pnpm format:check
pnpm test        # vitest
```

## Types are the design

- **A value with states is a discriminated union** tagged by a literal (`kind`, `outcome`,
  `status`). Never an object of optional fields, never a boolean matrix.
- **Every `switch`/`if` chain over a union is exhaustive.** End it with an `assertNever` arm typed
  `never`, so a new variant fails typecheck instead of falling through.
- **Brand what has an invariant.** A primitive valid only after validation is a branded type
  (`DecimalString` in `packages/runtime/src/model/types.ts`); the validating function is its only
  constructor and the brand keeps the unchecked value unrepresentable downstream.
- **Narrow with guards, not casts.** Write `function isX(value: unknown): value is X` and use it.
  `as` is acceptable only where a check in the same expression already proved the fact. Model
  untrusted input as `unknown` and narrow explicitly.
- **Generics parameterise behaviour, not callers.** Constrain with `extends`, infer from arguments
  where unambiguous, and delete any type parameter used once. Use `satisfies` for checked literals,
  `as const` for literal fidelity, and `readonly` / `ReadonlyMap` / `readonly T[]` in public shapes.

## Functions and modules

- **Pure and total by default.** Return the next value rather than mutating an argument. Prefer
  early returns to nesting. No boolean `flag` parameters where two named functions say it better.
- **No classes for data.** A class earns its place only when identity or lifecycle is part of the
  contract (or where an already-published shape is a class contract, such as `MemoryOfflineStore` in
  `packages/runtime/src/offline/index.ts`; prefer `createX` factories for new runtime and store
  constructors).
- **Functional first, imperative where it is measurably better.** `map`/`filter`/`reduce`/`flatMap`
  for transformations; hoist invariants and avoid per-iteration allocation on hot paths (the
  evaluator, the canonicaliser). When a loop wins on allocation or clarity, say why in one line.
- **Deep modules, narrow surface.** One public entry per package by default, with deliberate
  subpath doors where platform bundle cost or asset separation requires them (for example,
  `@azx-pbc/axiom-runtime` publishes `./evaluate`, `./lookup`, `./cache`, `./messages`,
  `./messages/categories`, `./docs`, and `./testing` so Metro/Hermes consumers load only the graph
  they need, pinned by `test/runtime-entry-split.test.ts`; the `@azx-pbc/axiom-react/copy` door and
  the stylesheet doors follow the same rule). Use `import type` / `export type` explicitly; no
  cycles, no barrel re-exporting a sibling's internals. Rich behaviour behind a small interface.
- **Full-word names.** `is`/`has`/`can` for predicates, `to`/`from` for conversions. Comments carry
  the non-obvious _why_ — a constraint, an invariant, a deliberate trade-off — never the edit, the
  ticket, or the review.

## Failure

Expected failure is part of the signature: return a tagged outcome or `Result` union. `throw` is
for programmer error and violated invariants. Keep the underlying cause attached with enough
operation context to debug at 3am, and never `throw` a string.

## React (`@azx-pbc/axiom-react`)

- Function components only; hooks at the top level, exhaustive deps, no conditional hooks.
- **React Compiler compliant, on purpose.** The code must be safe for automatic memoisation:
  pure render, no mutation of values received as props or state, no ref reads or writes during
  render, no state updates during render, no component or hook created inside another component.
  Oxlint runs the compiler's own validation rules (`react/*`) as errors, so a violation fails
  `pnpm lint`. The Web and Expo examples build with the compiler enabled. Eligibility is not
  compilation, though, so `packages/react/src/__tests__/react-compiler.test.ts` runs the plugin
  itself over every source module with its logger attached and fails on any bailout, naming the
  file, the function and the compiler's reason; it also fails if a declared hook or component was
  never compiled. The compiler and its Babel host are devDependencies of `packages/react`, never
  the root and never a runtime dependency: a root copy joins every importer's peer resolution,
  and the shipped `dist` imports neither the plugin nor `react/compiler-runtime`.
- Props are discriminated unions when the component has modes; no optional-field soup.
- `useMemo`/`useCallback` only where identity is observed (effect deps, child memo boundaries) —
  not as decoration; the compiler supplies the rest. State updates are pure functions of the
  previous state. A manual memo the compiler cannot preserve is a lint error, not a preference.
- Configuration is a subscription from outside React; components read it through the context
  provider and stay render-pure. Every subscription is released on unmount.

## Dependencies: buy before build

Before hand-rolling a mechanism, look for a maintained, tested library that does the job
and is licence-compatible with `MIT OR Apache-2.0`. Adopt it when it is a better bet than
the code it replaces — smaller surface to get wrong, a test suite someone else runs, and
an upgrade path. Hand-roll only when a hard constraint rules the library out, and say
which constraint in the module comment.

What the packages already delegate, and the licence each brings:

| Mechanism                     | Library                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exact decimal arithmetic      | `decimal.js` (MIT)                                                                                                                                                                                                                                                                                                                                                 |
| SHA-256                       | `@noble/hashes` (MIT)                                                                                                                                                                                                                                                                                                                                              |
| CLDR plural rules             | `make-plural` (Unicode-DFS-2016), the contract and the only source                                                                                                                                                                                                                                                                                                 |
| ICU message parsing           | `@messageformat/parser` (MIT), with its BSD-3-Clause `moo` transitive                                                                                                                                                                                                                                                                                              |
| Closed-metaschema validation  | `@cfworker/json-schema` (MIT)                                                                                                                                                                                                                                                                                                                                      |
| YAML authoring front door     | `yaml` (ISC); the compiler parses with it and the Studio's Source panel spells a YAML document from a draft, replacing a hand-rolled YAML reader                                                                                                                                                                                                                   |
| CSV dataset & scenario reader | `papaparse` (MIT), compiler only, zero transitive dependencies; parses RFC 4180 CSV text for dataset tables and scenario matrices (using its browser build via the `browser` field), replacing a hand-rolled CSV parser                                                                                                                                            |
| Identifier typo suggestions   | `leven` (MIT), compiler only, zero transitive dependencies; computes bounded edit distance for unknown-identifier suggestions in `packages/compiler/src/expr/suggest.ts`, replacing a hand-rolled distance walk                                                                                                                                                    |
| Month grid and date picker    | `react-day-picker` (MIT), with `date-fns` (MIT) and `@date-fns/tz` (MIT) as its runtime dependencies; renderer only. It replaces hand-rolled grid keyboard navigation, and it renders the month and day names carried by the `date-fns` locale object the picker hands it                                                                                          |
| Locale data and date maths    | `date-fns` (MIT), a direct dependency of `packages/web`; it supplies the month and day tables and the immutable date arithmetic the nine-locale readout and both pickers share, so a grid's month label and the readout's spelled date come from one object, and its formatting path calls no `Intl`, so the same bytes render on Node, in a browser and on Hermes |
| Android/iOS safe-area insets  | `react-native-safe-area-context` (MIT), the version Expo SDK 58 pins (`~5.11.1`), declared directly by `examples/mobile-rn-expo`; it replaces React Native's `SafeAreaView`, which is iOS-only and deprecated, and supplies the insets an Android edge-to-edge window needs                                                                                        |
| Signature capture             | `signature_pad` (MIT), renderer only. It replaces hand-rolled pointer capture, velocity smoothing and high-DPI resampling; the typed-name and uploaded-image alternatives, and the `media_ref` boundary, are this repository's                                                                                                                                     |
| Focusable and tabbable        | `tabbable` (MIT), renderer only, zero transitive dependencies. It decides which element a reveal may focus, so the browser's own rules for native controls, `tabindex`, `inert`, a disabled fieldset's first legend, a closed details summary and radio-group tab stops are read from the library rather than restated in `packages/web/src/render/focus.ts`       |
| Property tests and generators | `fast-check` (MIT)                                                                                                                                                                                                                                                                                                                                                 |
| CLI option parsing            | `node:util` `parseArgs` (platform)                                                                                                                                                                                                                                                                                                                                 |
| Form/flow authoring surface   | **Refused:** `tripetto` / `@tripetto/builder` (CC-BY-NC-ND-4.0, non-commercial, no derivatives), incompatible with this repository's `MIT OR Apache-2.0` distribution                                                                                                                                                                                              |

What the release and CI lanes delegate, and the licence each brings:

| Mechanism                               | Tool                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release version comparison              | `semver` (ISC), root devDependency; replaces a hand-decoded `x.y.z` split                                                                                                                                                                                                                            |
| CycloneDX SBOM from pnpm lockfile       | `@cyclonedx/cdxgen` (Apache-2.0), root devDependency; reads `pnpm-lock.yaml`                                                                                                                                                                                                                         |
| Workflow schema and contexts            | `actionlint` (MIT), run by `raven-actions/actionlint` pinned by SHA                                                                                                                                                                                                                                  |
| Workflow security audit                 | `zizmor` (MIT), run by `zizmorcore/zizmor-action` pinned by SHA                                                                                                                                                                                                                                      |
| Dependency review at pull request       | `actions/dependency-review-action` (MIT), pinned by SHA                                                                                                                                                                                                                                              |
| Code scanning                           | `github/codeql-action` (MIT), pinned by SHA                                                                                                                                                                                                                                                          |
| Mutation testing                        | `@stryker-mutator/core` + `vitest-runner` (Apache-2.0), root devDependency                                                                                                                                                                                                                           |
| Shipped-bytes budget                    | `size-limit` + `@size-limit/esbuild` + `@size-limit/file` (MIT), root devDependencies; bundles each published door and gzips it, replacing the hand-set byte ceilings                                                                                                                                |
| React Compiler verification             | `babel-plugin-react-compiler` + `@babel/core` 7 (MIT), `packages/react` devDependencies; the same plugin the examples build with, run with its logger. The host is Babel 7, the major the pinned plugin is built and typed against; Babel 8 ships its own `@babel/traverse` types and cannot take it |
| Markdown structure for the doc gate     | `marked` (MIT), root devDependency, zero transitive dependencies; `tools/check-docs-links.ts` reads headings, links and images from its tokens, replacing a hand-rolled fence and HTML stripper                                                                                                      |
| GitHub heading anchors                  | `github-slugger` (ISC), root devDependency, zero transitive dependencies; the anchor algorithm the rendered site publishes, so a link's fragment resolves to the heading a reader can click                                                                                                          |
| HTML character references               | `entities` (BSD-2-Clause), root devDependency, zero transitive dependencies; decodes renderer-visible heading text and link destinations without a partial hand-written entity table                                                                                                                 |
| Stylesheet structure for the build gate | `postcss` (MIT), root devDependency; `tools/build-package-styles.ts` reads real declarations and strips comment nodes before applying the published-sheet invariants, so comments and strings cannot impersonate CSS syntax                                                                          |

A GitHub Action is a dependency: it is named here with its licence even though it never enters
`pnpm-lock.yaml`, and it is pinned to a full SHA so the code that runs is the code that was
reviewed.

What stays hand-rolled, and why:

- **The Expr v1 parser** — it must stay inside the compiled-AST contract and produce this
  language's own refusals and suggestions; a general parser generator adds a build-time
  grammar to maintain and puts the diagnostic surface behind its error-recovery model.
- **The bounded `matches` preflight**: a host `RegExp` engine has no deadline, so the runtime
  refuses the classic exponential shapes with a static scan, preflights every call against a
  computed work ceiling, and refuses oversized subjects before the engine runs. The gates,
  their trade-offs and the falsifiable exit are recorded in
  [ADR 0004: Bounded regex preflight](./docs/adr/0004-regex-work-bounds.md).
- **RFC 8785 canonical JSON text** — `canonicalize` (Apache-2.0) was the adopted library, but
  its 5.x line calls `String.prototype.isWellFormed`, an ES2024 method the ES2023 / Hermes V1
  floor does not provide, and its object walk reads prototype methods an inherited `toJSON`
  could replace. The restricted profile already holds a validated tree, so a serializer that
  walks own members and array indices emits the same RFC 8785 bytes without either dependency.
  `packages/runtime/src/__tests__/canonical.test.ts` pins the bytes independently. No manifest
  and no catalog entry names `canonicalize` any more: nothing imports it (`git grep` and the
  built `dist` agree), and removing the declaration is only safe because the freshness gate
  below refuses to test a `dist` whose recorded source still imports it.
- **Restricted-JSON ingestion** — duplicate-member refusal and integer-only numbers are the
  contract, not a parser detail; a general JSON reader accepts the inputs this one exists
  to refuse. YAML is a second authoring spelling of the same profile: `yaml` parses the stream
  with the JSON-safe core schema, resolves anchors and aliases into a plain value, and refuses
  the constructs JSON cannot express; the value then crosses the same restriction walk, so the
  rules cannot fork. The YAML parser is never a second validator, and no document may depend on
  a YAML-only feature.
- **Civil-date arithmetic** — `Temporal` is not available on Hermes and the polyfill
  outweighs ~230 lines that are verified against a `Temporal` oracle.
- **The ICU MF1 runtime fold** — the compiler parses with `@messageformat/parser` and emits
  a data-only AST; a runtime formatter would take that contract away and ship a parser to the
  device. Plural selection uses the vendored CLDR registry as the contract; the host's
  `Intl.PluralRules` is never read: the registry, not the device, decides a category.
- **Callback-chained IndexedDB transactions (`packages/web/src/offline/transaction.ts`)**:
  `idb` was evaluated and ruled out by two hard constraints: structural zero-`await` callback
  chaining so multi-request IndexedDB transactions never auto-commit across microtasks, and zero
  ambient `IDB*` global lookups so the browser offline door works over any injected `IDBFactory`
  (including hermetic tests with no browser globals).

Adding a dependency is a design change: name it in the pull request with its licence and
the mechanism it replaces.

## Tests

Behaviour first, tables where the matrix is real (`it.each`), one concept per case. Cover both
branches of every guard and every union arm; assert the failure path as loudly as the happy path.
Double true external boundaries only (clock, network, process) — an internal mock is a design seam
to fix. A regression test lives where the normal gate discovers it.

Tests under `test/` (and package door/surface suites) import each workspace package through its
`exports` map, so they exercise the built `dist`, not `src`. Package-internal unit tests under
`packages/*/src/__tests__/` may import internal `src/` modules directly when testing private helpers
that are not part of a published door. Measurement counters are reached through the `testing` door
where a package publishes one (`@azx-pbc/axiom-runtime/testing`, `@azx-pbc/axiom-compiler/testing`),
whose names carry no host compatibility guarantee. `pretest` rebuilds stylesheets and declarations
before `pnpm test`; `test/packaging/dist-freshness.test.ts` runs as a regular Vitest check (not a
global setup abort, so one unbuilt package does not block unrelated suites from reporting) and fails
naming the package and file when a module's recorded `sourcesContent` no longer matches the source
on disk. `pnpm dist:check` runs the same freshness check as a standalone script, and
`tools/packed-e2e.ts` applies it before packing the tarballs. Resolution for public-surface suites
stays through the exports map, so the gate is freshness rather than an alias to source.

A test verifies behaviour or a public contract, never repository text. Static invariants belong to
the static toolchain — `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm deadcode:check`
— and documentation accuracy to `pnpm docs:check` (relative links, images, heading anchors, the
generated pages, the cases a documenting page states, and the shipped package READMEs) and
`pnpm docs:snippets:check` (every documented snippet compiles against the packed
tarballs and the README quickstart prints its documented line). A suite that reads a guide, scrapes a
threshold or table out of Markdown, or scans sources for a naming or style convention is a meta-test:
rewording the page turns it red while deleting the behaviour it claims to protect leaves it green,
and the tool that already reads those bytes owns the check.
