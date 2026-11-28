# Boundaries: what Axiom is, and what the integrating application owns

Axiom is a **library**, not a service. It defines a document and artifact contract, evaluates that
artifact against one record, and publishes headless bindings. The library performs no I/O: no fetch,
no storage, no clock, no locale lookup, no ambient state. Every fact it did not receive is absent,
and that absence is a stated outcome rather than a guess.

[`assurance.md`](./assurance.md) maps each guarantee this shape buys to the executable test that
proves it and the command that runs it.

The one I/O path is the `axiom-cli` command (`packages/compiler/src/cli.ts` and `src/cli/`), a
build-time command that reads schema, suite and dataset files (and `-` for standard input) and
writes an artifact, a report or a diff (and `-` for standard output). The CLI is a build tool, not a
runtime: `packages/compiler`'s browser-safe entry carries no Node built-in, and no device path
imports the CLI. A host that compiles in a browser calls `compile()` directly on text it already
holds.

Each package's host surface is the entry points its `exports` map publishes. The runtime and the
compiler also publish a `./testing` subpath (`packages/runtime/src/testing.ts` and
`packages/compiler/src/testing.ts`) for this repository's own parity suites, counted budget tests
and drift gates. That door is **not a host API and carries no compatibility guarantee**: it holds
the parity oracle, the process-lifetime counters and the compiler's message-slot walk, none of
which a host calls. The counters are deliberately absent from the runtime's `.` and `./evaluate`
doors, because `./evaluate` is the narrow entry a Hermes host takes to avoid the root graph.

One engine serves a service catalogue, an intake form and an agent filling a form in a chat, and
none of them shares a backend or a process model.

## The layers

| Layer                                                   | Owner                                                                                                                                           | What crosses the seam                                                                                 |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Configuration**                                       | The application authors it — by hand, or through `@azx-pbc/axiom-builder`, Axiom's host-side authoring store — and Axiom compiles and hashes it | one JSON document → one frozen artifact, identified by its canonical digest and by its `behaviorHash` |
| **Data**                                                | The application fetches it and decides what to send                                                                                             | the record and declared context for _one_ evaluation; nothing else is read                            |
| **Access**                                              | The application decides it from its own authority                                                                                               | an overlay (`{ accessVersion, defaultAccess, rules[] }`) and the set of withheld targets              |
| **Rules and validation**                                | Axiom                                                                                                                                           | outcome, diagnostics, computed values, visibility, gates, screens and the canonical report            |
| **State**                                               | The application owns the lifecycle; Axiom's session holds UI state only                                                                         | committed values, patches and subscriptions — never persistence or orchestration                      |
| **Transport, storage, workflow, queues, notifications** | The application                                                                                                                                 | nothing: Axiom has no client for any of them                                                          |

Authoring is a host-side capability, not a device one. The builder is a fourth lockstep package
that depends on the compiler and the runtime, is banned from the runtime, the compiler, the React
bindings and every example client by `pnpm lint`'s one-way graph, and is checked for absence in the
emitted client bundles by `tools/verify-client-bundle.ts`. The document it produces is compiled at
build time or on the server; a device receives the artifact.

The four middle layers meet in one pure evaluation. Configuration is immutable and hashed; data and
access are inputs to one call; rules are the function. Two evaluations of the same artifact, record,
context, overlay and environment produce the same report bytes, on any host, offline.

The layers a _consumer_ can stop at — the exact package door for each, what it adds, and the
contract that lets a host replace a piece without taking the level above — are stated in
[`layers.md`](./layers.md). This page owns the application seam; that page owns the ladder. The
one-row-per-seam inventory, with an honest open/closed/gap status and the test that proves each,
is [`extensibility.md`](./extensibility.md).

## The lifecycle of one interaction

