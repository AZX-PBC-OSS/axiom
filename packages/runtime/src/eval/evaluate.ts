import { decideGate, gateInputHashOrNone } from './gate.js';
import type { GateVerdict } from './gate.js';
import { readGateOverrides } from './overrides.js';
import type { GateOverrideOutcome } from './overrides.js';
import { Evaluation } from './rule/runner.js';
import { assertArtifactReceipt } from './receipt.js';
import { evaluatorFor, readArtifactVersion } from './version-dispatch.js';
import type { ArtifactEvaluator, EvaluatorTable } from './version-dispatch.js';
import { deriveFormState, readinessOf } from './state/derive.js';
import type { FormState } from './state/derive.js';
import { describeFormState } from './state/describe.js';
import { NO_FORM_STATE_OPTIONS } from './state/options.js';
import type { FormStateOptions } from './state/options.js';
import type { ExplainOptions } from './default-evidence.js';
import type { FormBlocker, Readiness } from './state/readiness.js';
import type { FormSnapshot } from './state/snapshot.js';
import { sealReport } from './seal.js';
import { projectSubmission, tryProjectSubmission } from './submission.js';
import type {
  SubmissionExportOptions,
  SubmissionExportResult,
  SubmissionProjectionOptions,
  SubmissionSnapshot,
} from './submission.js';
import { submissionVerdict } from './verdict.js';
import type { EvaluationExplanation } from './report/assemble.js';
import type { CompiledRule, EvaluationReport, GateReport, WireRecord } from '../model/types.js';
import type { EvaluationEnv, EvaluationInput, SubmissionAuthority } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import { AxiomError } from '../model/errors.js';
import { refusalOf, toEvaluationInput } from '../model/wire.js';
import type { BoundaryRefusal, HostOnlySubmissionMember } from '../model/wire.js';
import { isRecord } from '../model/values.js';
import { createAccessWindow } from './access/window.js';
import { artifactBehaviour, isArtifactBehaviourOf } from './rule/behaviour.js';
import { admitSubmission } from './submission/admission.js';
import {
  auditSignatures,
  auditWrites,
  collectUnattestedWriteOnly,
  datasetRefusal,
  UNSTATED_TRUST,
  undeclaredDataset,
} from './submission/index.js';
import type {
  SubmissionRefusal,
  SubmissionTrust,
  SubmissionTrustKind,
  UnattestedWriteOnlyRefusal,
} from './submission/index.js';

export { artifactBehaviour, isArtifactBehaviourOf };
export type { ArtifactBehaviour, RuleBehaviour } from './rule/behaviour.js';
// The one submission verdict a host gates on, beside the stateless doors it folds.
export { submissionVerdict };
export type { SubmissionDecision } from './verdict.js';
export type { EvaluationExplanation, RuleExplanation } from './report/assemble.js';
// The explanation-only contract for opt-in pre-override `defaultCompute` evidence, and the
// derivation options `explain` shares with every other door. Types only: the evidence is
// produced inside the writer resolution, so no host imports a value for it.
export type {
  ExplainFieldOptions,
  ExplainOptions,
  PreOverrideDefaultBase,
  PreOverrideDefaultEvidence,
} from './default-evidence.js';
// What a caller states it trusts about a body, and the structured refusal each check returns.
export type {
  CapturedSignature,
  SignatureRefusal,
  SubmissionRefusal,
  SubmissionRefusalCause,
  SubmissionRefusalCode,
  SubmissionTrust,
  SubmissionTrustKind,
  UnattestedWriteOnlyRefusal,
} from './submission/index.js';

/**
 * The v1 arm: the evaluation path `exprVersion: 1` has always named.
 *
 * The receipt stays inside the arm, so it checks the version this arm actually implements. A v2
 * arm added later calls its own receipt; neither widens the other, which is what keeps a retained
 * v1 artifact running the code it was retained for.
 */
const evaluateV1: ArtifactEvaluator = (compiled, input, env, options = NO_FORM_STATE_OPTIONS) => {
  assertArtifactReceipt(compiled);
  // The door narrows its input again, not only the types: a JavaScript caller can pass the
  // request body straight through, and an unread `values` member would decide an empty record
  // as `PASS` rather than refuse the wrong shape. `toEvaluationInput` is the one boundary
  // reader the submission door already uses, so the two cannot disagree about what an input is.
  const parsed = toEvaluationInput(input);
  const evaluation = new Evaluation(compiled, parsed, env, evaluationOptions(options));
  return sealReport(evaluation.runBody());
};

/** The evaluation options the derivation seam states for an assigned array's manifest. */
function evaluationOptions(options: FormStateOptions): {
  readonly assignedRowKeys?: (fieldId: string) => readonly (string | number)[] | undefined;
} {
  const identity = options.identity;
  return identity === undefined ? {} : { assignedRowKeys: (fieldId) => identity.get(fieldId) };
}

