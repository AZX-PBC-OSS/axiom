# Comparisons: how established form and rule systems are built

This page evaluates established form, validation, expression, and UI primitive libraries against five architectural questions that determine long-term maintainability:

1. **What is the artifact?** What gets authored, sealed at build time, and consumed at runtime.
2. **Where is the engine/UI boundary?** Which package evaluates rules and which renders controls.
3. **How does extensibility work?** Schema keywords, registries, plugins, component slots, or forks.
4. **How does it handle versioning and sealing?** How stored decisions stay reproducible across library upgrades.
5. **What fails in practice?** Known performance bottlenecks, upgrade pain points, or workarounds documented in public issues and migration guides.

External package versions and licenses below were checked on npm on **2026-11-24** (Axiom's row reflects `0.0.6`). Links point to primary docs and verified GitHub issues.

## Snapshot

| Project                                    | Version                               | License                          | Primary artifact                         |
| ------------------------------------------ | ------------------------------------- | -------------------------------- | ---------------------------------------- |
| JSON Forms                                 | 3.8.0                                 | MIT                              | JSON Schema + UI Schema (two documents)  |
| react-jsonschema-form (RJSF)               | 6.11.1                                | Apache-2.0                       | JSON Schema + `uiSchema`                 |
| SurveyJS Form Library                      | 3.2.7                                 | MIT                              | SurveyJS survey JSON                     |
| SurveyJS Creator                           | 3.2.7                                 | Proprietary (per-developer EULA) | Same survey JSON, authored visually      |
| Form.io (`formiojs` 4.x; 5.x `@formio/js`) | 4.21.7                                | MIT                              | Form.io component JSON + API resources   |
| React Hook Form                            | 7.92.0                                | MIT                              | None (React component code is the form)  |
| TanStack Form                              | 1.33.5                                | MIT                              | None (typed code definition is the form) |
| Formik                                     | 2.4.9                                 | Apache-2.0                       | None                                     |
| Conform                                    | 1.21.3                                | MIT                              | None (HTML form + server action)         |
| AJV                                        | 8.20.0                                | MIT                              | Compiled validator function              |
| Zod                                        | 4.6.7                                 | MIT                              | TypeScript schema object                 |
| Valibot                                    | 1.5.0                                 | MIT                              | TypeScript schema object                 |
| CEL (spec / cel-go)                        | spec                                  | Apache-2.0                       | Type-checked protobuf AST                |
| JSONata                                    | 2.2.2                                 | MIT                              | Expression source string                 |
| Rego / OPA                                 | OPA 1.0.0 (2024-12-20); npm SDK 2.0.0 | Apache-2.0                       | Policy bundle (modules + manifest)       |
| JSON Logic                                 | 2.0.5                                 | MIT                              | JSON rule object                         |
| React Aria                                 | 3.53.1                                | Apache-2.0                       | None (components and hooks)              |
| Radix Primitives                           | 1.3.1 (`react-dialog`)                | MIT                              | None (components)                        |
| Ark UI                                     | 5.40.1                                | MIT                              | None (components over Zag.js machines)   |
| Tripetto                                   | 4.5.1                                 | CC-BY-NC-ND-4.0 (npm metadata)   | Tripetto form definition                 |
| Axiom (this repo)                          | 0.0.6                                 | MIT                              | Single compiled, hashed artifact         |

## 1. Schema-driven form renderers

### 1.1 JSON Forms

- **Artifact:** Two documents: a JSON Schema for data and a UI Schema for layout (`Control`, `Layout`, `Rule`), joined at render time.
- **Boundary:** `@jsonforms/core` computes resolved schemas, paths, and validation state; separate framework packages (`@jsonforms/material-renderers`, `-vanilla`, Angular, Vue) render UI.
- **Extensibility:** Predicate-based renderer registry where each renderer registers a tester function `(uischema, schema, context) => rank`, and the highest rank wins ([custom renderers](https://jsonforms.io/docs/tutorial/custom-renderers)). This lets apps match arbitrary patterns (such as any integer field ending in `rating`) without editing schemas.
- **Versioning and sealing:** Lockstep package versions (3.8.0), with no document version field or compiled hash. Editing a schema in place immediately changes behavior on next load.
- **Failure modes:** Uses AJV with `allErrors: true`, `verbose: true`, `strict: false` ([validation docs](https://jsonforms.io/docs/validation)), coupling UI error text to AJV `ErrorObject` shapes. Default AJV setup requires `'unsafe-eval'` in CSP `script-src` ([#1498](https://github.com/eclipsesource/jsonforms/issues/1498)). Its docs note behavioral differences across React, Angular, and Vue renderers.
- **Takeaway for Axiom:** Predicate-ranked registries are flexible but impossible to statically verify against a schema. Axiom trades open predicate dispatch for a closed control vocabulary checked at compile time.

### 1.2 react-jsonschema-form (RJSF)

- **Artifact:** JSON Schema paired with `uiSchema` hints and a pluggable `validator` prop.
- **Boundary:** `@rjsf/core` manages traversal, state, and error mapping; theme packages (`@rjsf/mui`, `@rjsf/chakra-ui`, etc.) render elements; `@rjsf/utils` holds registry types.
- **Extensibility:** Name-keyed registries for `widgets`, `fields`, and `templates` addressed via `uiSchema` (`"ui:widget": "date"`), plus `ui:options`.
- **Versioning and sealing:** No schema version field; JSON Schema draft depends on the selected validator. v6 targets React >=18 while v7 beta targets React 19.2+ ([docs](https://rjsf-team.github.io/react-jsonschema-form/docs/)). Designed to generate UI for arbitrary JSON Schemas on the fly.
- **Failure modes:** Complex conditional schemas hit performance bottlenecks: large `anyOf` ([#3692](https://github.com/rjsf-team/react-jsonschema-form/issues/3692)), `if-then-else` ([#4051](https://github.com/rjsf-team/react-jsonschema-form/issues/4051)), and `lodash/isEqual` hotspots ([#4291](https://github.com/rjsf-team/react-jsonschema-form/issues/4291)). Legacy JSON Schema keywords like `dependencies` still influence renderer behavior.
- **Takeaway for Axiom:** Name-keyed widget maps are ergonomic but can drift between hosts. Axiom validates every control against its primitive at compile time so artifacts and renderers agree on field semantics.

### 1.3 SurveyJS Form Library

- **Artifact:** Proprietary-format survey JSON (`survey-core`) combining data shape, pages, panels, questions, choices, triggers, and expressions.
- **Boundary:** `survey-core` is framework-free (MIT) with React, Angular, and Vue UI packages. Creator, Dashboard, and PDF Generator are separate commercial products licensed per developer ([licensing](https://surveyjs.io/licensing)).
- **Extensibility:** `ComponentCollection.Instance.add({...})` registers specialized or composite question types in a process-global singleton ([specialized types](https://surveyjs.io/form-library/documentation/customize-question-types/create-specialized-question-types)). Because custom types exist only in runtime code, survey JSON is not self-contained.
- **Versioning and sealing:** Form Library and Creator release together (3.2.7), with no enforced document version in the JSON.
- **Failure modes:** Global registration splits concepts across runtime components and creator toolbox items ([survey-creator#4724](https://github.com/surveyjs/survey-creator/issues/4724)), and custom React content inside custom questions can miss async choice updates ([survey-library#3438](https://github.com/surveyjs/survey-library/issues/3438)).
- **Takeaway for Axiom:** SurveyJS validates separating runtime rendering from visual authoring, while showing how global component registries break JSON portability. Axiom's builder emits strictly closed metaschema documents that remain portable everywhere.

### 1.4 Form.io (`formiojs`)

- **Artifact:** Component tree JSON (`input`, `validate`, `logic`, `conditional`) combined with API resources. Acts as both renderer and SDK (`Formio.createForm(element, url)`) ([README](https://github.com/formio/formio.js)).
- **Boundary:** Renderer, builder, and SDK ship together (MIT); submission storage, roles, and workflows live in the commercial platform.
- **Extensibility:** Global `Components` registry subclassing base components, referenced by `type` in JSON.
- **Versioning and sealing:** No document version field. v4 is in maintenance mode and v5 moved to the `@formio/js` scope. Form semantics depend on server definitions and SDK versions.
- **Takeaway for Axiom:** Letting a renderer fetch its own definitions breaks offline execution and reproducibility. Axiom keeps artifact fetching in your app and verifies offline artifacts via `admitOfflineArtifact`.

## 2. Headless state layers

### 2.1 React Hook Form

- **Artifact:** Code only; `useForm()` provides `register`, `handleSubmit`, `formState`, and `control` with pluggable resolvers for Zod, Yup, AJV, and others ([README](https://github.com/react-hook-form/react-hook-form)).
- **Boundary:** State layer only. Uncontrolled DOM inputs by default, with `useController` for controlled inputs and proxy-based subscriptions on `formState`.
- **Extensibility:** Validation resolvers and custom controlled inputs.
- **Versioning and sealing:** Package semver only; record state lives in the DOM until submission.
- **Failure modes:** Mixing uncontrolled and controlled inputs can cause subtle validation/event bugs ([#1860](https://github.com/react-hook-form/react-hook-form/issues/1860)). Adopting React Compiler required significant fixes for `watch` ([#11910](https://github.com/react-hook-form/react-hook-form/issues/11910)), `useFormContext` ([#12618](https://github.com/react-hook-form/react-hook-form/issues/12618)), and compiler semantics ([#12298](https://github.com/react-hook-form/react-hook-form/issues/12298)).
- **Takeaway for Axiom:** Axiom stores canonical record values in an immutable JS store and verifies every React source module directly against React Compiler in `packages/react/src/__tests__/react-compiler.test.ts`.

### 2.2 TanStack Form

- **Artifact:** Typed form definition in code. `@tanstack/form-core` is framework-agnostic with adapters for React, Solid, Vue, and Svelte ([README](https://github.com/TanStack/form)).
- **Boundary:** Core manages field state, validation, and fine-grained subscriptions; framework adapters handle lifecycle.
- **Extensibility:** Composable field/form validators and modular adapters.
- **Versioning and sealing:** Package semver; forms are versioned with application deploys.
- **Failure modes:** Rapid API churn during pre-1.0 ([#1044](https://github.com/TanStack/form/issues/1044)) and array-field staleness bugs into 1.x ([#1729](https://github.com/TanStack/form/pull/1729)).
- **Takeaway for Axiom:** Axiom mirrors the framework-free core / thin adapter split in `@azx-pbc/axiom-builder` vs. `@azx-pbc/axiom-form-builder` and `@azx-pbc/axiom-react` vs. web/native renderers, while keeping form definitions in portable compiled artifacts.

### 2.3 Formik

- **Artifact:** Code only; React context (`FormikContext`) with `<Field>` and `useField`.
- **Boundary:** State management only.
- **Extensibility:** Custom `validate` callbacks, `FieldArray`, and `FastField`.
- **Versioning and sealing:** Package semver (last release 2.4.9).
- **Failure modes:** Context-wide updates cause re-render bottlenecks on large forms ([#2335](https://github.com/jaredpalmer/formik/issues/2335), [#3532](https://github.com/jaredpalmer/formik/issues/3532)).
- **Takeaway for Axiom:** Axiom enforces per-binding subscriptions with render isolation tests and benchmarks (`test/performance`) so a keystroke re-renders only affected bindings.

### 2.4 Conform

- **Artifact:** HTML `<form>` paired with a Standard Schema validator and server actions ([README](https://github.com/edmundhung/conform)).
- **Boundary:** Submission protocol and error mapping; schema library validates; server acts as authority.
- **Extensibility:** Standard Schema adapters, intent buttons, and UI integrations.
- **Versioning and sealing:** Package semver; submissions are produced and validated server-side.
- **Failure modes:** Tied to web HTML forms and server round-trips, making it unsuitable for React Native or offline devices.
- **Takeaway for Axiom:** Axiom achieves the same server-authoritative safety while also running identical compiled artifacts offline on web and mobile clients.

## 3. Schema and validation

### 3.1 JSON Schema 2020-12

- **Artifact:** JSON document declaring a dialect via `$schema`, organized into vocabularies ([spec page](https://json-schema.org/draft/2020-12)).
- **Boundary:** Data validation only; layout, access control, deferred rules, and evaluation reports are left to external tools.
- **Extensibility:** Custom keywords are permitted, and conforming validators silently ignore unknown keywords, causing silent semantic drift across implementations.
- **Versioning and sealing:** `$schema` and `$id` carry no content digest, and keywords like `format` behave differently depending on annotation vs. assertion mode.
- **Takeaway for Axiom:** Axiom uses a closed metaschema that rejects unknown keys at compile time and seals every artifact with `exprVersion` and a canonical digest.

### 3.2 AJV

- **Artifact:** Compiles JSON Schema (draft-04 through 2020-12, JTD) into generated JS functions or standalone modules ([README](https://github.com/ajv-validator/ajv)).
- **Boundary:** Validation only, returning `ErrorObject[]`.
- **Extensibility:** `addKeyword`, `addFormat`, and `addVocabulary` extend validation locally in one process.
- **Versioning and sealing:** Standalone precompiled output provides CSP-safe sealing.
- **Failure modes:** AJV's security docs warn that schemas must be trusted like code, compilation can overflow the stack, `pattern` risks ReDoS, `allErrors` is unsafe in production, and browser compilation requires `'unsafe-eval'` ([security](https://ajv.js.org/security.html)). Also experienced slower compilation in v8 ([#1386](https://github.com/ajv-validator/ajv/issues/1386)) and a long-lived `uri-js` CVE ([#1978](https://github.com/ajv-validator/ajv/issues/1978)).
- **Takeaway for Axiom:** Axiom avoids runtime codegen and `eval` completely, uses `@cfworker/json-schema` with bounded JSON depth and expression cost limits (`test/security/resource-abuse.test.ts`), and operates safely under strict CSP on untrusted schemas.

### 3.3 Zod

- **Artifact:** TypeScript-first schema value with `z.infer` type derivation (v4 major rewrite: [release notes](https://zod.dev/v4)).
- **Boundary:** Parsing and validation only.
- **Extensibility:** `.refine()`, `.transform()`, `.pipe()`, and Standard Schema (`~standard.version: 1`, [spec](https://standardschema.dev)).
- **Versioning and sealing:** Package semver; schemas live in TypeScript code and cannot be authored as portable JSON or shipped to non-TS runtimes.
- **Failure modes:** Default error strings are vendor-owned unless overridden everywhere.
- **Takeaway for Axiom:** Axiom stores all user-facing messages as keys in the artifact's ICU message catalog so validation copy belongs to the schema and app.

### 3.4 Valibot

- **Artifact:** Modular TypeScript schema functions designed for tree-shaking (1.5.0, MIT).
- **Boundary:** Validation only.
- **Extensibility:** Composable pipelines (`pipe`, `object`, `union`) with Standard Schema support.
- **Versioning and sealing:** Package semver; schemas live in code.
- **Failure modes:** Smaller bundles require fine-grained imports, and validation still excludes layout, access, and reporting.
- **Takeaway for Axiom:** Because Metro does not tree-shake like web bundlers, Axiom achieves narrow client footprints through explicit subpath exports and measured bundle budgets (`ENTRY_BUDGETS` in `tools/verify-package-size.ts`).

## 4. Rule and expression languages

### 4.1 CEL

- **Artifact:** Source expression, canonical protobuf AST, static type checker, and linear-time, non-Turing-complete evaluator with perpetual AST wire compatibility ([cel-spec](https://github.com/google/cel-spec)).
- **Boundary:** Embeddable evaluator; the host provides variables and functions.
- **Extensibility:** Host-registered custom functions and types (which reduce cross-host conformance, as detailed in `docs/adr/0001-axiom-expr-not-cel.md`).
- **Versioning and sealing:** Sealed protobuf AST.
- **Failure modes:** Standard CEL types lack exact decimals, scaled money with currency, civil dates, and four-valued logic (`UNKNOWN`/`DEFERRED`).
- **Takeaway for Axiom:** Axiom adopts CEL's sealed AST and non-Turing-complete discipline while adding exact decimals, money, civil dates, and four-valued logic natively.

### 4.2 JSONata

- **Artifact:** Query and transformation expression string evaluated against JSON.
- **Boundary:** Standalone library (`jsonata(expr).evaluate(data)`).
- **Extensibility:** User-defined functions, lambdas, closures, and embedding guardrails ([programming guide](https://docs.jsonata.org/programming)).
- **Versioning and sealing:** Source strings only; no compiled artifact or hash.
- **Failure modes:** Turing-complete with recursion and IEEE 754 binary floats (`0.1` is a double), creating termination and financial precision risks.
- **Takeaway for Axiom:** Axiom expressions are strictly total (no recursion, bounded AST/evaluation budgets) and use exact 34-digit decimal arithmetic.

### 4.3 Rego / OPA

- **Artifact:** Policy modules compiled into signed, versioned bundles evaluated against `input` and `data`.
- **Boundary:** Policy decision point; the host application enforces results.
- **Extensibility:** Built-in functions, custom Go built-ins, and external data.
- **Versioning and sealing:** Versioned bundles; OPA 1.0 (2024-12-20) made `if` and `contains` mandatory ([upgrade guide](https://www.openpolicyagent.org/docs/v0-upgrade)).
- **Failure modes:** The OPA 1.0 syntax change broke existing policies and required migration guides and pins ([HashiCorp](https://support.hashicorp.com/hc/en-us/articles/43942069326483), [IBM](https://www.ibm.com/support/pages/opa-policy-evaluations-fail-errors-if-keyword-required-rule-body-and-contains-keyword-required-partial-set-rules)).
- **Takeaway for Axiom:** `exprVersion` and the answer lock (`tools/expr-lock.ts`) prevent silent semantic drift and keep older evaluators running for retained artifacts. OPA's `opa check --v0-v1` is a useful model for future migration tooling.

### 4.4 JSON Logic

- **Artifact:** JSON object encoding an operator tree (`jsonLogic.apply(rule, data)`) ([README](https://github.com/jwadhams/json-logic-js)).
- **Boundary:** Minimal evaluator with no schema, types, or UI.
- **Extensibility:** Global `add_operation` mutation.
- **Versioning and sealing:** Unversioned JSON relying on JavaScript type coercion.
- **Failure modes:** Global operator mutation causes cross-rule conflicts, numbers are binary doubles, and misspelled fields silently evaluate as falsy instead of failing at compile time.
- **Takeaway for Axiom:** Static compilation turns typos into `UNKNOWN_IDENTIFIER` errors with suggestions before a schema ever ships.

## 5. Builders

### 5.1 SurveyJS Creator

- **Artifact:** Visual editor mutating the same survey JSON consumed by SurveyJS Form Library.
- **Boundary:** React UI plus `survey-creator-core`.
- **Extensibility:** Property grids, toolbox items, custom question types, and themes.
- **Versioning and sealing:** Commercial per-developer subscription releasing alongside Form Library (3.2.7).
- **Takeaway for Axiom:** Confirms the value of separating headless authoring state (`@azx-pbc/axiom-builder`, MIT) from UI shells (`@azx-pbc/axiom-form-builder`), while using serializable `AuthoringCommand` actions so apps can swap editors cleanly.

### 5.2 Tripetto

- **Artifact:** Conversational form definition consumed by framework-specific runners.
- **Boundary:** Separate builder and runner packages.
- **Extensibility:** Custom blocks and runner skins.
- **Versioning and sealing:** npm metadata for `tripetto@4.5.1` and `@tripetto/builder@6.2.1` declares **CC-BY-NC-ND-4.0** (non-commercial, no derivatives).
- **Takeaway for Axiom:** Incompatible with Axiom's `MIT` license and `MIT OR Apache-2.0` dependency policy (`AGENTS.md`).

### 5.3 Form.io builder

- **Artifact:** Embedded builder emitting Form.io component JSON stored on the Form.io platform.
- **Boundary:** Bundled with the renderer; backed by the Form.io API.
- **Versioning and sealing:** Unversioned component JSON; v4 maintenance-only, v5 renamed to `@formio/js`.
- **Takeaway for Axiom:** Keeping `@azx-pbc/axiom-builder` headless and framework-free preserves undo history, diffing, validation, and preview across any custom editor UI.

## 6. Accessibility-first primitives

### 6.1 React Aria

- **Artifact:** Hooks (`react-aria`), state (`react-stately`), and unstyled components (`react-aria-components`) for 50+ widgets, Apache-2.0 ([docs](https://react-spectrum.adobe.com/react-aria/react-aria-components.html)).
- **Boundary:** Widget behavior and ARIA attributes; styling and form orchestration belong to your app.
- **Extensibility:** Slots, contexts, and hooks.
- **Failure modes:** Stops at widget accessibility; form-level error summaries, step announcements, withheld-value descriptions, and row identities must be built separately.
- **Takeaway for Axiom:** `@azx-pbc/axiom-react` fills that form-level layer (`controlId`, `descriptionId`, `errorId`, `aria-invalid`, `aria-required`, status announcements; `test/a11y/field-relations.test.tsx`), letting apps drop React Aria or Radix widgets inside control slots.

### 6.2 Radix Primitives

- **Artifact:** Unstyled, independently versioned React primitives (`@radix-ui/react-dialog` 1.3.1, MIT).
- **Boundary:** Widget behavior and ARIA; styled via `className`/`data-*` and composed with `asChild`.
- **Extensibility:** `asChild` and slots.
- **Failure modes:** Prop merging with `asChild` and wiring form-wide IDs/errors fall on the integrating app.
- **Takeaway for Axiom:** Radix fits inside a control slot. `ControlComponentProps` hands each slot `controlId`, `descriptionId`, `errorId`, `field`, `value`, `setValue`, `trySetValue`, `error`, `required`, `disabled`, `readOnly`, `mayWrite`, `locale`, `options`, and `constraints` so widget primitives wire in cleanly.

### 6.3 Ark UI

- **Artifact:** Unstyled components over Zag.js state machines for React, Solid, Vue, and Svelte (5.40.1, MIT).
- **Boundary:** State machines own interaction; framework adapters render; your app styles.
- **Extensibility:** Component composition and machine configuration.
- **Failure modes:** Orthogonal to form records, rule evaluation, and signature verification.
- **Takeaway for Axiom:** Mirrors Axiom's cross-platform parity pattern: one platform-neutral `RenderNode` walk in `@azx-pbc/axiom-react` driving both `@azx-pbc/axiom-web` and `@azx-pbc/axiom-native` (with 9-locale copy parity enforced by `test/a11y/copy-parity.test.ts`).

## 7. Cross-cutting takeaways

1. **Unified closed contract:** JSON Schema covers data only, forcing form libraries to bolt on ad-hoc layout, access, and message layers. Axiom unifies them in one closed metaschema checked at compile time.
2. **Static checkability vs. open predicates:** Predicate registries (JSON Forms) are flexible; closed control registries (Axiom) let the compiler guarantee every declared field has a valid renderer before shipping.
3. **No runtime `eval`:** Avoiding JS codegen eliminates `'unsafe-eval'` CSP issues and protects against untrusted or AI-authored schemas.
4. **Sealed artifacts and answer locks:** Sealing `exprVersion`, `behaviorHash`, and corpus answers prevents silent behavioral drift across upgrades.
5. **Headless authoring avoids lock-in:** Shipping `@azx-pbc/axiom-builder` as an MIT headless store lets apps swap visual editors while keeping undo, diff, and validation intact.
6. **Form-level accessibility:** Widget libraries handle single controls; `@azx-pbc/axiom-react` owns cross-field accessibility relations, error summaries, and access states.

## 8. Summary matrix

| System                   | Patterns to adopt                                                | Pitfalls to avoid                                                    | How Axiom differs                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON Forms               | Conceptual rank/tester ergonomics for custom rendering           | Open predicates that bypass compile-time schema checks               | `ControlComponents` keys by `Control \| 'signature' \| 'media'` (`packages/web/src/controls/shared.tsx:59`); computed/masked fields disallow unsafe custom overrides (`canCustom`) |
| RJSF                     | Separate registry seams (`widgets`, `fields`, `templates`)       | Legacy draft quirks (`dependencies`) and untyped global defaults     | Compiler validates every control against `CONTROLS_BY_PRIMITIVE` (`packages/compiler/src/schema/controls.ts`)                                                                      |
| SurveyJS                 | Separating runtime library from visual builder                   | Global component registries that break JSON portability              | Builder emits strictly valid closed-metaschema documents with no runtime global registration                                                                                       |
| Form.io                  | Integrated builder + renderer demos                              | SDK fetching its own schema definitions                              | Fetching stays in your app; `admitOfflineArtifact` verifies hashes and pins offline                                                                                                |
| React Hook Form          | Fine-grained per-field subscriptions                             | DOM as source of truth; uncontrolled/controlled mixing bugs          | Immutable values in `FormStore`; React Compiler verified; render isolation tested and benchmarked                                                                                  |
| TanStack Form            | Framework-free core + thin adapters; field subscriptions         | Code-only form definitions                                           | `@azx-pbc/axiom-builder` (headless) vs. `@azx-pbc/axiom-form-builder` (UI) over serializable schemas                                                                               |
| Formik                   | Minimal context ergonomics for small forms                       | Whole-form re-renders on every keystroke                             | `useField` subscribes per binding so keystrokes update only affected fields                                                                                                        |
| Conform                  | Server-authoritative validation; Standard Schema interop         | Requiring server round-trips for every evaluation                    | Same artifact evaluates offline on devices and authoritatively on servers                                                                                                          |
| JSON Schema 2020-12      | Clear separation of schema vocabularies                          | `format` ambiguity; silently ignoring unknown keywords               | Closed metaschema rejecting every unknown property with path diagnostics                                                                                                           |
| AJV                      | Precompilation for CSP safety; strict mode                       | Runtime codegen (`unsafe-eval`); unsafe `allErrors`                  | Pure schema walk, no `eval`, bounded depth/cost budgets, closed diagnostic catalog                                                                                                 |
| Zod / Valibot            | Parse-don't-validate boundaries; Standard Schema interop         | Coupling user-facing copy to validator error strings                 | Message keys resolved from the artifact's ICU catalog; runtime ships no hardcoded English                                                                                          |
| CEL                      | Sealed AST, linear time, non-Turing-complete conformance suite   | Missing decimals, money, civil dates, and four-valued outcomes       | Expr v1 builds all four into `spec/semantics/expr-v1.md`, corpus vectors, and the answer lock                                                                                      |
| JSONata                  | Embedding guardrails and functional core                         | Turing completeness and IEEE 754 binary floats                       | Total expressions, 34-digit decimals, cost budgets, no recursion                                                                                                                   |
| Rego                     | Versioned bundles and migration CLI tooling                      | Breaking syntax updates without artifact versioning                  | `exprVersion` per artifact, retained v1 evaluator, sealed answer lock                                                                                                              |
| JSON Logic               | Compact mental model for simple predicates                       | Global operator mutation, JS coercion, silent typos                  | Closed built-in set; typos fail at compile time with `UNKNOWN_IDENTIFIER` suggestions                                                                                              |
| React Aria / Radix / Ark | Unstyled primitives, slots, `data-*` states, hook escape hatches | Expecting widget primitives to manage form-level relations or access | `field.a11y` owns IDs and ARIA flags; `renderErrorSummary` owns focusable summaries                                                                                                |

## 9. Sources

All retrieved 2026-11-24.

| Topic                                        | Reference                                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON Forms renderer/testers, validation, CSP | <https://jsonforms.io/docs/tutorial/custom-renderers>, <https://jsonforms.io/docs/validation>, <https://github.com/eclipsesource/jsonforms/issues/1498>                                        |
| RJSF docs, versions, JSON Schema caveats     | <https://rjsf-team.github.io/react-jsonschema-form/docs/>, <https://rjsf-team.github.io/react-jsonschema-form/docs/json-schema/>, issues 3692/4051/4291                                        |
| SurveyJS licensing and custom types          | <https://surveyjs.io/licensing>, <https://surveyjs.io/form-library/documentation/customize-question-types/create-specialized-question-types>, issues survey-creator#4724 / survey-library#3438 |
| Form.io renderer, SDK, v5 namespace          | <https://github.com/formio/formio.js>                                                                                                                                                          |
| Tripetto license                             | npm registry metadata for `tripetto@4.5.1`, `@tripetto/builder@6.2.1`                                                                                                                          |
| RHF, TanStack, Formik, Conform               | Repositories and issues 11910/12298/12618, TanStack #1044/#1729, Formik #2335/#3532                                                                                                            |
| JSON Schema 2020-12                          | <https://json-schema.org/draft/2020-12>                                                                                                                                                        |
| AJV drafts, security, CSP                    | <https://github.com/ajv-validator/ajv>, <https://ajv.js.org/security.html>                                                                                                                     |
| Zod 4, Valibot, Standard Schema              | <https://zod.dev/v4>, npm `valibot@1.5.0`, <https://standardschema.dev>                                                                                                                        |
| CEL spec and AST guarantee                   | <https://github.com/google/cel-spec>                                                                                                                                                           |
| JSONata semantics and guardrails             | <https://docs.jsonata.org/programming>                                                                                                                                                         |
| OPA 1.0 breaking changes                     | <https://www.openpolicyagent.org/docs/v0-upgrade>, HashiCorp/IBM support notes                                                                                                                 |
| JSON Logic                                   | <https://github.com/jwadhams/json-logic-js>                                                                                                                                                    |
| React Aria, Radix, Ark                       | <https://react-spectrum.adobe.com/react-aria/react-aria-components.html>, Radix and Ark repositories                                                                                           |
