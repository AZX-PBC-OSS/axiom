# @azx-pbc/axiom-runtime

The target-neutral core of Axiom, a schema-driven expression and rule engine. It carries the
contracts one compiled schema is made of, exact decimal and money arithmetic, civil dates and
instants, restricted canonical JSON — the RFC 8785 JSON Canonicalization Scheme (JCS) narrowed to
integer-only, duplicate-free input — with SHA-256 hashing, and the stateless `evaluate()` that
turns a compiled artifact plus a record into a canonical report. It does **not** compile schemas
(that is `@azx-pbc/axiom-compiler`), provide React bindings, read files, or read a clock.
`@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-react` both depend on this package, and it depends
on neither.

## Install

```sh
pnpm add @azx-pbc/axiom-runtime
# or: npm install @azx-pbc/axiom-runtime
```

The manifest states Node `>=24`. The package also publishes `browser` and `react-native` export
conditions.

## Quickstart

Compilation happens once, in a build step or on a server; the device evaluates the artifact.

```ts
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';

const compiled = compile(
  JSON.stringify({
    schemaId: 'example_note',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  }),
);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const report = evaluate(compiled.schema, { values: { f_note: 'hello' } }, { tier: 'client' });
console.log(report.status); // 'PASS' — the rules fold
const readiness = evaluateReadiness(
  compiled.schema,
  { values: { f_note: 'hello' } },
  { tier: 'client' },
);
console.log(readiness.verdict); // 'SUBMIT' — the admission answer
```

`report.status` is the rules fold and is **never** readiness: a declared `minItems`, a media
constraint, a `rowsFrom` count, a missing `required` value or a field inside a hidden section can
block without failing a rule. `evaluateReadiness()` is the separate admission answer — verdict,
blockers, undetermined checks — and `submissionVerdict()` folds the same one. A submission envelope
states it beside the report: `evaluateSubmission().readiness`. Gate a submission on
`readiness.verdict`, not on `status`.

`report.reportHash` is `canonicalHash` of the report body without that field, and the report is
frozen. `canonicalizeRestricted(report)` renders the whole report as canonical JSON text, which is
what a peer stores or compares. That text is exact reproduction, not a rendering: a record value is
never HTML-escaped or spreadsheet-neutralised in it, and rewriting it would change the digest. A
host that paints a value escapes it for its own sink; the boundary is stated in
[`docs/integration/output-safety.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/output-safety.md). To go deeper,
`explain()` adds per-rule reads and lookup provenance.

A backend that evaluates a request body it did not construct — `JSON.parse(body)` is `unknown`, not an
`EvaluationInput` — opens the same decision through the wire boundary:

```ts
import { evaluateSubmission } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, SubmissionAuthority, SubmissionTrust } from '@azx-pbc/axiom-runtime';

