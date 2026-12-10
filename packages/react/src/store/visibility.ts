import type { EngineFieldState, FieldRef } from '@azx-pbc/axiom-runtime';
import type { SessionEngine } from '../session-engine.js';
import type { FieldError } from '../field-error.js';
import { bindingKey } from './bindings.js';
import { bindingErrors } from './errors.js';
import type { BindingView } from './binding-view.js';
import type { FieldFacts } from './fields.js';

/**
 * When a control reveals the failures the engine already decided.
 *
 * The engine evaluates on every pass in every policy; this decides only what is painted. A policy
 * is presentation and never a verdict: `BLOCKED` stays `BLOCKED` while its reasons are still
 * hidden, and a submission is refused by the same `verdict` the engine computed.
 */
export type ShowErrorsPolicy =
  /** A failure appears once the user has visited this binding and no operand is still unanswered. */
  | 'touched'
  /** Every decided failure is painted as soon as the engine states it. */
  | 'always'
  /** Nothing is painted until a submission is attempted; afterwards everything is. */
  | 'submit';

/** The policy a provider that does not state one uses. */
export const DEFAULT_POLICY: ShowErrorsPolicy = 'touched';

/** The empty set every binding without a missing operand shares, so identity is stable. */
const EMPTY: ReadonlySet<string> = Object.freeze(new Set<string>());

/**
 * What one binding's visibility derivation needs besides the engine's own state.
 *
 * `incompleteRules` names the rules on this binding that read an operand the user has not
 * supplied; `revealedErrors` is the sticky set of failures this binding has already painted.
 * Both are precomputed because they depend on other bindings and on session history, and both
 * are carried by identity so an unchanged answer does not replace the published props.
 */
export interface BindingVisibility {
  readonly incompleteRules: ReadonlySet<string>;
  readonly revealedErrors: ReadonlySet<string>;
}

/** The visibility of a binding with nothing missing and nothing revealed yet. */
export const NO_VISIBILITY: BindingVisibility = Object.freeze({
  incompleteRules: EMPTY,
  revealedErrors: EMPTY,
});

/**
 * The stable identity of one failure inside a binding.
 *
 * It is the reason, not the whole state: two decisions of the same rule name the same failure,
 * so a sticky reveal survives a new parameter value while the failure itself holds. A corrected
 * failure removes the key, which is what lets a later, different failure be judged afresh.
 */
export function errorKey(error: FieldError): string {
  switch (error.kind) {
    case 'validate':
    case 'deferred':
      return `${error.kind}:${error.ruleId}:${error.messageKey}`;
    case 'required':
      return `required:${error.fieldId}@${String(error.rowKey ?? '')}`;
    case 'cardinality':
      return `cardinality:${error.bound}`;
    case 'invalid-value':
      return `invalid-value:${error.code}`;
    case 'access':
      return `access:${error.access}`;
    case 'gate':
      return `gate:${error.gateId}:${error.itemId}:${error.messageKey}`;
    case 'screen':
      return `screen:${error.screenId}:${error.outcome}`;
    case 'row-key':
      return `row-key:${error.code}:${String(error.rowKey)}`;
  }
}

/**
 * Whether this failure is hidden because the user has not supplied what the rule reads.
 *
 * A rule whose answer is `UNKNOWN` or `DEFERRED` is undecided, not failed: the engine already
 * declines to call it blocking, and naming it would state an outcome no pass reached. A decided
 * failure is still incomplete when a field it reads is empty and untouched — the message would
 * accuse the user of a fact they have not had the chance to supply.
 */
function isIncomplete(error: FieldError, visibility: BindingVisibility): boolean {
  if (error.kind !== 'validate') return false;
  if (error.status !== 'FAIL') return true;
  return visibility.incompleteRules.has(error.ruleId);
}

/** Whether a decided blocking failure is old enough to paint under this binding's policy. */
function revealGate(
  error: FieldError,
  view: BindingView,
  policy: ShowErrorsPolicy,
  visibility: BindingVisibility,
): boolean {
  switch (policy) {
    case 'always':
      return true;
    case 'submit':
      return view.submitted || visibility.revealedErrors.has(errorKey(error));
    case 'touched':
      // A failure already painted stays painted until it is corrected (it is no longer in the
      // list then) or the session is reset. Without that, clearing a sibling operand would make
      // a sentence the user already saw disappear and reappear around their next keystroke.
      return (
        visibility.revealedErrors.has(errorKey(error)) ||
        (view.touched && !isIncomplete(error, visibility))
      );
  }
}

/**
 * The failures one control paints, in artifact order.
 *
 * This is the presentation list, not the engine's fact list: `FieldProps.errors` keeps stating
 * every reason the record has, while this states the reasons the user is being told about now.
 * A hidden binding paints nothing. A refused entry answers something the user just did and is
 * shown immediately; a warning is informational and is not deferred by the policy; access
 * diagnostics and undecided checks are never failures a control announces.
 */