1. The application authors a document and calls `compile()`. The compiler either returns a frozen
   artifact or refuses with every problem it found, each naming a `code`, a `path` and a `detail`
   (plus structured hints such as `suggestions`, `expected` or a layout reason where the refusal
   knows them). A compile diagnostic states what is wrong with the document. A one-sentence
   `repair` belongs to the authoring store's `AuthoringRefusal`, not to the compile: the editor
   states how to fix a change it declined, and the compiler states why a document fails.
2. A request arrives. The application authenticates the principal, decides what that principal may
   see and change, and fetches only that data.
3. It passes the record, the declared context, the resolved access overlay and the environment
   (tier, record date, capabilities, lookup port) to `evaluate()` — or, for an interactive surface,
   to the session the React bindings drive.
4. Axiom returns the canonical report: rule outcomes, diagnostics, computed values, visibility, keyed
   gates and screens, lookup provenance, the access projection and the `reportHash`.
5. The application renders from that report and, when the user submits, sends the submission to its
   own API.
6. The API validates and authorises the submission itself. A client-produced report hash, gate
   verdict or submission projection is a proposal; the server re-derives what it acts on.

## Access is presentation, not protection

The access overlay exists so the UI and the rules agree with a decision the application already made:
which controls render, which are read-only, which values a rule may answer from. It is not a security
boundary. Client code is untrusted — a principal can read everything a device holds and submit
anything — so the API redacts on read and authorises on write
(`spec/semantics/access-v1.md` `[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`).

What Axiom guarantees on the client is narrower and exact: it never invents a value it was not given,
it never emits a field's own withheld value — or a message argument, lookup key or presentation
readout that would quote one — and it refuses a write its own projection disallows so the control and
the refusal cannot disagree. An expression read lifted by `allowMaskedRead` is the stated exception:
a `compute`/`defaultCompute` that reads the lifted field delivers the value it derives on a
deliverable target.

## Server-tier rules on a device

