# Comparisons: how the established systems are built

Every project in the space gets the same five questions. Each answer ends in what Axiom should
copy, avoid or already does differently, not in a recommendation to adopt. The five questions are
the ones that decide whether a form system is adoptable for seven years:

1. **What is the artifact?** The thing an author writes, a build seals, and a runtime consumes.
2. **Where is the engine/UI boundary?** Which package decides a value, and which only paints it.
3. **How is extensibility offered?** A schema keyword, a registry entry, a plugin, a slot, or a
   fork.
4. **How does it version and seal?** What prevents a stored answer from silently changing when
   the library is upgraded.
5. **What fails in practice?** Where a working form turns slow, breaks on upgrade, or needs a
   workaround. Each answer cites the filed issue or the migration note.

Every external project version and licence below was read from the npm registry on **2026-11-24**
(Axiom's row reflects `0.0.6`); every project claim links to the page that states it, and every
issue number was confirmed through the GitHub API before it was written here. Where a claim is an
inference from the code Axiom ships, it names the file.

## The snapshot

| Project                                       | Version read                          | Licence                          | The artifact it owns                       |
| --------------------------------------------- | ------------------------------------- | -------------------------------- | ------------------------------------------ |
| JSON Forms                                    | 3.8.0                                 | MIT                              | JSON Schema + UI Schema (two documents)    |
| react-jsonschema-form (RJSF)                  | 6.11.1                                | Apache-2.0                       | JSON Schema + `uiSchema`                   |
| SurveyJS Form Library                         | 3.2.7                                 | MIT                              | SurveyJS survey JSON                       |
| SurveyJS Creator                              | 3.2.7                                 | Proprietary (per-developer EULA) | the same survey JSON, authored visually    |
| Form.io (`formiojs` 4.x; 5.x as `@formio/js`) | 4.21.7                                | MIT                              | Form.io component JSON + API resources     |
| React Hook Form                               | 7.92.0                                | MIT                              | none — the React form is the artifact      |
| TanStack Form                                 | 1.33.5                                | MIT                              | none — the form definition is the artifact |
| Formik                                        | 2.4.9                                 | Apache-2.0                       | none                                       |
| Conform                                       | 1.21.3                                | MIT                              | none; the HTML form + server action        |
| AJV                                           | 8.20.0                                | MIT                              | a compiled validator function              |
| Zod                                           | 4.6.7                                 | MIT                              | a TypeScript schema value                  |
| Valibot                                       | 1.5.0                                 | MIT                              | a TypeScript schema value                  |
| CEL (spec / cel-go)                           | spec                                  | Apache-2.0                       | a type-checked protobuf AST                |
| JSONata                                       | 2.2.2                                 | MIT                              | an expression source string                |
| Rego / OPA                                    | OPA 1.0.0 (2024-12-20); npm SDK 2.0.0 | Apache-2.0                       | a bundle (modules + manifest)              |
| JSON Logic                                    | 2.0.5                                 | MIT                              | a JSON rule value                          |
| React Aria                                    | 3.53.1                                | Apache-2.0                       | none — components and hooks                |
| Radix Primitives                              | 1.3.1 (`react-dialog`)                | MIT                              | none — components                          |
| Ark UI                                        | 5.40.1                                | MIT                              | none — components over Zag.js machines     |
| Tripetto                                      | 4.5.1                                 | CC-BY-NC-ND-4.0 (npm metadata)   | Tripetto form definition                   |
| Axiom (this tree)                             | 0.0.6                                 | MIT                              | one compiled, hashed artifact              |

## 1. Schema-driven form renderers

### 1.1 JSON Forms

- **Contract.** Two documents: a JSON Schema describing data, and a UI Schema describing layout
  (`Control`, `Layout`, `Rule` elements). The two are joined at render time by a renderer set.
- **Boundary.** Core (`@jsonforms/core`) computes the resolved schema, the data path and the
  validation state; each renderer set (`@jsonforms/material-renderers`, `-vanilla`, Angular, Vue)
  paints. The core is UI-framework-neutral and the renderer sets are separate packages.
- **Extensibility.** A renderer **registry keyed by a tester**: each renderer registers a function
  of `(uischema, schema, context)` that returns a rank, and the highest rank wins
  ([custom renderers](https://jsonforms.io/docs/tutorial/custom-renderers)). That is a predicate
  dispatch, not a name lookup. It lets a host claim "any integer whose path ends in `rating`"
  without changing the schema, and it makes the custom-renderer path a first-class, documented,
  testable surface.
- **Versioning and sealing.** The packages version in lockstep (3.8.0). There is no version member
  in either document and no hash of a compiled form. A schema edited in place is simply a
  different form the next time the page loads.
- **Failure modes.** Validation is AJV with `allErrors: true`, `verbose: true`, `strict: false`
  ([validation docs](https://jsonforms.io/docs/validation)), so the error objects a host renders
  are AJV's `ErrorObject` shape — the host's error text is coupled to AJV's message wording and
  vendor. Its default AJV instance requires `'unsafe-eval'` in `script-src`; that has been open
  since 2019 with 38 comments ([#1498](https://github.com/eclipsesource/jsonforms/issues/1498)).
  The project itself warns that "there are large implementation differences between the offered
  React, Angular and Vue renderer sets" — one conceptual model, three behavioural surfaces.
- **For Axiom.** The tester/rank registry is more powerful than Axiom's control map and it is
  where JSON Forms' extension quality comes from. It is also untypeable in the way Axiom needs:
  a predicate can claim a shape the compiler never admitted. Axiom trades that for a closed
  vocabulary the compiler can refuse at build time.

### 1.2 react-jsonschema-form (RJSF)

- **Contract.** JSON Schema plus a `uiSchema` of presentation hints; a `validator` prop supplies
  the JSON Schema implementation.
- **Boundary.** `@rjsf/core` owns traversal, state and error mapping; themes (`@rjsf/mui`,
  `@rjsf/chakra-ui`, …) own elements; `@rjsf/utils` holds the registry types.
- **Extensibility.** A registry of `widgets`, `fields` and `templates`, addressed by strings in
  `uiSchema` (`"ui:widget": "date"`), plus `ui:options` passed through to the widget. It is a
  **name-keyed registry with a global default**, not a predicate.
- **Versioning and sealing.** No version member in the schema; the draft is whatever the chosen
  validator accepts. v6 is stable and v7 is in beta; v7 requires React 19.2+ while v6 declares
  React >=18 ([docs](https://rjsf-team.github.io/react-jsonschema-form/docs/)). The project's own
  philosophy is "generate a form for any data, sight unseen" — which is the opposite of Axiom's
  premise that the document is the decision contract.
- **Failure modes.** Conditional schemas are the expensive path: "Terrible performance with big
  anyOf field" ([#3692](https://github.com/rjsf-team/react-jsonschema-form/issues/3692), 23
  comments), "Performance problems with if-then-else"
  ([#4051](https://github.com/rjsf-team/react-jsonschema-form/issues/4051), open since 2024) and a
  deep-equality hotspot in `lodash/isEqual`
  ([#4291](https://github.com/rjsf-team/react-jsonschema-form/issues/4291)). The docs also state
  that `dependencies` support is "from an earlier draft of JSON Schema (note that this is not part
  of the latest JSON Schema spec)" — a schema-language feature that no longer exists in 2020-12
  still shapes the renderer.
- **For Axiom.** RJSF proves that name-keyed widget registries are easy to adopt and easy to
  drift: two hosts can render the same schema differently and neither is wrong. Axiom's control
  hint is closed by the compiler, so the artifact and the renderer cannot disagree about what
  `money` means.

### 1.3 SurveyJS Form Library

- **Contract.** A survey JSON model (`survey-core`) with its own vocabulary: pages, panels,
  questions, choices, triggers, expressions. It is **not** JSON Schema; it is a UI-and-behaviour
  document that also carries the data shape.
- **Boundary.** `survey-core` is a framework-free model (MIT); `survey-react-ui`, `-angular`,
  `-vue` paint it. The Creator, Dashboard and PDF Generator are separate, **proprietary**
  products licensed per developer
  ([licensing](https://surveyjs.io/licensing)).
- **Extensibility.** `ComponentCollection.Instance.add({...})` registers a custom question type
  into a **process-global singleton**, either as a specialised type (preconfigured built-in) or a
  composite type (nested questions)
  ([specialized types](https://surveyjs.io/form-library/documentation/customize-question-types/create-specialized-question-types)).
  There is no schema keyword for it: the type exists only when that module has run, so the JSON
  alone is not the contract.
- **Versioning and sealing.** Form Library and Creator are on the same release train today
  (3.2.7), but the survey JSON carries no enforced document version of its own. Custom question
  types are code, so a survey that uses one cannot be validated or rendered by a different host
  without that registration.
- **Failure modes.** The registry-plus-JSON split confuses even integrators: a user asking how to
  fix a field name on a custom question was told the concept they wanted was a _toolbox item_, not
  a component ([survey-creator#4724](https://github.com/surveyjs/survey-creator/issues/4724)).
  Custom React content inside a custom question was not reactive when server choices arrived
  ([survey-library#3438](https://github.com/surveyjs/survey-library/issues/3438)). The licence
  split is the structural fact: the free part is the renderer, the product is the builder.
- **For Axiom.** SurveyJS is the closest commercial analogue of Axiom's level 6 + 7 split, and it
  demonstrates both halves: a free runtime with a proprietary builder is a viable business, and a
  builder that registers types globally makes the authored JSON non-portable. Axiom's builder
  emits a document that compiles only against the closed metaschema, so a draft is portable by
  construction.

### 1.4 Form.io (`formiojs`)

- **Contract.** Form.io component JSON — a tree of components with `input`, `validate`, `logic`,
  `conditional` members — plus resources and submissions served by the Form.io API. The library
  is a renderer _and an SDK_: `Formio.createForm(element, 'https://examples.form.io/example')`
  fetches the form definition from a server
  ([README](https://github.com/formio/formio.js)).
- **Boundary.** Renderer, builder and SDK ship in one MIT package; the platform (submissions,
  roles, workflows) is the commercial service. The boundary is therefore not "engine vs UI" but
  "client vs Form.io's backend".
- **Extensibility.** Component types registered in a global `Components` registry; custom
  components subclass a base component and are addressed by `type` in JSON.
- **Versioning and sealing.** No document version member. v4 is in maintenance mode ("only bug
  fixes and security updates") and v5 moved the package to `@formio/js` — a namespace migration
  every consumer must perform. A form's meaning is entangled with the server's component
  definitions and the SDK's version.
- **For Axiom.** The cautionary tale is the SDK: once the renderer can fetch its own definition,
  offline and determinism are gone, and the form is only reproducible against one service. Axiom's
  boundary is explicit that fetching the artifact is the host's job
  (`docs/architecture/boundaries.md`), which is why the offline admission path exists.

## 2. Headless state layers

### 2.1 React Hook Form

- **Contract.** No artifact; the form is code. `useForm()` returns `register`, `handleSubmit`,
  `formState` and `control`; a resolver adapts Yup, Zod, AJV, Joi or Superstruct
  ([README](https://github.com/react-hook-form/react-hook-form)).
- **Boundary.** The library is the state layer only. Inputs are **uncontrolled by default**
  (`register` wires refs and events), and `useController` is the controlled escape hatch.
  `formState` is a subscription proxy so a keystroke does not re-render every consumer.
- **Extensibility.** A resolver is the extension seam: validation is delegated to a schema
  library, and the library never learns the shape. UI is entirely the host's.
- **Versioning and sealing.** Package semver only. The record is whatever the DOM holds at submit
  time.
- **Failure modes.** The uncontrolled-by-default model is a performance win and a correctness
  hazard when a controlled component is mixed in: "onChange not firing on controlled input with
  failed validation" ([#1860](https://github.com/react-hook-form/react-hook-form/issues/1860)).
  React Compiler was a real integration problem: `watch` did not work under the compiler
  ([#11910](https://github.com/react-hook-form/react-hook-form/issues/11910)), `useFormContext`
  did not re-render ([#12618](https://github.com/react-hook-form/react-hook-form/issues/12618)),
  and the maintainers had to define correct compiler behaviour
  ([#12298](https://github.com/react-hook-form/react-hook-form/issues/12298)). All were resolved,
  but the pattern is instructive: a library whose state lives in refs and DOM nodes has to be
  re-proven when the compiler changes what a render means.
- **For Axiom.** Axiom's store holds the record as values, not as DOM nodes, and every source
  module is compiled by the React Compiler in
  `packages/react/src/__tests__/react-compiler.test.ts`. That removes the class of bug RHF spent a
  year on, at the cost of owning the state layer.

### 2.2 TanStack Form

- **Contract.** No artifact; a typed form definition in code. `@tanstack/form-core` is
  framework-agnostic; React/Solid/Vue/Svelte adapters bind it
  ([README](https://github.com/TanStack/form)).
- **Boundary.** Core owns field state, validation orchestration and subscriptions; adapters own
  framework lifecycle. Field-level subscribers mean a keystroke re-renders the field, not the
  form.
- **Extensibility.** Validators are functions per field/form; the core is designed for
  composition ("extensible modular architecture").
- **Versioning and sealing.** Package semver; the form definition is code, so the artifact is the
  deploy.
- **Failure modes.** The RC phase carried a long list of breaking changes
  ([#1044](https://github.com/TanStack/form/issues/1044)) and array-field staleness was still being
  fixed at 1.x (`fix(form-core): fix fields being stale on array changes`,
  [#1729](https://github.com/TanStack/form/pull/1729)). That is normal for a young library; it is
  also why a document contract with a version and a hash is worth more than a good API.
- **For Axiom.** The core/adapter split is exactly Axiom's builder (level 6) vs form-builder
  (level 7), and `@azx-pbc/axiom-react` vs the renderers. Copy the split; do not copy "the form is
  code" — Axiom's whole claim is that the decision is in a portable artifact.

### 2.3 Formik

- **Contract.** No artifact; a React context (`FormikContext`) plus `<Field>`/`useField`.
- **Boundary.** State layer; UI is the host's.
- **Extensibility.** `validate` functions, `FieldArray`, `FastField`; no schema contract.
- **Versioning and sealing.** Package semver; last release 2.4.9.
- **Failure modes.** Context-wide subscription is the known ceiling: "Bad Performance on Large
  Forms (FastField Rerendering when it Shouldn't Be)"
  ([#2335](https://github.com/jaredpalmer/formik/issues/2335), open since 2020) and a proposal to
  adopt React 18 transitions to fix "its most major issue"
  ([#3532](https://github.com/jaredpalmer/formik/issues/3532), open since 2022). A perf fix that
  requires a React version is not a fix a library can schedule.
- **For Axiom.** This is the failure Axiom's `render-budget` and `test/performance` React fixtures exist to
  prevent: the property is "one keystroke re-renders the bindings its rules read, not the tree",
  and it is asserted, not hoped for.

### 2.4 Conform

- **Contract.** No artifact; a `<form>` plus a `schema` (Standard Schema), progressively enhanced
  and submitted through a server action
  ([README](https://github.com/edmundhung/conform)).
- **Boundary.** The library owns the form submission protocol and error plumbing; validation is
  the schema library's; the server is the authority.
- **Extensibility.** Standard Schema input, intent buttons, UI-library integrations.
- **Versioning and sealing.** Package semver; the submission is the artifact, produced by the
  server.
- **Failure modes.** The model assumes the web platform: HTML forms and server actions. That is a
  strength for a Next.js/Remix app and a non-starter for React Native or an offline device. Its
  correctness claim depends on the server being in the loop.
- **For Axiom.** Conform is the best statement of the opposite trade: put the authority on the
  server and make the client a progressive enhancement. Axiom puts the decision in a sealed
  artifact that both sides can evaluate, and requires the server to re-derive what it acts on
  (`docs/architecture/boundaries.md` §"The lifecycle of one interaction").

## 3. Schema and validation

### 3.1 JSON Schema 2020-12

- **Contract.** A schema is a JSON document; the dialect is named by `$schema`. 2020-12 was
  published 2022-06-16 and split into vocabularies (core, applicator, validation, unevaluated,
  format-annotation, format-assertion, content, meta-data)
  ([spec page](https://json-schema.org/draft/2020-12)).
- **Boundary.** A schema describes data. It says nothing about layout, access, deferred checks or
  a report. Every form product in this page invents the rest.
- **Extensibility.** Custom keywords are allowed but not interoperable: an unknown keyword is
  ignored by a conforming validator, which means a form built on one silently loses it in another.
  This is the deepest reason Axiom owns a closed metaschema instead of adopting JSON Schema as its
  document language.
- **Versioning and sealing.** `$schema` names a dialect; `$id` names a schema; neither is a hash
  and neither pins behaviour. The `format` split is the clearest example: a schema alone does not
  tell you whether `format: "email"` asserts or merely annotates.
- **For Axiom.** Axiom's artifact carries `exprVersion` and the canonical digest, and the runtime
  refuses an artifact it does not understand. That is a stronger version claim than `$schema`
  because it is checked at the boundary rather than hoped for by the validator.

### 3.2 AJV

- **Contract.** Compiles a schema into a JavaScript validation function (code generation), or
  emits standalone source ahead of time. Supports draft-04/06/07/2019-09/2020-12 and JTD
  ([README](https://github.com/ajv-validator/ajv)).
- **Boundary.** A validator, not a form engine. It returns `ErrorObject[]`; the host maps them.
- **Extensibility.** `addKeyword`, `addFormat`, `addVocabulary`; powerful, and each one is a
  semantic extension the next validator may not share.
- **Versioning and sealing.** A compiled function is the artifact; standalone output is the only
  seal (and the only CSP-safe path).
- **Failure modes.** AJV's own security page is the best evidence in this document: schemas are
  "trusted as your application code"; compilation "can cause stack overflow"; `pattern` can be
  ReDoS; "Do NOT use allErrors in production"; and browser use requires `'unsafe-eval'` in
  `script-src` ([security](https://ajv.js.org/security.html)). Compilation is also slower than v6
  in the code-generation model ([#1386](https://github.com/ajv-validator/ajv/issues/1386)), and a
  transitive `uri-js` CVE stayed open for years
  ([#1978](https://github.com/ajv-validator/ajv/issues/1978)).
- **For Axiom.** The compiler deliberately does **not** generate code and does **not** use
  `eval`. It walks a closed metaschema with `@cfworker/json-schema` and reports a closed
  diagnostic catalogue. A 100k-deep document is a `JsonIngestError`, a 200k-operator expression is
  `COST_BUDGET_EXCEEDED` (`test/security/resource-abuse.test.ts`), and nothing in the graph needs
  `unsafe-eval`. That is the single largest architectural divergence in this comparison.

### 3.3 Zod

- **Contract.** A TypeScript-first schema value; `z.infer` derives the static type; Zod 4 was a
  major rewrite with its own breaking-change guide
  ([release notes](https://zod.dev/v4)).
- **Boundary.** Parsing and error shaping; no UI, no layout, no form.
- **Extensibility.** Methods on schema objects; refinements, transforms, pipes.
- **Versioning and sealing.** Package semver; Zod 4 is a new major with a migration path. Standard
  Schema (`~standard.version: 1`) now gives tools a common interface
  ([spec](https://standardschema.dev)).
- **Failure modes.** Error shapes and message text are vendor-specific; a host that renders
  `issue.message` has coupled its copy to Zod. A schema defined in code cannot be shipped to a
  non-TypeScript runtime or authored by a non-developer.
- **For Axiom.** Axiom's messages are keys in the artifact's catalogue, so the words are the
  document's and the host's, never the validator's. The trade is that a new validation concept is
  a language change, not a `.refine()` call.

### 3.4 Valibot

- **Contract.** A modular schema library: each validator is a separate function so a bundler can
  drop what the schema does not use; 1.5.0, MIT.
- **Boundary.** Same as Zod: validation only.
- **Extensibility.** Composable pipeline functions (`pipe`, `object`, `union`), Standard Schema
  support.
- **Versioning and sealing.** Package semver; schemas are code.
- **Failure modes.** The modular design trades a smaller bundle for a larger API surface and more
  imports; it still cannot express layout, access or a report.
- **For Axiom.** Valibot's bundle argument is the one Axiom must answer per adoption level. Axiom
  answers it with split doors and measured module closures (`ENTRY_BUDGETS` in
  `tools/verify-package-size.ts`), not with tree shaking, because Metro does not tree-shake.

## 4. Rule and expression languages

### 4.1 CEL

- **Contract.** A textual expression, a canonical protobuf AST, a type checker, and an evaluator.
  The spec states that in CEL "evaluation [is] in linear time, mutation free, and not
  Turing-complete", and that the AST protobufs are "wire-compatible in perpetuity"
  ([cel-spec](https://github.com/google/cel-spec)).
- **Boundary.** Designed to be embedded: the host supplies variables and functions through a
  context; the evaluator returns a value.
- **Extensibility.** Custom functions and types through the host context — which is exactly why an
  extended CEL forfeits conformance, as `docs/adr/0001-axiom-expr-not-cel.md` argues.
- **Versioning and sealing.** The AST is the sealed contract; the source is not. That is the
  closest analogue to Axiom's compiled expression graph and `exprVersion`.
- **Failure modes.** The standard type system has `int`, `uint`, `double`, `string`, `bytes`,
  `bool`, `list`, `map`, `null`, `timestamp` and `duration`. There is no decimal, no
  currency-with-scale, no civil date, and no four-outcome lattice. A form language built on CEL
  either loses exact money and civil dates or stops being CEL.
- **For Axiom.** Copy the sealed-AST discipline and the linear-time, non-Turing-complete stance.
  Do not copy the type system: ADR 0001 documents the three gaps that justified ownership.

### 4.2 JSONata

- **Contract.** A query and transformation language over JSON; an expression string is parsed and
  evaluated against an input document.
- **Boundary.** A library: `jsonata(expr).evaluate(data)`; no UI.
- **Extensibility.** User-defined functions, lambdas, closures, higher-order functions, and a
  guardrails configuration for embedding
  ([programming guide](https://docs.jsonata.org/programming)).
- **Versioning and sealing.** Source strings; no compiled artifact, no version member, no hash.
- **Failure modes.** It is explicitly **Turing complete** and supports recursion (with tail-call
  optimisation). For a transformation language that is a feature; for a rule that must decide a
  safety check in bounded time it is a liability. Numbers are JSON numbers, so `0.1` is a double.
- **For Axiom.** Axiom's expression language is total: no recursion, a node budget, a per-rule
  cost, and four outcomes. The price is a smaller language; the benefit is that "this rule cannot
  hang" is a theorem checked by the compiler rather than a hope.

### 4.3 Rego / OPA

- **Contract.** Modules in a package namespace, compiled into a bundle with a manifest, evaluated
  against `input` and `data`.
- **Boundary.** A policy decision point; the application enforces. There is no UI at all.
- **Extensibility.** Built-in functions, custom Go built-ins, and (in the platform) external data.
  Extension is largely a build-time act.
- **Versioning and sealing.** Bundles can be signed and versioned; modules can state a Rego
  version. OPA 1.0 (2024-12-20) made `if` and `contains` mandatory and strict-mode checks the
  default ([upgrade guide](https://www.openpolicyagent.org/docs/v0-upgrade)).
- **Failure modes.** The v1 migration is the best-documented breaking change in this space:
  third-party support articles exist solely to explain `rego_parse_error: if keyword is required`
  and the pin-to-0.61 workaround
  ([HashiCorp](https://support.hashicorp.com/hc/en-us/articles/43942069326483),
  [IBM](https://www.ibm.com/support/pages/opa-policy-evaluations-fail-errors-if-keyword-required-rule-body-and-contains-keyword-required-partial-set-rules)).
  A language change that reaches customers' bundles is a release-engineering event, not a
  refactor.
- **For Axiom.** This is why `exprVersion` and the answer lock exist: a semantic change is a new
  version with a retained evaluator, and the sealed answers make a silent change fail a gate
  (`tools/expr-lock.ts`). OPA's tooling (`opa check --v0-v1`) is a good model for migration
  support; Axiom does not have an equivalent yet.

### 4.4 JSON Logic

- **Contract.** A rule is a JSON value whose single key is an operator; `jsonLogic.apply(rule,
  data)` evaluates it ([README](https://github.com/jwadhams/json-logic-js)).
- **Boundary.** A tiny evaluator with no schema, no UI, no types.
- **Extensibility.** `add_operation` registers an operator **globally** in the process; the README
  itself notes that "it's not possible to include everyone's excellent ideas without the core
  library" growing.
- **Versioning and sealing.** The rule has no version. Semantics are whatever the JS library does
  with JS coercion.
- **Failure modes.** Global operator registration means two rules in one process can disagree
  about what `==` means; numbers are doubles; there is no static check, so a typo is `undefined`
  rather than a refusal.
- **For Axiom.** JSON Logic is the clearest example of what a closed, compiled language buys: a
  misspelt identifier is a compile error with a suggestion, not a silent `false`.

## 5. Builders

### 5.1 SurveyJS Creator

- **Contract.** A visual editor over the same survey JSON the Form Library renders.
- **Boundary.** Creator is a React UI plus `survey-creator-core`; it mutates the survey model. The
  Form Library remains the runtime.
- **Extensibility.** Property-grid customisation, toolbox items, custom question types, themes.
- **Versioning and sealing.** Proprietary, per-developer, 12-month subscription with a perpetual
  licence to the versions received. It versions with the Form Library (3.2.7 today).
- **For Axiom.** The commercial split validates Axiom's level 6/7 separation: a host can buy the
  builder and own the runtime, or replace the builder and keep the store. Axiom's advantage is
  that the headless store is MIT and the authoring commands are data (`AuthoringCommand`), so a
  host is not locked into the UI.

### 5.2 Tripetto

- **Contract.** A form/builder SDK for conversational forms; the builder produces a Tripetto form
  definition consumed by a runner.
- **Boundary.** Builder and runners are separate packages, with framework-specific runners.
- **Extensibility.** Blocks and runner customisation.
- **Versioning and sealing.** The decisive fact is licensing: npm metadata for `tripetto@4.5.1`
  and `@tripetto/builder@6.2.1` declares **CC-BY-NC-ND-4.0** — non-commercial, no derivatives.
  A commercial product cannot embed or modify it under that licence; a separate commercial
  licence is required.
- **For Axiom.** Axiom itself is licensed under `MIT`, and its third-party dependency policy
  requires `MIT OR Apache-2.0` compatibility (with every dependency's licence named in `AGENTS.md`).
  Under that policy, Tripetto is not adoptable without a commercial agreement. This is a licence
  fact, not a quality judgement, and it belongs in any build-vs-buy comparison.

### 5.3 Form.io builder

- **Contract.** A builder embedded in `formiojs` that emits the same component JSON the renderer
  consumes; the form is stored and served by the Form.io platform.
- **Boundary.** Builder and renderer are one package; the platform is the backend.
- **Versioning and sealing.** Component JSON has no version; the 4.x line is maintenance-only and
  5.x renamed the package to `@formio/js`.
- **For Axiom.** The lesson is separation of the authoring store from the authoring UI. Axiom's
  `@azx-pbc/axiom-builder` is headless and framework-free, so the undo chain, refusals, diff and
  preview survive a host replacing the editor entirely.

## 6. Accessibility-first primitives

### 6.1 React Aria

- **Contract.** Hooks (`react-aria`), state (`react-stately`) and components
  (`react-aria-components`) for 50+ widgets. Components expose parts, render props, slots and
  contexts; a host can drop to the hook layer
  ([docs](https://react-spectrum.adobe.com/react-aria/react-aria-components.html)).
- **Boundary.** Widget behaviour and ARIA semantics are the library's; styling and composition are
  the host's. Apache-2.0.
- **Extensibility.** Slots and contexts to replace individual parts; hooks to replace behaviour;
  no form-level document.
- **Versioning and sealing.** Package semver; no artifact.
- **Failure modes.** It solves widget accessibility, not form accessibility. Field-to-error
  relations, an error summary with focus management, a step announcement, a withheld-value
  sentence and a row-key identity are the form layer's job, and React Aria does not have that
  layer.
- **For Axiom.** This is the model Axiom's `@azx-pbc/axiom-react` follows (hooks plus a render
  tree), and the gap it fills: the binding owns `controlId`, `descriptionId`, `errorId`,
  `aria-invalid`, `aria-required` and the status text, so a host that brings Radix or React Aria
  still gets the relations from one owner (`test/a11y/field-relations.test.tsx`).

### 6.2 Radix Primitives

- **Contract.** Unstyled, composable React components; MIT. The package read here is
  `@radix-ui/react-dialog` 1.3.1; each primitive versions on its own.
- **Boundary.** Behaviour and ARIA in the primitive; styling by the host via `className` and
  `data-*` state, composition via `asChild`.
- **Extensibility.** `asChild` and slots; no registry, no document.
- **Failure modes.** `asChild` requires exactly one child and prop merging is the host's
  responsibility; the primitives have no notion of a form record, so a host wiring ten controls
  still writes the ids and error relations by hand.
- **For Axiom.** Radix is the right _inside_ of a control slot and the wrong _outside_ of a form.
  Axiom's `ControlComponentProps` deliberately hands the slot `controlId`, `descriptionId`,
  `errorId`, `field`, `value`, `setValue`, `trySetValue`, `error`, `required`, `disabled`,
  `readOnly`, `mayWrite`, `locale`, `options`, and `constraints` so a Radix trigger can be dropped
  in without re-deriving relations.

### 6.3 Ark UI

- **Contract.** Unstyled components over Zag.js finite-state machines, with parity across React,
  Solid, Vue and Svelte; MIT, 5.40.1.
- **Boundary.** State machine owns interaction; the framework adapter owns rendering; the host owns
  styles.
- **Extensibility.** Component composition and machine customisation; no document format.
- **Failure modes.** The state-machine model is excellent for widgets and orthogonal to the
  problem of deciding a record: a machine cannot tell you whether a signature covers the right
  fields.
- **For Axiom.** The useful idea is parity by construction: one behaviour definition, several
  renderers. Axiom's equivalent is the platform-neutral `RenderNode` walk in `axiom-react` and a
  node-to-element switch per renderer (`@azx-pbc/axiom-web` and the shipped `@azx-pbc/axiom-native`
  package, whose nine-locale copy catalogues are held in parity by `test/a11y/copy-parity.test.ts`).

## 7. Cross-cutting findings

1. **Every system invents the missing half.** JSON Schema describes data; every form product adds
   layout, access and messages. Axiom's document owns those in one closed contract, which is why
   its compiler can refuse an unknown member instead of ignoring it.
2. **A registry keyed by a predicate is more expressive than one keyed by a name, and less
   checkable.** JSON Forms ranks testers; RJSF and SurveyJS look up names; Axiom looks up a
   `Control` the compiler emitted. Only Axiom can prove at build time that every declared control
   has a renderer.
3. **Code generation is the fault line.** AJV compiles to JS and needs `unsafe-eval`; Axiom walks
   a closed schema and refuses hostile depth. The performance argument for codegen is real; the
   CSP and untrusted-input arguments against it are stronger for a form that may be authored by an
   agent.
4. **Sealing is rare.** CEL seals its AST; Axiom seals the artifact, the behaviour hash and the
   published answers. Most systems seal nothing, which is why a library upgrade can change a
   stored decision.
5. **The builder is where the money and the lock-in are.** SurveyJS sells it, Form.io hosts it,
   Tripetto licenses it non-commercially. Axiom's headless store is the differentiated asset: it
   makes the builder replaceable.
6. **Accessibility primitives stop at the widget.** None of React Aria, Radix or Ark owns the
   form-level relations, the error summary or the access states. Axiom's bindings do, and that is
   the defensible part of level 3.

## 8. What Axiom should copy, avoid, and already does differently

| System                   | Copy                                                                                                     | Avoid                                                                                         | Axiom already does differently                                                                                                                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON Forms               | The tester/rank idea as a _concept_: let a host claim a rendering for a shape, and test the claim.       | An open predicate that can claim a shape the compiler never admitted.                         | `ControlComponents` is keyed by `Control \| 'signature' \| 'media'` (`packages/web/src/controls.tsx:93`); the lookup only ever asks for a control the artifact declares, so an extra key is inert, but it cannot rank a fallback, and a computed or masked binding refuses a custom slot (`canCustom`). |
| RJSF                     | Registry _types_ (`widgets`, `fields`, `templates`) as three distinct seams rather than one map.         | Draft-dependent behaviour (`dependencies` from an earlier draft) and a global default widget. | The control matrix is closed in the compiler (`packages/compiler/src/schema/controls.ts`); a hint the primitive does not admit is a compile error.                                                                                                                                                      |
| SurveyJS                 | The free-runtime/proprietary-builder split as a business model.                                          | A process-global component registry that makes the JSON non-portable.                         | The builder emits a document that compiles against the closed metaschema; `ComponentCollection`-style runtime registration has no analogue.                                                                                                                                                             |
| Form.io                  | A worked builder+renderer in one install, for demos.                                                     | An SDK that fetches its own definition.                                                       | Fetching is the host's job; `admitOfflineArtifact` verifies bytes and pins before evaluation.                                                                                                                                                                                                           |
| React Hook Form          | Subscription-based field state (only the field re-renders).                                              | DOM-as-source-of-truth; mixing controlled and uncontrolled inputs.                            | The record is a value in `FormStore`; `render-isolation` proves which components render and `pnpm bench` reports the cost.                                                                                                                                                                              |
| TanStack Form            | Core/adapter package split; field-level subscriptions.                                                   | A form definition that exists only as code.                                                   | `@azx-pbc/axiom-builder` (headless) vs `@azx-pbc/axiom-form-builder` (UI) is the same split, over a serialisable document.                                                                                                                                                                              |
| Formik                   | The simple-context API for small forms.                                                                  | One context for the whole form under a keystroke.                                             | `useField` subscribes per binding; a keystroke re-renders the bindings its rules read.                                                                                                                                                                                                                  |
| Conform                  | Progressive enhancement as a first-class stance; Standard Schema input where a host wants it.            | A correctness story that requires a server round trip.                                        | Same artifact evaluates on device and server; the server re-derives (`docs/architecture/boundaries.md`).                                                                                                                                                                                                |
| JSON Schema 2020-12      | Vocabulary thinking: name each concern separately.                                                       | `format`'s annotation/assertion ambiguity; unknown keywords silently ignored.                 | One metaschema with closed members; an unknown member is a diagnostic at its path.                                                                                                                                                                                                                      |
| AJV                      | Standalone precompilation as the CSP-safe path; strict-mode discipline.                                  | Runtime code generation and `unsafe-eval`; `allErrors` in production.                         | A hand-written closed walker, no `eval`, a node/depth budget, and a fixed diagnostic catalogue.                                                                                                                                                                                                         |
| Zod / Valibot            | The "parse, don't validate" boundary and Standard Schema interop for hosts that already own a validator. | Rendering a vendor's message text as the user's copy.                                         | Messages are keys in the artifact catalogue; the runtime ships no English.                                                                                                                                                                                                                              |
| CEL                      | Sealed AST, linear time, not Turing complete, a conformance suite as a product.                          | The standard type system's gaps (no decimal, money, civil date, four outcomes).               | Expr v1 owns those four; `spec/semantics/expr-v1.md` plus `spec/corpus` and the answer lock.                                                                                                                                                                                                            |
| JSONata                  | Guardrails for embedding; a functional core.                                                             | Turing completeness and double-only numbers in a decision language.                           | Total expressions, 34-digit decimals, cost budget, no recursion.                                                                                                                                                                                                                                        |
| Rego                     | Bundle/manifest thinking and a documented migration tool.                                                | A breaking language change without a version on the artifact.                                 | `exprVersion` on every artifact and a retained v1 evaluator; sealed answers refuse a silent semantic move.                                                                                                                                                                                              |
| JSON Logic               | The smallest possible mental model for simple conditions.                                                | Global operator registration; JS coercion; no static check.                                   | Closed operator set; a misspelt name is `UNKNOWN_IDENTIFIER` with a suggestion.                                                                                                                                                                                                                         |
| React Aria / Radix / Ark | Unstyled primitives, slots, `data-*` state, a hook escape hatch.                                         | Expecting a widget library to own form-level relations or access.                             | `field.a11y` owns the ids and booleans; `renderErrorSummary` owns the announced summary.                                                                                                                                                                                                                |

## 9. Sources

All retrieved 2026-11-24.

| Claim                                        | Source                                                                                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON Forms renderer/testers, validation, CSP | <https://jsonforms.io/docs/tutorial/custom-renderers>, <https://jsonforms.io/docs/validation>, <https://github.com/eclipsesource/jsonforms/issues/1498>                                        |
| RJSF docs, versions, JSON Schema caveats     | <https://rjsf-team.github.io/react-jsonschema-form/docs/>, <https://rjsf-team.github.io/react-jsonschema-form/docs/json-schema/>, issues 3692/4051/4291                                        |
| SurveyJS licensing and custom types          | <https://surveyjs.io/licensing>, <https://surveyjs.io/form-library/documentation/customize-question-types/create-specialized-question-types>, issues survey-creator#4724 / survey-library#3438 |
| Form.io renderer, SDK, v5 namespace          | <https://github.com/formio/formio.js>                                                                                                                                                          |
| Tripetto licence                             | npm registry metadata for `tripetto@4.5.1`, `@tripetto/builder@6.2.1`                                                                                                                          |
| RHF, TanStack, Formik, Conform               | their repositories and issues 11910/12298/12618, TanStack #1044/#1729, Formik #2335/#3532                                                                                                      |
| JSON Schema 2020-12                          | <https://json-schema.org/draft/2020-12>                                                                                                                                                        |
| AJV drafts, security, CSP                    | <https://github.com/ajv-validator/ajv>, <https://ajv.js.org/security.html>                                                                                                                     |
| Zod 4, Valibot, Standard Schema              | <https://zod.dev/v4>, npm `valibot@1.5.0`, <https://standardschema.dev>                                                                                                                        |
| CEL spec and AST guarantee                   | <https://github.com/google/cel-spec>                                                                                                                                                           |
| JSONata semantics and guardrails             | <https://docs.jsonata.org/programming>                                                                                                                                                         |
| OPA 1.0 breaking changes                     | <https://www.openpolicyagent.org/docs/v0-upgrade>, HashiCorp/IBM support notes                                                                                                                 |
| JSON Logic                                   | <https://github.com/jwadhams/json-logic-js>                                                                                                                                                    |
| React Aria, Radix, Ark                       | <https://react-spectrum.adobe.com/react-aria/react-aria-components.html>, Radix and Ark repositories                                                                                           |
