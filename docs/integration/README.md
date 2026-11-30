# Integrate Axiom

Go from an empty project to a form that compiles, evaluates, renders, and passes the publish gate.
Read this overview first; the task guides below go deeper. Throughout these guides, a **door** means
a published import path in a package's `exports` map (either the package root or a narrower subpath
such as `@azx-pbc/axiom-runtime/evaluate`); [Architecture: layers](../architecture/layers.md#1-the-ladder-as-it-ships-today)
lists every level and the doors it ships.

- [First form in ten minutes](./first-form.md) — compile a document, evaluate a record, and paint it
  with the headless hooks.
- [Host a form](./host-a-form.md) — `FormProvider`, `useField`, rows, wizard, styling, and React
  Native bindings.
- [React Native integration](./react-native.md) — `@azx-pbc/axiom-native` on React Native and Expo,
  including Hermes constraints, runtime theming, control and layout overrides, device capture ports,
  and subpath doors.
- [Host a workflow](./host-a-workflow.md) — one artifact per stage, which side owns each fact, the
  review, warn-and-continue, checklist and gate patterns, and a full requirement inventory.
- [Live scheduling availability](./scheduling-availability.md) — dependent host option sources,
  cursor paging, unavailable slots, and submit-time conflict recovery for coded slots and `timeslot`
  schedules.
- [Public anonymous consent forms](./public-forms.md) — anonymous public consent forms under a
  fail-closed `AccessOverlay`, in-document consent wording, strict signature coverage capture, and
  server-side `evaluateSubmission` verification.
- [Custom components](./custom-components.md) — bring your own design system: a Mantine adapter, the
  hook per control, errors/help/required, rows, signature and media, and what the host owns.
- [Backend evaluation, form rules, and agent loops](./backend-and-guards.md) — untrusted submissions,
  standalone guards, external facts, and agent loops.
- [Multi-tenant RBAC and access overlays](./rbac-and-access.md) — mapping your RBAC onto
  `AccessOverlay`.
- [Offline artifacts and seven-year records](./offline-artifacts.md) — offline admission, lookup
  provenance, schema upcasting, and signature verification.
- [Offline SQL device store](./offline-sql.md) — the SQLite store behind offline admission:
  artifacts, datasets, drafts, sealed reports, and a claim-safe submission queue.
- [Versioning and compatibility](./versioning.md) — what package semver, `exprVersion`,
  `schemaVersion`, and `tableVersion` guarantee, and what a host must pin and keep.
- [Embedding an Admin Studio](./admin-studio.md) — embedding the headless authoring store and
  form-builder UI: store bridge, visual rules, preview, scenario suites, and the publish gate.
- [Output safety](./output-safety.md) — what the library returns byte-exact and what your
  spreadsheet, HTML, or CSV sink must escape, including CSV formula neutralisation.
- [Proving your document on Hermes](./hermes-parity.md) — running your own document's cases on the
  Hermes V1 engine React Native pins and diagnosing hash mismatches.
- [Adoption limits](./adoption-limits.md) — supported toolchains, module formats, v1 language
  boundaries, and host responsibilities.

## 1. Install

All eight `@azx-pbc/axiom*` packages are published on npm as ESM-only modules targeting Node `>=24`.
Install only the packages your host needs:

```sh
pnpm add @azx-pbc/axiom-runtime
pnpm add -D @azx-pbc/axiom-compiler                                             # build-time compiler and CLI
pnpm add @azx-pbc/axiom react@^19                                               # runtime + headless React bindings in one package
pnpm add @azx-pbc/axiom-react react@^19                                         # headless React bindings (Web or React Native)
pnpm add @azx-pbc/axiom-web @azx-pbc/axiom-react react@^19 react-dom@^19        # reference Web renderer
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react react@^19 react-native      # reference React Native renderer (react-native>=0.78.0, optional expo>=53.0.0)
pnpm add @azx-pbc/axiom-builder @azx-pbc/axiom-form-builder react@^19           # authoring store and Studio rule-editor UI
```

Peer requirements:

- `@azx-pbc/axiom`, `@azx-pbc/axiom-react`, and `@azx-pbc/axiom-form-builder` peer on `react@^19.0.0`.
- `@azx-pbc/axiom-web` peers on `react@^19.0.0` and `react-dom@^19.0.0`.
- `@azx-pbc/axiom-native` peers on `react@^19.0.0`, `react-native>=0.78.0`, and optional `expo>=53.0.0`.
- TypeScript hosts using React must install `@types/react` alongside `react`.

The compiler ships a binary named `axiom-cli`. Invoke it through your package manager:

```sh
pnpm exec axiom-cli check form.json
```

!!! danger "Never run `npx axiom-cli` or `npx axiom`"

    Neither `axiom-cli` nor `axiom` is published by this project. Both are unrelated unscoped
    packages on the public npm registry (`axiom-cli` installs a third-party `axiom` binary), so
    running `npx axiom-cli` or `npx axiom` can fetch and execute unrelated third-party code. Always
    install `@azx-pbc/axiom-compiler` in your project and invoke `pnpm exec axiom-cli` (or your
    package manager's local binary runner).

## 2. Write the first document

```json
{
  "schemaId": "s_example",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}
```

Four root members are required: `schemaId`, `schemaVersion`, `exprVersion`, and `fields`. A field
whose primitive admits a control must declare one (`string` admits ten; a `record` declares members
instead). Bounds and formats are `validate` rules, not field keywords.

Two common first-run mistakes:

- `compile()` takes the document's **text**, not a parsed object. Passing an already-parsed object
  returns `JSON_INGEST_ERROR` at `$` ("the document must be supplied as text").
- [The authoring contract](../llms.txt) shows both the bare document to copy and an executed test
  vector whose `schema` member wraps that document beside `input`, `env`, and `expect`. Compile the
  bare document (or the vector's `schema` member); `compile()` refuses `schema`/`input`/`env`/`expect`
  as undeclared root members.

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

A compile states declared evidence, never a publish verdict: there is no `ready` member. Branch on
`ok` before reading `result.schema`.

## 4. Evaluate

```ts no-extract
import { evaluate } from '@azx-pbc/axiom-runtime';

const server = evaluate(
  result.schema,
  { values: { f_note: 'The lift is out of service.' } },
  { tier: 'server' },
);
```

- A server-tier rule on a device reports `DEFERRED` with a `DEFERRED_SERVER_CHECK` diagnostic; the
  report's `status` is `DEFERRED` too. Run the check on the server and evaluate again.
- On React Native/Hermes, where Metro does not tree-shake, import `evaluate` from
  `@azx-pbc/axiom-runtime/evaluate`: that `/evaluate` subpath exposes the same evaluator names and
  loads only the modules it reaches, not the root entry's whole graph.
- Compile and evaluate default in opposite directions on purpose. Local evaluation uses
  `DEFAULT_EVALUATION_TIER` (`client`) and fails closed: an omitted `tier` never runs a server rule
  the host did not claim. The artifact itself states its target, and the runtime refuses a client
  artifact (whose server rules are deferred stubs) evaluated at a stated `tier: 'server'`. A server
  host states `tier: 'server'` explicitly and evaluates the server artifact. Compilation defaults to
  `DEFAULT_EVIDENCE_TIER` (`server`) so the artifact carries declared evidence for publish
  verification.
- For a body you did not construct, use
  `evaluateSubmission(compiled, body, env?, authority?, trust?)`: the body carries the record's
  values only, and `context`, `overlay`, `access`, `redacted`, or `sessionWrites` in it are always
  refused at `$.<member>`. The host passes those facts through `authority: SubmissionAuthority`
  (which also carries `lookup` and `heldValues`); its access source is `authority.overlay` or
  `authority.access`, never both. `trust` states what the process has authorised — the access
  projection, the server-captured signatures, or the reason it already authorised the body; omitting
  it leaves `trust: 'unstated'` and skips write checks. `evaluate()` assumes a value already in the
  wire contract and throws on stray members instead of returning a refusal; always send untrusted
  network bodies to `evaluateSubmission()`. See
  [Backend evaluation, form rules, and agent loops](./backend-and-guards.md).

| Body or authority member                                                   | Door's answer                                                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `context`, `overlay`, `access`, `redacted`, or `sessionWrites` in the body | `$.<member>`, "the host's answer about this submission, never a member of its body" |
| `authority` supplies `overlay` and `access` together                       | `authority.access`, the overlay-or-projection refusal                               |
| `authority.overlay.accessVersion` disagrees with `env.accessVersion`       | `$.accessVersion`, naming both versions                                             |
| `overrides` in the body                                                    | `$`, an undeclared member; the approval set is `evaluateGate`'s fourth argument     |

### Fill a form without a browser

A record does not need a renderer. `evaluate` answers the sealed report and `submissionVerdict`
answers whether the record may be submitted:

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

`renderLayout` reads **evaluated** layout views — `evaluatePresentation(...)` here, or
`useLayout()` under a `FormProvider` — not `artifact.layout`, which is the authored tree. For a
mounted form, wrap the subtree in one `FormProvider` and bind each control with `useField`, or mount
`RenderedForm` from `@azx-pbc/axiom-web` to paint the body with the reference controls. See
[Host a form](./host-a-form.md). Two page obligations stay with the host: a wizard host moves focus
to the new step heading and announces the step in a status region, and the page sets `dir` and
`lang` for its locale ([wizard focus and document direction](./host-a-form.md#wizard-focus-and-document-direction-are-page-obligations)).

Access is fail-closed. A provider with no `overlay` and no `access` renders every field `read_only`,
so a form you mean to be editable must name its editable fields. The two props are mutually
exclusive at the type level, and a JavaScript caller passing both throws `AccessSourceError`
(`ACCESS_SOURCE_INVALID`).

Messages are rendered through the artifact's own catalogue: `formatCatalogueMessage(schema, key,
locale)` (from `@azx-pbc/axiom-runtime/messages`) or `useFormatMessage` (from
`@azx-pbc/axiom-react`). Add a locale by declaring it in the document; no host locale database is
consulted.

## 6. Publish gate

```ts no-extract
import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';

const verification = verifyPublishReadiness(compiled);
if (!verification.ready) {
  for (const gap of verification.gaps) console.error(`${gap.kind} ${gap.path}: ${gap.detail}`);
}
```

Readiness is derived only from evidence this call executed: the artifact's embedded `testCases` plus
any scenario suites you pass. A `validate` rule needs one case that fires (`FAIL`) and one that does
not (`PASS`); drop either and the gap names the rule and its `testCases` path. Store
`publishReport(verification)` when you need a verdict without the run transcript.

Always verify the **server** artifact. A device artifact compiled with `target: 'client'` is refused
with a `client_artifact` gap before any case runs, because its server-tier rules are deferred stubs
that hold no cases.

## Names that trip people

| You are looking at     | What it is                                             | The other one                                                                                   |
| ---------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `compile(source)`      | one call over JSON **text**; branch on `ok`            | `checkSchema` discards the artifact; `compileExpr` compiles one expression against declarations |
| `evaluate`             | a record already in the wire contract                  | `evaluateSubmission` is the door for `unknown`; `evaluateExpr` answers one compiled expression  |
| `evaluatePresentation` | the evaluated layout views `renderLayout` takes        | `artifact.layout` is the authored tree, not evaluated                                           |
| `field.value`          | the wire union (`money` is an object, empty is `null`) | `field.text` is the display text; `useFieldValue` is the tagged domain a control branches on    |
| `access`               | a flattened per-reference projection you resolved      | `overlay` is the rule set the runtime resolves; supply one, never both                          |
| `declaredEvidence`     | the gaps a compile's own vectors leave                 | `verifyPublishReadiness` is the verdict over evidence it executed                               |
| `renderErrorSummary`   | the announced summary, built apart from the tree       | `renderLayout` is the tree; the summary needs `idPrefix` from `useIdPrefix()`                   |

## Extending without forking

| You need                                                  | The seam                                                                                                    | Guide                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| your own table storage                                    | implement `LookupPort` and pass it as `env.lookup`; the report records provenance either way                | [Offline artifacts](./offline-artifacts.md)                   |
| a new locale                                              | declare `locales` and `defaultLocale`, add the entries to `messages`; render through the compiled catalogue | [Authoring: getting started](../authoring/getting-started.md) |
| your own control markup                                   | bind controls with `useField` or override slots via `components` / `layout` on `RenderedForm`               | [Custom components](./custom-components.md)                   |
| a new control **kind**                                    | not a host option: the vocabulary is closed, and a name outside `CONTROLS` is refused by the metaschema     | [Adoption limits](./adoption-limits.md)                       |
| your own option loading                                   | `optionSources` on `FormProvider`, keyed by the `sourceId` the document declares                            | [Live scheduling availability](./scheduling-availability.md)  |
| your own message formatting for dates, money, percentages | `useFormatMessage(locale, formatValue)` / `formatMessage`                                                   | [React bindings reference](../../packages/react/README.md)    |

## Where to go next

- [Authoring: getting started](../authoring/getting-started.md) — from four required members to a
  dataset-backed form.
- [The authoring contract](../llms.txt) — the complete schema and expression reference, generated
  from the registries.
- [Publishing](../authoring/publishing.md) — executed publish evidence and scenario suites.
- [Architecture: boundaries](../architecture/boundaries.md) — what Axiom owns and what your
  application owns.
- [Adoption limits](./adoption-limits.md) — supported toolchains, module formats, and host
  responsibilities.
- [Output safety](./output-safety.md) — which outputs are byte-exact data and which sinks must
  escape.