/** One evaluated record's derived form state, from the evaluation that produced its report. */
function formStateOf(
  compiled: CompiledSchema,
  evaluation: Evaluation,
  input: EvaluationInput,
  options: FormStateOptions,
): FormState {
  const report = evaluation.runBody();
  return deriveFormState(
    compiled,
    {
      report,
      access: evaluation.accessWindow(),
      computed: evaluation.computedValues(),
      input,
      rowCounts: evaluation.rowCounts(),
      optionAvailability: evaluation.optionAvailability(),
      undecided: evaluation.undecidedCauses(report),
      layoutHidden: evaluation.layoutHidden(),
      overridden: evaluation.overriddenResults(),
    },
    options,
  );
}

/**
 * The one table `evaluate` dispatches through, keyed by the version an artifact states.
 *
 * A v2 entry is added beside v1, never in place of it (`EXPR-1.1.4`): the keyed lookup is what
 * makes a retained v1 artifact answer with v1 after v2 lands. The table is deliberately private;
 * `test/retention/version-dispatch.test.ts` proves the lookup with its own two-arm table and
 * `test/retention/expr-version-retention.test.ts` keeps the shipped v1 arm evaluating a sealed
 * artifact.
 */
const EVALUATORS: EvaluatorTable = { 1: evaluateV1 };

/**
 * Evaluates a compiled artifact against one record, `spec/semantics/context-v1.md`
 * The function is pure: it reads no clock, no locale, no randomness and
 * no mutable global, and it never mutates `input`. A compiled artifact is assumed to
 * have passed the compiler's closed-schema validation; anything the walking skeleton
 * cannot interpret is reported as `ENGINE_ERROR` and blocks rather than returning a
 * plausible default.
 *
 * The version is read from the artifact and looked up in `EVALUATORS` before any rule runs: an
 * artifact stating a version this build does not implement is refused by name, never evaluated
 * as v1. `spec/release/expr-retention.json` records the arm and its evidence.
 *
 * The result is the sealed rules-only report. Admission is a separate answer:
 * `evaluateReadiness(compiled, input, env, options)` states the `Readiness`
 * (`SUBMIT`/`BLOCKED`/`UNDETERMINED`, its blockers and open checks), and
 * `submissionVerdict()` states the same answer as its `outcome`. A host decides whether to
 * submit from that answer, never from `report.status`.
 */
export function evaluate(
  compiled: CompiledSchema,
  input: EvaluationInput,
  // Absent means "no environment stated", which the evaluation default answers: the same shape
  // `evaluatePresentation`, `evaluateSubmission`, `describeFormState` and `submissionVerdict`
  // already take.
  env: EvaluationEnv = {},
  // The same derivation seam the readiness door takes, so an assigned array's manifest names the
  // same rows here as it does for `evaluateReadiness` and `submissionVerdict`.
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): EvaluationReport {
  assertArtifactReceipt(compiled);
  return evaluatorFor(EVALUATORS, readArtifactVersion(compiled))(compiled, input, env, options);
}

/**
 * The one admission answer for a record already in the wire contract.
 *
 * It is `describeFormState` narrowed to what an admission decision reads: the verdict, the
 * decided blockers, the open checks and whether a server handoff remains. `report.status` on the
 * sealed report is the rules fold and can be `PASS` while this verdict is `BLOCKED`; a host gates
 * on `readiness.verdict`, never on `status`. `submissionVerdict()` states the same facts as its
 * `outcome` and `form`, and `evaluateSubmission().readiness` is the same shape for a body this
 * process did not construct.
 */
export function evaluateReadiness(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): Readiness {
  return readinessOf(describeFormState(compiled, input, env, options));
}

/**
 * Evaluates a compiled artifact and explains it, `explain()`.
 *
 * The report is the canonical record; this adds the derivation behind it — the fields each
 * rule read, the rules a gate folded, the diagnostics
 * about that rule, and the seven-year provenance of every lookup *that rule* resolved
 * A support engineer tracing an old decision reads this instead of
 * replaying each rule by hand.
 *
 * `options` is the same derivation seam `evaluate()` takes, so an assigned array's host-owned
 * row identity names the same rows here as in every other door. `includePreOverrideDefaults`
 * asks for explanation-only evidence: what each overridden `defaultCompute` would have produced
 * before its companion override applied (`RULES-2.1.8`). It performs isolated work per overridden
 * writer and is off by default, so a report and its hash never observe it.
 */
