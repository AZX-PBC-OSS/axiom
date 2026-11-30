# Host a workflow: one artifact at a time

A host drives a journey, and Axiom supplies the form for one stage at a time without keeping a
record of it. A staged program is four patterns: the review, warn-and-continue, the checklist and
the gate. Each fact has one owner, and each form requirement is one row with its authored pattern
and the proof that the pattern works.

The library/application split belongs to
[Architecture: boundaries](../architecture/boundaries.md), and the toolchain floor and the unmet v1
requirements belong to [Adoption limits](./adoption-limits.md).

## The division, stated once

A **touchpoint** is one artifact rendered under one overlay for one principal. The same artifact
serves a respondent and a reviewer, and the overlay is the only difference. That shape is what keeps
the boundary small: the host decides who is looking and what that principal may read, and Axiom
answers what the record is.

**The host owns** identity, roles and per-record authorisation; server-side redaction; construction
of each principal's overlay; the approval act and the actor's authorisation; approval storage and
audit; the stages and transitions; queues and send-back; scheduling and assignment; linked records;
document rendering and storage; transport and notifications.

**Axiom owns** the fields, rules, gates and override semantics declared in the artifact; the
resolution of an overlay into per-reference access; access-safe evaluation and the write guards;
the weighing of the overrides the host supplies; the sealed report and the readiness verdict.

Both lists are the ones [boundaries.md](../architecture/boundaries.md) states as the lifecycle of
one interaction, and the same responsibilities appear one at a time in
[adoption-limits.md](./adoption-limits.md) § 3. The server re-derives every verdict it acts on: a
client-produced report hash, gate verdict or submission projection is a proposal, so an approval the
host stores is the approval, and the engine only weighs it against the hashes of the record it was
granted for.

## 1. A review reads the earlier stage's own artifact

A review of an earlier submission renders that submission's own artifact, read-only, under an access
overlay. A reviewer who may read the record gets `read_only`. A reviewer who may not gets `hidden`,
which delivers nothing at all: no value, no label, no required mark and no "settled elsewhere"
sentence, because naming a field the principal was not delivered is an existence oracle
(`ACCESS-1.3.3`).

The previous record stays a record and never becomes a context root. A record-typed context root is
outside v1, which is why [adoption-limits.md](./adoption-limits.md) states the two spellings a host
has instead: flatten a related record into declared scalar roots, or state the derived fact as its
own root. A review screen needs neither, because it reads the record it already holds.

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
 * Nothing is lifted into `context`: a record-typed context root is outside v1, so the record
 * stays a record.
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

The record's artifact travels with the sealed record, which is what
[versioning.md](./versioning.md) asks a host to keep: a review is judged by the artifact the
submission was answered under, not by the document that replaced it. The call states
`tier: "server"` because a review runs where the record lives, against the server artifact; a
client artifact is refused at that tier rather than answering a device's deferred stubs.

`examples/web/e2e/access.spec.ts` proves the shape in a browser: one artifact and one served record,
with the host deriving each principal's overlay and capabilities. The referrer and supervisor see
different access answers, including the section a capability withholds and the value a mask
withholds.
`packages/runtime/src/__tests__/access-readiness.test.ts` proves the engine's half: which withheld
state is a handoff the server settles, which one leaves no question for the respondent, and which
readable gap still blocks.

## 2. Warn and continue, with the acknowledgment as data

A `warn` or `info` rule never blocks (`RULES-1.1.5`). It reports its outcome, the report states it,
and no readiness fold counts it as blocking. That is the whole of warn-and-continue on the engine's
side.

Where the program requires a positive acknowledgment before the stage may be submitted, the form
declares the acknowledgment as a field and a requirement conditioned on the warning's own firing
condition, which for a validity predicate is its negation. Two spellings answer different programs:

- a field whose presence is the acknowledgment (a note, a reason, a scanned reference) declares
  `requiredWhen` with the negation;
- a checkbox needs its value, not its presence, so a blocking `validate` rule guards the same case as
  `<the rule's expression> or (present(f_acknowledged) and f_acknowledged == true)`. The `present`
  guard matters: an untouched checkbox is absent, and a bare `f_acknowledged == true` answers
  `UNKNOWN` there, which states the record `UNDETERMINED` rather than `BLOCKED`.

