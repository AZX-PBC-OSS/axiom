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

/** The empty set every binding that has painted no failure shares. */
const EMPTY_REVEALED: ReadonlySet<string> = Object.freeze(new Set<string>());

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
      return `required:${error.fieldId}`;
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
      return `row-key:${error.code}`;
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
function incompleteRulesOf(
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
function sameIdSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const value of left) if (!right.has(value)) return false;
  return true;
}

/**
 * What one visibility derivation reads besides the binding's own engine state.
 *
 * The facts and the rule read sets are the artifact's, fixed for the session. The answered
 * predicate is the session's visit history, read live because it moves on every blur and every
 * deliberate write.
 */
export interface VisibilityMemoConfig {
  readonly facts: ReadonlyMap<string, FieldFacts>;
  readonly ruleReads: ReadonlyMap<string, readonly FieldRef[]>;
  /** Whether the user has supplied this binding: a blur, or a deliberate write. */
  readonly isAnswered: (key: string) => boolean;
}

/** One binding's memoised visibility answer and the facts it was derived from. */
interface VisibilityEntry {
  readonly state: EngineFieldState;
  readonly incompleteRules: ReadonlySet<string>;
  readonly revealedErrors: ReadonlySet<string>;
  readonly visibility: BindingVisibility;
}

/**
 * Every binding's visibility answer, structurally shared while the facts it states hold.
 */
export interface VisibilityMemo {
  /**
   * One binding's answer, reused while its state, its painted failures and its missing operands
   * all say the same thing.
   *
   * The incomplete-rule set is derived from the current state of every field the binding's rules
   * read, so a write to a sibling can change it without replacing this binding's engine state.
   * The memo therefore compares the sets by value and reuses the previous object, which keeps a
   * publish from re-deriving props whose painted answer did not move.
   */
  read(
    engine: SessionEngine,
    state: EngineFieldState,
    fieldId: string,
    rowKey: string | number | undefined,
    revealedErrors: ReadonlySet<string>,
  ): BindingVisibility;
  /** Drops one binding's answer, for an address a rename or a removal left behind. */
  delete(key: string): void;
  /** Drops every answer, for a session that just ended. */
  clear(): void;
}

/** Opens the visibility memo of one session. */
export function createVisibilityMemo(config: VisibilityMemoConfig): VisibilityMemo {
  const { facts, ruleReads, isAnswered } = config;
  const entries = new Map<string, VisibilityEntry>();

  function read(
    engine: SessionEngine,
    state: EngineFieldState,
    fieldId: string,
    rowKey: string | number | undefined,
    revealedErrors: ReadonlySet<string>,
  ): BindingVisibility {
    const key = bindingKey(fieldId, rowKey);
    const incompleteRules = incompleteRulesOf(engine, facts, ruleReads, state, rowKey, isAnswered);
    const cached = entries.get(key);
    if (
      cached !== undefined &&
      cached.state === state &&
      cached.revealedErrors === revealedErrors &&
      sameIdSet(cached.incompleteRules, incompleteRules)
    ) {
      return cached.visibility;
    }
    const visibility: BindingVisibility = Object.freeze({
      // Reuse the cached set when its members are equal, so the memo's own identity comparison
      // can succeed on the next derivation.
      incompleteRules:
        cached !== undefined && sameIdSet(cached.incompleteRules, incompleteRules)
          ? cached.incompleteRules
          : Object.freeze(incompleteRules),
      revealedErrors,
    });
    entries.set(key, {
      state,
      incompleteRules: visibility.incompleteRules,
      revealedErrors,
      visibility,
    });
    return visibility;
  }

  function del(key: string): void {
    entries.delete(key);
  }

  function clear(): void {
    entries.clear();
  }

  return { read, delete: del, clear };
}

/**
 * The per-binding session facts a reveal reconciliation reads.
 *
 * It is `SessionView`'s reveal surface stated structurally, so this module owns the reconciliation
 * without importing the view that owns the facts, and without the view importing it back.
 */
interface RevealView {
  /**
   * The bindings a reconciliation must revisit: everything the user has answered and everything
   * already painted. A binding outside both sets cannot start painting a failure without one of
   * those facts changing first.
   */
  revealCandidates(): readonly { readonly key: string; readonly ref: FieldRef }[];
  /** The failures one binding has already painted, or the shared empty set. */
  revealedOf(key: string): ReadonlySet<string>;
  /** One binding's session facts, the `touched` answer among them. */
  viewFor(key: string, submitted: boolean, submitting: boolean): BindingView;
  /** Replaces one binding's painted-failure set, keeping its identity while its members hold. */
  setRevealed(ref: FieldRef, keys: ReadonlySet<string>): void;
}

/** Everything one reveal reconciliation reads. */
export interface RevealReconciliation {
  readonly engine: SessionEngine;
  readonly memo: VisibilityMemo;
  readonly reveal: RevealView;
  /** The session's reveal policy. Only `touched` latches a failure the user has seen. */
  readonly policy: ShowErrorsPolicy;
  /** Whether a submit has been attempted in this session. */
  readonly submitted: boolean;
  /** Whether a submission is currently in flight. */
  readonly submitting: boolean;
}

/**
 * Brings the sticky reveal sets in line with committed state.
 *
 * A failure that is still true keeps its key even when the operand question that would decide
 * whether to paint it changed: a sentence the user has already seen must not flicker away. A
 * failure that is no longer true loses its key, so a later, different failure is judged by the
 * policy afresh rather than inheriting the old paint. The other policies paint from the current
 * state alone and hold no history this could reconcile.
 */
export function reconcileReveal(input: RevealReconciliation): void {
  if (input.policy !== 'touched') return;
  const { engine, memo, reveal, submitted, submitting } = input;
  for (const { key, ref } of reveal.revealCandidates()) {
    let state: EngineFieldState;
    try {
      state = engine.getField(ref.fieldId, ref.rowKey);
    } catch {
      // The row was removed by the commit this publish is delivering. Its registration is
      // retired by the publish loop, and a row that returns is a new row with no history.
      reveal.setRevealed(ref, EMPTY_REVEALED);
      continue;
    }
    const current = bindingErrors(state).errors;
    const previous = reveal.revealedOf(key);
    const next = new Set<string>();
    if (state.visible) {
      const view = reveal.viewFor(key, submitted, submitting);
      const visibility = memo.read(engine, state, ref.fieldId, ref.rowKey, previous);
      for (const error of current) {
        // Only a blocking failure is something the session latches: a warning is painted
        // whenever it exists and needs no history, and access diagnostics are not failures.
        if (!error.blocking) continue;
        const failureKey = errorKey(error);
        // A key that survives is sticky: the failure is still true even if its operands no
        // longer make it answerable.
        if (previous.has(failureKey)) {
          next.add(failureKey);
          continue;
        }
        // A new failure is painted only once the policy lets it be: the binding has been
        // visited and every operand the rule reads has been supplied.
        const undecided =
          error.kind === 'validate' &&
          (error.status !== 'FAIL' || visibility.incompleteRules.has(error.ruleId));
        if (view.touched && !undecided) next.add(failureKey);
      }
    }
    reveal.setRevealed(ref, next);
  }
}