export function explain(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: ExplainOptions = {},
): EvaluationExplanation {
  assertArtifactReceipt(compiled);
  const identity = evaluationOptions(options);
  return new Evaluation(compiled, toEvaluationInput(input), env, {
    ...identity,
    includePreOverrideDefaults: options.includePreOverrideDefaults === true,
  }).explanation();
}

/**
 * The host-only members a *typed* submission body states, if any.
 *
 * The conditional distributes, so a body typed as a union of shapes is caught when any arm states
 * one. A member whose type is `never` cannot be present and states nothing; every other optional
 * member may be present and counts. A body typed `unknown` — the untrusted input this door exists
 * for — states no members at all, and neither does a type with a string index signature: its
 * `keyof` collapses to `string | number`, so a member such a type also declares by name is still
 * invisible here. An open record is this door's own input, so it crosses and the runtime refusal
 * at `$.<member>` judges it.
 */
type HostOnlyMemberOf<Body> = Body extends unknown
  ? {
      [Member in Extract<keyof Body, HostOnlySubmissionMember>]: [
        Required<Pick<Body, Member>>[Member],
      ] extends [never]
        ? never
        : Member;
    }[Extract<keyof Body, HostOnlySubmissionMember>]
  : never;

/**
 * `unknown` for a body whose type states only the record, and a refusal naming the offending
 * member otherwise.
 *
 * It is intersected with the body's own inferred type rather than used as the parameter type
 * because TypeScript has no negation type: any non-generic parameter that admits an untrusted
 * `unknown` admits every value, so the refusal has to be stated against what the caller's type
 * says. The refusal is a message string — the runtime refusal's words, plus where the member
 * does belong — so the compiler error names both instead of printing a bare `never`.
 */
type SubmissionBodyGuard<Body> = [HostOnlyMemberOf<Body>] extends [never]
  ? unknown
  : `\`${HostOnlyMemberOf<Body> & string}\` is the host's answer about this submission, never a member of its body: state it as \`authority\``;

/**
 * Whether a *typed* environment argument states `lookup`, which is a host port rather than JSON
 * data and belongs on `authority.lookup`.
 *
 * Mirrors `HostOnlyMemberOf`: distributes over unions, ignores a `lookup?: never` member (such as
 * `EvaluationEnvDocument`), and preserves untrusted `unknown` callers so the runtime boundary
 * (`toEvaluationEnv`) remains the validator for parsed request JSON.
 */
type HostOnlyEnvMemberOf<Env> = Env extends unknown
  ? {
      [Member in Extract<keyof Env, 'lookup'>]: [Required<Pick<Env, Member>>[Member]] extends [
        never,
      ]
        ? never
        : Member;
    }[Extract<keyof Env, 'lookup'>]
  : never;

type SubmissionEnvGuard<Env> = [HostOnlyEnvMemberOf<Env>] extends [never]
  ? unknown
  : '`lookup` is a host port, never a member of the submission environment: state it as `authority.lookup`';

/**
 * The answer to one untrusted submission: a sealed report, or the reason the body was refused.
 *
 * `outcome: 'evaluated'` is the *parse and authority* answer: the body was readable, the host
 * facts were admitted, and every write the stated stance could judge was judged. It is not "the
 * submission passed": `readiness.verdict` is the admission answer, and only `SUBMIT` is a record
 * to store.
 * `report.status` is the rules fold and can be `PASS` while a declared count, a media constraint or
 * a hidden section still blocks; a `FAIL`, `UNKNOWN` or `DEFERRED` report is still the engine's
 * answer about a record it read.
 *
 * The success arm carries the parsed `input` and `env` the report was decided from, so a host
 * that exports the record exports the one this report describes rather than re-parsing a body
 * that may have changed in between. The input is the merged record: the server's `heldValues`
 * beneath the body's writable answers.
 */
export type SubmissionEvaluation =
  | {
      /**
       * The body was read, its authority was judged, and a sealed report exists.
       *
       * This is not admission. `readiness.verdict` is the admission answer, and only `SUBMIT`
       * is a record to store. The discriminator is named for what happened rather than for a
       * verdict, because `ok` reads as "the submission is fine", and storing the record is the
       * one decision this door leaves to the host.
       */
      readonly outcome: 'evaluated';
      /** The sealed rules-only report; admission is `readiness`. */
      readonly report: EvaluationReport;
      /** The one admission answer, beside the report rather than inside it. */
      readonly readiness: Readiness;
      readonly input: EvaluationInput;
      readonly env: EvaluationEnv;
      /**
       * The stance this call stated over the body, so a host that logs the answer logs what it
       * trusted. `unstated` is the default and means no write authority was claimed.
       */
      readonly trust: SubmissionTrustKind;
      /**
       * Assigned-row manifests aligned 1:1 with the merged record's top-level assigned arrays
       * (empty object `{}` when no assigned array carries a reconciled manifest). Host
       * bookkeeping for persistence, not an access-filtered client view.
       */
      readonly rowManifest: Readonly<Record<string, readonly string[]>>;
    }
  | { readonly outcome: 'refused'; readonly refusal: SubmissionRefusal };

