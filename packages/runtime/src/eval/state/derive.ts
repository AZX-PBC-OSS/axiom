import type { ReportFacts } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { assertArtifactReceipt } from '../receipt.js';
import { deriveFields, indexDerivedRules, writerTargetsOf } from './field-state.js';
import type { FormFieldState } from './field-state.js';
import { NO_FORM_STATE_OPTIONS } from './options.js';
import type { FormStateOptions } from './options.js';
import { deriveReadiness } from './readiness.js';
import type {
  FormBlocker,
  FormGateState,
  FormScreenState,
  FormSkippedCheck,
  FormUndeterminedCheck,
  FormUndeterminedComputation,
  Readiness,
  SubmissionVerdict,
} from './readiness.js';
import type { FormSnapshot } from './snapshot.js';

/**
 * The derived form state every consumer reads, `[ENGINE-7.1.5]`.
 *
 * It is a pure function of one evaluation: the report it states, the fields it decided, the
 * gates and screens it folded, and a readiness answer that is deliberately not the report's
 * own status. `describeFormState` and `deriveFormState` both produce it; the first evaluates
 * the record, the second reads a snapshot a caller already holds.
 */
export interface FormState {
  /** The report body the fields were derived from; its digest is the report entry point's. */
  readonly report: ReportFacts;
  readonly fields: readonly FormFieldState[];
  readonly gates: readonly FormGateState[];
  readonly screens: readonly FormScreenState[];
  readonly blockers: readonly FormBlocker[];
  /** Local readiness. A fact behind `verdict`, never permission on its own. */
  readonly ready: boolean;
  readonly hasDeferredChecks: boolean;
  /**
   * Every block-severity check this device could not decide, in declaration order.
   *
   * `hasUndeterminedChecks` is the predicate, stated beside the list because a form can be
   * `BLOCKED` and undecided at once; it is not a second flag for the list's emptiness.
   */
  readonly undeterminedChecks: readonly FormUndeterminedCheck[];
  readonly hasUndeterminedChecks: boolean;
  /**
   * Every check the access answer skipped, `RULES-2.1.1`.
   *
   * A host that paints a rule result list leaves these out: the report still states `UNKNOWN`
   * because the sealed contract does not move, and counting one as unanswered would show a
   * question no respondent can answer.
   */
  readonly skippedChecks: readonly FormSkippedCheck[];
  /** Every computed value the engine could not decide. Informational, never a refusal. */
  readonly undeterminedComputations: readonly FormUndeterminedComputation[];
  /** The one verdict a host gates a submission on, `[ENGINE-7.1.5]`. */
  readonly verdict: SubmissionVerdict;
}

/** What a caller may supply that the artifact cannot derive. */
export type { FormStateOptions } from './options.js';

/**
 * The entries one pass may carry over, and the fields whose facts the commit may have moved.
 *
 * `previous` is the field list the caller last derived for the same compiled artifact, and
 * `affected` is every field whose entry the change could have moved: the written fields, their
 * ancestors and descendants, the targets of every rule the closure re-evaluated, and every
 * field when the access answer or the environment changed. A field outside the set is reused
 * whole; a pass that supplied an incomplete set would state a stale entry.
 */
export interface DerivedFieldReuse {
  readonly previous: readonly FormFieldState[];
  readonly affected: ReadonlySet<string> | 'all';
}

/**
 * Derives one form's state from a snapshot an evaluation already produced.
 *
 * This is the stateless half of `describeFormState`, for a host that already holds the
 * snapshot — an engine turn, a scenario runner, a review pass — so it neither re-evaluates
 * the record nor resolves a second access answer. A parity test pins that the two entry
 * points agree.
 */
export function deriveFormState(
  compiled: CompiledSchema,
  evaluated: FormSnapshot,
  options: FormStateOptions = NO_FORM_STATE_OPTIONS,
  reuse?: DerivedFieldReuse,
): FormState {
  assertArtifactReceipt(compiled);
  const redacted = evaluated.access.redactedFields();
  const rules = indexDerivedRules(compiled, evaluated.report, evaluated.undecided);
  const context = {
    compiled,
    snapshot: evaluated,
    rules,
    options,
    redacted,
    // The writer targets are per artifact, not per record: one pass over its rules serves every
    // field that asks whether a writer owns it.
    writers: writerTargetsOf(compiled),
    // A field inside a hidden section is off-screen for the same reason a hidden field is:
    // readiness must not accuse a respondent of a control the page does not paint.
    layoutHidden: evaluated.layoutHidden,
  };
  const fields = deriveFields(
    context,
    reuse === undefined
      ? undefined
      : {
          previous: new Map(reuse.previous.map((field) => [field.fieldId, field] as const)),
          affected: reuse.affected,
        },
  );
  const readiness = deriveReadiness(compiled, evaluated, fields, rules, options);
  return {
    report: evaluated.report,
    fields,
    gates: readiness.gates,
    screens: readiness.screens,
    blockers: readiness.blockers,
    ready: readiness.ready,
    hasDeferredChecks: readiness.hasDeferredChecks,
    undeterminedChecks: readiness.undeterminedChecks,
    hasUndeterminedChecks: readiness.hasUndeterminedChecks,
    skippedChecks: readiness.skippedChecks,
    undeterminedComputations: readiness.undeterminedComputations,
    verdict: readiness.verdict,
  };
}

/** The admission subset of one derived state: what a host reads to decide whether to submit. */
export function readinessOf(form: FormState): Readiness {
  return {
    verdict: form.verdict,
    ready: form.ready,
    blockers: form.blockers,
    undeterminedChecks: form.undeterminedChecks,
    skippedChecks: form.skippedChecks,
    hasDeferredChecks: form.hasDeferredChecks,
  };
}
