# Host a workflow: one artifact at a time

Your application orchestrates the multi-stage journey, and Axiom provides the form engine for one stage at a time without persisting workflow state. Most multi-stage programs combine four core patterns: read-only reviews, warn-and-continue acknowledgments, dynamic checklists, and primary gates. This guide explains who owns each responsibility, demonstrates each pattern with working code, and maps common workflow requirements to their schema patterns and tests.

For the full library-versus-application boundary, see [Architecture: boundaries](../architecture/boundaries.md). For supported toolchains and v1 language scope, see [Adoption limits](./adoption-limits.md).

## The division, stated once

A **touchpoint** is a single compiled artifact rendered under one access overlay for one user. Respondents and reviewers can share the exact same artifact, differing only in the access overlay your backend provides. Your application decides who is viewing the form and what they can access; Axiom evaluates the rules and computes the resulting form state.

**Your application owns:** user identity, roles, and per-record authorization; server-side redaction; constructing each user's access overlay; capturing and authorizing approvals; approval storage and audit trails; workflow stages and transitions; queues and send-back routing; scheduling and assignment; linked records; document rendering and storage; network transport and notifications.

**Axiom owns:** the fields, rules, gates, and override semantics defined in the artifact; resolving an access overlay into per-field permissions; access-safe rule evaluation and write checks; evaluating host-supplied gate overrides; and producing the sealed evaluation report and readiness verdict.

Both lists align with the interaction lifecycle in [boundaries.md](../architecture/boundaries.md) and the detailed breakdown in [adoption-limits.md](./adoption-limits.md) section 3. Always re-evaluate verdicts on your server before acting on them: client-produced report hashes, gate verdicts, and submission payloads are proposals, and the engine weighs host-stored overrides against the hashes of the record they were approved for.

## 1. A review reads the earlier stage's own artifact

To review a previous submission, render that submission's original compiled artifact in read-only mode using an access overlay. Reviewers permitted to inspect the record receive `read_only` access. Reviewers without permission receive `hidden` access, which omits everything (value, label, required indicator, and withheld message) so the UI never leaks whether a field exists (`ACCESS-1.3.3`).

Keep the previous submission as its own record instead of copying it into `context`. A `record`
context root is read as one value and its members are not readable (`CTX-1.2.1`), so a context that
must compare individual facts declares each one as its own dotted root; `toContextRoots()` converts
a nested host object into that shape (see [adoption-limits.md](./adoption-limits.md) for related
records and derived facts). A review screen reads the existing record directly against its own
artifact.

```typescript
import { evaluate } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationReport,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The access answer one review is read under. A reviewer who may read the record gets
 * `read_only`; a reviewer who may not gets `hidden`, which delivers nothing at all.
 */
function reviewOverlay(accessVersion: number, mayRead: boolean): AccessOverlay {
  return { accessVersion, defaultAccess: mayRead ? 'read_only' : 'hidden', rules: [] };
}

/**
 * An earlier stage's submission, rendered for a reviewer from that submission's own artifact.
 * Nothing is lifted into `context`: the record stays a record and is reviewed against its own
 * artifact, because a context is read one root at a time and never member by member.
 */
export function reviewEarlierStage(
  submitted: {
    readonly artifact: CompiledSchema;
    readonly values: Readonly<Record<string, WireValue>>;
  },
  reviewer: { readonly accessVersion: number; readonly mayRead: boolean },
): EvaluationReport {
  return evaluate(
    submitted.artifact,
    { values: submitted.values, overlay: reviewOverlay(reviewer.accessVersion, reviewer.mayRead) },
    { tier: 'server' },
  );
}
```

Retain the compiled artifact alongside each stored submission, as described in [versioning.md](./versioning.md), so reviews always evaluate against the exact schema version the respondent filled out. Pass `tier: "server"` when evaluating reviews on your backend against the server artifact (the runtime rejects evaluating a client-targeted artifact at the server tier).

Browser proof lives in `examples/web/e2e/access.spec.ts`, where one artifact and record render with different overlays for a referrer and a supervisor (hiding restricted sections and masking protected fields). Engine behavior is verified in `packages/runtime/src/__tests__/access-readiness.test.ts`.

## 2. Warn and continue, with the acknowledgment as data

Rules with `severity: "warn"` or `severity: "info"` never block submission (`RULES-1.1.5`). They appear in the evaluation report, and submission readiness does not treat them as blockers.

