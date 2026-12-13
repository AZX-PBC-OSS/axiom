import type {
  FieldRef,
  FormBlocker,
  FormUndeterminedCheck,
  FormUndeterminedComputation,
  SubmissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { SessionEngine, SessionFormState } from '../session-engine.js';
import { sameWireValue } from '@azx-pbc/axiom-runtime';
import type { FieldError } from '../field-error.js';
import { bindingKey } from './bindings.js';
import {
  dirtyOf,
  sameFieldErrors,
  sameFieldRefs,
  sameMediaLimit,
  sameScreenReasons,
  sameSuggestions,
  sameWireParams,
} from './derive.js';
import type { SubmissionState } from './submit.js';
import type { ShowErrorsPolicy } from './visibility.js';
import { ruleBlockComplete, visibleErrorsOf } from './visibility.js';
import type { BindingVisibility } from './visibility.js';
import { bindingErrors } from './errors.js';
import type { FieldFacts } from './fields.js';
import type { WriteProposal, PendingProposalSummary } from './proposals.js';
import type { SessionView } from './view.js';

/**
 * The form-level summary a `useFormState` consumer renders.
 *
 * It is derived from the engine's committed state once per changed snapshot and structurally
 * memoised, so a second keystroke that changes no summary fact returns the same object and the
 * consumer does not render again. `isValid` and `verdict` are deliberately different answers:
 * `isValid` states whether any decided field failure or gate item blocks, while `verdict` is the
 * engine's readiness — gates, screens, required values and open checks folded — and neither
 * authorises a submission, which the server decides again (`[ACCESS-7.1.1]`).
 *
 * Every failure list here is a view of one walk (`BindingWalk`) and one partition of
 * `blockers`; `hasUnansweredBlockers`, `isDirty`, `isSubmitted` and `visibleErrorCount` are
 * computed from the lists beside them rather than stored separately.
 */
export interface FormSummary {
  readonly isDirty: boolean;
  /**
   * The binding keys whose value moved from its baseline, in artifact declaration order — a
   * container before the rows it holds, and a field before its own rows.
   */
  readonly dirtyFields: readonly string[];
  readonly touchedFields: readonly string[];
  /**
   * Whether any field-level check is decided against the record: no blocking field error and no
   * blocking gate item. It is deliberately not the submission gate: an undecided check is no
   * failure, so a form can be `isValid: true` while `verdict` is `UNDETERMINED`
   * (`undeterminedChecks` names the open question). Read `verdict` to decide whether to submit.
   */
  readonly isValid: boolean;
  readonly isSubmitted: boolean;
  readonly isSubmitting: boolean;
  /**
   * Whether the last settled submission reached `onValid` and it returned without throwing.
   *
   * React Hook Form's `isSubmitSuccessful`: a new attempt clears it before it decides, a blocked
   * or refused attempt leaves it false, and `reset()` clears it. It says nothing about the
   * server's answer — a local `SUBMIT` is only a proposal (`[ACCESS-7.1.1]`).
   */
  readonly isSubmitSuccessful: boolean;
  readonly submitCount: number;
  /**
   * Whether the last submit attempt was refused and the summary is still announcing it.
   *
   * Both refusal kinds state it: a verdict that does not reach `SUBMIT`, and an export the
   * runtime refused after validation passed. A later submit that reaches `onValid`, the next
   * committed user edit, an array shape change or `reset()` clears it, so an accessible summary
   * stops offering a stale sentence; submit's own touched and in-flight transitions never do.
   */
  readonly verdictStated: boolean;
  /**
   * How many refused submit attempts this session has stated, counting from zero.
   *
   * A live region keys on this number: a repeated refusal of an unchanged record moves nothing
   * else in the summary, so the sequence is what makes it a fresh announcement. It is monotonic
   * for the whole session and is deliberately not reset by `reset()`, because the next refusal
   * after a reset still has to read as a new one.
   */
  readonly verdictSequence: number;
  /**
   * The binding a host focuses first when a submit fails, as `bindingKey`.
   *
   * It is the first visible binding in artifact declaration order with a blocking error — the
   * same order `errors` states — so a keyboard user lands on the control that needs them rather
   * than at the top of the page. `fieldDomId(useIdPrefix(), firstErrorBindingKey)` is that
   * control's `a11y.controlId`. Absent when nothing blocks: a gate item, a screen or a
   * record-scope rule names no binding, and a form with only those has no control to focus.
   *
   * A blocking binding is always visible; it is not necessarily enabled. A missing required
   * value behind a failed `enabled` rule is still a blocker, and Axiom reports it rather than
   * silently dropping it — the artifact has asked for something the user cannot supply.
   */
  readonly firstErrorBindingKey?: string;
  /**
   * Every blocking reason a control shows: the field-level failures (a missing required value
   * among them, with the binding it names), each blocking screen, and nothing that `blockers`
   * states at the form level alone. A gate item is never re-projected here.
   *
   * This is the engine's fact list, not the painted list: a failure the reveal policy is still
   * holding back is stated here and in `blockers`, and appears in `visibleBlockingErrors` only
   * when a control is announcing it.
   */
  readonly errors: readonly FieldError[];
  /** The subset of `errors` a control is painting now. `visibleErrorCount` is its length plus the form-level reasons below. */
  readonly visibleBlockingErrors: readonly FieldError[];
  /**
   * The readiness blockers the session is painting now.
   *
   * It is `blockers` filtered by the reveal policy and by whether the binding a reason names is
   * itself showing that reason. A required value the user has not reached is not a painted
   * failure; it is `unansweredBlockers`.
   */
  readonly visibleBlockers: readonly FormBlocker[];
  /**
   * A blocking fact the session is not painting yet, because the user has not supplied what
   * would make it answerable — an untouched required field, a comparison missing an operand, or
   * any blocker before the first submit under `showErrors: "submit"`.
   *
   * A host states these as "not yet answered", never as failures: the verdict already counts
   * them, so a submission is refused either way, but the user has not been accused of anything
   * they cannot yet act on.
   */
  readonly unansweredBlockers: readonly FormBlocker[];
  /** The binding keys of `visibleBlockers`' required reasons: the painted required failures. */
  readonly visibleMissingRequiredFields: readonly string[];
  /** How many painted failure lines the summary states: visible binding errors plus form-level reasons. */
  readonly visibleErrorCount: number;
  /** Whether any blocking fact is still waiting to be answerable. */
  readonly hasUnansweredBlockers: boolean;
  /**
   * The readiness blockers as the runtime states them — a blocking validation, a missing
   * required binding, and each blocking gate item. This is the one place a gate blocker
   * appears; `errors` never re-projects it.
   */
  readonly blockers: readonly FormBlocker[];
  /**
   * The binding keys of the decided missing required values, derived from `blockers`: the link
   * from a summary line to the control it names.
   */
  readonly missingRequiredFields: readonly string[];
  readonly hasDeferredChecks: boolean;
  /**
   * Every block-severity check the device could not decide, in declaration order.
   *
   * The list is the fact and its emptiness is the predicate: read `length` rather than a boolean
   * beside it. A form can be `BLOCKED` and undecided at once, so the verdict alone cannot state
   * the second fact. An undecided check is not in `errors`: it is no failure, and the binding
   * never announces it.
   */
  readonly undeterminedChecks: readonly FormUndeterminedCheck[];
  /** Every computed value the engine could not decide. Informational, never a refusal. */
  readonly undeterminedComputations: readonly FormUndeterminedComputation[];
  /**
   * The one verdict a host gates a submission on. `SUBMIT` means nothing this device can see
   * blocks or leaves undecided; the server still re-derives every decision (`[ACCESS-7.1.1]`).
   * `BLOCKED` names its causes in `blockers` and `errors`. `UNDETERMINED` means nothing decided
   * is wrong, but a block check could not be decided: `undeterminedChecks` names every open
   * question, and `isValid` may still be true because no decided field failure exists. This
   * folds every gate's verdict and local readiness; it is not `report.status` (a rule that fails
   * on a hidden field folds there while nothing on screen needs repair).
   */
  readonly verdict: SubmissionVerdict;
  /**
   * The staged write the host is confirming, or `undefined` when none is pending.
   *
   * One proposal is pending at a time: a newer qualifying write replaces it, and applying,
   * declining, resetting or unmounting clears it. This member is a value-free projection: it
   * states the sequence and the binding the write edits, never its operations or candidate, so
   * the summary is plain data that can be cloned and serialised and holds no typed value. The
   * proposal to commit through `applyProposal` or drop through `discardProposal` is the one
   * `onWriteProposed` delivered (or `form.propose` returned).
   */
  readonly pendingProposal: PendingProposalSummary | undefined;
}

/** Everything one summary build reads. */
export interface FormChannelInput {
  readonly engine: SessionEngine;
  readonly form: SessionFormState;
  readonly facts: ReadonlyMap<string, FieldFacts>;
  readonly view: SessionView;
  /** The session's submission facts, owned by the store's submission lifecycle. */
  readonly submission: SubmissionState;
  /** The host's reveal policy: which decided failures are painted now. */
  readonly reveal: ShowErrorsPolicy;
  /** Every rule's declared reads, for the incomplete-operand question. */
  readonly ruleReads: ReadonlyMap<string, readonly FieldRef[]>;
  /** One binding's precomputed visibility, shared with its own props derivation. */
  readonly visibilityOf: (
    fieldId: string,
    rowKey: string | number | undefined,
  ) => BindingVisibility;
  /** The staged write the session holds, when one is pending. */
  readonly pendingProposal?: WriteProposal | undefined;
}

/**
 * Builds one summary from committed state.
 *
 * Only visible bindings are summarised: a binding the host may not show has no value a summary
 * may name, and its access answer is a display fact rather than a form-level error. A field of
 * an array has no bindable value of its own, so its rows answer instead.
 */
export function buildFormSummary(input: FormChannelInput): FormSummary {
  const submitted = input.submission.submitCount > 0;
  const walk = walkBindings(input, submitted, input.submission.isSubmitting);
  const errors = [...walk.errors];
  const visibleErrors = [...walk.visibleErrors];
  for (const screen of input.form.screens) {
    if (screen.severity !== 'block' || screen.outcome === 'SCREEN_PASS') continue;
    const error = screenErrorOf(screen);
    errors.push(error);
    // A screen names no binding, so it follows only the form-level gate: painted under
    // `touched`/`always`, and after the first submit under `submit`.
    if (formLevelVisible(input.reveal, submitted)) visibleErrors.push(error);
  }
  const blockers = Object.freeze(
    input.form.blockers.map((blocker) => Object.freeze({ ...blocker })),
  );
  // A gate or declared field fact with no binding-error projection still makes the form invalid:
  // its absence from `errors` is a projection detail, not a decision in the record's favour.
  const unprojectedFailure = blockers.some(
    (blocker) =>
      blocker.kind === 'gate' ||
      blocker.kind === 'media' ||
      blocker.kind === 'rowCount' ||
      blocker.kind === 'scale' ||
      blocker.kind === 'unavailableOption',
  );
  // One partition of one list: every blocker is painted or waiting, never both and never
  // neither, so the views below cannot disagree about which reasons the user is being told.
  const visibleBlockers: FormBlocker[] = [];
  const unansweredBlockers: FormBlocker[] = [];
  let formLevelFailures = 0;
  for (const blocker of blockers) {
    if (!blockerPainted(input, blocker, submitted, walk.visibleByKey)) {
      unansweredBlockers.push(blocker);
      continue;
    }
    visibleBlockers.push(blocker);
    // A required, cardinality, invalid-option or field-named rule blocker is already stated once
    // by the binding error of the same reason. These blockers have no such projection, so each is
    // one form-level line; a screen is already in `visibleBlockingErrors`.
    if (
      blocker.kind === 'gate' ||
      blocker.kind === 'media' ||
      blocker.kind === 'rowCount' ||
      blocker.kind === 'scale' ||
      blocker.kind === 'unavailableOption'
    ) {
      formLevelFailures += 1;
    } else if (blocker.kind === 'rule' && blocker.fieldId === undefined) {
      formLevelFailures += 1;
    }
  }
  const undeterminedChecks = Object.freeze(
    input.form.undeterminedChecks.map((check) => Object.freeze({ ...check })),
  );
  // The summary states that a confirmation waits and which binding it edits, never the write
  // itself: an operation holds the user's typed value and a candidate holds derived values, and
  // neither belongs in a snapshot a host may clone, serialise or keep.
  const pendingProposal =
    input.pendingProposal === undefined
      ? undefined
      : Object.freeze({
          sequence: input.pendingProposal.sequence,
          binding: input.pendingProposal.binding,
        });
  return Object.freeze({
    isDirty: walk.dirtyFields.length > 0,
    dirtyFields: Object.freeze(walk.dirtyFields),
    touchedFields: Object.freeze(walk.touchedFields),
    isValid: !errors.some((error) => error.blocking) && !unprojectedFailure,
    isSubmitted: submitted,
    isSubmitting: input.submission.isSubmitting,
    isSubmitSuccessful: input.submission.submitSucceeded,
    submitCount: input.submission.submitCount,
    verdictStated: input.submission.verdictStated,
    verdictSequence: input.submission.verdictSequence,
    errors: Object.freeze(errors),
    visibleBlockingErrors: Object.freeze(visibleErrors),
    visibleBlockers: Object.freeze(visibleBlockers),
    unansweredBlockers: Object.freeze(unansweredBlockers),
    visibleMissingRequiredFields: Object.freeze(requiredKeysOf(visibleBlockers)),
    visibleErrorCount: visibleErrors.length + formLevelFailures,
    hasUnansweredBlockers: unansweredBlockers.length > 0,
    ...(walk.firstErrorBindingKey === undefined
      ? {}
      : { firstErrorBindingKey: walk.firstErrorBindingKey }),
    blockers,
    // The binding keys are the link from a blocker to the control it names; deriving them
    // here makes the blocker list the one authority a summary reads.
    missingRequiredFields: Object.freeze(requiredKeysOf(blockers)),
    hasDeferredChecks: input.form.hasDeferredChecks,
    undeterminedChecks,
    undeterminedComputations: Object.freeze(
      input.form.undeterminedComputations.map((computation) => Object.freeze({ ...computation })),
    ),
    verdict: input.form.verdict,
    pendingProposal,
  });
}

/** The binding keys a list of blockers names as missing requirements, in its own order. */
function requiredKeysOf(blockers: readonly FormBlocker[]): string[] {
  return blockers.flatMap((blocker) =>
    blocker.kind === 'required' ? [bindingKey(blocker.fieldId, blocker.rowKey)] : [],
  );
}

/** One blocking screen as the summary states it, from the engine's folded screen entry. */
function screenErrorOf(screen: SessionFormState['screens'][number]): FieldError {
  return Object.freeze({
    kind: 'screen',
    blocking: true,
    screenId: screen.screenId,
    // The artifact's sentence, or the rule id when it declared none, so a host translates
    // one member and an absent key is visible as the screen it names.
    messageKey: screen.messageKey ?? screen.screenId,
    ...(screen.params === undefined ? {} : { params: screen.params }),
    ...(screen.paramsWithheld === true ? { paramsWithheld: true as const } : {}),
    outcome: screen.outcome,
    reasons: Object.freeze(screen.reasons.map((reason) => Object.freeze({ ...reason }))),
  });
}

/**
 * One binding's contribution to the summary: everything read from the engine and the session
 * view for this pass, gathered exactly once.
 *
 * The blockers are partitioned afterwards from `visibleByKey`; a second call to
 * `engine.getField`/`visibleErrorsOf` per blocker would be a second derivation, and two
 * derivations are two answers waiting to differ.
 */
interface BindingWalk {
  readonly dirtyFields: readonly string[];
  /** Every blocking failure a control states, in declaration order. */
  readonly errors: readonly FieldError[];
  /** The blocking failures a control is painting, in declaration order. */
  readonly visibleErrors: readonly FieldError[];
  /** Every visible failure per binding key, blocking and not, for the blocker partition. */
  readonly visibleByKey: ReadonlyMap<string, readonly FieldError[]>;
  readonly touchedFields: readonly string[];
  /** The first visible binding with a blocking error, in declaration order. */
  readonly firstErrorBindingKey: string | undefined;
}

/** Walks every visible binding once, recording the facts every summary view is a view of. */
function walkBindings(
  input: FormChannelInput,
  submitted: boolean,
  submitting: boolean,
): BindingWalk {
  const dirtyFields: string[] = [];
  const errors: FieldError[] = [];
  const visibleErrors: FieldError[] = [];
  const visibleByKey = new Map<string, readonly FieldError[]>();
  const visibleKeys = new Set<string>();
  let firstErrorBindingKey: string | undefined;
  const visit = (fieldId: string, rowKey: string | number | undefined): void => {
    const state = input.engine.getField(fieldId, rowKey);
    if (!state.visible) return;
    const key = bindingKey(fieldId, rowKey);
    visibleKeys.add(key);
    const view = input.view.viewFor(key, submitted, submitting);
    if (dirtyOf(state, view)) dirtyFields.push(key);
    for (const error of bindingErrors(state).errors) {
      if (!error.blocking) continue;
      errors.push(error);
      // The first binding with a decided blocker is where a failed submit sends focus; the
      // declaration order the loop already walks is the one `errors` states.
      firstErrorBindingKey ??= key;
    }
    const visible = visibleErrorsOf(state, view, input.reveal, input.visibilityOf(fieldId, rowKey));
    visibleByKey.set(key, visible);
    for (const error of visible) {
      if (error.blocking) visibleErrors.push(error);
    }
  };
  for (const field of input.form.fields) {
    const isItemMember = input.facts.get(field.fieldId)?.arrayContainerId !== undefined;
    if (!isItemMember) visit(field.fieldId, undefined);
    for (const row of field.rows ?? []) visit(field.fieldId, row.rowKey);
  }
  return {
    dirtyFields,
    errors,
    visibleErrors,
    visibleByKey,
    touchedFields: input.view.answeredBindings().filter((key) => visibleKeys.has(key)),
    firstErrorBindingKey,
  };
}

/**
 * Whether one blocker is being painted, read from the walk that already asked the binding.
 *
 * A reason that names a binding is painted exactly when that binding's visible errors state the
 * same reason, so the summary count and the controls cannot disagree. A gate, a screen or a
 * record-scope rule names no binding: it is form-level chrome and follows only the submit gate,
 * except that a record-scope rule whose operands are still unanswered waits like any other rule.
 */
function blockerPainted(
  input: FormChannelInput,
  blocker: FormBlocker,
  submitted: boolean,
  visibleByKey: ReadonlyMap<string, readonly FieldError[]>,
): boolean {
  switch (blocker.kind) {
    case 'gate':
      return formLevelVisible(input.reveal, submitted);
    case 'required':
      return bindingPainted(visibleByKey, blocker.fieldId, blocker.rowKey, blocker);
    case 'cardinality':
      return bindingPainted(visibleByKey, blocker.fieldId, undefined, blocker);
    case 'media':
    case 'rowCount':
    case 'scale':
    case 'invalidOption':
    case 'unavailableOption':
    case 'screen':
      // These carry no rule message; the host states the sentence from the blocker itself.
      return formLevelVisible(input.reveal, submitted);
    case 'rule':
      if (blocker.fieldId === undefined) {
        return (
          formLevelVisible(input.reveal, submitted) &&
          ruleBlockComplete(input.engine, input.facts, input.ruleReads, blocker.ruleId, (key) =>
            input.view.isAnswered(key),
          )
        );
      }
      return bindingPainted(visibleByKey, blocker.fieldId, blocker.rowKey, blocker);
  }
}

/** Whether the binding one blocker names is painting that same reason, from the one walk. */
function bindingPainted(
  visibleByKey: ReadonlyMap<string, readonly FieldError[]>,
  fieldId: string,
  rowKey: string | number | undefined,
  blocker: FormBlocker,
): boolean {
  // A key the walk did not record is a binding the host may not show, which paints nothing.
  const visible = visibleByKey.get(bindingKey(fieldId, rowKey));
  return visible !== undefined && visible.some((error) => errorMatchesBlocker(error, blocker));
}

/** Whether one binding error states the same reason as one blocker. */
function errorMatchesBlocker(error: FieldError, blocker: FormBlocker): boolean {
  switch (blocker.kind) {
    case 'required':
      return error.kind === 'required';
    case 'cardinality':
      return error.kind === 'cardinality';
    case 'rule':
      return (
        error.kind === 'validate' &&
        error.ruleId === blocker.ruleId &&
        error.messageKey === blocker.messageKey
      );
    case 'media':
    case 'rowCount':
    case 'scale':
      return false;
    case 'invalidOption':
      return error.kind === 'invalid-value';
    case 'unavailableOption':
      // Availability is the engine's answer about the domain, not one of the binding errors: the
      // host paints the sentence the blocker states.
      return false;
    case 'screen':
      return error.kind === 'screen';
    case 'gate':
      return false;
  }
}

/** Whether a form-level reason is painted: everything waits for a submit under `submit`. */
function formLevelVisible(policy: ShowErrorsPolicy, submitted: boolean): boolean {
  return policy !== 'submit' || submitted;
}

/**
 * Whether two summaries state the same facts, so a second keystroke that changes none of them
 * returns the object the consumer already rendered.
 */
export function sameFormSummary(left: FormSummary, right: FormSummary): boolean {
  return (
    left.isDirty === right.isDirty &&
    left.isValid === right.isValid &&
    left.isSubmitted === right.isSubmitted &&
    left.isSubmitting === right.isSubmitting &&
    left.isSubmitSuccessful === right.isSubmitSuccessful &&
    left.submitCount === right.submitCount &&
    left.verdictStated === right.verdictStated &&
    left.verdictSequence === right.verdictSequence &&
    left.firstErrorBindingKey === right.firstErrorBindingKey &&
    left.hasDeferredChecks === right.hasDeferredChecks &&
    left.verdict === right.verdict &&
    samePendingProposal(left.pendingProposal, right.pendingProposal) &&
    sameText(left.dirtyFields, right.dirtyFields) &&
    sameText(left.touchedFields, right.touchedFields) &&
    sameText(left.missingRequiredFields, right.missingRequiredFields) &&
    sameText(left.visibleMissingRequiredFields, right.visibleMissingRequiredFields) &&
    left.visibleErrorCount === right.visibleErrorCount &&
    left.hasUnansweredBlockers === right.hasUnansweredBlockers &&
    sameFieldErrors(left.errors, right.errors) &&
    sameFieldErrors(left.visibleBlockingErrors, right.visibleBlockingErrors) &&
    sameBlockers(left.blockers, right.blockers) &&
    sameBlockers(left.visibleBlockers, right.visibleBlockers) &&
    sameBlockers(left.unansweredBlockers, right.unansweredBlockers) &&
    sameUndeterminedChecks(left.undeterminedChecks, right.undeterminedChecks) &&
    sameComputations(left.undeterminedComputations, right.undeterminedComputations)
  );
}

function sameText(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((text, index) => right[index] === text);
}

/**
 * Whether two summaries state the same pending confirmation, compared by value.
 *
 * The projection is rebuilt on every summary build, so identity cannot answer this: an unchanged
 * pending proposal must return the summary object a consumer already rendered rather than
 * notifying it for a new object that says the same thing.
 */
function samePendingProposal(
  left: PendingProposalSummary | undefined,
  right: PendingProposalSummary | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return (
    left.sequence === right.sequence &&
    left.binding.fieldId === right.binding.fieldId &&
    left.binding.rowKey === right.binding.rowKey
  );
}

/** Whether two undetermined-check lists state the same open questions. */
function sameUndeterminedChecks(
  left: readonly FormUndeterminedCheck[],
  right: readonly FormUndeterminedCheck[],
): boolean {
  return (
    left.length === right.length &&
    left.every((check, index) => {
      const other = right[index];
      if (other === undefined || check.kind !== other.kind) return false;
      switch (check.kind) {
        case 'rule':
          return (
            other.kind === 'rule' &&
            check.ruleId === other.ruleId &&
            check.fieldId === other.fieldId &&
            check.rowKey === other.rowKey &&
            check.messageKey === other.messageKey &&
            check.paramsWithheld === other.paramsWithheld &&
            sameWireParams(check.params, other.params)
          );
        case 'required':
          return (
            other.kind === 'required' &&
            check.fieldId === other.fieldId &&
            check.rowKey === other.rowKey &&
            check.messageKey === other.messageKey &&
            check.paramsWithheld === other.paramsWithheld &&
            sameWireParams(check.params, other.params)
          );
        case 'screen':
          return (
            other.kind === 'screen' &&
            check.screenId === other.screenId &&
            check.messageKey === other.messageKey &&
            check.paramsWithheld === other.paramsWithheld &&
            sameWireParams(check.params, other.params)
          );
        case 'gate':
          return (
            other.kind === 'gate' && check.gateId === other.gateId && check.itemId === other.itemId
          );
        case 'unavailableOption':
          return (
            other.kind === 'unavailableOption' &&
            check.fieldId === other.fieldId &&
            check.rowKey === other.rowKey &&
            check.code === other.code &&
            check.cause === other.cause
          );
      }
    })
  );
}

/** Whether two undetermined-computation lists name the same bindings. */
function sameComputations(
  left: readonly FormUndeterminedComputation[],
  right: readonly FormUndeterminedComputation[],
): boolean {
  return (
    left.length === right.length &&
    left.every((computation, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        computation.fieldId === other.fieldId &&
        computation.rowKey === other.rowKey
      );
    })
  );
}