A client-target compile does not strip a server-tier rule. It keeps the declaration — `ruleId`, kind,
scope, field, severity, message key and gate items — and replaces its expression with the boolean
literal `true` (each gate item's expression likewise). The device therefore reports the rule
`DEFERRED` instead of evaluating it, so a report still names every rule the artifact declares and a
gate still shows the item it is waiting on. The authored expression only ever reaches a server
artifact, which the application evaluates where it runs its server.

## One owner per fact

Every concept below has one owner. A second file that carries the same fact is a generated copy, and
a gate compares it with the owner. A table entry with no gate is a decision to be made, not a copy to
be trusted.

| Fact                                      | Owner                                                                                                                                                               | Generated or derived copy                                                                                                                      | Gate                                                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document and artifact contract            | `spec/metaschema/schema.v1.json` (with `spec/metaschema/common.v1.json`)                                                                                            | `packages/compiler/src/schema/schema-v1.generated.ts`, `packages/runtime/src/model/members.generated.ts`, `spec/metaschema/authoring.llm.json` | `pnpm metaschema:check` (byte-for-byte, via `tools/sync-metaschema.ts --check`)                                                                          |
| Artifact shape the runtime evaluates      | `packages/runtime/src/model/schema.ts` and `packages/runtime/src/model/types.ts`; artifact-only root members in `packages/compiler/src/compile/artifact-members.ts` | none: `compile()` validates the composed artifact against the metaschema plus exactly that artifact-only list before narrowing it              | `packages/compiler/src/__tests__/artifact-members.test.ts` and the member-list alignment in `packages/compiler/src/__tests__/artifact-alignment.test.ts` |
| Locale-tag grammar                        | `packages/compiler/src/messages/locale.ts`                                                                                                                          | the `$defs.localeCode` pattern in the metaschema                                                                                               | the locale drift case in `packages/compiler/src/__tests__/locales.test.ts`                                                                               |
| Layout grammar                            | `packages/compiler/src/layout/grammar.ts`                                                                                                                           | the `layoutNode` definition in the metaschema                                                                                                  | `packages/compiler/src/__tests__/artifact-alignment.test.ts`                                                                                             |
| Control matrix                            | `packages/compiler/src/schema/controls.ts`                                                                                                                          | the `field.control` vocabulary in the metaschema                                                                                               | `packages/compiler/src/__tests__/artifact-alignment.test.ts`                                                                                             |
| Message slots                             | `packages/compiler/src/messages/slots.ts`                                                                                                                           | the message-key members of the metaschema                                                                                                      | `packages/runtime/src/__tests__/architecture-authorities.test.ts`                                                                                        |
| Rule firing table                         | `packages/runtime/src/eval/firing.ts`                                                                                                                               | none: publish readiness, the scenario runner and a host all call it                                                                            | the publish and scenario suites, `packages/compiler/src/__tests__/publish-verify.test.ts`                                                                |
| Rule-kind vocabulary                      | `packages/runtime/src/model/types.ts` (`RULE_KINDS`, `RuleKind`)                                                                                                    | none: `isRuleKind`, the runtime's `no_blocking` and the compiler's cross-checks read the tuple                                                 | `packages/runtime/src/__tests__/vocabulary.test.ts`, `packages/compiler/src/__tests__/authored-compile.test.ts`                                          |
| Tier vocabulary                           | `packages/runtime/src/model/types.ts` (`TIERS`, `Tier`, `DEFAULT_EVALUATION_TIER`, `DEFAULT_EVIDENCE_TIER`)                                                         | none: the artifact target, evaluation environment, publish environment, suite reader and CLI all name it                                       | `packages/compiler/src/__tests__/tier-default.test.ts`, `packages/runtime/src/__tests__/request.test.ts`                                                 |
| Deferred client stub                      | `packages/compiler/src/compile/rules.ts` (`clientStub`, `isDeferredStub`)                                                                                           | none: publish readiness reads the predicate rather than the shape                                                                              | `packages/compiler/src/__tests__/publish-verify.test.ts`, `packages/compiler/src/__tests__/client-stub.test.ts`                                          |
| Unreachable branch of a literal rule      | `packages/runtime/src/eval/firing.ts` (`unreachableBranchOf`)                                                                                                       | none: the publish fold reads it beside the firing table                                                                                        | `packages/runtime/src/__tests__/form-state.test.ts`, `packages/compiler/src/__tests__/publish-verify.test.ts`                                            |
| Artifact revision classification          | `packages/compiler/src/publish/classify.ts` (`classifyArtifactDiff`)                                                                                                | none: `axiom-cli diff` and the builder's `diffAgainstPublished` both read it                                                                   | `packages/compiler/src/__tests__/classify.test.ts`                                                                                                       |
| Revision migration classification         | `packages/compiler/src/publish/migrations.ts` (`revisionRequirements`)                                                                                              | none: `axiom-cli diff` prints it and the builder's `diffAgainstPublished` reads one hop at a time                                              | `packages/compiler/src/__tests__/migrations.test.ts`, `packages/builder/src/__tests__/diff.test.ts`                                                      |
| Row identity, both doors                  | `packages/runtime/src/eval/addressing.ts` (`addressingOfItems`) and `spec/semantics/identity-v1.md` `IDENT-2.1.9`                                                   | the session manifest (`eval/engine/identity.ts`), the reader's covered targets and the item rule all call the one answer                       | `packages/runtime/src/__tests__/row-identity-contract.test.ts`, `row-addressing-authority.test.ts`                                                       |
| Submission verdict                        | `packages/runtime/src/eval/verdict.ts` (`submissionVerdict`) and `packages/runtime/src/eval/state/readiness.ts` (`FormState.verdict`)                               | the React `FormSummary.verdict` reads the derived state; `handleSubmit` reads the summary rather than `ready`                                  | `packages/runtime/src/__tests__/submission-verdict.test.ts`                                                                                              |
| Step-scoped rule folds                    | `packages/runtime/src/eval/rule/steps.ts`, stated by `spec/semantics/rules-v1.md` `RULES-1.1.12`                                                                    | none: `rule_ok_in`, `no_blocking_in` and `required_in` all read the one step index                                                             | `packages/runtime/src/__tests__/step-scope.test.ts`                                                                                                      |
| Report bytes and commitments              | `packages/runtime/src/canonical/jcs.ts` and `packages/runtime/src/eval/seal.ts`                                                                                     | none                                                                                                                                           | the golden oracle, `packages/runtime/src/__tests__/golden-oracle.test.ts`                                                                                |
| Publish environment and evidence digest   | `packages/compiler/src/publish/environment.ts` (`normalizeEnvironment`, `environmentHashOf`)                                                                        | none: `environment` and `environmentHash`; `evidenceHash` folds them with behaviour, pins and each case's verdict                              | the environment and evidence-hash cases in `packages/compiler/src/__tests__/publish-verify.test.ts`                                                      |
| Text direction per locale                 | `packages/runtime/src/expr/direction.ts` (the vendored CLDR 49 script map)                                                                                          | none: the map travels with the runtime because Hermes carries no text-direction data                                                           | `packages/runtime/src/__tests__/direction.test.ts`                                                                                                       |
| Built-in reference pages                  | `packages/runtime/src/expr/builtin-docs.ts` (and `builtins.ts`)                                                                                                     | `docs/expr/reference`, `docs/expr/diagnostics.md`, `docs/llms.txt`                                                                             | `pnpm docs:check`                                                                                                                                        |
| Runtime entry names                       | the `exports` map of `packages/runtime/package.json` and its entry modules                                                                                          | `test/runtime-entry-split.test.ts`                                                                                                             | `pnpm test:unit test/runtime-entry-split.test.ts`                                                                                                        |
| Package entry names and test-only surface | the `exports` maps of `packages/runtime/package.json` and `packages/compiler/package.json`, and their `src/testing.ts` doors                                        | `test/package-entry-surface.test.ts`                                                                                                           | `pnpm test:unit test/package-entry-surface.test.ts`                                                                                                      |
| Client-bundle absence of build packages   | the one-way graph in `.oxlintrc.json` plus `tools/verify-client-bundle.ts`                                                                                          | the marker lists the bundle gates carry                                                                                                        | `pnpm lint` and `test/verify-client-bundle.test.ts`                                                                                                      |

## What TypeScript cannot state

Some combinations the API exists to refuse are also refused in the type system, so a TypeScript
host meets them while the program is being written rather than as a refusal of a call it made.
That is not the whole set: most of these rows are answered at the boundary too. `evaluateSubmission`
and the wire readers refuse the access pair at `$.access` and `authority.access`
(`packages/runtime/src/model/wire.ts`), a host-only body member at `$.<member>`, `tier` at
`$.tier`, and an artifact's `exprVersion` in `assertArtifactReceipt`; `FormProvider` throws
`AccessSourceError` for a pair of access sources (`packages/react/src/store/inputs.ts`). A
JavaScript host therefore meets those at run time, at the boundary it crosses. Two rows are the
type's alone: a `SubmissionAuthority` carrying `values` is inert at run time, because the record is
read from the body, and a `lookup` value missing one of `LookupPort`'s four resolution members is
carried into the environment untouched.

The pins for these combinations live in `test/types/cannot-state.test.ts`, whose compilation is
the assertion: each pin is an unused-when-widened `@ts-expect-error`, so `pnpm typecheck` fails the
moment a public type becomes wide enough to express what it refuses. This table is the
authoritative set, and a row below and its pin in that lane stand or fall together. That lane is
the authority for the table rather than the only file holding a pin: the access-pair row is
pinned again in `packages/runtime/src/__tests__/request.test.ts`, `access-overlay.test.ts`,
`submission-boundary.test.ts` and `test/security/access-algebra.test.ts`. Those copies were kept,
not moved, because each sits beside the runtime case that exercises the same boundary; none of them
is a second authority over the table.

One row is stated against the _value's_ type rather than against a member. An untrusted submission
body arrives `unknown`, which states no members, so `evaluateSubmission` is generic over it and
refuses a typed value that can state a host-only member: removing that refusal leaves the pin's
directive unused, exactly as widening a member would. The guard reads those members through
`keyof`, so a type whose `keyof` names none crosses it and meets the runtime refusal instead:
`unknown`, and any shape with a string index signature, where `keyof` collapses to
`string | number` and a member the shape also declares by name stays invisible.

| Illegal combination                                                        | Where the type refuses it                                                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `overlay` with `access` on one `EvaluationInput`                           | the `AccessSource` union in `packages/runtime/src/model/access.ts`                                                       |
| `overlay` with `access` on one `SubmissionAuthority`                       | the same `AccessSource` union, shared by both doors                                                                      |
| a `SubmissionAuthority` carrying a submission body (a value with `values`) | `SubmissionAuthority.values?: never`, so the typed value that holds the record is not what only the host states          |
| a body of `evaluateSubmission` whose _type_ states a host-only member      | the body parameter's guard in `packages/runtime/src/eval/evaluate.ts`, over `HostOnlySubmissionMember` (`model/wire.ts`) |
| a `Tier` outside the `'client' \| 'server'` pair                           | the `Tier` tuple in `packages/runtime/src/model/types.ts`                                                                |
| an artifact `exprVersion` other than `1`                                   | the literal member on `CompiledSchema` and `CompiledExpression`                                                          |
| a `FormProvider` with both access sources                                  | `FormProviderProps` = the provider's base props & the same `AccessSource` union                                          |
| a `lookup` value missing one of `LookupPort`'s four resolution members     | the `LookupPort` interface a host supplies at `EvaluationEnv.lookup` and `SubmissionAuthority.lookup`                    |

## Deferred structural splits

The module-shape review found several modules that own more than one mechanism. They are recorded
here, not performed in this pass: each is a multi-module refactor whose seam is a design decision, and
moving one mid-initiative would make an unrelated change harder to review. The follow-up starts from
this list.

- `packages/react/src/form-store.ts`: extract `store/submit.ts` (submit lifecycle, in-flight call,
  failing bindings) and `store/chrome.ts` (layout and gate views with their identity memos). The
  session shell keeps the engine, candidate, commit and publish core.
- `packages/runtime/src/eval/engine/ops.ts`: extract `engine/declarations.ts` (the declaration index
  and record path read/write) and `engine/session-writes.ts` (the unlock bookkeeping).
- `packages/builder/src/store/apply.ts`: extract `store/layout-edit.ts` (one path-rebuild recursion
  instead of the two in `appendLayoutChild` and `setGroupColumnsIn`) and `i18n/mint.ts` (key
  derivation, collision and catalogue write).
- Diagnostic location: make `SchemaDiagnostic.instancePath` total. The semantic walkers only state a
  rendered `path`, and the builder reads that back through the compiler's `parseDocumentPath` — the
  builder's second reading of the notation is deleted — but the diagnostic still carries one
  location in two spellings.
- Preview handle: construct it from an allow-list of the runtime members the preview states, instead
  of `...engine` plus an `Omit` list, so a member the runtime adds is absent until it is classified.

## Deliberately absent

- No storage, database or record lifecycle.
- No authentication, session or token handling; no principal, role or credential in the schema.
- No transport: no HTTP client, no retries, no queues, no webhooks.
- No workflow: no task assignment, sequencing, escalation, dashboards or notifications.
- No clock, locale or randomness: a record date and a locale catalogue are inputs.
- No server-tier execution environment: a device artifact keeps a server-tier rule's declaration as
  a `DEFERRED` stub (above); the application evaluates the real expression on its own server.
- No authoring surface on a device: the builder is a host-side package, and every client-bundle gate
  proves it absent.