/**
 * Evaluates a request body this process did not construct, `evaluateSubmission()`.
 *
 * The body is the record and nothing else: every host-only fact — `context`, the access overlay
 * or projection, `redacted` and `sessionWrites` — is refused at its own path when the body states
 * it and is read only from `authority`, the typed facts the host passes.
 *
 * This is the door a backend puts behind an HTTP handler. `evaluate()` takes an
 * `EvaluationInput` — a value the caller has already read into the wire contract — so handing it
 * `JSON.parse(body)` is a type assertion, and the three ways that goes wrong are exactly what
 * this function exists to remove: a container of the wrong shape was a raw `TypeError` from
 * inside the evaluator, a member the wire cannot carry was silently carried (and only the export
 * refused it), and an unparseable `tier` was silently evaluated as `client`.
 *
 * Every refusal of the body, environment or authority is data: `{ code, path, detail }` from
 * `toSubmissionInput`, `toEvaluationEnv`, the access window or the record reader, never a throw,
 * and never a report:
 *
 * - a body that is not an object, or `values` that is not an object, is refused at `$` or
 *   `$.values`;
 * - a body that states a host-only member is refused at `$.<member>` rather than having that
 *   answer honoured or silently dropped;
 * - a declared field whose value the wire cannot carry is refused at `$.values.<fieldId>`, with
 *   the same code and path `exportSubmission` states for the same body;
 * - a member the artifact does not declare is refused at `$.values.<fieldId>`;
 * - a context key the artifact does not declare is refused at `$.context.<key>`, naming the
 *   declared root it probably meant — a root nested under its first segment would otherwise
 *   read `UNKNOWN` with every dependent rule and gate folded with no cause;
 * - `tier` must be exactly `client` or `server`.
 *
 * `authority` supplies the facts the host decided about the submission: the hydrated context,
 * the access answer (an overlay or a projection, never both), the references it withheld and the
 * values this session wrote, plus the table port the environment carries. A client that supplied
 * any of them would be stating the answer to the question it is being judged by.
 *
 * The record itself is never an authority member: a JavaScript caller that states
 * `authority.values` is refused at `authority.values` instead of silently evaluating the body
 * while believing it evaluated the record it passed. A lookup port is read at the door too, so
 * a partial port is refused at `authority.lookup.<member>` rather than failing inside the first
 * rule that resolves a table.
 *
 * `trust` states what this process trusts about the body, and it is never implied:
 *
 * - `{ kind: 'access', entries }` supplies the access answer for the whole call: the evaluation
 *   reads through it and every value the body carries is judged with `checkWrite`, so a
 *   `read_only` binding is refused with the predicate's own `ACCESS_DENIED`, naming the binding
 *   and the access it resolved. Stating an `authority.overlay` or `authority.access` beside it
 *   is refused at `trust.entries`, because the two answers could disagree.
 * - `{ kind: 'verified', signatures }` — or `signatures` beside an `access` stance — requires
 *   every `signature_ref` the body carries to be the blob the host captured, covering exactly
 *   the field's declared `covers` at the record's schema version, and verifies its digest
 *   against the record it signs.
 * - `{ kind: 'trusted-host', reason }` states that the caller authorised the body before this
 *   call. The reason is required so the decision is visible at the call site and in a log.
 * - `{ kind: 'unstated' }` is the default when no stance is supplied. It refuses every signature
 *   the body carries (no capture was stated) and every table the artifact does not declare, and
 *   it does **not** claim to have checked write authority: the answer states
 *   `trust: 'unstated'`, so an omission is visible to the caller rather than read as a grant. A
 *   server that stores the record states `access` or `trusted-host`.
 *
 * The artifact's `datasets` list is the allow-list for every table an expression reads, in
 * every stance. A rehydrated artifact has no compiler in front of it, so a rule naming a table
 * it did not declare is refused here (`TABLE_NOT_DECLARED`) with the expression and the table.
 *
 * The client is untrusted, so the report this returns is a proposal: a server re-derives every
 * decision it acts on (`[ACCESS-7.1.1]`–`[ACCESS-7.1.6]`), and a stated `access` stance is a
 * check of the body it was handed, never authorisation for the store or the side effect.
 *
 * The two access questions `createAccessWindow` owns are answered inside the boundary as well:
 * an authority that supplies an overlay and a flattened projection together, and an environment
 * `accessVersion` that disagrees with the authority's overlay. `evaluate()` refuses each as a
 * throw, which is right for a caller that assembled a typed input; a host body cannot reach
 * either, but the door still answers a malformed authority as data at `authority.access` and
 * `$.accessVersion`. The window resolved here is the one the evaluation reads, so the check and
 * the evaluation cannot disagree.
 *
 * A body carries no gate overrides. `overrides` is not a member `toSubmissionInput` admits, so
 * one in the body is refused at `$`: the approval set is the host's (`evaluateGate`'s fourth
 * argument), never something a forwarded record can nominate for itself.
 *
 * The same closure is stated in the body's type, which is why this door is generic over it: a type
 * that can state one of those members — an optional member counts unless its type is `never` — is
 * not a body, so a stored projection or a request the host merged its authority into does not
 * compile at the call and the mistake is caught where it was written instead of becoming a
 * refusal of the request. An untrusted document the host has not narrowed (`body: unknown`, as
 * `JSON.parse` and every HTTP body reader answer) states no members and crosses this door as it
 * always has; the runtime refusal above is what judges it.
 *
 * Two failures remain throws rather than refusals, as at the other typed doors: a corrupted
 * artifact receipt throws `TypeError`, and evaluating a client-target artifact at
 * `tier: 'server'` throws `AxiomError('CLIENT_ARTIFACT_AT_SERVER_TIER')`. A host that wants that
 * tier refusal as data calls `tryEvaluateSubmission`, which folds it into the same `refused` arm.
 */
