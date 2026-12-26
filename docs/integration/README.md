# Integrate Axiom

This guide walks you from an empty project to a form that compiles, evaluates, renders, and passes the publish gate. Start here for the big picture, then jump into the task guides below for specific integrations.

Axiom packages expose both a root entry point and narrower subpath exports (such as `@azx-pbc/axiom-runtime/evaluate`) via each package's `exports` map. See [Architecture: layers](../architecture/layers.md#1-the-ladder-as-it-ships-today) for the full list of layers and subpath exports.

## Integration guides

- [First form in ten minutes](./first-form.md): Compile a schema, evaluate a record, and render it with the headless React hooks.
- [Host a form](./host-a-form.md): Use `FormProvider`, `useField`, repeating rows, multi-step wizards, styling, and React Native bindings.
- [React Native integration](./react-native.md): Run `@azx-pbc/axiom-native` on React Native and Expo with Hermes support, runtime theming, control and layout overrides, device capture hooks, and subpath exports.
- [Host a workflow](./host-a-workflow.md): Build multi-stage workflows with one artifact per stage, covering reviews, warn-and-continue acknowledgments, dynamic checklists, primary gates, and a full requirement inventory.
- [Live scheduling availability](./scheduling-availability.md): Connect dependent option loaders, cursor pagination, unavailable slots, submit-time conflict recovery, and window clock labels for coded slots and `timeslot` fields.
- [Public anonymous consent forms](./public-forms.md): Build unauthenticated consent forms using a fail-closed `AccessOverlay`, in-document consent wording, strict signature coverage, and server-side `evaluateSubmission` verification.
- [Custom components](./custom-components.md): Bring your own design system (featuring a Mantine adapter), map hooks to controls, wire errors and accessibility attributes, and handle rows, signatures, and media.
- [Backend evaluation, form rules, and agent loops](./backend-and-guards.md): Validate untrusted HTTP submissions, run standalone rule guards, pass external facts, and drive agent loops.
- [Multi-tenant RBAC and access overlays](./rbac-and-access.md): Map your role-based access control model onto `AccessOverlay`.
- [Offline artifacts and seven-year records](./offline-artifacts.md): Handle offline artifact verification, lookup table provenance, schema upcasting, and long-term signature audits.
- [Offline SQL device store](./offline-sql.md): Back offline workflows with SQLite for artifacts, datasets, drafts, sealed reports, and a claim-safe submission queue.
- [Offline IndexedDB store](./offline-indexeddb.md): Back the same offline contract with a browser's IndexedDB, including the schema, transaction model, and connection lifecycle.
- [Versioning and compatibility](./versioning.md): Understand what package semver, `exprVersion`, `schemaVersion`, and `tableVersion` guarantee, and what your app needs to pin and retain.
- [Embedding an Admin Studio](./admin-studio.md): Embed the headless authoring store and form-builder UI, including visual rule editing, live previews, scenario suites, and the publish gate.
- [Output safety](./output-safety.md): Learn which outputs Axiom returns byte-exact and what your spreadsheet, HTML, or CSV exporter must escape (including CSV formula neutralization).
- [Proving your document on Hermes](./hermes-parity.md): Run your form's test cases on the pinned Hermes V1 engine and debug hash mismatches.
- [Adoption limits](./adoption-limits.md): Review supported toolchains, module formats, the Vite and pnpm pre-bundling recipe, v1 language scope, and application responsibilities.

## 1. Install

All eight `@azx-pbc/axiom*` packages are ESM-only and require Node 24 or later. Install only the packages your application uses:

```sh
pnpm add @azx-pbc/axiom-runtime
pnpm add -D @azx-pbc/axiom-compiler                                             # build-time compiler and CLI
pnpm add @azx-pbc/axiom react@^19                                               # runtime + headless React bindings in one package
pnpm add @azx-pbc/axiom-react react@^19                                         # headless React bindings (Web or React Native)
pnpm add @azx-pbc/axiom-web @azx-pbc/axiom-react react@^19 react-dom@^19        # reference Web renderer
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react react@^19 react-native      # reference React Native renderer (react-native>=0.78.0, optional expo>=53.0.0)
pnpm add @azx-pbc/axiom-builder @azx-pbc/axiom-form-builder react@^19           # authoring store and Studio rule-editor UI
```