// `compiled` is the successful compile result from the quickstart above.
declare const authority: SubmissionAuthority;
declare const entries: readonly AccessEntry[];
// What this process trusts about the body it just parsed. A call that states nothing is refused
// nothing it cannot prove: a body-carried signature and a table the artifact does not declare are
// both refused, and the answer says `trust: 'unstated'` so the omission is visible in the log.
const trust: SubmissionTrust = { kind: 'access', entries };
const outcome = evaluateSubmission(
  compiled.schema,
  JSON.parse(body),
  { tier: 'server' },
  authority,
  trust,
);
const report = outcome.ok ? outcome.report : undefined; // otherwise `outcome.refusal` is `{ code, path, detail, cause? }`
```

`trust` is the one statement of what a server believes about a body it did not construct:
`{ kind: 'access', entries }` refuses a value the principal may not write (and verifies signatures
when `signatures` is supplied), `{ kind: 'verified', signatures }` verifies the host's captures and
takes the record's access from the authority, `{ kind: 'trusted-host', reason }` states that the
caller already authorised the body, and `{ kind: 'unstated' }` is the default. A refusal names its
cause — `write`, `signature` or `dataset` — with the binding, the access and a repair, so a host can
log it without re-deriving why.

`evaluateSubmission()` reads the body through `toSubmissionInput` and the environment through
`toEvaluationEnv`. The body carries the principal's answers only: `context`, `overlay`, `access`,
`redacted` and `sessionWrites` in it are refused at `$.<member>`. The host passes those facts as
`authority: SubmissionAuthority`, which also carries the table `lookup` port and the server's
`heldValues` for the bindings the body may not state; its access source is `authority.overlay` or
`authority.access`, never both, and supplying both is refused at `authority.access`. A client must
not author the access answer or the server-owned context it is judged by. A malformed authority is
refused at `authority.<member>`; an environment `accessVersion` that disagrees with the authority's
overlay at `$.accessVersion`. A top-level `overrides` member is refused at `$`: the approval set is
`evaluateGate`'s fourth argument, never something a forwarded body can nominate for itself.

`authority.heldValues` is the server's record for the bindings the principal may not write. It is
validated like a body value and merged beneath the body's answers, so a rule that reads a
`read_only` binding reads the server's value; a body value for a binding the stated access refuses
is `ACCESS_DENIED` naming the binding, and a `write_only` value the session did not record is
`WRITE_UNRECORDED` rather than silently dropped. `exportSubmission(compiled, input, env, {
writableOnly: true })` is the body a client posts: exactly the values the principal may write,
plus a natural row-key member and a `signature_ref`.

`ok: true` from `evaluateSubmission` is the parse answer; its `readiness` field is the admission
answer, and only `SUBMIT` is a record to store. `report.status` is the rules fold and can be `PASS`
while a declared count, a media constraint or a hidden section still blocks.
`submissionVerdict(compiled, body, env, authority, trust, options)` is the same admission with the
folded `SUBMIT`/`BLOCKED`/`UNDETERMINED`/`REFUSED` answer, so a forged body that one door refuses the
other refuses too.

Every _body_ refusal is data, never a throw and never a partial report. An artifact the receipt
rejects (an unknown `exprVersion`, a missing `schemaId`, a misspelt `target`) throws `TypeError`, and
a client artifact evaluated at `tier: 'server'` throws `AxiomError`: those are violated invariants,
not faults in the caller's body. The success arm carries the parsed `input` and `env` the report was
decided from, so a host exports the record this report describes. Its answer is still a proposal: a
server re-derives what it acts on (`[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`).

## Row-scoped rules

An `array` of records is a list of rows, and a row's identity is its declared natural `rowKey`.
A rule at `item` scope answers once per row: its `fieldId` names the array, and a writer,
`required` or `enabled` rule also names the direct member of the row it decides in
`targetFieldId`, so one row's answer never names an array position and never replaces a
sibling's value.

```ts
const compiled = compile(
  JSON.stringify({
    schemaId: 'example_measures',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_line_id' },
        fields: [
          { fieldId: 'f_line_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_rate', primitive: 'decimal', control: 'decimal' },
          { fieldId: 'f_extended', primitive: 'decimal', control: 'decimal' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_extended',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_lines',
        targetFieldId: 'f_extended',
        evaluateOn: 'client',
        expr: 'to_decimal($it.f_qty) * $it.f_rate',
      },
    ],
  }),
);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const input = {
  values: {
    f_lines: [
      { f_line_id: 'a', f_qty: 2, f_rate: '10', f_extended: '999' },
      { f_line_id: 'b', f_qty: 3, f_rate: '10', f_extended: '999' },
    ],
  },
};
const report = evaluate(compiled.schema, input, {});
report.rules; // [{ rowKey: 'a', status: 'PASS', value: '20' }, { rowKey: 'b', status: 'PASS', value: '30' }]

// The writer is the sole authority for its target, so the stale submitted `f_extended`
// never travels: the export carries the decided value, and a row it could not decide is
// omitted rather than carried as submitted.
exportSubmission(compiled.schema, input).f_lines;
// [{ f_line_id: 'a', f_qty: 2, f_rate: '10', f_extended: '20' }, { … '30' }]
```

The four outcomes fold with `FAIL > UNKNOWN > DEFERRED > PASS` and zero rows are `PASS`, so the
rule's own outcome — what `rule_ok` reads — is the fold of its rows. A gate composes that fold with
`rule_ok(ruleId)`, which keeps a client-`DEFERRED` server check `DEFERRED` for the server to enforce.
`report.status` and `no_blocking(kind)` instead classify each row result: they answer for every
`UNKNOWN` and `DEFERRED`, and ignore a branch failure — a `visible`, `required` or `enabled` `FAIL`
states that the field is hidden, the requirement does not apply or the control is not enabled, and
none of those blocks a record (`RULES-1.1.5`, `RULES-1.1.9`). A branch `FAIL` beside an `UNKNOWN`
therefore leaves `rule_ok` at `FAIL` while the report is `UNKNOWN` and `no_blocking` is `false`.
A rule that reads the member it writes or constrains is refused at compile with `CYCLE_DETECTED` — a
`validate` is exempt, because reading the value it judges is its function — and a second writer of
one target, or a writer of a container beside a writer of one of its members, is
`DUPLICATE_WRITER`.

## Gates and screens

A schema may declare any number of gates and screens. Each reports under its own rule id, and the
document designates one of each at its root, so a caller that names none has an answer:

```ts
const compiled = compile(
  JSON.stringify({
    schemaId: 'example_closeout',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_signed', primitive: 'boolean', control: 'checkbox' }],
    messages: { 'gate.step': { en: 'Not signed yet.' }, 'gate.check': { en: 'Check failed.' } },
    primaryGateId: 'r_step_gate',
    rules: [
      {
        ruleId: 'r_step_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.step',
        expr: 'true',
        gate: {
          hard: false,
          // The gate is not in force until the record is signed, so it reports
          // `active: false`, judges nothing, and `rule_ok` answers PASS.
          activeWhen: 'f_signed',
          items: [{ itemId: 'i_signed', expr: 'f_signed', messageKey: 'gate.check' }],
        },
      },
      {
        ruleId: 'r_closeout_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.check',
        expr: 'true',
        gate: {
          hard: false,
          items: [{ itemId: 'i_step', expr: 'rule_ok("r_step_gate")', messageKey: 'gate.check' }],
        },
      },
    ],
  }),
);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

const report = evaluate(compiled.schema, { values: { f_signed: false } }, {});
report.primaryGateId; // 'r_step_gate'
report.gates?.['r_step_gate']; // { active: false } — not in force, so no item verdicts
report.gates?.['r_closeout_gate']; // { items: [{ itemId: 'i_step', status: 'PASS', … }] }
```

`evaluateGate(compiled, input, env, overrides)` decides the primary gate. Every override is weighed
against the gate its `gateId` names, so an approval of a gate that is not the primary still rewrites
that gate's status and is recorded under its entry; `gateInputHash(compiled, input, env, report,
gateId)` is the hash an approval of that gate is recorded against. Each refusal is reported beside
the override as `malformed`, `hard_gate`, `stale`, `unknown_gate`, `no_gate`, or `unreadable_input`.

The record cannot approve itself: `toGateOverride` declares exactly the six members and no
approval-state member, so a record that states one is `malformed`. `evaluateGate(compiled, input, env, overrides)` is the door that
weighs an approval: it refuses a record naming a hard gate, a stale hash, an unknown gate, or an
input it cannot read, and accepts only a record that matches the gate's `inputHash`, `ruleHash` and
`behaviorHash`.

`applyApprovedOverrides(report, gateRuleId, accepted, deniedFields)` is a replay for a host that has
already decided an approval, not the door for an untrusted record. It requires a gate entry in the
report and at least one accepted record whose `gateId`, `ruleHash` and `behaviorHash` match that
gate; otherwise it throws `AxiomError` at `$.gateRuleId` or `$.accepted` and changes nothing. It
cannot weigh `inputHash` (the report does not carry the record the gate was decided from) or a
gate's `hard` declaration (the report does not carry the artifact), so an unvetted record goes
through `evaluateGate`, which weighs all three hashes and the declaration and reports each refusal as
data.

`GateReport` is a union: an active gate carries `items`, and a gate whose `activeWhen` decided false
carries `active: false` and no items. `gateItemsOf(gate)` reads the items without restating that.

## Schema evolution

A record is read, verified and edited under a published version, and a version is a declaration set
rather than a layout. Evolution therefore moves values between `fieldId`s: a field may move between
record containers without an upcaster, and an upcaster never sees a path.

A host retains its published artifacts as a `SchemaCatalogue` (`ReadonlyMap<number, CompiledSchema>`)
and publishes its transforms as `Upcasters` (`ReadonlyMap<sourceVersion, ReadonlyMap<fieldId,
Upcaster>>`). A version with no map is an identity hop, so a version published for a new rule needs no
transform.

```ts
import { selectEffectiveSchema, upcastRecord, verifySignature } from '@azx-pbc/axiom-runtime';

const selection = selectEffectiveSchema(catalogue, { recordedVersion: 2, adoptInFlight: false });
if (selection.kind === 'selected') {
  // `first` is always the recorded version; `second` appears only when the host adopts the
  // newest retained version for an in-flight draft.
}

const upcast = upcastRecord({
  values: stored,
  from: 1,
  to: 3,
  catalogue,
  upcasters,
  // A money upcast reads the rate and as-of date the host recorded; the runtime never infers one.
  currency: { asOf: '2026-01-15', rates: [{ from: 'AUD', to: 'USD', rate: '0.65' }] },
});
if (upcast.kind === 'upcasted') {
  // `values` is a fresh tree at `schemaVersion`; an absent field stays absent.
}

// Verify the record as it was stored, before any upcaster transforms a covered value.
const verification = verifySignature(catalogue, { values: stored }, 'f_signature', signature);
```

`upcastRecord` is total: it returns the values and the version they satisfy, or one refusal —
`version_not_retained`, `no_path` (an older target), `field_unresolved` (a declaration or stored
member one version does not name, an unpaired row structure, or a value domain that changed without an
upcaster), or `value_refused` (an upcaster declined the value). Each names the `fieldId` and versions
where they apply; `value_refused` states the cause and never the value. What the record holds is kept
as it was recorded — an empty record, an empty list, the authored `null` and every row, including a
row the user added and never filled, keep their place — and a container the record does not hold is
never invented, so a version that changes no value carries the record back unchanged.
`selectEffectiveSchema` refuses a recorded version the catalogue does not retain with
`version_not_retained`.

`verifySignature(catalogue, input, signatureFieldId, signature, options?)` resolves the signature's
recorded version through the catalogue and recomputes the binding from the values that version's
declarations locate. When a covered target names an assigned row, `options.assignedRowKeys` supplies
the session manifest; without it that row is `unverifiable`, never matched by position. A seven-year-old signature therefore survives a layout change and an upcast that transforms a
covered value; an edit made after the upcast requires re-signing at the new version, and a version the
catalogue does not retain is `unverifiable` rather than `tampered`. An `unverifiable` diagnostic names
the occurrence it refused at — the unretained `schemaVersion`, the `$.signature.*` member that did not
parse, or the `fieldId` it could not declare or read — so a retention gap is distinguishable from a
corrupt blob.

### The artifact receipt

Every evaluation entry — `evaluate()`, `explain()`, `evaluateGate()`, `evaluateSubmission()`,
`evaluateExpr()` and `createEngine()` — first checks the artifact it was handed: that it is an
object, that `exprVersion` is the one this build implements (`1`), that `schemaId` is a string,
`schemaVersion` a safe integer, `fields` a list, and, when present, that `target` is `client` or
`server`. A `CompiledSchema` is closed and versioned,
but the type is erased at run time, so a stored artifact that went through
`JSON.parse(...) as CompiledSchema`, or one compiled by a later Expr version, would otherwise be
evaluated as v1 and report a verdict the artifact does not mean. A mismatch throws naming the
member, because it is a violated invariant in the host's storage rather than a fact about the
record. The nested declarations are not re-validated: they arrived through the compiler's closed
schema, or through an artifact the store pinned by digest.

## Public surface

Every door is an `exports` entry of the manifest: `.`, `./evaluate`, `./lookup`, `./cache`,
`./messages`, `./messages/categories`, `./docs`, `./testing`. The last is not a host API; see
[Measurement and parity](#measurement-and-parity-not-a-host-api).

A host that only evaluates — a React Native app on Hermes, where Metro does not tree-shake and
every module the root entry reaches is instantiated — takes the stateless evaluator from the
narrow door instead:

```ts
import { evaluate } from '@azx-pbc/axiom-runtime/evaluate';
```

The door is additive: every name it states is also on `.`, so a root import keeps working. It is
the stateless evaluator's own module graph: it reaches no module the root entry does not, and it
omits the root's stateful engine, schema evolution, signature verification, layout presentation
and form-state derivation, so a device loads less of the same package.

| Purpose                                      | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Door                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Evaluation, gates and audit                  | `evaluate`, `evaluateSubmission`, `explain`, `evaluateExpr`, `evaluateGate`, `exportSubmission`, `artifactBehaviour`, `isArtifactBehaviourOf`, `decideGate`, `gateOutcome`, `gateStatusUnderPolicy`, `decidedGateStatus`, `gateItemCommitments`, `gateItemsOf`, `gateInputHash`, `gateInputHashOrNone`, `readGateOverrides`, `applyApprovedOverrides`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `.`                     |
| Stateless evaluation (narrow door)           | `evaluate`, `explain`, `evaluateSubmission`, `evaluateGate`, `exportSubmission`, `evaluationBudget`, `artifactBehaviour`, `isArtifactBehaviourOf`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `./evaluate`            |
| Dependency graph and access                  | `inspectDeps`, `ruleExpressions`, `ruleReads`, `ruleContextReads`, `gateItemReads`, `collectReadRefs`, `recordIndexFromDeclarations`, `isContextRootPath`, `ruleOkTargets`, `ruleTargets`, `createAccessResolver`, `resolveOverlay`, `accessFor`, `ruleReadFor`, `meetAccess`, `projectAccessEntries`, `createAccessWindow`, `fieldKey`, `checkWrite`, `permitsUserWrite`, `WriteRefusedError`, `firingBranch`, `isFiring`, `isRuleKind`, `RULE_KINDS`, `unreachableBranchOf`, `describeFormState`, `deriveFormState`, `evaluateForm`, `projectSubmission`, `sealReport`                                                                                                                                                                                                                                                                                                                                                                                                                                        | `.`                     |
| Stateful sessions                            | `createEngine`, `SessionRefusedError`, `createCancellationPort`; types `Engine`, `EngineConfig`, `EngineOutcome`, `EngineOperation`, `EnginePatch`, `EnginePorts`, `EngineCandidate`, `CandidateOutcome`, `EngineFieldState`, `EngineFieldExplanation`, `EngineFieldDeps`, `LastPass`, `SessionRefusal`, `IdFactory`, `EvaluationObserver`, `CancellationPort`, `CancellationSignal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `.`                     |
| Option identity and eligibility              | `optionEligibility`, `ineligibleOptionValue`, `ineligibleWireValue`, `OPTION_NO_LONGER_ELIGIBLE`; types `OptionItem`, `OptionValue`, `OptionPage`, `OptionDomains`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `.`                     |
| Layout presentation                          | `evaluatePresentation`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `.`                     |
| Exact decimals                               | `asDecimalString`, `tryDecimalString`, `parseDecimal`, `canonicalDecimal`, `roundDecimal`, `compareDecimalTexts`, `sumDecimalTexts`, `negateDecimalText`, `subtractDecimalTexts`, `multiplyDecimalTexts`, `divideRoundDecimal`, `powDecimal`, `AxiomDecimal`, `DECIMAL_PRECISION`, `POW_EXPONENT_SCALE_LIMIT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `.`                     |
| Money, logic and validation                  | `toMoneyValue`, `moneyMinor`, `moneyFromMinor`, `compareMoney`, `moneyAdd`, `moneySub`, `and4`, `or4`, `not4`, `andAll`, `liftOutcome`, `sumDecimals`, `isEmailAddress`, `isE164PhoneNumber`, `isHttpUrl`, `compilePattern`, `matchCompiledPattern`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `.`                     |
| Civil dates and instants                     | `isLeapYear`, `daysInMonth`, `daysFromCivil`, `civilFromDays`, `parsePlainDate`, `assertCivilDate`, `formatPlainDate`, `addDays`, `addMonths`, `daysBetween`, `monthsBetween`, `parseInstant`, `instantToEpochMilliseconds`, `minutesBetweenInstants`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `.`                     |
| Restricted JSON, hashing, signatures         | `parseRestrictedJson`, `copyRestricted`, `canonicalizeRestricted`, `canonicalHash`, `sha256Hex`, `sha256HexOfBytes`, `compareCodePoints`, `signatureBinding`, `digestsMatch`, `verifySignature`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `.`                     |
| Schema evolution                             | `upcastRecord`, `selectEffectiveSchema`, `currencyRate`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `.`                     |
| Wire boundary                                | `wireDeclarationOf`, `memberOf`, `rowKeyValue`, `rowKeyToken`, `toWireValue`, `toFieldRef`, `toAccessEntry`, `toGateOverride`, `toLookupPort`, `toEvaluationInput`, `toSubmissionInput`, `toEvaluationEnv`, `toEvaluationRecord`, `refusalOf`, `isRecord`, `isWireValue`, `sameWireValue`, `isIntrinsicPrimitive`, `intrinsicMembers`; types `BoundaryRefusal`, `SubmissionEvaluation`, `SubmissionAuthority`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `.`                     |
| Operators, controls, patterns and budgets    | `isImplementedOperator`, `applyBuiltin`, `IMPLEMENTED_OPERATORS`, `EXPR_OPERATORS`, `BUILTIN_OPERATORS`, `COMPARISON_OPERATORS`, `ARITHMETIC_OPERATORS`, `DATASET_BUILTINS`, `CONTROLS`, `TIERS`, `DEFAULT_EVALUATION_TIER`, `DEFAULT_EVIDENCE_TIER`, `isTier`, `DECIMAL_TEXT_PATTERN`, `PLAIN_DATE_PATTERN`, `INSTANT_PATTERN`, `CURRENCY_CODE_PATTERN`, `IDENTIFIER_PATTERN`, `CODE_PATTERN`, `SHA256_HEX_PATTERN`, `MIME_TYPE_PATTERN`, `evaluationBudget`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `.`                     |
| Diagnostics, sentinels, errors, locale       | `DIAGNOSTICS`, `diagnosticDoc`, `RUNTIME_DIAGNOSTIC_CODES`, `COMPILE_DIAGNOSTIC_CODES`, `isRuntimeDiagnosticCode`, `UNKNOWN`, `DEFERRED`, `isUndetermined`, `isReservedContextRoot`, `RESERVED_CONTEXT_ROOTS`, `AxiomError`, `JsonIngestError`, `assertNever`, `resolveSchemaLocale`, `directionOf`, `Direction`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `.`                     |
| Types: artifact and rules                    | `CompiledSchema`, `CompiledField`, `CompiledRule`, `CompiledMessage`, `CompiledMessageEntry`, `CompiledExpression`, `CompiledPattern`, `LayoutNode`, `ContextRoot`, `ReservedContextRoot`, `ExpressionDeclarations`, `FieldItem`, `FieldOption`, `OptionSource`, `LiteralDomain`, `Control`, `Primitive`, `ItemPrimitive`, `ScalarPrimitive`, `Tier`, `RuleKind`, `RuleScope`, `Severity`, `RuleBehaviour`, `RuleGate`, `ComputedDependency`, `ComputedValue`, `OnHidePolicy`, `ReadRef`, `CollectedReads`, `RecordIndex`, `FieldRef`, `CoveredValue`, `UnreachableBranch`                                                                                                                                                                                                                                                                                                                                                                                                                                      | `.`                     |
| Types: rule declarations                     | `ValidateRule`, `VisibleRule`, `RequiredRule`, `EnabledRule`, `ComputeRule`, `DefaultComputeRule`, `GateRule`, `GateItemDeclaration`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `.`                     |
| Types: expression tree                       | `ExprNode`, `ExprOperator`, `ComparisonOperator`, `ArithmeticOperator`, `CallOperator`, `BuiltinOperator`, `LiteralNode`, `PathNode`, `CompareNode`, `CallNode`, `ListNode`, `AndNode`, `OrNode`, `NotNode`, `IfNode`, `CoalesceNode`, `ComprehensionNode`, `ComprehensionBinder`, `MessageNode`, `MessageContentNode`, `MessageArgumentNode`, `MessagePluralNode`, `MessagePoundNode`, `MessageSelectNode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `.`                     |
| Types: evaluation, access and form state     | `EvaluationInput`, `EvaluationEnv`, `EvaluationReport`, `ReportFacts`, `EvaluationBudget`, `EvaluationExplanation`, `RuleResult`, `RuleExplanation`, `RuleDependency`, `Outcome`, `RuntimeValue`, `Undetermined`, `AccessEntry`, `AccessOverlay`, `AccessOverlayRule`, `AccessWindow`, `ResolvedAccess`, `FormState`, `FormStateOptions`, `FormSnapshot`, `SubmissionSnapshot`, `SubmissionProjectionOptions`, `FormFieldState`, `FormRowState`, `ArrayCardinality`, `ValueState`, `WithheldReason`, `RequiredStatus`, `RowAddressing`, `FormBlocker`, `FormGateState`, `FormScreenState`, `FormUndeterminedCheck`, `FormUndeterminedComputation`, `GateOutcome`, `SubmissionVerdict`, `FieldComputation`, `FieldMessage`, `AccessResolver`, `FieldAccess`, `FieldAccessState`, `ReportAccessEntry`, `WriteOrigin`, `WriteRefusal`, `WriteRefusalCode`, `WriteRequest`, `Diagnostic`, `DiagnosticCode`, `RuntimeDiagnosticCode`, `CompileDiagnosticCode`, `DiagnosticDoc`, `JsonIngestReason`, `ExprEvaluation` | `.`                     |
| Types: layout presentation                   | `LayoutNodeView`, `LayoutSectionView`, `LayoutGroupView`, `LayoutWizardView`, `LayoutStepView`, `LayoutFieldView`, `LayoutHeadingView`, `LayoutCalloutView`, `LayoutDividerView`, `LayoutSopBlockView`, `LayoutSummaryCardView`, `LayoutReadoutView`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `.`                     |
| Types: gates, screens and dependency graph   | `GateDecision`, `GateEvaluation`, `GateItemResult`, `GateOverride`, `GateOverrideOutcome`, `GateOverrideRefusal`, `GatePolicy`, `GateRefusal`, `GateReport`, `GateVerdict`, `GatesReport`, `ReadOverrides`, `ScreenOutcome`, `ScreenReason`, `ScreenReasonDeclaration`, `ScreenReport`, `ScreenRule`, `ScreensReport`, `DependencyInspection`, `DependencyInspectionOptions`, `DependencyProblem`, `DependencyReport`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `.`                     |
| Types: wire values and datasets              | `WireValue`, `WireRecord`, `WireDeclaration`, `ScalarWireValue`, `MoneyValue`, `TimeslotValue`, `PlainDate`, `DecimalString`, `RoundingMode`, `SignatureVerification`, `StoredSignature`, `ArtifactBehaviour`, `DatasetRef`, `DatasetDeclaration`, `DatasetColumn`, `HitPolicy`, `TableKind`, `TableBinding`, `LookupPort`, `LookupRow`, `LookupResolution`, `LookupProvenance`, `LookupMissReason`, `ResolvedTable`, `ResolvedLookupProvenance`, `StaleLookupProvenance`, `SetResolution`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `.`                     |
| Types: schema evolution                      | `SchemaCatalogue`, `Upcasters`, `Upcaster`, `UpcastDecision`, `UpcastContext`, `UpcastRequest`, `UpcastedRecord`, `UpcastOutcome`, `UpcastRefusal`, `VersionNotRetainedRefusal`, `NoPathRefusal`, `FieldUnresolvedRefusal`, `ValueRefusedRefusal`, `CurrencyContext`, `CurrencyRate`, `SelectEffectiveSchemaRequest`, `SchemaSelection`, `EffectiveSchema`, `SelectionRefusal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `.`                     |
| Lookup store and resolution                  | `MemoryLookupStore`, `datasetInstallationProblems`, `toProvenance`, `resolveDatasetPins`; types `LookupPort`, `DigestBearingPort`, `LookupTableDocument`, `LookupResolution`, `LookupProvenance`, `ResolvedTable`, `SetResolution`, `DatasetInstallationProblem`, `DatasetDigestMismatch`, `DatasetPinMissReason`, `ResolvedDatasetPin`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `./lookup`              |
| Offline artifact readiness and storage       | `admitOfflineArtifact`, `checkReadiness`, `verifyArtifactHash`, `readSealedReport`, `MemoryOfflineStore`; types `OfflineArtifactRequest`, `OfflineAdmission`, `OfflineRefusal`, `ArtifactRequirement`, `AvailableArtifact`, `RequiredDateRange`, `ReadinessReport`, `ArtifactBytes`, `UnboundDatasetPin`, `OfflineStore`, `ArtifactPin`, `DatasetPin`, `StoredArtifact`, `StoredDataset`, `StoredDraft`, `StoredReport`, `SubmissionEnvelope`, `SubmissionStatus`, `StoredSubmission`, `ReclaimStaleRequest`, `ClaimRequest`, `SubmissionClaim`, `PublishRequest`, `PublishResult`, `PublishRefusal`, `UnpinnedDataset`, `EnqueueOutcome`, `SealedReportAdmission`                                                                                                                                                                                                                                                                                                                                              | `./cache`               |
| Message rendering and locale selection       | `formatMessage`, `formatCatalogueMessage`, `cardinalCategory`; types `MessageParam`, `PluralCategory`, `LocaleCatalogue`, `SchemaLocaleMatch`, `SchemaLocaleOptions`, `SchemaLocaleRefusal`, `SchemaLocaleResolution`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `./messages`            |
| Cardinal category lists (compiler-facing)    | `cardinalCategories`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `./messages/categories` |
| Built-in documentation registry and examples | `WALKING_SKELETON_BUILTINS`, `parseExampleExpression`, `evaluateExample`, `containsSentinel`; types `BuiltinDoc`, `BuiltinExample`, `ExampleArithmetic`, `ExampleCall`, `ExampleCompare`, `ExampleList`, `ExampleLiteral`, `ExampleNode`, `ExampleOperator`, `ExampleSentinel`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `./docs`                |
| Measurement and parity (not a host API)      | `artifactBehaviourDerivations`, `evaluateAllNaive`, `restrictedCanonicalizations`, `sealsPerformed`, `wireValidations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `./testing`             |

The schema-evolution surface also exports `sameValueDomain`, `unpairableRows` and
`unresolvedUpcasters`, plus the `ValueDomainDeclaration` type, for revision classifiers that must
reach the upcast's own domain, row-pairing and transform-validity predicates.

## Measurement and parity (not a host API)

`@azx-pbc/axiom-runtime/testing` is this repository's own door, not a host API. It carries the
parity oracle (`evaluateAllNaive`) and the process-lifetime counters (`sealsPerformed`,
`restrictedCanonicalizations`, `wireValidations`, `artifactBehaviourDerivations`) that the benches,
packed-surface suites and counted budget tests read. It carries **no compatibility guarantee**: an
oracle's shape follows the tests that compare against it, and a counter follows the budget a
benchmark states.

```ts
import { evaluateAllNaive } from '@azx-pbc/axiom-runtime/testing';
```

Nothing on this door is exported from `.` or `./evaluate`. `./evaluate` is the narrow door a Hermes
host takes to avoid the root graph, and a counter there would be cost on the door chosen for cost.

## Layout presentation

`evaluatePresentation(compiled, input, env?)` walks the artifact's closed ten-kind layout and
returns a view per node carrying the message keys a renderer resolves with `resolveSchemaLocale`
and `formatMessage`, the evaluated `params` and summary-card `readouts`, and the derived `visible`
and `empty` flags. Layout is presentation only: it never enters a report or its hash.

The view is built from its own evaluation, not the caller's, so a chrome `visibleWhen` or readout
read never appends to `report.access`, `report.lookups` or `report.diagnostics`. A predicate hides
only on a decided false — `UNKNOWN`, `DEFERRED` and an evaluation error leave the chrome visible —
and a stored `write_only` or a `masked` value resolves `UNKNOWN` without being read, so a readout
never leaks plaintext. A value hidden by a `visible` rule with `onHide: "exclude"` is withheld too.
`hideWhenEmpty` counts presence, not readability: a `write_only` or `masked` field
keeps a container non-empty, while `hidden` access or a `visible` rule that decided false collapses
it. The wizard cursor stays host-owned; step views carry their visibility.

## Form state

`describeFormState()` evaluates a record and describes the form it produces, and
`deriveFormState()` derives the same state from a snapshot `evaluateForm()` already produced. The
result is a pure, stateless description a backend agent loop, a headless binding or a review pass
reads once: `{ report, fields, gates, screens, blockers, ready, hasDeferredChecks }`.

The `report` a form state carries is the report **body** — every fact the digest is computed over,
frozen, without `reportHash`. Canonicalising and hashing is the cost of _proving_ a decision, not of
describing one, so a derivation never pays it; `sealReport(body)` states the digest when a caller needs
the decision (`evaluate()` already returns a sealed report, and `engine.report()` seals once per
committed state).

```ts
import { describeFormState } from '@azx-pbc/axiom-runtime';

const state = describeFormState(compiled.schema, {
  values: { f_note: 'hello' },
  overlay: {
    accessVersion: 4,
    defaultAccess: 'read_only',
    rules: [{ kind: 'exact', match: 'f_note', access: 'read_write' }],
  },
});
state.ready; // true when nothing visible is missing, blocked or failed
```

Each `fields[]` entry exposes the value as a `ValueState` (`value`, `absent`, or `withheld` with a
`masked`/`hidden`/`write_only`/`redacted` reason), plus `visible`, `enabled`, `required`,
`writable`, `fillable`, `systemComputed`, `missingRequired` (`missing`, `satisfied` or
`undetermined`), `computation`, `messages` and `invalidValue`. `fillable` follows writability, not
readability, so a stored `write_only` field is fillable; a computed field and a `signature_ref` are
not. An array also reports `rowAddressing` (`natural`, `value`, `assigned`, `unsupported`),
`addressableRows`, and per-row `required`/`enabled`/`missingRequired`/`messages`/`value` facts for each item
member.

`ready` is deliberately not `report.status`. A `validate` rule that fails on a hidden field still
folds into the report, while readiness asks only what a caller can fix: no visible block failure, no
visible missing required value, and every block-severity screen `SCREEN_PASS`. A conditional
`visible` rule that hides a field blocks nothing at all (`RULES-1.1.5`), so the branch the author
declared is not a failure to repair. A `DEFERRED` field or row is a server handoff, not a refusal:
`ready` may be true while `hasDeferredChecks` is true. `blockers[]` names the exact
`(fieldId, rowKey)`, the blocked gate items, and a blocked gate's own verdict when no item states it.

A field whose domain a host loads — `optionSource: { kind: 'host', sourceId, dependsOn? }` — has
no declared options for the derivation to check a selection against, so the host hands the loaded
domain in as a derivation input: `options.optionDomains` is a `ReadonlyMap` keyed by `fieldKey`, and
`invalidValue` then states the selected value the domain no longer offers, without wiping it
(`[MODEL-3.1.8]`, `[DATA-5.1.3]`). `ineligibleOptionValue(selected, items)` is the one comparison —
`sameWireValue`, so an integer code and its text spelling stay two options and a `timeslot` or money
amount compares by its members; `optionEligibility` is its boolean form. The engine stores no option
state of its own: a host that has loaded another page opens the session with the map that includes
it, which is what the bindings' page machine does.

The same `invalidValue` covers the domains the artifact states, with no loader involved. A declared
`options` domain judges the value against its codes. `optionCodeValue(field, code)` is the one
mapping a control and the derivation share: a boolean field's codes are the strings `true`/`false`
its control maps to the boolean the record holds, and a duration code becomes an amount in the
declared unit (`[MODEL-3.1.5]`), so the domain offers the value, never its source spelling. A `field` source judges against the delivered
recorded array it names — a declarer on a row reads its same-row sibling, any other declarer the
source field's own value — and a cleared array is an empty domain that refuses every non-empty
selection. A source the access answer withholds (`masked`, `write_only`, `hidden` or redacted)
decides nothing rather than being read from the record, so eligibility can never probe a value this
device may not read.

Access resolves from a host-supplied overlay: `{ accessVersion, defaultAccess, allowMaskedRead?,
rules[] }`, where a rule is `{ kind, match, access }` at `exact`, `template`, `container` or
`section` specificity. An `exact` row match spells the row key with its wire type —
`f_rows@number:7` for the integer and `f_rows@string:7` for the text — so a rule and a session write
name one row. The most specific matching level wins, two rules at one level meet on the 5×5 table
(`meetAccess`), and an absent overlay grants `read_only`. `allowMaskedRead` lifts `masked` and
`hidden` for expression reads only: a listed field's own value still resolves `withheld` for
delivery, and message parameters, lookup keys and presentation readouts that quote the lifted read
are dropped. It never lifts a stored `write_only` value. A `compute` or `defaultCompute` is the
exception a host must plan for: the expression may read the lifted field, the derived value is the
writer's own output, and it is delivered on its target where that target's access permits delivery
(the rule result and the derived form state carry it). Listing a secret in `allowMaskedRead` is
therefore a decision to let a writer derive and deliver that secret; a target that must not carry
it must itself resolve `masked`, `hidden` or `write_only`. The report derives `accessVersion` from
the overlay; a call that also supplies an `env.accessVersion`
disagreeing with it is refused with `ENGINE_ERROR`, as is a call that supplies both the overlay and
a flattened `access` projection. The projection is a first-class alternative for a host that has
already resolved access per reference; neither input shape is deprecated.

## Stateful sessions

`createEngine(compiled, { input, env, identity, ports })` opens one mutable session over a compiled
artifact: the record, the declared context, the overlay, the environment and the row identity. Every commit is
a four-phase pass — rebuild the computed values, recalculate the rules the change reaches,
revalidate the diagnosed facts, refresh the derived view — and it evaluates only the rules in the
change's dependency closure, so editing one field does not re-evaluate an independent subtree.
`report()` is the sealed report of committed state and equals, byte for byte, the report a stateless
`evaluate()` of the same inputs produces.

```ts
import { createEngine } from '@azx-pbc/axiom-runtime';

const engine = createEngine(compiled.schema, {
  input: {
    values: { f_note: 'hello' },
    overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
  },
  ports: { idFactory: () => crypto.randomUUID() },
});

engine.setValue({ fieldId: 'f_note' }, 'hello there', 'user');
engine.getField('f_note').value; // { kind: 'value', value: 'hello there' }
engine.lastPass().ruleEvaluations; // { r_note: 1 } — only the closure ran
engine.report().reportHash; // the same hash a stateless evaluation states
```

**Operations.** `setValue`, `setNull`, `removeValue`, `setContext`, `setEnv`, `setAccess`, `batch`,
`append`, `insert`, `remove`, `move` and `moveRow`. A value write carries its origin (`user`,
`system`, `hydrate` or `sync`) and passes the same `checkWrite` predicate a control does: a user
write to a `signature_ref`, to a value a writer owns, to a disabled field or to a withheld reference
is refused with the structured code, and nothing is assigned on the refusal path. `batch` stages
every operation in issue order and commits once; one refusal commits none of them. `setNull` writes
an explicit `null` and `removeValue` makes the field absent. `setAccess` advances `accessVersion` by
exactly one, evicts the subscriptions the new overlay revokes before the next emission, and drops a
queued write that is no longer permitted, reporting it in `lastPass().dropped`.

**Identity.** A record array declares its identity in `rowKey`: `natural` names a string or integer
member of the item declaration, and `assigned` takes an id only the host's `idFactory` mints. A
scalar or attachment array with a value domain (`options` or `optionSource`) declares **no**
`rowKey`; its identity is the canonical item value, which is what `rowAddressing: 'value'` reports.
A freeform scalar or attachment array declares `assigned`. There is no declarable `value` mode: a
`rowKey` whose mode is neither `natural` nor `assigned` is refused by the metaschema. Only an
assigned array keeps an ordered manifest, and every structural operation moves the values and the
manifest in one commit, so `values[i]` and `manifest.rowIds[i]` cannot disagree. A duplicate
natural, value or assigned key — including duplicate ids returned by the host factory — is refused
at open and at `hydrate`; an assigned array without a factory is refused at open; an assigned
payload hydrated without a manifest stays `rowAddressing: 'unsupported'` and refuses a row-addressed
write rather than guessing identity from position. A host resuming a record that already has an
identity manifest passes it as `identity` at open: the rows are reconciled against those ids by
the same walk `hydrate` uses, so the draft keeps its row keys and its `reportHash`, and the
`sessionWrites` supplied beside it still unlock their `write_only` values. `engine.rowManifest()`
returns a defensive copy of that host-owned bookkeeping to persist beside `engine.values()`,
independently of whether the current access answer delivers the rows to controls. Arrays declared
inside other arrays have no
composite `FieldRef` row key in v1, so their derived state also reports `rowAddressing: 'unsupported'`
and addresses no row of its own — never the enclosing array's keys — and a row-addressed operation on
one refuses with `IDENTITY_UNSUPPORTED` rather than writing a top-level namesake. Such an array is
still a member of each enclosing row, so the value it holds there is that row's cell. Arrays inside
record containers retain their record path. A value write that would break a row-identified array —
clearing a natural key member, giving two rows one key, or nulling the item value that _is_ a row's
identity — is refused with `ROW_KEY_DUPLICATE` or `IDENTITY_UNSUPPORTED` and assigns nothing.

**Observation.** `getField(fieldId, rowKey?)` returns the frozen derived state of one binding — the
same object while its facts hold — and is the session's only per-binding snapshot.
`getFormState()` derives the whole form, `lastPass()` states the counted facts of the last commit
(rule evaluations, considered record and context reads, patches, notified bindings and dropped
writes), `explainField()` reports the rules and provenance behind one binding, and
`inspectFieldDeps()` reports the closure a change to a field reaches. `sessionWrites()` returns the
frozen, value-free reference list a host can carry into a later session; the engine re-keys or
retires those refs with row identity. Reading any of them changes nothing: no write, version bump or
notification. A pass assembles the report body; `report()` seals it once per committed state, so a
host that never reads the report never pays for the digest.

**Preview.** `preview(operations)` derives the view the operations would produce without assigning
anything. `propose(operations)` returns that view with a `CandidateDelta` describing the blockers,
computations, checks, values, rows and host option domains the change set moves. The associated
types are `ProposedCandidate`, `CandidateDelta`, `ChangedComputation`, `PendingCheck` and
`StructuralWrite`. `commit(candidate)`
installs the derived state the candidate displayed, so an assigned append asks `idFactory` once and
keeps the previewed row key. A candidate whose basis is no longer committed state, or whose `session`
is not the engine that produced it, is refused. A candidate and the
operation tree it copied are frozen; an environment's `lookup` port is the one member the engine
borrows rather than copies, so a preview seals the environment around it and leaves the host's
own store as the host made it. `exportSubmission()` projects committed state through the
`onHide: "exclude"` policy; it accepts no caller-supplied report, so a stale or forged snapshot
is not expressible.
Exact redacted references are withheld too, and a signature whose covered value is withheld fails
closed rather than travelling without the value it binds.

**Ports.** `idFactory` is the only source of assigned ids and is required when the artifact declares
an assigned array. `observer` sees each rule evaluation, which is what makes an evaluation count a
caller's fact; `onListenerError` reports a listener that threw while being notified — the commit is
not rolled back.

**Refusals.** A session refusal is a tagged outcome carrying the code and the field or row it names:
`ACCESS_DENIED`, `DISABLED`, `ROW_UNADDRESSABLE`, `INVALID_VALUE`, `ROW_KEY_DUPLICATE`,
`ROW_KEY_NOT_FOUND`, `IDENTITY_UNSUPPORTED`, `ID_FACTORY_REQUIRED`, `ROW_INDEX_OUT_OF_RANGE`,
`UNKNOWN_CONTEXT_ROOT` and `STALE_BASIS`. An identity the artifact cannot support at open raises
`SessionRefusedError` carrying the same structured refusal, so no report is ever produced for it.

**Parity.** `evaluateAllNaive()` on `@azx-pbc/axiom-runtime/testing` is a deliberately separate
assembler: it evaluates every rule once in declaration order with a fresh reader and reuses no
contribution. It shares the rule executor and the reader, so comparing reports proves the session's
cache and closure are complete — not that the stateless semantics are independently correct. The
independent oracle for the language is the Python corpus. Its fourth argument is the manifest
supplier a session comparison uses, so an item rule over an assigned array names the same rows in
both assemblies.

**Listener failures.** `onListenerError` receives every listener that threw; without it the other
listeners are still delivered to and the first failure is thrown after them. Neither rolls back the
commit, and an emission that failed abandons the writes it had queued rather than letting a later
call adopt them.

### Access is not authorisation

The overlay decides what this device _presents_ and what it lets the user _appear_ to change. It is
not a security boundary, because a principal can read everything the device holds and submit
anything it chooses. Two obligations belong to the host API, and no engine answer substitutes for
them: **redact or omit on read**, before the record reaches the device, and **validate and authorise
on write**, rejecting a submission the server does not accept. The engine's handling of `hidden`,
`masked`, stored `write_only` and server-`redacted` values is consistency plus non-amplification: it
never spells a field's own value where the resolved access withholds it, and it drops a payload that
would quote such a read. The one value derived from a withheld read that it does emit is a writer's
own output: a `compute` or `defaultCompute` that reads a field `allowMaskedRead` lifted is delivered
on its target where that target is deliverable. The engine cannot detect a host that sent too much. A `report`, its
`reportHash`, its `accessVersion`, its gate verdict and its
projection are a client's answer, not evidence: an enforcing server re-derives all of them from its
own overlay, environment, record date and tier (`[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`).

## Errors and limits

A rule that fails, cannot be decided, or raises a typed refusal is reported, not thrown: the
report's `diagnostics` carry `{ code, severity, messageKey, params, fieldId, rowKey, ruleId }`.
`evaluate()` throws only when an invariant is violated (a program error, not a record). Boundary
helpers (`toWireValue`, `parsePlainDate`, `parseRestrictedJson`) throw typed errors carrying `code`
and `path`: `AxiomError`, and `JsonIngestError` with `offset`, `path` and a `reason` such as
`duplicate_member`.

Main runtime codes: `UNDETERMINED`, `ENGINE_ERROR`, `STALE_DATA`, `ACCESS_DENIED`,
`DEFERRED_SERVER_CHECK`, `REQUIRED_UNKNOWN`, `SIGNATURE_COVER_EXCLUDED`, and
`COST_BUDGET_EXCEEDED` (whose `params` name the limit and the budget dimension).

A write is refused by one predicate, `checkWrite`, which returns a `WriteRefusal`; the React store
throws `WriteRefusedError` carrying it. The four codes say why: `ACCESS_DENIED` (the access
projection does not permit a user write, or the target is a `signature_ref`); `DISABLED` (an
`enabled` rule does not pass); `ROW_UNADDRESSABLE` (an array item without a row key); and
`INVALID_VALUE` (a value outside its declaration, or a `hydrate`/`sync` write that would change one
it may only confirm).

Limits taken from the shipped source:

- **Decimals** — 34 significant digits (`DECIMAL_PRECISION`); canonical text has no exponent form,
  so a value whose magnitude needs an exponent beyond 4096 is refused; `pow` accepts a non-integer
  exponent with at most 6 fraction digits.
- **Dates and instants** — four-digit years only, `0000-01-01` through `9999-12-31`; instants
  carry exactly three fractional digits and a `Z` offset.
- **Evaluation cost** — one million nodes per rule, growing by 128 nodes per declared row; a
  whole pass is capped at 128,000,000 nodes; a comprehension may iterate up to 1,000,000
  elements (10,000 with no backing declaration).
- **Lookup tables** — a `COLLECT` table declares a `collectLimit` between 1 and 1000.
- **Restricted JSON** — at most 128 levels of container nesting; integers only, within
  `±(2^53 - 1)`; duplicate member names, `-0`, cycles, an accessor, an own symbol key and a
  callable `toJSON` are refused by `copyRestricted` and `canonicalizeRestricted` rather than
  repaired, because each would make the canonical bytes depend on code or on a member the
  text drops. A data member merely _named_ `toJSON` is an ordinary string key and hashes as one
  (`CANON-1.1.2`).
- **Messages** — cardinal plural rules for 225 locales from a vendored Common Locale Data
  Repository (CLDR) registry; a branch a locale can never select is refused at compile time.

## Environment

Runs in Node, browsers and React Native's Hermes engine. The package deliberately does not use
`Intl` (plural selection reads the vendored CLDR registry, not the host's data), `Date`,
`Math.random`, `eval`, the Document Object Model (DOM), or any Node built-in. Locale and plural
selection are pure, so two hosts on different releases of International Components for Unicode
(ICU) render the same text. Lint enforces those bans on this package's source.

An evaluation that states no `env.tier` runs as `client` (`DEFAULT_EVALUATION_TIER`): a local
evaluation holds no server authority, so a server-tier rule reports `DEFERRED` rather than running
on a host that never claimed it. A backend that means to decide those rules states `tier: 'server'`
explicitly and evaluates the server artifact: the artifact states its target, and a client
artifact — whose server-tier rules are the compiler's deferred stubs — throws `AxiomError` at the
server tier rather than being credited with verdicts its stubs never decided. The evidence doors — compile, the
vector and scenario readers, the suite runner and
publish readiness — default the other way (`DEFAULT_EVIDENCE_TIER`, `server`): compile picks the
artifact's target, and the readers, runner and verifier execute the evidence it declares.

## Links

- [Root README](https://github.com/AZX-PBC-OSS/axiom/blob/main/README.md)
- [Model semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/model-v1.md), [expression semantics](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/expr-v1.md), [rules](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/rules-v1.md), [canonical form](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/canonical-v1.md), [session engine](https://github.com/AZX-PBC-OSS/axiom/blob/main/spec/semantics/engine-v1.md)
- [Web example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/web) and [Node example](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/engine-node)
- [Expression guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/guide.md) and [diagnostics catalogue](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/expr/diagnostics.md)