export function evaluateSubmission<Body, Env = unknown>(
  compiled: CompiledSchema,
  body: Body & SubmissionBodyGuard<Body>,
  env?: Env & SubmissionEnvGuard<Env>,
  authority: SubmissionAuthority = {},
  trust: SubmissionTrust = UNSTATED_TRUST,
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): SubmissionEvaluation {
  assertArtifactReceipt(compiled);
  return evaluateAdmittedSubmission(compiled, body, env, authority, trust, options);
}

/**
 * Non-throwing counterpart to {@link evaluateSubmission} for the tier-pairing refusal.
 *
 * Runs the artifact receipt outside the catch, so an invalid receipt still throws `TypeError`, and
 * delegates the admission and evaluation to the same body as `evaluateSubmission`. Only the
 * post-admission tier-pairing refusal (`CLIENT_ARTIFACT_AT_SERVER_TIER`) is folded into
 * `{ outcome: 'refused', refusal }`; every other post-admission `AxiomError`, such as one from a
 * malformed artifact invariant, rethrows because it is a programmer error rather than a refusal of
 * the caller's body. A body, environment or authority refusal is the same `refused` answer both
 * doors return.
 */
export function tryEvaluateSubmission<Body, Env = unknown>(
  compiled: CompiledSchema,
  body: Body & SubmissionBodyGuard<Body>,
  env?: Env & SubmissionEnvGuard<Env>,
  authority: SubmissionAuthority = {},
  trust: SubmissionTrust = UNSTATED_TRUST,
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): SubmissionEvaluation {
  assertArtifactReceipt(compiled);
  try {
    return evaluateAdmittedSubmission(compiled, body, env, authority, trust, options);
  } catch (error) {
    if (error instanceof AxiomError && error.code === 'CLIENT_ARTIFACT_AT_SERVER_TIER') {
      return { outcome: 'refused', refusal: refusalOf(error) };
    }
    throw error;
  }
}

/** The shared post-receipt body of both submission doors, so they stay in exact lockstep. */
function evaluateAdmittedSubmission(
  compiled: CompiledSchema,
  body: unknown,
  env: unknown,
  authority: SubmissionAuthority,
  trust: SubmissionTrust,
  options: FormStateOptions,
): SubmissionEvaluation {
  const admission = admitSubmission(
    compiled,
    body,
    env === undefined ? {} : env,
    authority,
    trust,
    options,
    false,
  );
  if (!admission.ok) return { outcome: 'refused', refusal: admission.refusal };
  const {
    input,
    env: parsedEnv,
    trust: stated,
    writeAuthority,
    accessWindow,
    bodyValues,
    bodyIdentity,
    resolvedIdentity,
    rowManifest,
    existingHeldRows,
  } = admission.value;
  // The artifact's own scope: a table it never declared cannot be read, whatever the caller
  // trusts about the body. This runs before any rule can resolve a table.
  const undeclared = undeclaredDataset(compiled);
  if (undeclared !== undefined) return { outcome: 'refused', refusal: datasetRefusal(undeclared) };
  const signatureRefusal = auditSignatures(compiled, input, stated, resolvedIdentity);
  if (signatureRefusal !== undefined) return { outcome: 'refused', refusal: signatureRefusal };
  const resolvedOptions: FormStateOptions =
    resolvedIdentity === undefined ? options : { ...options, identity: resolvedIdentity };
  const evaluation = new Evaluation(compiled, input, parsedEnv, {
    accessWindow,
    ...evaluationOptions(resolvedOptions),
  });
  const reportBody = evaluation.runBody();
  if (writeAuthority !== undefined) {
    // The `enabled` half of the audit needs the report; the access half already ran in the
    // boundary, so an unauthorised body never reached a rule or a table.
    const refusal = auditWrites(compiled, bodyValues, reportBody, writeAuthority, bodyIdentity, {
      existingHeldRows,
      accessWindow,
    });
    if (refusal !== undefined) return { outcome: 'refused', refusal };
  }
  const report = sealReport(reportBody);
  const readiness = Object.freeze(
    readinessOf(formStateOf(compiled, evaluation, input, resolvedOptions)),
  );
  return {
    outcome: 'evaluated',
    report,
    readiness,
    input,
    env: parsedEnv,
    trust: stated.kind,
    rowManifest,
  };
}

