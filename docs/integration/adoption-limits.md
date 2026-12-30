# Adoption limits and host responsibilities

This page documents the toolchains and runtimes Axiom supports, required host configuration, the
responsibilities that stay in your application, and deliberate v1 language limits.

**At a glance:** TypeScript 5.0 and newer, Node 24 and newer, React 19, ESM-only, with
`@types/react` installed by TypeScript React apps.

## 1. Supported matrix

| Area                    | Supported                                                                                                                                                                                                                                                                                                                                                                                                                     | Not supported (or requires configuration)                                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript              | 5.0 and newer with modern module resolution. Consumers on TypeScript 5.0 or 5.1 should target ES2022 (`target` and `lib`), as ES2023 was added in 5.2.                                                                                                                                                                                                                                                                        | Legacy `moduleResolution: "node"` (`node10`). Packages omit top-level `main` and `types` fields, and `node10` ignores `exports` maps. Switch `moduleResolution` to `node16`, `nodenext`, or `bundler`.                                                |
| Module system           | ESM-only. Every package sets `"type": "module"` and exposes subpath exports with `types` and `default` conditions in `exports`.                                                                                                                                                                                                                                                                                               | CommonJS static imports. TypeScript 5.x emits TS1479 when importing an ESM package from CommonJS. Use dynamic `import()`, migrate to ESM, or use TypeScript 7 (which models Node's `require(esm)`). Node 24+ supports `require(esm)` at runtime only. |
| Node                    | Node 24 and newer. All eight packages declare `engines.node >=24` and emit JavaScript without ES2024-only runtime APIs (no `Object.groupBy`, `Promise.withResolvers`, or `Array.fromAsync`).                                                                                                                                                                                                                                  | Node 20 and 22 are outside the declared range and are not tested.                                                                                                                                                                                     |
| React                   | React 19 only. React packages declare a peer dependency of `react@^19.0.0` (and `@azx-pbc/axiom-web` also peers on `react-dom@^19.0.0`).                                                                                                                                                                                                                                                                                      | React 18 and earlier fail peer resolution (`ERESOLVE`) and are unsupported. Do not force-install on React 18.                                                                                                                                         |
| React types             | TypeScript React apps install `@types/react` directly.                                                                                                                                                                                                                                                                                                                                                                        | Installing only `react` and Axiom packages without `@types/react`. Because React ships no `.d.ts` files, TypeScript reports TS2307 until `@types/react` is present.                                                                                   |
| Browser                 | `@azx-pbc/axiom`, `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, `@azx-pbc/axiom-web`, `@azx-pbc/axiom-builder`, and `@azx-pbc/axiom-form-builder` publish a `browser` condition on code entry points (and `runtime`, `react`, and `axiom` also publish `react-native`). None import Node built-ins; `runtime`, `react`, and `axiom` need no DOM. `@azx-pbc/axiom-compiler`'s library entry is browser-safe via `default`. | The `axiom-cli` binary is Node-only and separate from the compiler library entry point.                                                                                                                                                               |
| React Native and Hermes | `@azx-pbc/axiom`, `@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-react`, and `@azx-pbc/axiom-native` publish a `react-native` condition and compile to ES2022 (`target` and `lib`) for Hermes. `@azx-pbc/axiom-native` peers on `react@^19.0.0`, `react-native>=0.78.0`, and optional `expo>=53.0.0`.                                                                                                                              | Hermes runtimes relying on ES2023 change-array-by-copy methods or ES2024 globals and string methods. Axiom avoids both so packages run cleanly on Hermes V1.                                                                                          |
| Bundlers                | Any bundler that resolves package `exports` maps and `types` conditions (including Vite and Metro with package exports enabled).                                                                                                                                                                                                                                                                                              | Resolvers that ignore `exports` and look for `main` or root index files. All entry points are exports-only; deep imports into `dist/` are blocked.                                                                                                    |

Node 24 is the runtime floor for consumers. Contributing to this repository requires Node 26.15.0 to
match the pinned lockfile and CI toolchain.

## 2. Required host configuration

- **Module resolution:** Set `moduleResolution` to `node16`, `nodenext`, or `bundler`. Legacy
  `node` (`node10`) cannot read `exports` maps.
- **React TypeScript types:** Install `@types/react` alongside `react` in TypeScript projects; Axiom
  packages do not bundle React's type definitions.
- **Compilation target:** `compile()` defaults to `target: 'server'`. Always compile device bundles
  with `compile(text, { target: 'client' })` so server-tier rules are replaced with deferred stubs
  and never shipped to clients. At evaluation time, running a client artifact with `tier: 'server'`
  throws an error because deferred stubs cannot settle server checks.
- **Pass raw text to `compile()`:** `compile()` accepts document text so it can reject duplicate
  JSON keys and non-restricted numbers. Passing already-parsed JSON loses duplicate-key detection;
  keep the raw authored text until compilation completes.
- **Layered configuration:** `compileOverlay(base, overlays, options)` composes a restricted-JSON
  base document with an ordered list of `{ overlayId, source }` layers, recording base and overlay
  versions in `composition` (copied into every evaluation report). Your application decides which
  overlays apply to each tenant or principal; the compiler rejects any overlay that removes,
  renames, or narrows previously published fields.
- **Single access source:** Mount forms with either an `AccessOverlay` or a flattened `access`
  projection, never both. Passing both is a TypeScript error (and throws `AccessSourceError` with
  code `ACCESS_SOURCE_INVALID` in JavaScript). Omitting both is permitted and defaults fail-closed
  to `read_only` for every field.
- **Initial values and remounting:** `FormProvider` requires `initialValues` (pass `{}` for a blank
  form). Because the provider owns session state from mount, pass a new React `key` to start a new
  record or call `reset(values, rowManifest?, sessionWrites?)` from `useForm`.
- **Withheld values vs. omitted values:** Omitting a field from `values` evaluates to `UNKNOWN`. Any
  field withheld by your server must also be listed in `redacted` so it evaluates to `DEFERRED`
  instead of triggering missing-value errors. Every field ID in `redacted`, `sessionWrites`, and
  `access` must match a declared field (typos fail at `authority.<member>[<index>].fieldId`).
- **Submission entry points and `trusted-host`:** `evaluateSubmission()` always rejects host-only
  members (`context`, `overlay`, `access`, `redacted`, `sessionWrites`) in `body` at `$.<member>`,
  even under `{ kind: 'trusted-host', reason }`. By contrast, `submissionVerdict()` under
  `trusted-host` treats `body` as a host-constructed `EvaluationInput` (accepting host-only members
  in `body` and rejecting them in `authority`). Never pass raw HTTP payloads to
  `submissionVerdict()` with `trusted-host`. See
  [Backend evaluation, form rules, and agent loops](./backend-and-guards.md#1-an-untrusted-submission-evaluatesubmission-and-evaluategate).
- **Safe submission logging:** A successful `evaluateSubmission()` result includes the parsed
  `input` (with `heldValues` merged beneath writable answers) and `env` alongside `report` and
  `readiness`. Remember that `outcome: 'evaluated'` only indicates parsing succeeded; check
  `readiness.verdict === 'SUBMIT'` before storing. Among rule and gate outcomes, only `block`-severity
  ones can hold `readiness.verdict` below `SUBMIT` or move `report.status` from `PASS`;
  block-severity diagnostics such as `ENGINE_ERROR` and `STALE_DATA` affect `report.status`
  regardless of the owning rule's severity, and structural constraints (required fields,
  cardinality, scale, media limits, row count, invalid or unavailable options, and screen blockers)
  can hold readiness below `SUBMIT` independently. A failing `warn` or `info` gate does not by
  itself prevent storage even though `evaluateGate()` reports that gate as `BLOCKED`: an
  unoverridden gate deciding `FAIL` or `UNKNOWN` maps to `BLOCKED` regardless of severity, except
  that accepted overrides yield `OVERRIDDEN`, `onReadOnlyError: 'warn'` leaves an undecided
  non-hard gate `PASS`/`OPEN`, `'defer'` yields `DEFERRED` (a genuine `FAIL` still maps to
  `BLOCKED`), and declared-fact blockers can force `BLOCKED` even when the gate itself is open.
  Route that verdict in your workflow rather than mistaking it for a readiness refusal; if your
  acceptance policy requires the primary gate to be `OPEN`, check it as well before storing (or use
  a `block` gate). Log only
  `{ reportHash, status, rules: [{ ruleId, status }] }` so you do not leak record values,
  `write_only` inputs, authority overlays, hydrated context, or lookup keys into logs.
- **Package manifests:** Every package exports `./package.json` for tooling that inspects manifest
  metadata through package specifiers.
- **Vite dev pre-bundling under pnpm:** When `@azx-pbc/axiom-runtime` resolves only transitively
  under a wrapper package, name its subpath exports in `optimizeDeps.include` so Vite pre-bundles
  them before the first browser load. See
  [Vite and pnpm strict-tree pre-bundling](#vite-and-pnpm-strict-tree-pre-bundling).
- **Offline dataset pinning:** Offline devices must store the exact canonical JSON document for
  every pinned table version reachable by client rules. `admitOfflineArtifact()` verifies each
  table's SHA-256 against the artifact's `datasets` pin and rejects modified copies with
  `table_digest_mismatch` (pins missing a digest are also rejected). At evaluation time,
  `MemoryLookupStore` exposes `tableDigest` so the runtime repeats this check even if admission was
  skipped. Custom `LookupPort` implementations should implement `tableDigest` to enable the same
  verification.

## 3. What your application supplies

Axiom is an embedded library, not a hosted service. Your application provides:

| Responsibility                    | Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization and redaction       | Client devices are untrusted. Redact unreadable fields before responses leave your server and authorize every write in your API.                                                                                                                                                                                                                                                                                                                                                                            |
| RBAC policy mapping               | Convert your user roles, tenancy, and record permissions into an `AccessOverlay` or flattened `access` projection.                                                                                                                                                                                                                                                                                                                                                                                          |
| Dataset storage                   | Implement `LookupPort` over your storage layer. The runtime holds no database and reads no clock.                                                                                                                                                                                                                                                                                                                                                                                                           |
| Dynamic option loading            | Supply `OptionLoader` functions under `optionSources` scoped to the current principal so users only see options they may choose.                                                                                                                                                                                                                                                                                                                                                                            |
| Request cancellation              | The default cancels superseded page requests structurally; supply an adapter if you use a custom cancellation primitive.                                                                                                                                                                                                                                                                                                                                                                                    |
| Display formatting                | Supply `maskedDisplay`, `valueDisplay`, and your translation function. `@azx-pbc/axiom-react` ships no default English formatting (booleans and money render empty without `valueDisplay`). `@azx-pbc/axiom-web`'s `FormCopyContext` defaults to `en`; override it with `formCopy(locale)` or a custom `FormCopy`.                                                                                                                                                                                          |
| Locales and copy                  | Declare supported locales and message strings in your authoring document. Axiom bundles CLDR plural rules, not your application copy. A Metro bundle pays for the languages it imports: a per-locale copy door (`./copy/<locale>` on `@azx-pbc/axiom-native`) reaches one language's catalogue, while the renderer root and the aggregate `./copy` door reach all nine because they resolve copy at runtime.                                                                                                |
| Persistence, signing, and network | Database storage, cryptographic signing, key management, HTTP transport, and workflow orchestration all live outside Axiom.                                                                                                                                                                                                                                                                                                                                                                                 |
| Error mapping and UI write gating | Core compiler and runtime functions return structured results and never log or pick HTTP status codes. In `@azx-pbc/axiom-react`, gate interactive controls on `field.mayWrite` (and `rows.mutations`): calling `field.setValue` or `useFieldArray` structural mutations on a rejected target throws `WriteRefusedError`; the matching `trySetValue` and `tryAppend` / `tryInsert` / `tryRemove` / `tryMove` / `tryMoveRow` / `tryReplace` methods return the refusal as data (`packages/react/README.md`). |

## 4. Error shapes across entry points

| API surface            | Success                                                                                                                                                                                                        | Expected failure                                                                                                                                                                                                                             | Programmer error                                                                                                                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compile()`            | `CompileResult` with `ok: true`: compiled artifact, dependency report, and declared evidence.                                                                                                                  | `ok: false` with `SchemaDiagnostic[]` (`code`, `path`, `detail`, plus optional metadata).                                                                                                                                                    | Violated internal invariant.                                                                                                                                                                                                                                     |
| `evaluateSubmission()` | `outcome: 'evaluated'` with `report`, `readiness`, `input`, and `env`. Check `readiness.verdict === 'SUBMIT'` before persisting (among rule and gate outcomes, only `block` severity holds it below `SUBMIT`). | `outcome: 'refused'` with `SubmissionRefusal` (`code`, `path`, `detail`, optional `cause`). Never echoes submitted values.                                                                                                                   | Invalid artifact throws `TypeError` (bad receipt) or `AxiomError` (client artifact evaluated at server tier).                                                                                                                                                    |
| `evaluate()`           | `EvaluationReport`; runtime expression failures become `ENGINE_ERROR` rule results instead of throws.                                                                                                          | None (caller is responsible for providing valid `EvaluationInput`).                                                                                                                                                                          | Bad receipt throws `TypeError`; other invariant violations (such as client artifact at server tier) throw `AxiomError`.                                                                                                                                          |
| `FormProvider`         | Mounted form session.                                                                                                                                                                                          | Type error in TypeScript if both `overlay` and `access` are passed; throws `AccessSourceError` in JavaScript.                                                                                                                                | Calling hooks outside `FormProvider`.                                                                                                                                                                                                                            |
| Engine operations      | `EngineOutcome` with committed state changes.                                                                                                                                                                  | `SessionRefusal` (`outcome: 'refused'`) with error code and target field, row, or operation.                                                                                                                                                 | Broken artifact or invalid internal state.                                                                                                                                                                                                                       |
| `checkWrite()`         | `undefined` (write permitted).                                                                                                                                                                                 | `WriteRefusal` with code (`ACCESS_DENIED`, `DISABLED`, unaddressable row, or invalid value).                                                                                                                                                 | None.                                                                                                                                                                                                                                                            |
| React bindings         | `FieldError` union (`validate`, `deferred`, `required`, `invalid-value`, `access`, `gate`, `screen`).                                                                                                          | Each variant identifies its code and field; a rejected natural-key rename records a non-blocking `row-key` error instead of throwing; `trySetValue` and the `useFieldArray` `try*` methods return expected refusals as `EngineOutcome` data. | Unknown field reference, or calling throwing `field.setValue` / `useFieldArray` structural methods (`append`, `insert`, `remove`, `move`, `moveRow`, `replace`) on a non-writable target (throws `WriteRefusedError`; their `try*` siblings return the refusal). |

## 5. Deliberate v1 language boundaries

These behaviors are intentional boundaries in v1, along with the recommended patterns to handle them:

1. **Multi-party approvals on one gate:** A gate has one overall verdict, and a gate override
   applies to the whole gate (`GateOverride.actor` is plain text with no built-in role checks). To
   require two distinct approvals (such as manager and compliance), declare two separate gates and
   enforce role authorization in your backend.
2. **Whole-form scenario evidence:** Assertions on `ready`, gate status/outcome, screens, or exports
   are marked `not_causal` and do not satisfy rule branch coverage for publishing. Add explicit
   `expect.rule` (or gate-item) assertions for every rule branch required by the publish gate.
3. **Currency conversion:** `+`, `-`, and `sum` reject money operands with different currencies or
   scales, and v1 has no FX conversion operator. Convert amounts to a reporting currency before
   evaluation (or pass a pre-converted field) and sum that field.
4. **Month-window comparisons:** `months_between` truncates signed whole months toward zero (a date
   one day shy of a full month returns the lower count). Write "within N months" checks using date
   addition (`f_due <= add_months(f_start, N)`).
5. **Checking missing vs. null values:** Comparing an omitted field with `== null` evaluates to
   `UNKNOWN`; only an explicit `null` evaluates to `true`. Use `present(x)` or `absent(x)` to test
   presence.
6. **Natural row keys vs. business uniqueness:** A natural `rowKey` defines row identity. Duplicate
   natural keys in loaded data open the session and emit a `ROW_IDENTITY` diagnostic on every
   item-scoped rule (`IDENT-2.1.9`), while structural edits that introduce a duplicate are blocked
   (`IDENT-2.1.8`). For business-level uniqueness checks, keep a stable row key and validate a
   separate field with `is_unique(f_rows, f_business_key)`.
7. **Derived keys in `is_unique`:** The two-argument form `is_unique(xs, key)` accepts a field path
   only. Use the comprehension form `is_unique(x in xs: <expression>)` to check uniqueness over
   concatenated, normalized, or computed expressions without adding a dedicated field.
8. **Flat context paths:** The evaluation reads context roots as flat dotted keys, looked up with
   `Object.hasOwn(context, rootPath)`, so a `subject.region` root is supplied by that key and not by
   a nested `{ subject: { region: 'US' } }`. `toContextRoots(compiled.schema, value)` converts a flat,
   nested, or mixed host object into that record: it copies and validates the input through the
   restricted JSON profile, keeps every declared structured root (`money`, `quantity`, `duration`,
   `address`, `coordinate`, `timeslot`, `media_ref`, `signature_ref`, an open `record`, and arrays)
   whole, and refuses a reserved root, a key no declaration covers, and a root supplied twice
   instead of dropping it or silently choosing one value. A value's declared domain is judged by
   the reader when a rule reads the root, so the conversion neither repairs nor re-types a leaf.
   Pass `'authority.context'` as the third argument when the record travels on a submission, so a
   refusal names the member the caller sent.

## 6. Architectural boundary

Axiom is an embedded schema, validation, form-binding, and deterministic evaluation library.

**Axiom owns:**

- The authoring document model, closed JSON Schema, and compiler producing hashed artifacts with a
  deterministic report structure.
- The v1 expression language, built-in functions, and decision-table lookups.
- Canonical evaluation reports detailing rule outcomes, withheld fields, lookup provenance, and
  deterministic `reportHash` digests across Node, browsers, and Hermes.
- Submission readiness verdicts (`SUBMIT`, `BLOCKED`, `UNDETERMINED`) with structured blockers and
  undetermined checks.
- The `AccessOverlay` presentation model and the shared `checkWrite()` write guard.
- Offline artifact admission, dataset digest pinning, and verification helpers.

**Your application owns:**

- Configuration storage and draft/publish lifecycles, approval audit trails, tenancy and release
  freezes, authentication and RBAC authorization, server-side response redaction, persistence, sync
  and networking, media uploads, workflow orchestration, notifications, exports, and document
  generation.

### Known v1 feature gaps and future paths

| Feature need                                  | v1 workaround                                                                                                                                                                                                                                                          | Potential future addition                                                                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules scoped by tenant or effective date      | Declare a context root and guard the expression using that root and `context.record_date`. Select the artifact in your backend.                                                                                                                                        | Optional `appliesTo` / `effectiveFrom` rule properties compiling to the same guard.                                                           |
| Largest-remainder monetary split              | The host money service computes the largest-remainder split and supplies the amounts as declared fields, context roots, or dataset values; exact `+`, `-`, and `sum` on money validate conservation (`EXPR-12.1.6`).                                                   | An `allocate(total, weights)` built-in is an operator-approved Expr v2 proposal, not a v1 addition.                                           |
| Custom host-supplied math functions           | The expression built-in set is closed; every report stamps `exprVersion` and per-rule hashes.                                                                                                                                                                          | Compile-time plugin references whose ID and version enter `ruleHash`.                                                                         |
| Role-restricted gate waivers and waiver notes | Gates declare `hard`; overrides include `reasonCode` and `actor`. Enforce role rules in your backend keyed by gate ID.                                                                                                                                                 | Optional `note` property on override records; role enforcement stays in your backend.                                                         |
| Per-row writers on nested arrays              | Reading across nested arrays works; item-scoped writers on inner arrays fail compilation with `INVALID_RULE_SCOPE`.                                                                                                                                                    | Composite row addressing in a later version without changing v1 `fieldId` semantics.                                                          |
| Comparing against a related record            | Declare each member a rule compares as its own dotted root (`applicant.region`); a `record` root is read as one value (`present(context.applicant)`), never member by member (`CTX-1.2.1`), and `toContextRoots()` supplies those roots from the host's nested object. | No v1 addition planned: per-member roots already state the comparison, and `ContextRoot.fields` was rejected as disproportionate to the need. |

## 7. Operational caveats

- **Pre-1.0 lockstep versioning:** All packages are pre-1.0 and release together at one version. Pin
  exact versions and review `CHANGELOG.md` before upgrading.
- **Package provenance:** All eight `@azx-pbc/axiom*` packages publish to npm with Sigstore
  provenance attestations. Verify installs in CI with `npm audit signatures`.
- **CLI invocation:** The compiler binary is `axiom-cli`. The unscoped npm packages `axiom` and
  `axiom-cli` belong to unrelated projects. Install `@azx-pbc/axiom-compiler` and run it via your
  package manager (`pnpm exec axiom-cli`), never `npx axiom` or `npx axiom-cli`.
- **Typed vs. untyped `useField`:** Untyped `useField(fieldId, rowKey)` accepts a `rowKey` on a
  scalar field at compile time and throws at runtime inside `FormProvider`. When authoring literals
  in TypeScript, use `defineDocument` with `useField(definition, fieldId)` to enforce valid field
  IDs and row-key requirements at both compile time and runtime. See
  [Typed bindings](../authoring/typed-bindings.md).
- **React 19 and ESM-only:** There are no React 18, CommonJS, or `node10` compatibility shims.
- **Rollup and `papaparse`:** `@azx-pbc/axiom-compiler` uses `papaparse` for CSV parsing, which
  publishes a browser build via its `browser` field. Vite, esbuild, webpack, and Rollup with
  `@rollup/plugin-node-resolve` (`browser: true`) resolve the browser build automatically. If your
  Rollup config leaves `browser: false`, `node-resolve` picks up `papaparse`'s Node build with a
  guarded `require('stream')` path; set `browser: true` or alias `stream` to an empty module.
- **Per-pass evaluation decision ceiling:** Each evaluation pass enforces a ceiling of 500,000
  report decisions (`rules * rows`, where a whole-record rule counts as one decision and an item
  rule counts per evaluated row, or per offending row on duplicate keys). Item rules check remaining
  decision room before allocating row-wrapper and report arrays and refuse over-ceiling shapes with
  `COST_BUDGET_EXCEEDED` (`dimension: "decisions"`) rather than truncating the report.
- **Compiler and CLI input bounds:** Scenario CSV matrices enforce 8 MiB UTF-8 input, 1,000 data
  rows, 256 columns, and 64 KiB per decoded cell (`CSV_BOUNDS`). Supporting dataset compilation
  (`compileDataset`, `compileDatasetInstallation`, and `axiom-cli`) enforces unified limits across
  both CSV (`CSV_BOUNDS`) and JSON (`DATASET_BOUNDS`): 16 MiB UTF-8 input, 50,000 rows or `set`
  entries, 256 logical columns (including reserved `rowId` and `outcome` columns), and 64 KiB UTF-8
  per scalar string cell. `axiom-cli diff` reads each positional document (files and standard input)
  under a uniform 16 MiB byte ceiling (`INPUT_BOUNDS`, exit `2`).
- **Runtime dataset bounds:** `parseLookupTableDocument(text)` in `@azx-pbc/axiom-runtime` enforces
  all four dataset bounds, taken from the frozen `DATASET_LIMITS` contract on
  `@azx-pbc/axiom-runtime/lookup`, so JSON dataset text a browser or Hermes host reads is one the
  compiler's JSON front-end accepts. A non-string value, text over 16 MiB, and a table over the row,
  entry, column, key, output or cell ceiling are refusals (`{ ok: false, path, reason }`), never
  thrown errors. `MemoryLookupStore` applies the same contract to a document you already hold as a
  value, so it bounds rows, entries, columns, key and output width, and cell bytes; having no text
  to measure, it enforces no total-input ceiling. `createMemoryLookupStore` answers
  `{ ok: false, refusal }` with the refusal's `code`, `path` and `detail` plus the offending
  `tableIndex` and, when the document names one, `tableId`, while `new MemoryLookupStore(...)`
  throws `AxiomError` naming the same path.

### Vite and pnpm strict-tree pre-bundling

Vite's dev server pre-bundles your dependencies before the first browser load. When
`@azx-pbc/axiom-runtime` is a direct dependency of your app, Vite discovers and pre-bundles
imports of subpath exports such as `@azx-pbc/axiom-runtime/lookup` and
`@azx-pbc/axiom-runtime/messages` like any other entry. When the runtime resolves only
transitively under a wrapper package (`@azx-pbc/axiom`, `@azx-pbc/axiom-react`,
`@azx-pbc/axiom-web`, or `@azx-pbc/axiom-builder`), pnpm's strict `node_modules` layout keeps the
runtime out of your app's own dependency top level. Vite's scanner can then miss the runtime
subpath imports the wrapper makes on the first load: the dev server either fails the import naming
the subpath or re-optimizes mid-session and reloads the page the first time a form evaluates.

Name the subpaths in `optimizeDeps.include` so the optimizer pre-bundles them at startup. Use
the entry shape that matches how you installed the runtime. When it is a direct dependency,
list the plain subpath specifiers:

```ts no-extract
import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    include: ['@azx-pbc/axiom-runtime/lookup', '@azx-pbc/axiom-runtime/messages'],
  },
});
```

When the runtime resolves only under a wrapper, use Vite's nested dependency syntax to qualify
each subpath through that wrapper. List only the subpaths the wrapper you installed imports:
`@azx-pbc/axiom-react` imports `@azx-pbc/axiom-runtime/messages`; `@azx-pbc/axiom-web` imports
`@azx-pbc/axiom-runtime/cache` and `@azx-pbc/axiom-runtime/messages`; and
`@azx-pbc/axiom-builder` imports `@azx-pbc/axiom-runtime/lookup` and
`@azx-pbc/axiom-runtime/messages`. For example, a host using React, Web, and Builder:

```ts no-extract
import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    include: [
      '@azx-pbc/axiom-react > @azx-pbc/axiom-runtime/messages',
      '@azx-pbc/axiom-web > @azx-pbc/axiom-runtime/cache',
      '@azx-pbc/axiom-web > @azx-pbc/axiom-runtime/messages',
      '@azx-pbc/axiom-builder > @azx-pbc/axiom-runtime/lookup',
      '@azx-pbc/axiom-builder > @azx-pbc/axiom-runtime/messages',
    ],
  },
});
```

To force a fresh pre-bundle before the first browser load, start the dev server with
`vite --force`. Point `server.warmup.clientFiles` at the modules that import the runtime so Vite
transforms them before a browser asks for them. This recipe is development-only. Neither
`vite build`, `vite preview`, nor your deployed bundle runs the dependency optimizer, so
production needs no `optimizeDeps` configuration and no prewarm.