Presence includes the empty string. Where a text acknowledgment must carry content, add a blocking
`validate` that passes when the warning does not fire or the trimmed acknowledgment is non-empty.
Without it, clearing the note to `""` or entering only spaces would submit as though the reader had
acknowledged the warning.

The acknowledgment travels in the submission because it is a field, and the engine records no
acknowledgment fact of its own: there is no member in the report that says a human read a warning.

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

A gate waiver is a different act and a different record. An accepted override carries the gate, the
actor and a `reasonCode`, and no note, because the reason code is the policy the host authorises
against; the free-text explanation a reviewer types belongs to the host's own approval record
([adoption-limits.md](./adoption-limits.md), "A gate that declares which roles may waive it, or a
note on a waiver").

`spec/corpus/business-process/intake-request/` is an executed document in this shape: `r_consent_true`
blocks submission until the consent checkbox holds `true`, and the gate folds it. `spec/corpus/business-process/feedback-form/`
carries the conditional form: `r_low_rating_comment` states the requirement as a guard over the
rating and the comment. `packages/runtime/src/__tests__/firing-branches.test.ts` and
`test/model/validation-matrix.test.ts` prove that a `warn` result never folds into the verdict while
a `block` result does.

## 3. A checklist whose rows come from earlier answers

`rowsFrom` states an expected count and never creates a row (`MODEL-2.1.22`). The array's length is
the actual count, a difference is a decided blocking fact in readiness, and the engine leaves the
reconciliation to the host. Three doors add a row, and each one names the identity the new row
receives.

| Door                                                       | When it fits                                  | Row identity                                                                                                                      |
| ---------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| an array-scope `compute` writing the complete record array | the checklist is wholly derived and read-only | the natural or value key each computed row carries                                                                                |
| an `append` or `insert` engine operation the host issues   | the rows are editable                         | an `assigned` row takes one `IdFactory` call, reused between a proposal and its commit; natural and value keys come from row data |
| a `suggests.append` alternative the reader accepts         | the rows are proposed from the record         | the array mints the key exactly as it does for a host `append`                                                                    |

A container value write issued straight to the engine sets the whole list in one write. On an array
whose rows are identified by their data it can change the row count. On an `assigned` array it may
replace row values but not add or drop a row: a value write cannot mint the host's ids, so the write
is refused with `IDENTITY_UNSUPPORTED`.

React's `replace` is the adapter's structural door, not a promise to issue that refused write. When
an assigned array's count changes, `FormStore` translates the replacement into `removeRow` and
`append` operations, so each added row still takes one host `IdFactory` call. At an unchanged count
it uses the container write and keeps the stored manifest. A natural key and a value key both come
from the row data, and an assigned key belongs to the host, whichever structural door adds the row.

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

Both helpers take the stored row manifest as `identity`, so resuming an assigned array keeps its
existing ids and mints only for the row being added. A proposal derives the state the commit installs,
so the factory is asked once for a row a host previews and then commits: the row the host painted is
the row the record holds.

`spec/corpus/business-process/pet-enrolment/` is the executed fixture: `f_pets` declares
`rowsFrom: "f_pet_count"` and the host reconciles the list.
`packages/runtime/src/__tests__/rows-from.test.ts` proves the count fact in both directions, and
`packages/runtime/src/__tests__/engine.test.ts` proves the structural operations, the minted keys and
the order they commit in. `packages/react/src/__tests__/staged-write.test.tsx` proves an assigned
container replacement commits through that door in both its direct and staged flows.
`examples/web/e2e/site-visit.spec.ts` proves the reader's side: a row the reader adds is named
for the reader, and an undecided total reads as a dash rather than as a failure.

## 4. One primary gate verdict per artifact

`evaluateGate()` returns its top-level verdict for `report.primaryGateId`, which the document root
designates and the compiler refuses to leave unset (`RULES-2.1.13`). An artifact that declares no
gate answers `hasGate: false` with the reason `no_gate` rather than inventing a verdict.

Overrides the host supplies for other declared gates are still weighed. Each accepted one satisfies
its own gate, is recorded on that gate's entry in the report, and leaves the primary gate's verdict
alone. A stage that needs its own primary verdict and its own lifecycle therefore uses its own
artifact: that is a design choice about stages, and one artifact with two gates is a different one.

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

The readiness fold a page reads is separate from this verdict and does not replace it:
`describeFormState()` answers `SUBMIT`, `BLOCKED` or `UNDETERMINED` for the whole record, while the
gate door answers the one gate.
[Backend evaluation, form rules, and agent loops](./backend-and-guards.md#1-an-untrusted-submission-evaluatesubmission-and-evaluategate)
and [Host a form](./host-a-form.md#1-mount-one-session) state how readiness and gate verdicts
compose, including the case where nothing decided is wrong and a server check is still open.

`packages/runtime/src/__tests__/gate.test.ts` proves both halves: the call decides the primary gate,
and an override naming a gate that is not the primary is decided against that gate while the primary
keeps its own verdict. `test/model/computed-and-rule-matrix.test.ts` proves the same shape beside a
second gate that stays blocking.

## The computed override, as the engine implements it

`overrideFieldId` names a companion value. While the companion is absent or `null` the computed
default applies. Any companion value the evaluation can read, that is decided and not `null`,
activates the override: the target keeps the value the record already holds, and a later recompute
does not replace it. The engine requires no particular shape, looks for no member inside the
companion, and interprets no name. A companion the device may not read leaves the default unapplied,
because the engine cannot tell whether an override is active.

An auditable override is therefore a document declaration rather than an engine behaviour. Declare a
`record` companion carrying `original_computed`, `reason_code`, `note` and `overridden_by`, and the
host captures those members, authorises the act that wrote them, and stores them with the record.
Neither the original value nor the actor is engine-derived, and the companion persists exactly when
it is part of the hydrated, synced or replayed record.
[`spec/semantics/rules-v1.md`](../../spec/semantics/rules-v1.md) `RULES-2.1.8` states the same
contract, and [computed-fields.md](../authoring/computed-fields.md) shows the declarations.

The sealed vector `spec/corpus/expr/expr.defaultCompute.override/` is the running proof that the
companion's shape carries no meaning: its companion is the plain string `manual`, and the target keeps
`kept`. `test/model/computed-and-rule-matrix.test.ts` proves the other two arms: a `null` companion and
an absent one both let the default apply.

## A hidden field renders nothing

A field the access answer hides is not rendered at all. There is no label, no required mark and no
sentence explaining that it was settled elsewhere, because a sentence naming a field the principal was
not delivered is an existence oracle (`ACCESS-1.3.3`).

The other withheld states do speak, and they say different things. A `read_only` value is shown.
A `masked` value paints the host's stand-in. A `write_only` value the server stores paints the host's
sentence, and a `write_only` value this session wrote is readable again. A value the server redacted
is a handoff the receipt names. [host-a-form.md](./host-a-form.md) § "A record the backend only partly
holds" carries the page-level wiring, and `examples/web/e2e/access.spec.ts` proves each sentence in a
browser, including the absence of a required mark on a control nobody may answer.

## Searchable catalogs and pinned reference data

A managed catalog is a host source with a query. The document declares
`optionSource: { "kind": "host", "sourceId": "…" }`, and the loader the host registers receives the
reader's query beside the source, the field, the row key, the declared dependencies, the cursor, the
page size and the abort signal. The query is trimmed, capped at 200 code points, published at the
edit, and never enters a value, a rule read, a report or a submission. The `combobox` control is the
one that searches; a host-sourced `select` keeps its paged list, so the author states the affordance
once in the control. The React host passes `defer` to `FormProvider`, using `browserDefer` from
`@azx-pbc/axiom-web` in a browser; without that port a search is refused before it calls the loader.

The loader owns the labels as host copy. An unknown `labelKey` renders as the text it carries, so a
managed catalog need not add hundreds of message entries to the artifact.

Fuzzy matching stays host-side. Expr is a closed language with no fuzzy operator, and a digest-pinned
dataset is an exact keyed table, so a host that wants a rank or a tolerance applies it inside its
loader and returns the matches it is willing to offer.

Reference data keeps its own shape: a digest-pinned table read through `in_set`, `lookup` and
`decide_keys`, and resolved through `LookupPort`. Before an offline evaluation, the host admits the
artifact and the pinned tables it holds ([offline-artifacts.md](./offline-artifacts.md)). A table is
a fact the report records provenance for; a catalog is a host service with a query.

`packages/react/src/__tests__/option-search.test.tsx` and
`packages/web/src/__tests__/search-combobox.test.tsx` prove the search, the committed value that
survives a later query, and the no-match sentence. `examples/web/e2e/catalog.spec.ts`
(`?probe=catalog` in the Web example) drives it in a browser over a generated 500-entry catalog.
`test/runtime/dataset-expressions.test.ts` proves the table reads and
`packages/runtime/src/__tests__/lookup.test.ts` the port.

## The requirement inventory

One row per form requirement the adopting program states. The pattern is what the author writes; the
proof is the test or the executable snippet that shows the pattern working. Where Axiom does not meet
the requirement, the pattern names the host's alternative and
[adoption-limits.md](./adoption-limits.md) states the limit.

| Requirement                                                                    | Authored pattern                                                                                                                   | Proof                                                                                                                                                                                    |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typed entry: text, long text, phone, email, URL                                | `control` vocabulary; `phone` writes the entered string, with `is_phone` for optional strict E.164 validation                      | `packages/web/src/__tests__/control-writes.test.tsx`, `docs/authoring/fields-and-controls.md`, `test/runtime/value-builtins.test.ts`                                                     |
| Address and coordinate, with host geocoding                                    | `address` and `coordinate` primitives, plus the geocoded fact as a host-resolved context root                                      | `spec/semantics/model-v1.md`, `test/integration-guide-claims.test.ts`, `spec/corpus/business-process/address-capture/`, `spec/corpus/business-process/coordinate-capture/`               |
| Numeric bounds, units, scale and money                                         | field members `minimum`, `maximum`, `units`, `scale`, `maxScale` and `currency`                                                    | `test/model/primitive-control-matrix.test.ts`, `spec/metaschema/schema.v1.json`                                                                                                          |
| A format that varies by program                                                | a `matches` or `len` rule over the entered value, with the pattern or length declared as a field                                   | `docs/expr/reference/matches.md`, `packages/compiler/src/__tests__/`                                                                                                                     |
| Yes/no, select, radio, checkbox group, multiselect, rank, tags, rating, likert | `control` vocabulary on a scalar or an array field                                                                                 | `packages/react/src/__tests__/control-render-table.test.tsx`, `spec/metaschema/schema.v1.json`                                                                                           |
| A searchable managed catalog                                                   | host `optionSource` carrying the reader's query, on a `combobox`                                                                   | `packages/react/src/__tests__/option-search.test.tsx`, `examples/web/e2e/catalog.spec.ts`                                                                                                |
| Repeating line items, per-row rules, cardinality, row keys                     | an `array` field, item-scope rules, `minItems` and `maxItems`, and a `natural`, `value` or `assigned` row key                      | `docs/authoring/arrays-and-row-keys.md`, `packages/runtime/src/__tests__/item-rules.test.ts`, `test/runtime/scalar-arrays.test.ts`                                                       |
| Multi-file upload with a per-file note and document type                       | a record array whose members are a `media_ref`, a `select` and a `textarea`                                                        | `docs/authoring/media-and-attachments.md`, `packages/web/src/__tests__/media-capture-component.test.tsx`, `test/docs/workflow-touchpoints.test.ts`                                       |
| Typed document completeness                                                    | `minItems`, `required` and the declared media constraints                                                                          | `packages/runtime/src/__tests__/mandatory-media-readiness.test.ts`, `spec/corpus/business-process/site-evidence/`                                                                        |
| Signature and acknowledgment                                                   | `signature_ref` with `covers`, a `dataHash` binding rule, and `verifySignature` over a retained catalogue                          | `docs/authoring/signature-capture.md`, `test/runtime/signature.test.ts`                                                                                                                  |
| A scheduled slot                                                               | a `timeslot` field plus a host loader keyed by the requested window                                                                | `examples/web/e2e/scheduling.spec.ts`, `test/runtime/timeslot.test.ts`                                                                                                                   |
| Computed value and an auditable override                                       | `compute` or `defaultCompute`, plus a companion record the host writes and authorises                                              | `spec/corpus/expr/expr.defaultCompute.override/`, `test/model/computed-and-rule-matrix.test.ts`, `test/docs/workflow-touchpoints.test.ts`                                                |
| Cross-field consistency                                                        | `validate` rules over two bindings                                                                                                 | `spec/semantics/rules-v1.md`, `spec/corpus/business-process/scheduling/`                                                                                                                 |
| Bounds computed from other answers                                             | a `validate` rule comparing a binding with another answer's value                                                                  | `docs/expr/guide.md`, `spec/corpus/business-process/booking-form/`                                                                                                                       |
| Blocking error versus warn-and-proceed with acknowledgment                     | `severity`, plus a declared acknowledgment field and a requirement on the warning's negation                                       | `spec/semantics/rules-v1.md`, `spec/corpus/business-process/intake-request/`, `packages/runtime/src/__tests__/firing-branches.test.ts`, `test/docs/workflow-touchpoints.test.ts`         |
| Validation against reference data                                              | a `datasetRef` read through `in_set`, `lookup` or `decide_keys`, with a `LookupPort` supplying the table                           | `docs/integration/adoption-limits.md`, `test/runtime/dataset-expressions.test.ts`, `spec/corpus/business-process/rate-table/`                                                            |
| Conditional show, hide, require and disable, sections included                 | `visible`, `required` and `enabled` rules, the `visibleWhen` and `requiredWhen` declarations, and a layout section's `visibleWhen` | `packages/runtime/src/__tests__/conditional-section.test.ts`, `packages/runtime/src/__tests__/form-state.test.ts`, `test/runtime/visibility-cascade.test.ts`, `docs/authoring/layout.md` |
| Defaults and narrowed option lists                                             | `optionSource.dependsOn`, a `compute` writer, and the three availability states                                                    | `packages/runtime/src/__tests__/option-availability.test.ts`, `docs/authoring/configurators.md`                                                                                          |
| A conditionally required explanation                                           | `requiredWhen` on the explanation field                                                                                            | `spec/semantics/rules-v1.md`, `test/model/validation-matrix.test.ts`                                                                                                                     |
| Review outcome with a required explanation                                     | a declared outcome field plus `requiredWhen` on the explanation; a waived gate carries a `reasonCode` and an actor                 | `spec/corpus/business-process/case-review/`, `docs/integration/adoption-limits.md`                                                                                                       |
| A checklist from earlier answers                                               | `rowsFrom` as an expected count, an array-scope `compute`, a host `append`, or a `suggests.append` alternative                     | `spec/semantics/model-v1.md`, `packages/runtime/src/__tests__/rows-from.test.ts`, `packages/runtime/src/__tests__/engine.test.ts`, `test/docs/workflow-touchpoints.test.ts`              |
| Per-principal visibility of one artifact                                       | the five-state access overlay, with `exact`, `template`, `container` and `section` rules                                           | `packages/runtime/src/__tests__/access-readiness.test.ts`, `packages/runtime/src/__tests__/access-overlay.test.ts`, `examples/web/e2e/access.spec.ts`                                    |
| Read-back of the report and readiness                                          | the sealed report, the derived `FormState.verdict`, its `blockers`, and the deferred checks it states                              | `packages/runtime/src/__tests__/submission-verdict.test.ts`, `docs/integration/adoption-limits.md`                                                                                       |
| Stages, queues, scheduling, roles and linked records                           | host-owned, with the adjacent primitives on this page and the loader the host registers                                            | `docs/architecture/boundaries.md`, `docs/integration/adoption-limits.md`                                                                                                                 |

## Where to go next

- [Host a form](./host-a-form.md): the provider, the hooks and the reference renderer.
- [RBAC and access](./rbac-and-access.md): mapping the host's authorisation onto an overlay.
- [Adoption limits](./adoption-limits.md): the requirements v1 does not meet, and the host's
  alternative for each one.
- [Architecture: boundaries](../architecture/boundaries.md): the division this page applies.