/** A gate's stateless verdict, `evaluateGate()`. */
export type GateEvaluation =
  | {
      /** The artifact declares no gate this call can decide, so there is no verdict to state. */
      readonly hasGate: false;
      readonly reason: 'no_gate';
      readonly report: EvaluationReport;
      readonly overrides: GateOverrideOutcome;
    }
  | {
      readonly hasGate: true;
      /** The gate this call decided: the report's primary gate. */
      readonly gateId: string;
      /** The canonical rule hash of the primary gate rule, matching `report.rules[].ruleHash`. */
      readonly ruleHash: string;
      /** `OPEN` passes, `BLOCKED` refuses, `DEFERRED` awaits the server, `OVERRIDDEN` was approved. */
      readonly outcome: GateVerdict;
      readonly report: EvaluationReport;
      readonly gate: GateReport;
      readonly overrides: GateOverrideOutcome;
    };

/** Result of evaluating a gate without throwing on boundary or tier-pairing refusals. */
export type GateEvaluationResult =
  | { readonly ok: true; readonly evaluation: GateEvaluation }
  | { readonly ok: false; readonly refusal: BoundaryRefusal };

/**
 * Evaluates a record and decides its close-out gate in one stateless call, `evaluateGate()`.
 *
 * The gate a call decides is the artifact's primary gate, and every override is weighed
 * against the gate its `gateId` names. A host may pass approved `overrides`; each one
 * crosses the override boundary first, so a malformed record is a refusal with its cause and
 * an accepted one is the engine's own frozen copy. What an accepted override then satisfies
 * is decided in `gate.ts`, and the waiver it grants is applied in `overrides.ts`.
 *
 * The `overrides` argument is the host's approval set, not a request field: the host's approval
 * does not travel as a member — its presence in this set is the approval and its absence is not.
 * Pass the approvals this host holds for this gate and record; never
 * forward a client's list, because a client that can compute the input hash can approve its own
 * verdict. `evaluateSubmission` has no such argument for that reason.
 *
 * The verdict is this device's answer, not evidence: a server re-derives the gate from its
 * own overlay, environment and record date before accepting a submission (`[ACCESS-7.1.4]`).
 *
 * `options` is the same seam `submissionVerdict` and `describeFormState` take: an assigned
 * array's host-owned `identity` names its rows, and a host-loaded `optionSource` domain is the
 * domain a held value is judged against. Both are facts the artifact cannot derive, so a gate
 * that could not read them answered `OPEN` where readiness answered `BLOCKED` for one record.
 * Supplying them to one admission door and not the other is the disagreement this argument
 * removes; omitting them states the documented limit that only the artifact's own facts fold.
 */