When your workflow requires users to explicitly acknowledge a warning before continuing, model the acknowledgment as a regular field that becomes required whenever the warning triggers (that is, on the negation of the warning's validity expression):

- **Text or file acknowledgment (note, reason, attachment):** Set `requiredWhen` on the acknowledgment field to the negated warning condition.
- **Checkbox acknowledgment:** Because a checkbox needs a `true` value (not merely presence), add a blocking `validate` rule written as `<warning expression> or (present(f_acknowledged) and f_acknowledged == true)`. The `present(...)` check ensures an untouched checkbox fails as `BLOCKED` instead of evaluating to `UNKNOWN` (`UNDETERMINED`).

Because an empty string (`""`) counts as present, add a blocking `validate` rule checking `len(trim(...)) > 0` whenever a text acknowledgment must contain real text.

Because the acknowledgment is a schema field, its value travels in the submission payload. The engine itself does not record a separate "warning read" flag in the evaluation report.

```typescript
import { compile } from '@azx-pbc/axiom-compiler';
import { submissionVerdict } from '@azx-pbc/axiom-runtime';

/**
 * The warning and the acknowledgment are two declarations. The rule is `warn`, so it never
 * blocks; the acknowledgment is a field, and its requirement is the negation of the rule's own
 * condition.
 */
const DOCUMENT = {
  schemaId: 's_continue_with_acknowledgment',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_area_sqm', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_acknowledgement',
      primitive: 'string',
      control: 'textarea',
      requiredWhen: 'not(f_area_sqm > 0)',
      requiredMessageKey: 'msg.acknowledge',
    },
  ],
  rules: [
    {
      ruleId: 'r_area_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_area_sqm',
      evaluateOn: 'client',
      severity: 'warn',
      messageKey: 'msg.area',
      expr: 'f_area_sqm > 0',
    },
    {
      ruleId: 'r_acknowledgement_content',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_acknowledgement',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'msg.acknowledge',
      expr: 'f_area_sqm > 0 or len(trim(f_acknowledgement ?? "")) > 0',
    },
  ],
  messages: {
    'msg.area': { en: 'A zero area is unusual.' },
    'msg.acknowledge': { en: 'Acknowledge the zero area to continue.' },
  },
} as const;

/**
 * The outcome a host gates on, for the record a respondent filled. `{ f_area_sqm: "0" }` is
 * `BLOCKED` on the missing acknowledgement, and a blank acknowledgement is blocked too. The same
 * record with `f_acknowledgement` filled is `SUBMIT`, and a positive area passes the warning so
 * nothing is required, even when the optional acknowledgement holds an empty string.
 */
export function outcomeOf(values: Readonly<Record<string, unknown>>): string {
  const compiled = compile(JSON.stringify(DOCUMENT));
  if (!compiled.ok) throw new Error('the document on this page must compile');
  return submissionVerdict(compiled.schema, { values }, { tier: 'client' }).outcome;
}
```

### Composing warnings into a blocking gate with `rule_ok`

Duplicating a warning expression inside a second blocking rule becomes fragile once a warning uses a complex predicate or originates from a `screen` or `gate` rule. Instead, declare a blocking `gate` whose items reference each warning rule directly via `rule_ok("r_warn_...")`:

- **Single expression, three rule kinds:** `rule_ok(ruleId)` reads the named rule's evaluated outcome without suppressing `severity: "warn"` rules. It evaluates to `FAIL` when a `warn` `validate` rule fails, when a `warn` `screen` rule decides either `SCREEN_FAIL` or `SCREEN_REFER` (both fold to `FAIL`), or when a `warn` `gate` rule fails.
- **Zero predicate duplication:** Write the acknowledgment item as `rule_ok("r_warn_area") or (present(f_ack_area) and f_ack_area == true)` for a checkbox, or `rule_ok("r_warn_area") or len(trim(f_ack_area ?? "")) > 0` for a text explanation.
- **Independent multi-warning enforcement:** Give each warning its own acknowledgment field and its own item in the blocking gate (`rule_ok("r_warn_a") or ...`, `rule_ok("r_warn_b") or ...`). Each warning then blocks independently until its own acknowledgment is satisfied, on both the client and the server (`evaluateSubmission()` and `submissionVerdict()`). Because `rule_ok` treats a rule whose target field is hidden by a `visible` rule as `PASS` (`RULES-2.1.10`), an acknowledgment for a hidden warning never blocks submission.

### Avoid a single shared acknowledgment checkbox

Do not collapse multiple warnings into one shared boolean field (such as a single `f_warnings_acknowledged` checkbox). A single boolean drifts silently in three ways:

- **Additive drift (`A -> AB`):** The respondent triggers Warning A, checks the shared box, and then edits another field so Warning B also triggers. The box stays `true`, silently bypassing Warning B.
- **Replacement drift (`A -> B`):** The respondent acknowledges Warning A, then edits the record so Warning A clears and Warning B fires instead. The shared box remains `true` for a warning the respondent never confirmed.
- **Magnitude drift:** Even with a single warning, a respondent can trigger a threshold warning at one value (for example, `15000`), check the box, and then raise the value to `9999999` while the boolean stays `true`. A plain boolean proves the rule fired and was acknowledged, not which exact input magnitude was confirmed.

### Choosing the right warn-and-confirm primitive

| Requirement                                                                                            | Shipped primitive                                                                                                                                                                            | Notes                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authoritative, server-enforced per-warning acknowledgment (including independent multi-warning checks) | Per-warning acknowledgment field plus a blocking `gate` item using `rule_ok("r_warn_...")` (or `requiredWhen` + blocking `validate` for single-field notes)                                  | Enforced identically on client and server via `evaluateSubmission()` / `submissionVerdict()`, with zero predicate duplication across `warn` `validate`, `warn` `screen`, and `warn` `gate` rules.                                      |
| Transient submit-time warning review dialog with no schema field                                       | Host-owned confirmation dialog reading `useWarnings()` from `@azx-pbc/axiom-react` before calling `form.handleSubmit(...)`                                                                   | `useWarnings()` surfaces visible client-evaluated `warn` and `info` outcomes from `validate`, `screen`, and `gate` rules. Server-tier `DEFERRED` warnings are unknown on the client and must be handled in your backend response flow. |
| Cryptographic value pinning (preventing magnitude drift after confirmation)                            | `signature_ref` field with `covers` listing the warned inputs and acknowledgment fields, verified by `digest([...], context.schema_version) == f_signature.dataHash` and `verifySignature()` | Any post-confirmation edit to a covered field invalidates the digest immediately. See [Signature capture](../authoring/signature-capture.md).                                                                                          |
| Cross-revision, actor, or localized-copy audit trail                                                   | Host-owned audit record stored beside `{ compiledArtifact, submittedRecord, sealedReport }`                                                                                                  | Records the authenticated principal, timestamp, rendered locale and warning copy displayed to the user, and revision history outside the form artifact.                                                                                |

For a host that reads warnings outside React, `describeFormState` produces a runtime `FormState`, and `deriveFormWarnings(formState, { ruleTargets: ruleTargetFieldMapOf(compiled) })` from `@azx-pbc/axiom-react` applies the same visibility and severity rules as `useWarnings()` without a session or a report seal. Inside a session, `useWarnings()` subscribes to live updates while `form.getWarnings()` returns the committed snapshot from a submit or workflow handler; a staged proposal that has not been applied commits nothing, so neither reflects it until applied.

### Server evidence package and the `reportHash` boundary

When your backend accepts a submission through `evaluateSubmission(compiled, body, { tier: 'server' }, authority, trust)`, check `outcome.outcome === 'evaluated'` and `outcome.readiness.verdict === 'SUBMIT'` (a `warn`- or `info`-severity gate never holds the verdict below `SUBMIT`; see [One primary gate verdict per artifact](#4-one-primary-gate-verdict-per-artifact)), then retain the evidence package together:

`{ compiledArtifact, submittedRecord, sealedReport }`

Here `sealedReport` is `outcome.report` and `submittedRecord` is the accepted, reconciled record in `outcome.input.values`. Retain it alongside the effective evaluation environment (`tier`, `accessVersion`, `recordDate`, and `capabilities` per `EvaluationEnv`), `outcome.rowManifest` when assigned arrays are present, and any server `context`, access policy, and lookup tables needed for replay.

Be precise about what `sealedReport.reportHash` covers:

- **What `reportHash` commits to:** `reportHash` is the canonical SHA-256 digest of the report body (`schemaId`, `schemaVersion`, `exprVersion`, `behaviorHash`, `status`, `accessVersion`, `access`, `rules` including each rule's `status`, `severity`, and `ruleHash`, `gates`, `screens`, `primaryGateId` and `primaryScreenId` when present, `diagnostics`, `lookups`, and `composition` when composed). It proves the report body has not been altered since sealing and pins the exact warning rules (`ruleHash`, `status: 'FAIL'`, `severity: 'warn'`) that fired.
- **What `reportHash` does not hash directly:** The sealed report does not embed `submittedRecord` (`input.values`), host `context`, or the literal text of an acknowledgment field. Two submissions with different non-empty acknowledgment notes that produce identical rule outcomes can share the same `reportHash`. To prove which values and acknowledgment text were submitted, retain `submittedRecord` alongside `sealedReport` in your own storage (and bind them with a `signature_ref` when cryptographic value pinning is required); re-evaluating `submittedRecord` against `compiledArtifact` under the recorded server authority and evaluation environment reproduces the same `reportHash`.

`sealReport` produces an unkeyed canonical SHA-256 digest for deterministic reproduction, not a host cryptographic signature or tamper-evident archive; signing, timestamping, and compliance archiving belong to your host (see [Offline artifacts: compliance archiving and host responsibilities](./offline-artifacts.md#compliance-archiving-and-host-responsibilities)).

Gate waivers are distinct from warning acknowledgments. A gate override includes the gate ID, actor, and `reasonCode` (with no free-text note field, because your application stores reviewer comments in its own approval record; see [adoption-limits.md](./adoption-limits.md)).

Related fixtures and tests: `spec/corpus/business-process/intake-request/` (blocking consent checkbox folded into a gate), `spec/corpus/business-process/feedback-form/` (`r_low_rating_comment` conditional text requirement), `packages/runtime/src/__tests__/firing-branches.test.ts`, and `test/model/validation-matrix.test.ts`.

## 3. A checklist whose rows come from earlier answers

The `rowsFrom` property declares an expected row count without automatically creating rows (`MODEL-2.1.22`). When the array's actual length differs from the expected count, readiness reports a blocking mismatch, and your app reconciles the rows. Three mechanisms can populate checklist rows, each with clear row-identity behavior:

| Mechanism                                                  | When to use it                               | Row identity                                                                                                                      |
| ---------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| an array-scope `compute` writing the complete record array | the checklist is fully derived and read-only | the natural or value key included in each computed row                                                                            |
| an `append` or `insert` engine operation the host issues   | the rows are editable                        | an `assigned` row takes one `IdFactory` call, reused between a proposal and its commit; natural and value keys come from row data |
| a `suggests.append` alternative the user accepts           | rows are suggested based on earlier answers  | the array assigns the row key the same way as a host `append`                                                                     |

Issuing a container-level value write directly to the engine replaces the entire list in one operation. On arrays identified by row data (`natural` or `value` keys), this can change the row count. On an `assigned` array, a direct container write can update existing row values when the count stays the same, but adding or removing rows fails with `IDENTITY_UNSUPPORTED` because a raw value write cannot mint host row IDs.

In React, `replace` handles this transparently: when an `assigned` array's length changes, `FormStore` converts the replacement into `removeRow` and `append` operations so each new row calls your `IdFactory`. When the count is unchanged, it performs a container write and keeps the existing row manifest intact.

```typescript
import { createEngine, toEngineOperations } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  EngineOutcome,
  IdFactory,
  SessionRefusal,
  SuggestedOperation,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * An alternative the report already evaluated, applied as engine operations. `toEngineOperations`
 * is the one projection from a reported alternative to the operation the session commits, so a
 * host that applies what a reader accepted cannot hand-roll a second mapping.
 */
export function applyAlternative(
  artifact: CompiledSchema,
  values: Readonly<Record<string, WireValue>>,
  operations: readonly SuggestedOperation[],
  idFactory: IdFactory,
  overlay: AccessOverlay,
  identity: Readonly<Record<string, readonly string[]>>,
): EngineOutcome | SessionRefusal {
  const engine = createEngine(artifact, {
    input: { values, overlay },
    ports: { idFactory },
    identity,
  });
  const proposed = engine.propose(toEngineOperations(operations, 'user'));
  if (proposed.outcome === 'refused') return proposed;
  return engine.commit(proposed.candidate);
}

/**
 * A row the host seeds itself. It is the same operation shape, and the array's own identity decides
 * the key the row receives.
 */
export function seedRow(
  artifact: CompiledSchema,
  values: Readonly<Record<string, WireValue>>,
  members: Readonly<Record<string, WireValue>>,
  idFactory: IdFactory,
  overlay: AccessOverlay,
  identity: Readonly<Record<string, readonly string[]>>,
): EngineOutcome | SessionRefusal {
  const engine = createEngine(artifact, {
    input: { values, overlay },
    ports: { idFactory },
    identity,
  });
  const proposed = engine.propose([
    { kind: 'append', fieldId: 'f_checklist', value: { ...members }, origin: 'user' },
  ]);
  if (proposed.outcome === 'refused') return proposed;
  return engine.commit(proposed.candidate);
}
```

Pass your persisted row manifest as `identity` when resuming an `assigned` array so existing rows keep their IDs and `IdFactory` is called only for newly added rows. When previewing via `propose` and then calling `commit`, the minted ID is reused once so the committed row matches the preview.

Proof and tests: `spec/corpus/business-process/pet-enrolment/` (`f_pets` with `rowsFrom: "f_pet_count"`), `packages/runtime/src/__tests__/rows-from.test.ts`, `packages/runtime/src/__tests__/engine.test.ts`, `packages/react/src/__tests__/staged-write.test.tsx`, and `examples/web/e2e/site-visit.spec.ts`.

## 4. One primary gate verdict per artifact

`evaluateGate()` returns a top-level verdict for `report.primaryGateId`, which the schema designates at the root (the compiler requires it whenever gates exist; see `RULES-2.1.13`). If an artifact declares no gates, `evaluateGate()` returns `hasGate: false` with `reason: 'no_gate'`.

Approved overrides for secondary gates are still evaluated and recorded on their respective entries in `report.gates`, leaving the primary gate's verdict independent. If two workflow stages each need their own primary gate verdict and lifecycle, model them as separate artifacts.

```typescript
import { evaluateGate } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  GateOverride,
  GatesReport,
} from '@azx-pbc/axiom-runtime';

/** The close-out answer a host acts on, and the gate it belongs to. */
export type CloseOut =
  | { readonly hasVerdict: false; readonly reason: 'no_gate'; readonly report: EvaluationReport }
  | {
      readonly hasVerdict: true;
      readonly gateId: string;
      readonly verdict: string;
      readonly gates: GatesReport | undefined;
      readonly report: EvaluationReport;
    };

/**
 * One call, one verdict, and the approvals the host already authorised. An approved override for
 * another declared gate is weighed and recorded on that gate's report entry.
 */
export function closeOut(
  artifact: CompiledSchema,
  input: EvaluationInput,
  approved: readonly GateOverride[],
): CloseOut {
  const decided = evaluateGate(artifact, input, { tier: 'server' }, approved);
  if (!decided.hasGate) {
    return { hasVerdict: false, reason: decided.reason, report: decided.report };
  }
  return {
    hasVerdict: true,
    gateId: decided.gateId,
    verdict: decided.outcome,
    gates: decided.report.gates,
    report: decided.report,
  };
}
```

Form readiness and gate evaluation serve distinct roles: `describeFormState()` computes `SUBMIT`, `BLOCKED`, or `UNDETERMINED` across the whole record, while `evaluateGate()` evaluates the primary gate. Severity splits these two surfaces. Among rule and gate outcomes, only `block`-severity ones can hold `readiness.verdict` below `SUBMIT` or move `report.status` from `PASS`; a `warn` or `info` gate never blocks either, even while it is failing. Separately, block-severity diagnostics such as `ENGINE_ERROR` and `STALE_DATA` affect `report.status` regardless of the owning rule's severity, and structural constraints (required fields, cardinality, scale, media limits, row count, invalid or unavailable options, and screen blockers) can hold `readiness.verdict` below `SUBMIT` independently. Persist on `readiness.verdict === 'SUBMIT'`. For an unoverridden gate without a permissive read-only refusal, `evaluateGate()` applies no severity filter: `FAIL` and `UNKNOWN` map to `BLOCKED` whatever the gate rule's declared severity, `PASS` maps to `OPEN`, and `DEFERRED` maps to `DEFERRED`. Accepted approvals yield `OVERRIDDEN` (not `OPEN`); a read-only refusal on a non-hard gate with `onReadOnlyError: 'warn'` leaves an undecided gate `PASS`/`OPEN` and `'defer'` yields `DEFERRED` (a genuine `FAIL` still maps to `BLOCKED`); and declared-fact blockers such as cardinality, scale, media, row count, or invalid or unavailable options can force `BLOCKED` even when the gate itself is open. A `warn`-severity gate's `BLOCKED` is not itself a readiness refusal, so route it in your workflow; for example, send the record to a reviewer. If your acceptance policy requires the primary gate to be `OPEN`, check `evaluateGate().outcome === 'OPEN'` as well before persisting (or use `severity: 'block'` so readiness enforces it); `OVERRIDDEN` is a waiver, not `OPEN`. See [Backend evaluation, form rules, and agent loops](./backend-and-guards.md#1-an-untrusted-submission-evaluatesubmission-and-evaluategate) and [Host a form](./host-a-form.md#1-mount-one-session) for how readiness and gate verdicts combine.

Tests: `packages/runtime/src/__tests__/gate.test.ts` and `test/model/computed-and-rule-matrix.test.ts`.

## Auditable overrides for computed defaults

On a `defaultCompute` rule, `overrideFieldId` points to a companion field. While that companion is absent or `null`, the computed default applies. As soon as the companion holds any readable, non-null value, the override activates: the target field keeps its stored value and later recomputations leave it untouched. The engine does not inspect or require specific properties inside the companion. If the current user cannot read the companion field, the default stays unapplied because the engine cannot determine whether an override is active.

To build an auditable override trail, declare the companion as a `record` containing `original_computed`, `reason_code`, `note`, and `overridden_by`. Your application populates those fields, verifies authorization for the override, and saves them alongside the record. See [`spec/semantics/rules-v1.md`](../../spec/semantics/rules-v1.md) (`RULES-2.1.8`) and [computed-fields.md](../authoring/computed-fields.md) for schema examples.

Proof and tests: `spec/corpus/expr/expr.defaultCompute.override/` (which uses a plain string `manual` as the companion) and `test/model/computed-and-rule-matrix.test.ts`.

## Hidden fields render nothing

Fields marked `hidden` by an access overlay are omitted completely from the UI: no label, no required indicator, and no placeholder message. Showing any hint that a hidden field exists creates an existence oracle (`ACCESS-1.3.3`).

Other restricted states behave distinctly: `read_only` displays the value; `masked` shows your placeholder text with a withheld notice; a stored `write_only` field shows a withheld notice (while a `write_only` value typed in the current session stays visible until submitted); and a server-redacted field displays your deferral note. See [host-a-form.md](./host-a-form.md) ("A record the backend only partly holds") for UI wiring, and `examples/web/e2e/access.spec.ts` for end-to-end verification.

## Searchable catalogs and pinned reference data

For large, searchable catalogs (such as products, facilities, or taxonomy codes), declare `optionSource: { "kind": "host", "sourceId": "..." }` on a `combobox` field. Your registered loader receives the user's search `query` along with the source ID, field ID, row key, declared `dependsOn` values, the session context roots (`request.context`), pagination cursor, page size, and cancellation signal. Read `request.signal` as the cancellation channel and `request.signal.abortSignal` when the platform provides a real `AbortSignal`; the top-level `abortSignal` field is a deprecated alias of `request.signal.abortSignal` kept for one release. A provider `context` change reloads pages keyed by that context, and an equal context does not. The query is trimmed and capped at 200 code points, and it never enters field values, rules, reports, or submissions. A host-sourced `select` keeps standard paginated dropdown behavior, while `combobox` enables live search. On React, pass a `defer` timer (such as `browserDefer` from `@azx-pbc/axiom-web`) to `FormProvider`; searching without a `defer` port fails before calling the loader.

Your loader owns the option labels as host copy. Because an unknown `labelKey` falls back to displaying its own string directly, managed catalogs do not need to bundle hundreds of static entries inside the schema's `messages` map.

Fuzzy matching and ranking also live inside your option loader. Expr intentionally omits fuzzy string operators, and digest-pinned datasets use exact keys, so implement custom ranking or typo tolerance in your search service and return the matched options.

Use digest-pinned reference datasets (queried with `in_set`, `lookup`, and `decide_keys` via `LookupPort`) whenever rule outcomes must be deterministically auditable and verifiable offline (see [offline-artifacts.md](./offline-artifacts.md)). Use a host catalog when options come from a live searchable service.

Tests and examples: `packages/react/src/__tests__/option-search.test.tsx`, `packages/web/src/__tests__/search-combobox.test.tsx`, `examples/web/e2e/catalog.spec.ts` (`?fixture=catalog` in the Web example over a 500-entry catalog), `test/runtime/dataset-expressions.test.ts`, and `packages/runtime/src/__tests__/lookup.test.ts`.

## Observing committed publishes outside render

`FormProvider.onPublish` reports each committed-state publish to the provider's callback. A host that holds a `FormHandle` outside React can observe the same channel through `handle.subscribePublish(listener)` and read the latest snapshot from `handle.getPublish()`, while a component can call `useSessionPublish()` for that snapshot. The sequence starts at 0 before the first publish and increases once per publish, `trace.recordChanged` separates record edits from blur, reconfigure, and option-page publishes, and summary-only notifications from `publishForm()` never advance the sequence or notify publish subscribers.

The snapshot is identity-stable between publishes and frozen, so it works directly as a `useSyncExternalStore` snapshot. This host store bridges the handle channel into an external store and releases the handle subscription when the session ends:

```typescript
import { useSyncExternalStore } from 'react';
import type { FormHandle, SessionPublish } from '@azx-pbc/axiom-react';

export interface HostPublishStore {
  readonly getPublish: () => SessionPublish;
  readonly subscribePublish: (listener: () => void) => () => void;
  readonly release: () => void;
}

/** Bridges one form handle's publish channel into an external store for host UI. */
export function createHostPublishStore(handle: FormHandle): HostPublishStore {
  const listeners = new Set<() => void>();
  const release = handle.subscribePublish(() => {
    for (const listener of [...listeners]) listener();
  });
  return {
    getPublish: () => handle.getPublish(),
    subscribePublish: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    release,
  };
}

/** Reads the form's last committed publish snapshot through React's external store contract. */
export function useHostPublish(store: HostPublishStore): SessionPublish {
  return useSyncExternalStore(store.subscribePublish, store.getPublish, store.getPublish);
}
```

## The requirement inventory

Each row maps a common multi-stage workflow requirement to its Axiom schema pattern and automated test proof. Where a capability belongs to your application outside v1, the row points to the recommended host pattern and [adoption-limits.md](./adoption-limits.md).

| Requirement                                                                    | Authored pattern                                                                                                                 | Proof                                                                                                                                                                                    |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typed entry: text, long text, phone, email, URL                                | Built-in `control` vocabulary; `phone` stores the entered string, with `is_phone` available for optional strict E.164 validation | `packages/web/src/__tests__/control-writes.test.tsx`, `docs/authoring/fields-and-controls.md`, `test/runtime/value-builtins.test.ts`                                                     |
| Address and coordinate, with host geocoding                                    | `address` and `coordinate` primitives, plus geocoded attributes passed via host-resolved context roots                           | `spec/semantics/model-v1.md`, `spec/corpus/business-process/address-capture/`, `spec/corpus/business-process/coordinate-capture/`                                                        |
| Numeric bounds, units, scale and money                                         | Field properties `minimum`, `maximum`, `units`, `scale`, `maxScale`, and `currency`                                              | `test/model/primitive-control-matrix.test.ts`, `spec/metaschema/schema.v1.json`                                                                                                          |
| A format that varies by program                                                | A `matches` or `len` validation rule using a pattern or length configured on the document                                        | `docs/expr/reference/matches.md`, `packages/compiler/src/__tests__/`                                                                                                                     |
| Yes/no, select, radio, checkbox group, multiselect, rank, tags, rating, likert | Built-in `control` vocabulary on scalar or array fields                                                                          | `packages/react/src/__tests__/control-render-table.test.tsx`, `spec/metaschema/schema.v1.json`                                                                                           |
| A searchable managed catalog                                                   | Host `optionSource` with live query forwarding on a `combobox` field                                                             | `packages/react/src/__tests__/option-search.test.tsx`, `examples/web/e2e/catalog.spec.ts`                                                                                                |
| Repeating line items, per-row rules, cardinality, row keys                     | An `array` field with item-scope rules, `minItems`/`maxItems`, and a `natural`, `value`, or `assigned` row key                   | `docs/authoring/arrays-and-row-keys.md`, `packages/runtime/src/__tests__/item-rules.test.ts`, `test/runtime/scalar-arrays.test.ts`                                                       |
| Multi-file upload with a per-file note and document type                       | A record array combining a `media_ref`, a `select`, and a `textarea` per row                                                     | `docs/authoring/media-and-attachments.md`, `packages/web/src/__tests__/media-capture-component.test.tsx`, `test/model/workflow-patterns.test.ts`                                         |
| Typed document completeness                                                    | `minItems`, `required`, and declared media type and size constraints                                                             | `packages/runtime/src/__tests__/mandatory-media-readiness.test.ts`, `spec/corpus/business-process/site-evidence/`                                                                        |
| Signature and acknowledgment                                                   | `signature_ref` with `covers`, a `dataHash` validation rule, and `verifySignature` against a retained schema catalogue           | `docs/authoring/signature-capture.md`, `test/runtime/signature.test.ts`                                                                                                                  |
| A scheduled slot                                                               | A `timeslot` field backed by a host loader keyed by filter inputs                                                                | `examples/web/e2e/scheduling.spec.ts`, `test/runtime/timeslot.test.ts`                                                                                                                   |
| Computed value and an auditable override                                       | `compute` or `defaultCompute` paired with a host-managed companion override record                                               | `spec/corpus/expr/expr.defaultCompute.override/`, `test/model/computed-and-rule-matrix.test.ts`                                                                                          |
| Cross-field consistency                                                        | `validate` rules referencing multiple field bindings                                                                             | `spec/semantics/rules-v1.md`, `spec/corpus/business-process/scheduling/`                                                                                                                 |
| Bounds computed from other answers                                             | A `validate` rule comparing a field against another field's value                                                                | `docs/expr/guide.md`, `spec/corpus/business-process/booking-form/`                                                                                                                       |
| Blocking error versus warn-and-proceed with acknowledgment                     | Rule `severity`, plus a dedicated acknowledgment field required when the warning fires                                           | `spec/semantics/rules-v1.md`, `spec/corpus/business-process/intake-request/`, `packages/runtime/src/__tests__/firing-branches.test.ts`, `test/model/workflow-patterns.test.ts`           |
| Validation against reference data                                              | A `datasetRef` queried with `in_set`, `lookup`, or `decide_keys` via `LookupPort`                                                | `docs/integration/adoption-limits.md`, `test/runtime/dataset-expressions.test.ts`, `spec/corpus/business-process/rate-table/`                                                            |
| Conditional show, hide, require and disable, sections included                 | `visible`, `required`, and `enabled` rules, `visibleWhen` and `requiredWhen` properties, and layout section `visibleWhen`        | `packages/runtime/src/__tests__/conditional-section.test.ts`, `packages/runtime/src/__tests__/form-state.test.ts`, `test/runtime/visibility-cascade.test.ts`, `docs/authoring/layout.md` |
| Defaults and narrowed option lists                                             | `optionSource.dependsOn`, `compute` rules, and the three option availability states                                              | `packages/runtime/src/__tests__/option-availability.test.ts`, `docs/authoring/configurators.md`                                                                                          |
| A conditionally required explanation                                           | `requiredWhen` declared on the explanation field                                                                                 | `spec/semantics/rules-v1.md`, `test/model/validation-matrix.test.ts`                                                                                                                     |
| Review outcome with a required explanation                                     | An outcome field with `requiredWhen` on the explanation; waived gates record a `reasonCode` and actor                            | `spec/corpus/business-process/case-review/`, `docs/integration/adoption-limits.md`                                                                                                       |
| A checklist from earlier answers                                               | `rowsFrom` for expected counts, plus array-scope `compute`, host `append`, or `suggests.append` alternatives                     | `spec/semantics/model-v1.md`, `packages/runtime/src/__tests__/rows-from.test.ts`, `packages/runtime/src/__tests__/engine.test.ts`, `test/model/workflow-patterns.test.ts`                |
| Per-principal visibility of one artifact                                       | Five-state access overlay with `exact`, `template`, `container`, and `section` rules                                             | `packages/runtime/src/__tests__/access-readiness.test.ts`, `packages/runtime/src/__tests__/access-overlay.test.ts`, `examples/web/e2e/access.spec.ts`                                    |
| Read-back of the report and readiness                                          | Sealed evaluation report, `FormState.verdict`, `blockers`, and deferred checks                                                   | `packages/runtime/src/__tests__/submission-verdict.test.ts`, `docs/integration/adoption-limits.md`                                                                                       |
| Stages, queues, scheduling, roles and linked records                           | Managed by your application, paired with the form primitives and host loaders described above                                    | `docs/architecture/boundaries.md`, `docs/integration/adoption-limits.md`                                                                                                                 |

## Next steps

- [Host a form](./host-a-form.md): Set up `FormProvider`, hooks, and the reference web renderer.
- [RBAC and access](./rbac-and-access.md): Map your application's permissions to access overlays.
- [Adoption limits](./adoption-limits.md): Review v1 scope boundaries and recommended host patterns.
- [Architecture: boundaries](../architecture/boundaries.md): Read the full system responsibility split.