Peer dependencies:

- `@azx-pbc/axiom`, `@azx-pbc/axiom-react`, and `@azx-pbc/axiom-form-builder` require `react@^19.0.0`.
- `@azx-pbc/axiom-web` requires `react@^19.0.0` and `react-dom@^19.0.0`.
- `@azx-pbc/axiom-native` requires `react@^19.0.0`, `react-native>=0.78.0`, and optionally `expo>=53.0.0`.
- TypeScript projects using React also need `@types/react`.

The compiler package includes the `axiom-cli` binary. Run it through your local package manager:

```sh
pnpm exec axiom-cli check form.json
```

Developing a Vite app that installs Axiom through pnpm? Name the runtime's subpath exports in `optimizeDeps.include` so the dev server pre-bundles them before the first browser load; see [Vite and pnpm strict-tree pre-bundling](./adoption-limits.md#vite-and-pnpm-strict-tree-pre-bundling).

!!! danger "Never run `npx axiom-cli` or `npx axiom`"

    This project does not publish unscoped `axiom-cli` or `axiom` packages. Both names belong to
    unrelated third-party packages on npm, so running `npx axiom-cli` or `npx axiom` can download
    and execute untrusted code. Always install `@azx-pbc/axiom-compiler` locally and invoke
    `pnpm exec axiom-cli` (or your package manager's local runner).

## 2. Write the first document

A minimal Axiom schema needs four top-level fields: `schemaId`, `schemaVersion`, `exprVersion`, and `fields`.

```json
{
  "schemaId": "s_example",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}
```

Every scalar field whose primitive supports a UI control must specify `control` (for example, `string` supports ten built-in controls; `record` declares nested `fields` instead). Validation rules such as bounds and string patterns live in the `rules` array as `validate` rules.

Watch out for two common mistakes on your first run:

- **`compile()` expects a JSON string.** Passing an already-parsed JavaScript object fails with `JSON_INGEST_ERROR` at `$` ("the document must be supplied as text").
- **Compile the bare schema document.** [The authoring contract](../llms.txt) shows both bare schema documents and full test vectors that wrap `schema` alongside `input`, `env`, and `expect`. Pass only the bare schema document (or `vector.schema`) to `compile()`; extra top-level keys like `input` or `expect` fail schema validation.

## 3. Compile

```ts no-extract
import { compile } from '@azx-pbc/axiom-compiler';

const result = compile(JSON.stringify(document));
if (!result.ok) {
  for (const diagnostic of result.diagnostics) {
    console.error(`${diagnostic.code} at ${diagnostic.path}: ${diagnostic.detail}`);
  }
}
// result.schema            the artifact every runtime call takes
// result.deps              the derived dependency graph
// result.declaredEvidence  the branches the embedded vectors leave unproven
```

Check `result.ok` before accessing `result.schema`. A successful `compile()` confirms the document is valid and lists any gaps in `result.declaredEvidence`; to verify that all rules have passing and failing test coverage before release, run the publish gate in step 6.

## 4. Evaluate

```ts no-extract
import { evaluate } from '@azx-pbc/axiom-runtime';

const server = evaluate(
  result.schema,
  { values: { f_note: 'The lift is out of service.' } },
  { tier: 'server' },
);
```

Key behaviors to keep in mind when evaluating records:

- **Deferred server rules:** When a client evaluates a schema containing a server-tier rule, that rule reports `DEFERRED` along with a `DEFERRED_SERVER_CHECK` diagnostic, and the overall report `status` is `DEFERRED`. Re-evaluate the record on the server to settle it.
- **Smaller mobile bundles on Metro and Hermes:** Metro does not tree-shake unused exports from a barrel file. Import `evaluate` from `@azx-pbc/axiom-runtime/evaluate` to load only the evaluator module graph.
- **Default evaluation tiers:** Local `evaluate()` defaults to `DEFAULT_EVALUATION_TIER` (`client`) so an omitted `tier` fails closed and skips server-only checks. Every compiled artifact records its build target; the runtime rejects a client artifact (whose server rules are stubs) if you evaluate it with `tier: 'server'`. On your backend, pass `tier: 'server'` explicitly against the server artifact. Compilation defaults to `DEFAULT_EVIDENCE_TIER` (`server`) so the resulting artifact contains full evidence for publish verification.
- **Untrusted submissions:** When evaluating JSON from an HTTP request or external caller, always call `evaluateSubmission(compiled, body, env?, authority?, trust?)`. The `body` must contain only field values; any host-controlled properties (`context`, `overlay`, `access`, `redacted`, or `sessionWrites`) inside `body` are rejected at `$.<member>`. Supply those facts through `authority: SubmissionAuthority` (which also accepts `lookup` and `heldValues`), providing either `authority.overlay` or `authority.access` (never both). Pass `trust` to declare what your backend has verified (access projection, server-captured signatures, or a trusted-host reason); leaving `trust` unset defaults to `'unstated'` and skips write checks. Reserve `evaluate()` for trusted, typed values constructed inside your own process. See [Backend evaluation, form rules, and agent loops](./backend-and-guards.md) for full details.

| Body or authority field                                                  | Runtime result                                                                                        |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `context`, `overlay`, `access`, `redacted`, or `sessionWrites` in `body` | Fails at `$.<member>` (these belong in `authority`, outside the client body)                          |
| Both `authority.overlay` and `authority.access` provided                 | Fails at `authority.access` (provide one access source only)                                          |
| `authority.overlay.accessVersion` differs from `env.accessVersion`       | Fails at `$.accessVersion`, reporting both versions                                                   |
| `overrides` in `body`                                                    | Fails at `$` as an undeclared property (pass gate overrides as the fourth argument to `evaluateGate`) |

### Evaluate a submission without a UI

You can validate and check submission readiness without mounting React. `evaluate()` produces the sealed evaluation report, and `submissionVerdict()` returns whether the record is ready to submit:

```ts no-extract
import { submissionVerdict } from '@azx-pbc/axiom-runtime';

const decision = submissionVerdict(
  result.schema,
  { values: { f_note: 'The lift is out of service.' } },
  { tier: 'server' },
);
decision.outcome; // SUBMIT | BLOCKED | UNDETERMINED | REFUSED
if (decision.outcome !== 'REFUSED') decision.form.blockers;
```

## 5. Render

```ts no-extract
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import { renderLayout, renderErrorSummary } from '@azx-pbc/axiom-react';

const views = evaluatePresentation(compiled, input, env);
const nodes = renderLayout({ layout: views, fields: compiled.fields, translate });
const summary = renderErrorSummary({
  errors,
  fields: compiled.fields,
  translate,
  idPrefix, // from useIdPrefix() inside a provider
});
```

Pass the evaluated layout views from `evaluatePresentation(...)` (or `useLayout()` inside a `FormProvider`) to `renderLayout`, instead of the raw authored `artifact.layout` tree.

For interactive forms, wrap your UI in a `FormProvider` and bind controls with `useField`, or render the form directly with `RenderedForm` from `@azx-pbc/axiom-web`. See [Host a form](./host-a-form.md) for complete examples. Two page-level accessibility tasks stay in your app: moving focus to the new step heading and announcing step changes in wizards, and setting `dir` and `lang` for the active locale (see [Wizard focus and document direction](./host-a-form.md#wizard-focus-and-document-direction-are-page-obligations)).

Access control fails closed by default. If you mount `FormProvider` without `overlay` or `access`, every field renders as `read_only`. Explicitly grant `read_write` to the fields the user may edit. Passing both `overlay` and `access` is disallowed by TypeScript and throws `AccessSourceError` (`ACCESS_SOURCE_INVALID`) at runtime.

To localize labels and validation messages, format keys through the compiled artifact's message catalogue using `formatCatalogueMessage(schema, key, locale)` from `@azx-pbc/axiom-runtime/messages` or `useFormatMessage` from `@azx-pbc/axiom-react`. All supported locales are declared directly inside the schema document without querying the browser or server locale database.

## 6. Publish gate

```ts no-extract
import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';

const verification = verifyPublishReadiness(compiled);
if (!verification.ready) {
  for (const gap of verification.gaps) console.error(`${gap.kind} ${gap.path}: ${gap.detail}`);
}
```

`verifyPublishReadiness()` executes the artifact's embedded `testCases` plus any external scenario suites you pass in. Each `validate` rule requires at least one case that fails (`FAIL`) and one case that passes (`PASS`). If either is missing, `verification.gaps` reports the rule and its `testCases` path. Call `publishReport(verification)` when you want a compact verdict record without the full execution transcript.

Always run the publish gate against the **server** artifact. Passing a client artifact compiled with `target: 'client'` fails immediately with a `client_artifact` gap because its server-tier rules are deferred stubs without executable test cases.

## Commonly confused APIs

| API                    | Purpose                                                | Related API                                                                                                 |
| ---------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `compile(source)`      | Compiles a JSON text schema; check `result.ok`         | `checkSchema` validates without returning an artifact; `compileExpr` compiles a standalone expression       |
| `evaluate`             | Evaluates a trusted, typed record                      | `evaluateSubmission` handles untrusted `unknown` payloads; `evaluateExpr` runs a single compiled expression |
| `evaluatePresentation` | Computes evaluated layout views for `renderLayout`     | `artifact.layout` is the static authored layout tree before evaluation                                      |
| `field.value`          | Raw wire value (`money` is an object, empty is `null`) | `field.text` is the display string; `useFieldValue` returns a tagged union by domain                        |
| `access`               | Flattened per-field access list you already resolved   | `overlay` is a rule-based access policy resolved by the runtime (supply one, never both)                    |
| `declaredEvidence`     | Gaps reported during `compile()` from embedded vectors | `verifyPublishReadiness` executes all vectors and suites to produce a publish verdict                       |
| `renderErrorSummary`   | Builds the accessible error summary list separately    | `renderLayout` builds the form tree; pass `idPrefix` from `useIdPrefix()` to link summary items             |

## Extending Axiom without forking

| Goal                                         | Extension point                                                                                              | Guide                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Custom lookup table storage                  | Implement `LookupPort` and pass it as `env.lookup`; provenance is recorded automatically                     | [Offline artifacts](./offline-artifacts.md)                   |
| Additional locales                           | Add locales to `locales`, set `defaultLocale`, populate `messages`, and format via the compiled catalogue    | [Authoring: getting started](../authoring/getting-started.md) |
| Custom UI components                         | Bind your own components with `useField`, or override slots via `components` and `layout` on `RenderedForm`  | [Custom components](./custom-components.md)                   |
| Custom control kinds                         | Not supported: control kinds are restricted to the built-in `CONTROLS` vocabulary enforced by the metaschema | [Adoption limits](./adoption-limits.md)                       |
| Dynamic option loading                       | Pass `optionSources` to `FormProvider`, keyed by each field's `sourceId`                                     | [Live scheduling availability](./scheduling-availability.md)  |
| Custom date, money, or percentage formatting | Pass a custom formatter to `useFormatMessage(locale, formatValue)` or `formatMessage`                        | [React bindings reference](../../packages/react/README.md)    |

## Next steps

- [Authoring: getting started](../authoring/getting-started.md): Build your way from a minimal schema to a dataset-backed form.
- [The authoring contract](../llms.txt): Complete schema and expression reference generated from the registries.
- [Publishing](../authoring/publishing.md): Set up executed publish evidence and scenario suites.
- [Architecture: boundaries](../architecture/boundaries.md): See what Axiom handles and what your application owns.
- [Adoption limits](./adoption-limits.md): Check supported toolchains, module formats, and host responsibilities.
- [Output safety](./output-safety.md): Learn which outputs are byte-exact and which sinks require escaping.