export function evaluateGate(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  overrides: readonly unknown[] = [],
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): GateEvaluation {
  assertArtifactReceipt(compiled);
  const identity = options.identity;
  // The manifest reaches the evaluation as well as the fold: an assigned array's rows are
  // named by the host, so an evaluation without it states one row-less result where the fold —
  // handed the manifest — states one per row.
  const evaluation = new Evaluation(
    compiled,
    input,
    env,
    identity === undefined ? {} : { assignedRowKeys: (fieldId: string) => identity.get(fieldId) },
  );
  const report = evaluation.run();
  const boundary = readGateOverrides(overrides);
  const gateRules = gateRulesOf(compiled);
  const gateId = report.primaryGateId;
  if (gateId === undefined || !gateRules.has(gateId)) {
    return {
      hasGate: false,
      reason: 'no_gate',
      report,
      overrides: {
        accepted: [],
        refused: [
          ...boundary.refused,
          ...boundary.wellFormed.map((override) => ({ override, reason: 'no_gate' as const })),
        ],
      },
    };
  }
  // The projection walks the whole record, so it runs once per gate that has an override to
  // weigh, and not at all when the call carries none.
  const decision = decideGate({
    gateRules,
    primaryGateId: gateId,
    report,
    inputHashOf: (namedGate) => gateInputHashOrNone(compiled, input, env, report, namedGate),
    candidates: boundary,
    deniedFieldsOf: (namedGate) => evaluation.gateDenials(namedGate),
  });
  // A declared fact — an array's cardinality, a media constraint, a `rowsFrom` count, a held
  // value the option domain refuses — is a decided blocker readiness states but no rule result
  // expresses. The gate door must not answer `OPEN` where `describeFormState` answers
  // `BLOCKED`: the same record cannot have two admission answers (`MODEL-2.1.17/20/22`).
  const snapshot: FormSnapshot = {
    report,
    access: evaluation.accessWindow(),
    computed: evaluation.computedValues(),
    input,
    rowCounts: evaluation.rowCounts(),
    optionAvailability: evaluation.optionAvailability(),
    undecided: evaluation.undecidedCauses(report),
    layoutHidden: evaluation.layoutHidden(),
    overridden: evaluation.overriddenResults(),
  };
  const factBlocked =
    (declaresFactBlocker(compiled) || holdsDeclaredValue(compiled, input.values)) &&
    declaredFactBlockers(compiled, snapshot, options).length > 0;
  return {
    hasGate: true,
    gateId,
    ruleHash: decision.ruleHash,
    outcome: factBlocked ? 'BLOCKED' : decision.outcome,
    report: decision.report,
    gate: decision.gate,
    overrides: decision.overrides,
  };
}

/**
 * Non-throwing counterpart to {@link evaluateGate}.
 *
 * Validates `input` through `toEvaluationInput` and folds boundary and tier-pairing `AxiomError`s
 * (including `CLIENT_ARTIFACT_AT_SERVER_TIER`) into `{ ok: false, refusal }`. An invalid compiled
 * artifact receipt still throws `TypeError`.
 */
export function tryEvaluateGate(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  overrides: readonly unknown[] = [],
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): GateEvaluationResult {
  assertArtifactReceipt(compiled);
  try {
    const parsed = toEvaluationInput(input);
    return {
      ok: true,
      evaluation: evaluateGate(compiled, parsed, env, overrides, options),
    };
  } catch (error) {
    if (error instanceof AxiomError) return { ok: false, refusal: refusalOf(error) };
    throw error;
  }
}

/**
 * Returns every present `write_only` claim in `input.values` that is not recorded in
 * `input.sessionWrites`, in declaration order.
 *
 * Unlike `evaluateSubmission` (which stops at the first unattested claim), this single walk
 * collects all unattested `write_only` bindings so a host can attest or report every missing
 * `sessionWrites` entry at once.
 */
export function findUnattestedWriteOnly(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): readonly UnattestedWriteOnlyRefusal[] {
  assertArtifactReceipt(compiled);
  const parsed = toEvaluationInput(input);
  const accessWindow = createAccessWindow(compiled.fields, parsed, env);
  return collectUnattestedWriteOnly(compiled, parsed.values, accessWindow, options.identity);
}

/** The artifact's declared gate rules, keyed by the id their report entry is keyed by. */
function gateRulesOf(compiled: CompiledSchema): ReadonlyMap<string, CompiledRule> {
  return new Map(
    (compiled.rules ?? [])
      .filter((rule) => rule.kind === 'gate')
      .map((rule) => [rule.ruleId, rule]),
  );
}

/** Whether any declaration can produce a derived blocking fact, so the fold is worth running. */
function declaresFactBlocker(compiled: CompiledSchema): boolean {
  const visit = (fields: CompiledSchema['fields']): boolean =>
    fields.some(
      (field) =>
        field.minItems !== undefined ||
        field.maxItems !== undefined ||
        field.maxScale !== undefined ||
        field.accept !== undefined ||
        field.minBytes !== undefined ||
        field.maxBytes !== undefined ||
        field.rowsFromSource !== undefined ||
        field.options !== undefined ||
        field.optionSource !== undefined ||
        visit(field.fields ?? []),
    );
  return visit(compiled.fields);
}

/** The declared, decided blocking facts readiness states, for the gate door's fold. */
function declaredFactBlockers(
  compiled: CompiledSchema,
  snapshot: FormSnapshot,
  options: FormStateOptions,
): readonly FormBlocker[] {
  return deriveFormState(compiled, snapshot, options).blockers.filter(
    (blocker) =>
      blocker.kind === 'cardinality' ||
      blocker.kind === 'scale' ||
      blocker.kind === 'media' ||
      blocker.kind === 'rowCount' ||
      blocker.kind === 'invalidOption' ||
      blocker.kind === 'unavailableOption',
  );
}

