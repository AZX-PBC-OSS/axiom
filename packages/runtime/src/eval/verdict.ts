import { AxiomError } from '../model/errors.js';
import type { EvaluationEnvDocument, SubmissionAuthority } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import type { ReportFacts, WireRecord } from '../model/types.js';
import { refusalOf } from '../model/wire.js';
import { assertArtifactReceipt } from './receipt.js';
import { Evaluation } from './rule/runner.js';
import { NO_FORM_STATE_OPTIONS } from './state/options.js';
import type { FormStateOptions } from './state/options.js';
import { deriveFormState } from './state/derive.js';
import type { FormState } from './state/derive.js';
import { admitSubmission } from './submission/admission.js';
import {
  auditSignatures,
  auditWrites,
  datasetRefusal,
  UNSTATED_TRUST,
  undeclaredDataset,
} from './submission/index.js';
import type { SubmissionRefusal, SubmissionTrust } from './submission/index.js';
import { projectSubmission } from './submission.js';

/**
 * The one answer a host gates a submission on, from one evaluation.
 *
 * The three answers a host used to combine — the report's `status`, a gate's `OPEN` badge and
 * local readiness — are folded here exactly once. `SUBMIT` means this device found nothing
 * blocking and nothing undecided; it never authorises a write, and `deferred` says the server
 * still has a check to settle. `BLOCKED` names every decided cause through `form.blockers`.
 * `UNDETERMINED` means nothing decided is wrong, but at least one block-severity check could
 * not be decided: the form is undecided, not wrong, and `form.undeterminedChecks` names every
 * open question. `REFUSED` is the one failure surface for a bad wire value or an unauthorised
 * write: it is the same `{ code, path, detail, cause? }` refusal `evaluateSubmission` states, so
 * a host branches on `outcome` rather than catching one surface and reading another.
 *
 * `report` is the report *body* — `Omit<EvaluationReport, 'reportHash'>` — the same one
 * `describeFormState` derives from. The digest is a seal a host takes from `evaluateSubmission`
 * or `evaluate`; this door does not state one, so there is no second digest to disagree with it.
 */
export type SubmissionDecision =
  | {
      readonly outcome: 'SUBMIT';
      readonly report: ReportFacts;
      readonly form: FormState;
      /** The `onHide: "exclude"` projection, the record this verdict describes. */
      readonly values: WireRecord;
      /**
       * Assigned-row manifests aligned 1:1 with the reconciled record's top-level assigned arrays
       * (empty object `{}` when no assigned array carries a reconciled manifest). Host
       * bookkeeping for persistence, not an access-filtered client view.
       */
      readonly rowManifest: Readonly<Record<string, readonly string[]>>;
      /** Whether a server-tier decision remains; a handoff, never a block. */
      readonly deferred: boolean;
    }
  | {
      readonly outcome: 'BLOCKED';
      readonly report: ReportFacts;
      readonly form: FormState;
    }
  | {
      readonly outcome: 'UNDETERMINED';
      readonly report: ReportFacts;
      readonly form: FormState;
    }
  | { readonly outcome: 'REFUSED'; readonly refusal: SubmissionRefusal };

/**
 * Decides one submission's verdict for the record an untrusted body states.
 *
 * This door takes the same arguments and stance as `evaluateSubmission` (the body, the
 * environment, the host's `authority`, the `trust` it states, and the same `FormStateOptions`)
 * and runs the same admission for every untrusted-body stance (`unstated`, `access`, `verified`),
 * refusing body-supplied host facts (`context`, `overlay`, `access`, `redacted`, `sessionWrites`)
 * at `$.<member>`. The one intentional two-door difference is `{ kind: 'trusted-host' }`:
 * `submissionVerdict` treats a `trusted-host` body as a host-constructed `EvaluationInput`
 * (allowing stored records, vectors, and tests to carry their own host members while refusing
 * duplicate entries in `authority`), whereas `evaluateSubmission` always requires host facts in
 * `authority` (see `docs/integration/host-a-form.md` and `docs/integration/adoption-limits.md`).
 * The safe default is `unstated`: it admits no body-supplied host fact and claims no write check,
 * and the answer says so.
 *
 * A stated `kind: 'access'` stance judges every value the body carries with `checkWrite` before
 * the evaluation, so a forged `read_only` value is `REFUSED` rather than folded into `SUBMIT`.
 * `authority.heldValues` supplies the server's record for the bindings the principal may not
 * write; a rule that reads one binds the server's value, and the body cannot override it.
 *
 * A writer's output whose domain does not satisfy its target is a *publish-time* defect and
 * belongs to the compiler, not to this boundary: an artifact that reaches here has already
 * passed the compiler's declaration checks.
 */