export function visibleErrorsOf(
  state: EngineFieldState,
  view: BindingView,
  policy: ShowErrorsPolicy,
  visibility: BindingVisibility,
): readonly FieldError[] {
  if (!state.visible) return EMPTY_ERRORS;
  const engineErrors = bindingErrors(state);
  const visible: FieldError[] = [];
  for (const error of engineErrors.errors) {
    switch (error.kind) {
      case 'access':
      case 'deferred':
        break;
      case 'validate':
        // A status other than `FAIL` is an open question, not a failure. A warning is shown as
        // soon as it exists: it is a note, not an accusation, and hiding it until the user
        // touches the field would lose information they may act on before editing.
        if (error.status !== 'FAIL') break;
        if (error.severity === 'warn' || revealGate(error, view, policy, visibility)) {
          visible.push(error);
        }
        break;
      case 'required':
      case 'cardinality':
      case 'invalid-value':
        if (revealGate(error, view, policy, visibility)) visible.push(error);
        break;
      case 'gate':
      case 'screen':
      case 'row-key':
        // Gate and screen reasons are form-level and the summary states them; a refused entry
        // is appended below from the session, because it is not an engine fact.
        break;
    }
  }
  if (view.refusal !== undefined) visible.push(view.refusal);
  return visible.length === 0 ? EMPTY_ERRORS : Object.freeze(visible);
}

/** A stable empty list, so a binding with nothing to paint keeps its props identity. */
const EMPTY_ERRORS: readonly FieldError[] = Object.freeze([]);

/** Whether any painted failure makes the control announce itself as invalid. */
export function showsErrorOf(visible: readonly FieldError[]): boolean {
  return visible.some((error) => error.blocking || error.kind === 'row-key');
}

/** The rule ids on one binding whose operands are not all supplied.
 *
 * A rule is incomplete when its own answer is not `FAIL` (`UNKNOWN`/`DEFERRED`) or when it reads
 * a field that holds no value and that the user has neither visited nor written. Absence is the
 * same empty the record contract states: `absent`, or the authored `null`. A computed value is
 * never a question for the user, and a read this derivation cannot address (a row member read
 * by a field-scope rule) is not treated as missing rather than guessed at.
 */
export function incompleteRulesOf(
  engine: SessionEngine,
  facts: ReadonlyMap<string, FieldFacts>,
  ruleReads: ReadonlyMap<string, readonly FieldRef[]>,
  state: EngineFieldState,
  rowKey: string | number | undefined,
  isAnswered: (key: string) => boolean,
): ReadonlySet<string> {
  if (state.messages.length === 0) return EMPTY;
  let incomplete: Set<string> | undefined;
  for (const message of state.messages) {
    const ruleId = message.ruleId;
    if (message.status !== 'FAIL') {
      incomplete ??= new Set<string>();
      incomplete.add(ruleId);
      continue;
    }
    const reads = ruleReads.get(ruleId);
    if (reads === undefined) continue;
    for (const read of reads) {
      const ref = readRefOf(read.fieldId, rowKey, facts);
      if (ref === undefined) continue;
      if (isAnswered(bindingKey(ref.fieldId, ref.rowKey))) continue;
      const readState = readStateOf(engine, ref);
      if (readState === undefined) continue;
      // A writer owns a computed value: its absence is an answer the device produced, not a
      // question the user has been asked, so it is never "not supplied yet".
      if (readState.systemComputed) continue;
      if (!isEmptyValue(readState)) continue;
      incomplete ??= new Set<string>();
      incomplete.add(ruleId);
      break;
    }
  }
  return incomplete === undefined ? EMPTY : incomplete;
}

/** Whether one rule's operands are complete, from the rule id a summary blocker names. */
export function ruleBlockComplete(
  engine: SessionEngine,
  facts: ReadonlyMap<string, FieldFacts>,
  ruleReads: ReadonlyMap<string, readonly FieldRef[]>,
  ruleId: string,
  isAnswered: (key: string) => boolean,
): boolean {
  const reads = ruleReads.get(ruleId);
  if (reads === undefined) return true;
  for (const read of reads) {
    const ref = readRefOf(read.fieldId, undefined, facts);
    if (ref === undefined) continue;
    if (isAnswered(bindingKey(ref.fieldId, ref.rowKey))) continue;
    const readState = readStateOf(engine, ref);
    if (readState === undefined || readState.systemComputed) continue;
    if (!isEmptyValue(readState)) continue;
    return false;
  }
  return true;
}

/**
 * The binding a read names.
 *
 * A read of a member is per row, so it follows the row the message belongs to. A read of an item
 * member from a field-scope rule has no row to follow and is left unresolved; a container read is
 * always the field itself, even inside an item rule.
 */
function readRefOf(
  readFieldId: string,
  rowKey: string | number | undefined,
  facts: ReadonlyMap<string, FieldFacts>,
): FieldRef | undefined {
  const readFacts = facts.get(readFieldId);
  if (readFacts === undefined) return undefined;
  if (readFacts.arrayContainerId === undefined) return { fieldId: readFieldId };
  if (rowKey === undefined) return undefined;
  return { fieldId: readFieldId, rowKey };
}

/** One binding's state, or `undefined` when committed state no longer addresses it. */
function readStateOf(engine: SessionEngine, ref: FieldRef): EngineFieldState | undefined {
  try {
    return engine.getField(ref.fieldId, ref.rowKey);
  } catch {
    // A row that commits after the message was derived is a read this derivation cannot answer.
    // Treating it as absent would suppress a failure; treating it as present leaves the engine's
    // verdict untouched. The latter is the only safe reading for a presentation gate.
    return undefined;
  }
}

/** `empty()` semantics for a state: an absence, or the authored empty value. */
function isEmptyValue(state: EngineFieldState): boolean {
  return (
    state.value.kind === 'absent' || (state.value.kind === 'value' && state.value.value === null)
  );
}

/** Whether one set of rule ids states the same members as another. */
export function sameIdSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const value of left) if (!right.has(value)) return false;
  return true;
}