/**
 * Whether the record holds a value at any declared field's path, so a declaration could refuse it.
 *
 * Every value lives under a top-level declared field, so this is a necessary condition for the
 * `invalidOption` blocker the fold above reads: a record holding no declared value has no value to
 * refuse. It is the cheap half of the guard `declaresFactBlocker` supplies for the declared facts.
 */
function holdsDeclaredValue(compiled: CompiledSchema, values: unknown): boolean {
  if (!isRecord(values)) return false;
  return compiled.fields.some((field) => Object.hasOwn(values, field.fieldId));
}

/**
 * Shared normalization and single-pass evaluation for both `exportSubmission` and
 * `tryExportSubmission`, so malformed JS inputs and inherited prototype options behave identically.
 */
function prepareSubmissionExport(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  options: SubmissionExportOptions,
): {
  readonly parsed: EvaluationInput;
  readonly snapshot: SubmissionSnapshot;
  readonly projection: SubmissionProjectionOptions;
} {
  const parsed = toEvaluationInput(input);
  // The manifest governs both halves of this call, and the projection reads it from the snapshot.
  // Read options from the original structural options object: object rest copies only own
  // enumerable properties, so it would silently drop a prototype's `writableOnly` or `assignedRowKeys`.
  const assignedRowKeys = options.assignedRowKeys;
  const writableOnly = options.writableOnly;
  const projection: SubmissionProjectionOptions =
    writableOnly === undefined ? {} : { writableOnly };
  const evaluation = new Evaluation(
    compiled,
    parsed,
    env,
    assignedRowKeys === undefined ? {} : { assignedRowKeys },
  );
  const report = evaluation.run();
  const snapshot: SubmissionSnapshot = {
    report,
    access: evaluation.snapshotAccess(),
    window: evaluation.accessWindow(),
    ...(assignedRowKeys === undefined ? {} : { assignedRowKeys }),
  };
  return { parsed, snapshot, projection };
}

/**
 * The read-only submission projection (`spec/semantics/access-v1.md` `[ACCESS-1.3.2]`, `[ACCESS-5.1.1]`
 * and `spec/semantics/rules-v1.md` `[RULES-2.1.10]`): a hydrated `write_only` value is omitted unless
 * the host lists that target in `sessionWrites`, so a stored secret is never exported by a stateless
 * caller that did not write it, and a value a `visible` rule hides is dropped only where the field's
 * `onHide` policy says so.
 *
 * The projection derives its own snapshot. A caller cannot prove that a report it supplies was
 * evaluated against the values it also supplies, so one call evaluates the record once and projects
 * the access, visibility and tier that evaluation answered. A stale or forged snapshot is therefore
 * not expressible here.
 *
 * A projection is not confidentiality: it keeps a client from exporting a value it may not
 * read, and cannot recall one the host already sent (`[ACCESS-7.1.2]`). A server re-projects
 * the submission it accepts rather than trusting this answer (`[ACCESS-7.1.4]`).
 *
 * `options.assignedRowKeys` is forwarded to the evaluation and to the snapshot it projects, so
 * row-scoped rules, access entries, redactions and covered signatures resolve one manifest. That
 * manifest reaches the projection on the snapshot rather than beside it, so a projection cannot
 * answer for rows its own evaluation never named.
 */
export function exportSubmission(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: SubmissionExportOptions = {},
): WireRecord {
  assertArtifactReceipt(compiled);
  const { parsed, snapshot, projection } = prepareSubmissionExport(compiled, input, env, options);
  return projectSubmission(compiled, parsed, snapshot, projection);
}

/**
 * Non-throwing stateless submission export: evaluates the record once and projects it in a single
 * walk, returning `{ ok: true, values, rowManifest, rowIdentity, withheld }` or
 * `{ ok: false, refusal }` for any `AxiomError` boundary or projection refusal.
 */
export function tryExportSubmission(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  options: SubmissionExportOptions = {},
): SubmissionExportResult {
  assertArtifactReceipt(compiled);
  try {
    const { parsed, snapshot, projection } = prepareSubmissionExport(compiled, input, env, options);
    return tryProjectSubmission(compiled, parsed, snapshot, projection);
  } catch (error) {
    if (error instanceof AxiomError) return { ok: false, refusal: refusalOf(error) };
    throw error;
  }
}

/**
 * The cost budget arithmetic is part of the runtime's contract: an operator sizing a record
 * and a benchmark gating a regression must derive the same allowance the evaluator does.
 */
export { evaluationBudget } from './budget.js';
export type { EvaluationBudget } from './budget.js';