export function submissionVerdict(
  compiled: CompiledSchema,
  body: unknown,
  env: EvaluationEnvDocument = {},
  authority: SubmissionAuthority = {},
  trust: SubmissionTrust = UNSTATED_TRUST,
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
): SubmissionDecision {
  assertArtifactReceipt(compiled);
  // `bodyAuthorsHostFacts` is true: a `trusted-host` document is a record the caller built, and
  // its host-only members are its own. Every other stance reads the body through
  // `toSubmissionInput`, which refuses them by name.
  const admission = admitSubmission(compiled, body, env, authority, trust, options, true);
  if (!admission.ok) return { outcome: 'REFUSED', refusal: admission.refusal };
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
  // The two artifact-scope questions `evaluateSubmission` answers before any rule or table:
  // the artifact's dataset allow-list, and the signature captures the stance covers. They are
  // asked here too, so a body refused at one door is refused at this one for the same reason.
  const undeclared = undeclaredDataset(compiled);
  if (undeclared !== undefined) return { outcome: 'REFUSED', refusal: datasetRefusal(undeclared) };
  const signatureRefusal = auditSignatures(compiled, input, stated, resolvedIdentity);
  if (signatureRefusal !== undefined) return { outcome: 'REFUSED', refusal: signatureRefusal };
  const assignedRowKeys =
    resolvedIdentity === undefined ? undefined : (fieldId: string) => resolvedIdentity.get(fieldId);
  const evaluation = new Evaluation(compiled, input, parsedEnv, {
    accessWindow,
    ...(assignedRowKeys === undefined ? {} : { assignedRowKeys }),
  });
  const reportBody = evaluation.runBody();
  // The `enabled` half of the write audit needs the report; the access half already ran in the
  // admission, so a forged value never reaches a rule.
  if (writeAuthority !== undefined) {
    const refusal = auditWrites(compiled, bodyValues, reportBody, writeAuthority, bodyIdentity, {
      existingHeldRows,
      accessWindow,
    });
    if (refusal !== undefined) return { outcome: 'REFUSED', refusal };
  }
  const resolvedOptions: FormStateOptions =
    resolvedIdentity === undefined ? options : { ...options, identity: resolvedIdentity };
  // The derivation reads the *body*: `describeFormState` derives the same facts from the same
  // body, and the decision states that body rather than sealing it. `submissionVerdict` is the
  // readiness door — a host that needs the `reportHash` takes it from `evaluateSubmission` or
  // `evaluate`, whose seal over this same body is the digest of `form.report`.
  const form = deriveFormState(
    compiled,
    {
      report: reportBody,
      access: accessWindow,
      computed: evaluation.computedValues(),
      input,
      rowCounts: evaluation.rowCounts(),
      optionAvailability: evaluation.optionAvailability(),
      undecided: evaluation.undecidedCauses(reportBody),
      layoutHidden: evaluation.layoutHidden(),
      overridden: evaluation.overriddenResults(),
    },
    resolvedOptions,
  );
  if (form.verdict === 'BLOCKED') return { outcome: 'BLOCKED', report: reportBody, form };
  // An undecided record is not a submission either, and it projects no values: a host that
  // wants to send the draft anyway does so through `exportSubmission`, deliberately.
  if (form.verdict === 'UNDETERMINED') {
    return { outcome: 'UNDETERMINED', report: reportBody, form };
  }
  try {
    const values = projectSubmission(compiled, input, {
      report: reportBody,
      access: evaluation.snapshotAccess(),
      window: accessWindow,
      ...(assignedRowKeys === undefined ? {} : { assignedRowKeys }),
    });
    return {
      outcome: 'SUBMIT',
      report: reportBody,
      form,
      values,
      rowManifest,
      deferred: form.hasDeferredChecks,
    };
  } catch (error) {
    // A projection refusal is a bad value or an authoring defect. It is still the one failure
    // this door returns, rather than a second surface a host must catch.
    if (error instanceof AxiomError) return { outcome: 'REFUSED', refusal: refusalOf(error) };
    throw error;
  }
}
