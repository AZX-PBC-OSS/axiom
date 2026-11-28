# Integrate Axiom

An empty project becomes a form that evaluates, renders and publishes. Read it first; the task
guides below go deeper. Throughout these guides, a **door** means a published import path in a
package's `exports` map (either the package root or a narrower subpath such as
`@azx-pbc/axiom-runtime/evaluate`); [`docs/architecture/layers.md`](../architecture/layers.md#1-the-ladder-as-it-ships-today)
§1 lists every level and the doors it ships.

- [`first-form.md`](./first-form.md) — compile a document, evaluate a record and paint it with
  the headless hooks in ten minutes.
- [`host-a-form.md`](./host-a-form.md) — `FormProvider`, `useField`, rows, wizard, React Native.
- [`react-native.md`](./react-native.md): `@azx-pbc/axiom-native` on React Native and Expo,
  including Hermes constraints, runtime theming, control and layout container override seams, device
  capture ports, and subpath doors.
- [`host-a-workflow.md`](./host-a-workflow.md): one artifact per stage, which side owns each fact,
  the review, warn-and-continue, checklist and gate patterns, and one row per form requirement.
- [`scheduling-availability.md`](./scheduling-availability.md): dependent host option sources,
  cursor paging, unavailable slots and submit-time conflict recovery for coded slots and `timeslot`
  schedules.
- [`public-forms.md`](./public-forms.md): anonymous public consent forms under a fail-closed
  `AccessOverlay`, in-document consent wording, strict signature coverage capture, and server-side
  `evaluateSubmission` verification.
- [`custom-components.md`](./custom-components.md) — bring your own design system: a Mantine
  adapter, the hook per control, errors/help/required, rows, signature and media, and what the
  host owns.
- [`backend-and-guards.md`](./backend-and-guards.md) — untrusted submissions, form rules and
  checks, external facts and agent loops.
- [`rbac-and-access.md`](./rbac-and-access.md) — your RBAC mapped onto `AccessOverlay`.
- [`offline-artifacts.md`](./offline-artifacts.md) — offline admission, lookup provenance, the
  seven-year record.
- [`offline-sql.md`](./offline-sql.md) — the device store behind admission: artifacts, datasets,
  drafts, sealed reports and a claim-safe submission queue, with the SQL transactions and the
  host-owned sync, conflict, retry and encryption.
- [`versioning.md`](./versioning.md) — what package semver, `exprVersion`, `schemaVersion` and
  `tableVersion` guarantee, and what a host must pin and keep.
- [`admin-studio.md`](./admin-studio.md) — embedding the headless authoring store in an Admin
  Studio: the store bridge, visual rules, the preview, scenario suites and the publish gate.
- [`output-safety.md`](./output-safety.md) — what the library returns byte-exact and what your
  spreadsheet, HTML or CSV sink must escape, including the CSV formula-neutralisation contract.
- [`hermes-parity.md`](./hermes-parity.md) — running your own document's cases on the Hermes V1
  engine React Native pins: the `--from` seam, what travels, and how to read a hash mismatch.

The calls on this page are the ones executed by
[`test/usability/first-integration.test.ts`](../../test/usability/first-integration.test.ts), which
`npx vitest run test/usability` runs; the blocks below are abbreviated to the call shape. The
fences are plain because `pnpm docs:check` owns the byte-exact TypeScript fences in the guides
beside this page, and every step names the test that proves it.

## 1. Install

```sh
pnpm add @azx-pbc/axiom-runtime @azx-pbc/axiom-compiler
pnpm add @azx-pbc/axiom-react react@^19    # a Web or React Native host
pnpm add @azx-pbc/axiom-web @azx-pbc/axiom-react react@^19 react-dom@^19  # the rendered web form
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react react@^19 react-native@^0.88  # the rendered React Native form
pnpm add @azx-pbc/axiom-builder            # an authoring tool, not a runtime
```

None of the eight names is on the public registry yet, so `pnpm add` answers `E404` until the
first publish lands; from a checkout, `pnpm install` links the same packages and their binary.
[`docs/authoring/getting-started.md`](../authoring/getting-started.md) describes that path. Once a
version publishes, the same commands resolve and the packages install ESM-only with Node `>=24`;
`@azx-pbc/axiom-web` additionally peers on `react-dom@^19` because its form mounts in a browser
tree.

The compiler installs a binary named `axiom-cli`. Invoke it through the package manager:

```sh
pnpm exec axiom-cli check form.json
```

`pnpm exec` fails with the install you are missing instead. Never run `npx axiom-cli` or
`npx axiom`: neither is a package this project publishes. Both are unscoped packages on the public
registry, and `axiom-cli@0.1.24` — published from an unrelated repository — installs a binary
named `axiom`, so `npx axiom-cli` would fetch and execute that third-party code under a name that
looks like this compiler's. Install the scoped compiler in the project that depends on it, then run
`pnpm exec axiom-cli` from there.

## 2. Write the first document

```json
{
  "schemaId": "s_example",
  "schemaVersion": 1,
  "exprVersion": 1,
  "fields": [{ "fieldId": "f_note", "primitive": "string", "control": "text" }]
}
```

Four root members are required: `schemaId`, `schemaVersion`, `exprVersion` and `fields`. A field
whose primitive admits a control must declare one (`string` admits ten; a `record` declares
members instead). Bounds and formats are `validate` rules, not field keywords.

Two traps that cost the first fifteen minutes:

- `compile()` takes the document's **text**, not an object. A caller that hands it a parsed
  document receives `JSON_INGEST_ERROR` at `$` with "the document must be supplied as text".
- [`docs/llms.txt`](../llms.txt) prints the document twice: the bare object to copy, and the
  executed vector whose `schema` member is that object plus `input`, `env` and `expect`. Compile
  the bare object (or the vector's `schema` member); the whole vector is a harness shape, and
  `compile()` refuses its `schema`/`input`/`env`/`expect` members as undeclared root members.

## 3. Compile

```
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

A compile states declared evidence, never a publish verdict: there is no `ready` member. Branch
on `ok`; the declaration types make passing `result` where an artifact belongs a compile error
(proved by [`naming-and-typing.test.ts`](../../test/usability/naming-and-typing.test.ts)).

## 4. Evaluate

```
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
  `@azx-pbc/axiom-runtime/evaluate`: that `/evaluate` subpath (a narrow door in the package's
  `exports` map) exposes the same evaluator names and loads only the modules it reaches, not the
  root entry's whole graph.
- The compile and evaluate entry points default in opposite directions on purpose. Local evaluation
  uses `DEFAULT_EVALUATION_TIER` (`client`) and fails closed: an omitted `tier` never runs a server
  rule the host did not claim. The artifact itself states its target, and the runtime refuses the
  one pairing that could fabricate a verdict: a client artifact, whose server rules are deferred
  stubs, evaluated at a stated `tier: 'server'`. A server host states `tier: 'server'` explicitly
  and evaluates the server artifact. Compilation defaults its target to
  `DEFAULT_EVIDENCE_TIER` (`server`) so the artifact carries the
  declared evidence, and publish evidence runs under it because the readers, runner and verifier
  execute that evidence.
- For a body you did not construct, use
  `evaluateSubmission(compiled, body, env?, authority?, trust?)`: the body is the record and nothing
  else, and `context`, `overlay`, `access`, `redacted` or `sessionWrites` in it are refused at
  `$.<member>`. The host passes those facts through `authority: SubmissionAuthority` (which also
  carries `lookup`); its access source is `authority.overlay` or `authority.access`, never both. A
  client must not author the access answer or the server-owned context it is judged by. `trust`
  states what the process has authorised — the access projection, the server-captured signatures,
  or the reason it already authorised the body; no stance means no write check, and the answer says
  `trust: 'unstated'`. `evaluate()` takes a value already in the contract; handed
  `JSON.parse(body)` it refuses the same stray member at `$`, as a thrown error rather than a
  refusal, because a value outside the contract at that door is programmer error and not a record
  an author can fix. Untrusted input therefore goes to `evaluateSubmission`, never here.

| Body or authority member                                                  | Door's answer                                                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `context`, `overlay`, `access`, `redacted` or `sessionWrites` in the body | `$.<member>`, “the host's answer about this submission, never a member of its body” |
| `authority` supplies `overlay` and `access` together                      | `authority.access`, the overlay-or-projection refusal                               |
| `authority.overlay.accessVersion` disagrees with `env.accessVersion`      | `$.accessVersion`, naming both versions                                             |
| `overrides` in the body                                                   | `$`, an undeclared member; the approval set is `evaluateGate`'s fourth argument     |

### Fill a form without a browser

A record does not need a renderer. `evaluate` answers the report and `submissionVerdict` answers
whether the record may be submitted:

```
import { submissionVerdict } from '@azx-pbc/axiom-runtime';

const decision = submissionVerdict(
  result.schema,
  { values: { f_note: 'The lift is out of service.' } },
  { tier: 'server' },
);
decision.outcome; // SUBMIT | BLOCKED | UNDETERMINED | REFUSED
if (decision.outcome !== 'REFUSED') decision.form.blockers;
```

`pnpm preview path/to/form.json` starts the repository's preview server for a human to type into.
It also answers a scripted fill: `POST /submit` with `{ "values": { ... } }` and a JSON answer of
`{ "kind": "report", "report": "<canonical report text>", "verdict": "PASS" }`, or
`{ "kind": "refused", "detail": "..." }`. The body carries `values` only, the server grants every
declared field `read_write`, and the evaluation runs at `tier: "client"`, so a server rule answers
`DEFERRED` there. The server binds to loopback, holds no credentials and persists nothing; a
non-POST request to `/submit`, or a body over 4 MiB, is refused. Use it to look at a record. In
anything you keep, call the runtime functions above.

## 5. Render

```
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
[`host-a-form.md`](./host-a-form.md). Two page obligations are the host's, not the library's:
a wizard host moves focus to the new step heading and announces the step in a status region, and
the page sets `dir` and `lang` for its locale ([§3](./host-a-form.md#wizard-focus-and-document-direction-are-page-obligations)).

Access is fail-closed. A provider with no `overlay` and no `access` renders every field
`read_only`, so a form you mean to be editable must name its editable fields. The two shapes are
mutually exclusive in the prop type now: supplying both is a TypeScript error, and a JavaScript
caller that supplies both still throws `AccessSourceError` (`ACCESS_SOURCE_INVALID`).

Messages are rendered through the artifact's own catalogue: `formatCatalogueMessage(schema, key,
locale)` (runtime `./messages`) or `useFormatMessage` (bindings). The host adds a locale by
declaring it in the document; it supplies no locale database.

## 6. Publish gate

```
import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';

const verification = verifyPublishReadiness(compiled);
if (!verification.ready) {
  for (const gap of verification.gaps) console.error(`${gap.kind} ${gap.path}: ${gap.detail}`);
}
```

Readiness is derived only from evidence this call executed: the artifact's embedded `testCases`
plus any scenario suites you pass. A `validate` rule needs one case that fires (`FAIL`) and one
that does not (`PASS`); drop either and the gap names the rule and its `testCases` path. The stored
shape is `publishReport(verification)`, which carries no run transcript.

Verify the **server** artifact. A device artifact — one compiled with a client target — is refused
with a `client_artifact` gap before any case runs, because its server-tier rules are deferred stubs
and a stub keeps no cases; the server artifact the same document compiles to is the one that has
evidence.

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

## What the usability suite proves

| Proof                                                                                                | Test                                                                                  |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| the path above, end to end, with public entries only                                                 | [`first-integration.test.ts`](../../test/usability/first-integration.test.ts)         |
| a host lookup port, a host component and a new locale without editing a package                      | [`extension-points.test.ts`](../../test/usability/extension-points.test.ts)           |
| code, path and repair for the three most common first-document mistakes                              | [`diagnostics-usability.test.ts`](../../test/usability/diagnostics-usability.test.ts) |
| the declarations refuse the misuse the guides warn about                                             | [`naming-and-typing.test.ts`](../../test/usability/naming-and-typing.test.ts)         |
| this page's links resolve and its examples stay prose-only (the executable copies live in the suite) | [`docs-contract.test.ts`](../../test/usability/docs-contract.test.ts)                 |

Run them with `npx vitest run test/usability`. They resolve the workspace's built `dist` entries,
so run `pnpm typecheck` once on a clean checkout first.

## Extending without forking

| You need                                                  | The seam                                                                                                    | Proof                      |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------- |
| your own table storage                                    | implement `LookupPort` and pass it as `env.lookup`; the report records provenance either way                | `extension-points.test.ts` |
| a new locale                                              | declare `locales` and `defaultLocale`, add the entries to `messages`; render through the compiled catalogue | `extension-points.test.ts` |
| your own control markup                                   | paint a `RenderControlNode` from `renderLayout`; the node carries the declaration, label and resolved hints | `extension-points.test.ts` |
| a new control **kind**                                    | not a host option: the vocabulary is closed, and a name outside `CONTROLS` is refused by the metaschema     | `extension-points.test.ts` |
| your own option loading                                   | `optionSources` on `FormProvider`, keyed by the `sourceId` the document declares                            | `host-a-form.md` §2        |
| your own message formatting for dates, money, percentages | `useFormatMessage(locale, formatValue)` / `formatMessage`                                                   | `packages/react/README.md` |

## First-run defects: status

These were found by following the guides as a hostile newcomer. Each was pinned by a test that
asserted the behaviour before it changed; the open ones stay pinned.

| #   | What a newcomer hit                                                                                                                                    | Where                                                                                                                                     | Status                                                                                                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `docs/llms.txt` printed only a vector wrapper and called it "the whole of a working document"; `compile()` refused `$.input`, `$.env`, `$.expect`      | `tools/llms-txt.ts` (the minimal-document section), regenerated into `docs/llms.txt`                                                      | **Fixed**: the page now prints the bare document in a `json` fence and the executed vector in its own `axiom-schema` fence; `first-integration.test.ts` reads both from the generated page                                                                                                                                                                   |
| 2   | a misspelt root member (`field` for `fields`) was reported as raw `unevaluatedProperties` jargon, with no suggestion                                   | `packages/compiler/src/schema/metaschema.ts` (the diagnostic builder and its root-member suggestion)                                      | **Partly fixed**: the nearest root members are suggested (`field` → `fields`), scoped to the document root, so a nested unknown member offers nothing. The `detail` still begins with the validator's keyword; see "Diagnostic prose that still comes from the metaschema" below. Pinned in `schema-diagnostics.test.ts` and `diagnostics-usability.test.ts` |
| 3   | one compile did not report every reason: a document-shape refusal returned before expressions were read, so an `expr` typo waited for the next compile | `packages/compiler/src/compile.ts` (`inspectSchemaDocument`, the stage that returns first), `tools/llms-txt.ts` (the diagnostics section) | **Fixed by stating the staging**: the page now says the refusing stage reports together and a closed-shape refusal never reaches the language stage. The compiler keeps one stage per pass; the three-mistake case is pinned as staged                                                                                                                       |
| 4   | the authoring guides said `npx axiom …`; without the compiler installed, `npx` can fetch an unrelated package named `axiom`                            | `docs/authoring/getting-started.md`, `docs/authoring/publishing.md`, `docs/integration/README.md`                                         | **Fixed** in all three: install the scoped compiler in the project that depends on it and run its binary through the package manager (`pnpm exec axiom-cli`); `npx axiom-cli` is named as the trap, because `axiom-cli@0.1.24` on the public registry is unrelated and installs a binary called `axiom`                                                      |
| 5   | `useField(fieldId, rowKey)` accepts a row key for a scalar field; the refusal is a runtime `AxiomError` inside a provider                              | `packages/react/src/store/fields.ts:52-68`, `packages/react/src/useField.ts:32`                                                           | **Recorded**: the bindings need a per-artifact binding hook that types the id and row domain; the accepted type is pinned by `naming-and-typing.test.ts`                                                                                                                                                                                                     |

### Diagnostic prose that still comes from the metaschema

`SCHEMA_INVALID` carries the validator's `keyword` and, for the keywords below, prefixes `detail`
with it. The `keyword` is the structured answer a tool switches on. The prose is the schema
validator's sentence, and a form author meets it without a repair:

| Observed `detail`                                                                       | What it means                                                       |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `unevaluatedProperties: Property "extra" does not match unevaluated properties schema.` | `extra` is not a member this object admits.                         |
| `minItems: Array has too few items (0 < 1).`                                            | The list needs at least one entry.                                  |
| `minLength: String is too short (0 < 1).`                                               | The text is shorter than the declared minimum.                      |
| `minimum: -1 is less than 0.`                                                           | The number is below the smallest value this member admits.          |
| `maximum: 9 is greater than 4.`                                                         | The number is above the largest value this member admits.           |
| `uniqueItems: Duplicate items at indexes 0 and 1.`                                      | Two entries of a list hold the same value.                          |
| `type: Instance type "string" is invalid. Expected "integer".`                          | The value has the wrong type; the sentence names the type it needs. |
| `const: Instance does not match 1.`                                                     | The member must be the stated constant.                             |
| `pattern: Instance does not match pattern …`                                            | The text does not match the declared pattern.                       |

A plain replacement belongs in `packages/compiler/src/schema/metaschema.ts`
(`describeRefusal`), one arm per keyword. Until that change lands, this page records what an author
sees. `maxItems`, `maxLength`, `additionalProperties`, `anyOf`, `oneOf`, `dependentRequired` and
`exclusiveMinimum` reach the same default arm and keep the validator's own wording.

Also fixed in this pass: the provider's props were two optional access members, so TypeScript
accepted both shapes the runtime refuses. `FormProviderProps` is now a union — one source, or
neither — and `naming-and-typing.test.ts` proves the compiler rejects the pair.

## Where to go next

- Authoring ladder, from four members to a dataset-backed form: [`docs/authoring/getting-started.md`](../authoring/getting-started.md).
- The whole authoring contract, generated from the registries: [`docs/llms.txt`](../llms.txt).
- Executed publish evidence: [`docs/authoring/publishing.md`](../authoring/publishing.md).
- What Axiom owns and what your application owns: [`docs/architecture/boundaries.md`](../architecture/boundaries.md).
- Supported toolchains, module formats and host responsibilities: [`adoption-limits.md`](./adoption-limits.md).
- Which concatenations are data and which sink must escape: [`output-safety.md`](./output-safety.md).