function sameBlockers(left: readonly FormBlocker[], right: readonly FormBlocker[]): boolean {
  return (
    left.length === right.length &&
    left.every((blocker, index) => {
      const other = right[index];
      return other !== undefined && sameBlocker(blocker, other);
    })
  );
}

function sameBlocker(left: FormBlocker, right: FormBlocker): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'gate':
      return (
        right.kind === 'gate' &&
        left.gateId === right.gateId &&
        left.itemId === right.itemId &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameFieldRefs(left.fields, right.fields)
      );
    case 'required':
      return (
        right.kind === 'required' &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params)
      );
    case 'cardinality':
      return (
        right.kind === 'cardinality' &&
        left.fieldId === right.fieldId &&
        left.bound === right.bound &&
        left.count === right.count &&
        left.limit === right.limit
      );
    case 'scale':
      return (
        right.kind === 'scale' &&
        left.fieldId === right.fieldId &&
        left.limit === right.limit &&
        left.scale === right.scale &&
        left.value === right.value &&
        left.messageKey === right.messageKey &&
        left.rowKey === right.rowKey
      );
    case 'media':
      return (
        right.kind === 'media' &&
        left.fieldId === right.fieldId &&
        left.member === right.member &&
        left.value === right.value &&
        left.index === right.index &&
        left.rowKey === right.rowKey &&
        sameMediaLimit(left.limit, right.limit)
      );
    case 'rowCount':
      return (
        right.kind === 'rowCount' &&
        left.fieldId === right.fieldId &&
        left.expected === right.expected &&
        left.actual === right.actual &&
        left.source === right.source &&
        left.reason === right.reason &&
        left.ceiling === right.ceiling
      );
    case 'invalidOption':
      return (
        right.kind === 'invalidOption' &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        sameWireValue(left.value, right.value)
      );
    case 'unavailableOption':
      return (
        right.kind === 'unavailableOption' &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.code === right.code &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameSuggestions(left.suggestions, right.suggestions)
      );
    case 'screen':
      return (
        right.kind === 'screen' &&
        left.screenId === right.screenId &&
        left.outcome === right.outcome &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameScreenReasons(left.reasons, right.reasons)
      );
    case 'rule':
      return (
        right.kind === 'rule' &&
        left.ruleId === right.ruleId &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameSuggestions(left.suggestions, right.suggestions)
      );
  }
}
