import { diagnosticDoc } from '../../expr/diagnostics.js';
import { AxiomError } from '../../model/errors.js';
import type {
  CompiledField,
  CompiledRule,
  ExprNode,
  FieldRef,
  GateReport,
  Outcome,
  RuleResult,
  ScreenReport,
  Severity,
  Undetermined,
  WireValue,
} from '../../model/types.js';
import { isUndetermined } from '../../model/types.js';
import type { WireDeclaration } from '../../model/wire.js';
import { toWireValue } from '../../model/wire.js';
import type { ReadRef } from '../../graph/index.js';
import { fieldKey, permitsReadOf } from '../access/projection.js';
import type { BudgetExceededError } from '../budget.js';
import type { BinderScope, ScopedDelivery } from '../expr/binder.js';
import type { Evaluated } from '../expr/value.js';
import type { EvaluationState } from './state.js';
import { recordEngineError } from './diagnostics.js';

/** What one rule body produced: its result and any gate or screen section it owns. */
export interface RuleBody {
  readonly result: RuleResult;
  readonly gate?: { readonly gateId: string; readonly report: GateReport };
  readonly screen?: { readonly screenId: string; readonly report: ScreenReport };
  /**
   * The rule's own decision, before a gate policy weighs a read-only refusal, was undecided.
   *
   * A `warn` gate states `PASS` for a composed `UNKNOWN`, so the report's status no longer says
   * whether the rule decided anything. This is the fact readiness needs when the rule also read a
   * value the server holds (`RULES-2.1.1`).
   */
  readonly undecided?: true;
}

/**
 * The status and value fields an undetermined computed value carries.
 *
 * The report states the fact once: `kind` says a value was computed and `status` says it is
 * undetermined, so a consumer derives what it needs instead of reading a second flag that
 * could disagree with the status. Every unproduced computed value is built here.
 */
export function computedUndetermined(sentinel: Undetermined): {
  readonly status: Outcome;
  readonly extra: { readonly value: null };
} {
  return { status: sentinel.undetermined, extra: { value: null } };
}

/** The rule's recorded behaviour hash. */
function ruleHashOf(state: EvaluationState, rule: CompiledRule): string {
  const hash = state.prepared.ruleHashes.get(rule);
  if (hash === undefined) {
    throw new AxiomError('ENGINE_ERROR', `rule ${rule.ruleId} has no recorded hash`, rule.ruleId);
  }
  return hash;
}

/**
 * Records one alternative's cost refusal against its rule, at most once for the rule.
 *
 * An item rule offers the same alternatives for every failing row, so the refusal would repeat
 * per row. The first one names the budget and the dimension; the rest add nothing a reader can
 * act on. The refusal arrives with the alternatives result rather than through module state, so
 * it is this evaluation's and cannot be inherited by a later one.
 */
export function recordAlternativeBudget(
  state: EvaluationState,
  rule: CompiledRule,
  error: BudgetExceededError,
): void {
  const recorded = state.diagnostics.some(
    (diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED' && diagnostic.ruleId === rule.ruleId,
  );
  if (!recorded) recordEngineError(state, rule.ruleId, error);
}

/** The result fields every rule outcome carries. */
export function baseResult(
  state: EvaluationState,
  rule: CompiledRule,
  status: Outcome,
  severity: Severity,
  params: Readonly<Record<string, WireValue>> | undefined,
): RuleResult {
  return {
    ruleId: rule.ruleId,
    ruleHash: ruleHashOf(state, rule),
    kind: rule.kind,
    scope: rule.scope,
    severity,
    evaluateOn: rule.evaluateOn,
    status,
    ...(rule.messageKey === undefined ? {} : { messageKey: rule.messageKey }),
    ...(params === undefined ? {} : { params }),
    ...(state.currentRowKey === undefined ? {} : { rowKey: state.currentRowKey }),
  };
}

/** A rule the engine could not evaluate: `UNKNOWN` plus an `ENGINE_ERROR` diagnostic. */
export function failedResult(state: EvaluationState, rule: CompiledRule): RuleResult {
  const result = baseResult(state, rule, 'UNKNOWN', rule.severity ?? 'block', undefined);
  // A computed field the engine could not produce is undetermined, not absent: the host
  // must not treat its current value as computed.
  if (rule.kind === 'compute' || rule.kind === 'defaultCompute') {
    return { ...result, value: null };
  }
  // A validate result must carry a message key; an artifact that omitted one is still
  // reported, against the runtime catalogue rather than a fabricated key.
  if (result.messageKey === undefined && rule.kind === 'validate') {
    return { ...result, messageKey: diagnosticDoc('ENGINE_ERROR').messageKey };
  }
  return result;
}

/** A result with no message parameters, for a rule whose expression did not run. */
export function outcomeResult(
  state: EvaluationState,
  rule: CompiledRule,
  status: Outcome,
): RuleResult {
  const fields = fieldRefsOf(state, state.prepared.ruleFields.get(rule) ?? []);
  return {
    ...baseResult(state, rule, status, rule.severity ?? 'block', undefined),
    ...(fields.length === 0 ? {} : { fields }),
  };
}

/**
 * The field references one result states, with the row named for a read the item scope
 * made.
 */
export function fieldRefsOf(
  state: EvaluationState,
  readRefs: readonly ReadRef[],
): readonly FieldRef[] {
  const rowKey = state.currentRowKey;
  return readRefs.map(
    (ref): FieldRef =>
      ref.rowScoped && rowKey !== undefined
        ? { fieldId: ref.fieldId, rowKey }
        : { fieldId: ref.fieldId },
  );
}

/**
 * The declaration a message parameter's value is read against: its own wire shape.
 *
 * A parameter is message payload, not a field's value: the artifact does not declare a target
 * for it, so the domain the expression carries is not a declaration to validate against. A
 * computed quantity is exact and may carry more fractional digits than any one field's `scale`;
 * reading it as `quantity` with the default scale would drop a legal payload. What the report
 * promises is `WireValue` membership, and `toWireValue` performs exactly that read through
 * `copyRestricted` plus the shape this returns, so `-0`, a float, an unsafe integer and an
 * unpaired surrogate are refused while every canonical object, list and scalar is admitted.
 */
function payloadDeclaration(value: unknown): WireDeclaration {
  if (value === null || typeof value === 'string') return { primitive: 'string' };
  if (typeof value === 'boolean') return { primitive: 'boolean' };
  if (typeof value === 'number') return { primitive: 'integer' };
  return Array.isArray(value) ? { primitive: 'array' } : { primitive: 'record' };
}

/**
 * Where a message's parameters belong, so a dropped payload records its cause against its owner.
 *
 * A rule states its own parameters; a declared option states the parameters of the sentence its
 * unavailable code speaks. Both are message payload, so one reader decides what a payload may
 * state, and the owner is only where a refusal is attributed.
 */
export interface PayloadOwner {
  /** The rule the payload belongs to, when a rule states it. */
  readonly ruleId?: string;
  /** The artifact path the parameters were authored at, so a refusal names the member. */
  readonly at: string;
}

/**
 * Whether delivery withholds the value one reference names, `[ACCESS-1.3.4]`.
 *
 * The answer weighs every declaration the target sits under and the row it belongs to, exactly
 * as the write guard and a writer's reported value do. It is the delivery question, never
 * `mayRead`: `allowMaskedRead` lifts a mask for expression reads and never for delivery.
 */
export function deliveryWithheld(state: EvaluationState, ref: FieldRef): boolean {
  return withheldReference(state, ref.fieldId, ref.rowKey);
}

/** Whether delivery withholds one declared field, optionally for one row. */
function withheldReference(
  state: EvaluationState,
  fieldId: string,
  rowKey: string | number | undefined,
): boolean {
  const walked = walkedDeclaration(state, fieldId);
  if (walked === undefined) return false;
  return withheldDeclarations(state, walked.declared, rowKey);
}

/**
 * Whether any declaration on one path withholds delivery for this reader.
 *
 * The path is the answer `reader.walked` states, never a single `fieldId`: an intrinsic member
 * such as `mime` is not a declared field, so asking the leaf alone would miss the masked array
 * that holds it. The answer is the same conjunction the write guard and a writer's reported value
 * use: a `visible` rule that excludes the field, a host redaction, or resolved access that does
 * not permit the read for the row named.
 */
function withheldDeclarations(
  state: EvaluationState,
  declared: readonly string[],
  rowKey: string | number | undefined,
): boolean {
  return declared.some((id) => withheldField(state, id, rowKey));
}

/** Whether one declaration withholds delivery, for a row or field-wide. */
function withheldField(
  state: EvaluationState,
  fieldId: string,
  rowKey: string | number | undefined,
): boolean {
  // A `visible` rule whose effective `onHide` is `exclude` hides the field from the report and
  // from delivery, exactly as a hidden access answer does (`MODEL-3.1.11`). The predicate is
  // the same one the disclosure taint asks, so a payload and a read cannot disagree about it.
  if (state.isWithheld(fieldId)) return true;
  const at: FieldRef = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  if (state.accessWindow.isRedacted(at)) return true;
  return !permitsReadOf(
    state.accessWindow.accessFor(at),
    fieldKey(at),
    state.accessWindow.sessionWriteKeys,
  );
}

/** The declarations a field id crosses, or `undefined` when none answers for it. */
function walkedDeclaration(
  state: EvaluationState,
  fieldId: string,
): { readonly declared: readonly string[]; readonly field: CompiledField } | undefined {
  try {
    return state.reader.walked(state.reader.declarationPathOf(fieldId));
  } catch (error) {
    // A declaration no single path names has no delivery answer to state: the read it would
    // guard already refused, so the caller's own check answers nothing rather than inventing one.
    if (error instanceof AxiomError) return undefined;
    throw error;
  }
}

/**
 * Runs `visit` with one delivery resolver installed on every binder scope in force.
 *
 * A row scope is built before the payload, alternative or condition that reads it, so the
 * reader's disclosure taint recorded the array read before any of their marks. The resolver
 * restores that fact for a scope the host can no longer see: the binder asks it whether the
 * member a read names is delivered but withheld, and a consumer that would quote the read
 * drops it.
 *
 * The row keys are resolved before `visit` runs, so the read that names them cannot enter the
 * window a caller is about to mark. An array whose identity cannot name the row it is reading
 * falls back to `currentRowKey`, the row the caller states it is judging; when neither can name
 * the row the read is stated withheld rather than answered field-wide, because a field-wide answer
 * could permit quoting a value a row-scoped rule withholds.
 */
export function withScopedDelivery<T>(
  state: EvaluationState,
  visit: () => T,
  currentRowKey: string | number | undefined = state.currentRowKey,
): T {
  const scopes = state.evaluator.scopes;
  if (scopes.length === 0) return visit();
  const keysByOrigin = new Map<string, readonly (string | number)[] | undefined>();
  const keysFor = (origin: string): readonly (string | number)[] | undefined => {
    if (keysByOrigin.has(origin)) return keysByOrigin.get(origin);
    let keys: readonly (string | number)[] | undefined;
    try {
      keys = state.reader.rowKeysOf(origin);
    } catch (error) {
      // A list whose own read refused cannot name its rows here. The resolver uses the row the
      // caller states it is judging, and withholds the read when that names none: a field-wide
      // answer could permit quoting a row-scoped value a rule withholds.
      if (!(error instanceof AxiomError)) throw error;
      keys = undefined;
    }
    keysByOrigin.set(origin, keys);
    return keys;
  };
  const previous: { readonly scope: BinderScope; readonly at: ScopedDelivery | undefined }[] = [];
  // The `try` wraps the resolve-and-install loop as well as the visit: `rowKeysOf` can raise,
  // and a resolver installed on an earlier scope must not survive a later scope's failure.
  try {
    for (const scope of scopes) {
      const origin = scope.origin;
      // A scope over an authored list names no declaration, so delivery asks nothing of it.
      if (origin === undefined) continue;
      const keys = keysFor(origin);
      previous.push({ scope, at: scope.delivery });
      scope.delivery = (index, memberPath) => {
        const rowKey = keys?.[index] ?? (index === scope.index ? currentRowKey : undefined);
        if (rowKey === undefined) {
          // A neighbour beyond the bound reads a decided empty value, so no row is asked of it.
          if (index < 0 || index >= scope.elements.length) return undefined;
          // Neither the array's identity nor the row the caller states can name this read. A
          // field-wide answer could permit quoting a value a row-scoped rule withholds, so the
          // resolver fails closed instead of granting.
          return [];
        }
        return withheldScopedRead(state, origin, rowKey, memberPath);
      };
    }
    return visit();
  } finally {
    for (const entry of previous) {
      if (entry.at === undefined) delete entry.scope.delivery;
      else entry.scope.delivery = entry.at;
    }
  }
}

/**
 * The member paths delivery withholds below one scoped read, relative to that read.
 *
 * An empty list states the read's own value is withheld (a lifted scalar mask); paths state
 * withheld members of a delivered record or row payload. `undefined` states nothing is
 * withheld, so the read may be quoted.
 */
function withheldScopedRead(
  state: EvaluationState,
  origin: string,
  rowKey: string | number | undefined,
  memberPath: string,
): readonly string[] | undefined {
  if (memberPath === '') {
    const field = state.reader.index.fieldsByPath.get(origin);
    if (field === undefined) return undefined;
    // The container's own delivery answer comes first: a member-less array (an array of
    // `media_ref` or `money`, or a scalar list) has no declared fields, so walking descendants
    // would answer "nothing withheld" for a value the container itself withholds.
    if (withheldReference(state, field.fieldId, rowKey)) return [];
    const paths = withheldDescendants(state, field, rowKey, '');
    return paths.length === 0 ? undefined : paths;
  }
  const walked = state.reader.walked(`${origin}.${memberPath}`);
  if (walked === undefined) return undefined;
  // Every declaration the path crosses is weighed, exactly as a read of the whole record is:
  // an intrinsic member such as `mime` is not itself a declared field, so asking only the leaf
  // would let a masked array deliver its payload anyway.
  if (withheldDeclarations(state, walked.declared, rowKey)) return [];
  const paths = withheldDescendants(state, walked.field, rowKey, '');
  return paths.length === 0 ? undefined : paths;
}

/** The dotted paths below one declaration that delivery withholds, relative to it. */
function withheldDescendants(
  state: EvaluationState,
  field: CompiledField,
  rowKey: string | number | undefined,
  prefix: string,
): readonly string[] {
  const paths: string[] = [];
  for (const member of field.fields ?? []) {
    const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
    if (withheldReference(state, member.fieldId, rowKey)) paths.push(path);
    else paths.push(...withheldDescendants(state, member, rowKey, path));
  }
  return paths;
}

/** One message parameter list, or `undefined` when the payload cannot be stated. */
export function paramsOf(
  state: EvaluationState,
  nodes: Readonly<Record<string, ExprNode>> | undefined,
  owner: PayloadOwner,
): Readonly<Record<string, WireValue>> | undefined {
  if (nodes === undefined) return undefined;
  // Payload is not the rule's decision. Its reads still record diagnostics and disclosure taint,
  // but must not become the missing or refused input that readiness attributes to the outcome.
  state.reader.enterPayload();
  try {
    return withScopedDelivery(state, () => {
      const mark = state.reader.taintMark();
      const binderMark = state.evaluator.binderTaintMark();
      const params: Record<string, WireValue> = {};
      for (const [name, node] of Object.entries(nodes)) {
        let evaluated: Evaluated;
        try {
          evaluated = state.evaluator.evaluate(node);
        } catch (error) {
          // A parameter is message payload, not the rule's outcome. An
          // operand the engine could not evaluate makes the message unrenderable, so it is
          // reported as a diagnostic and the payload is dropped. The verdict the rule's own
          // expression already reached is not replaced by "the engine could not decide".
          if (!(error instanceof AxiomError)) throw error;
          recordPayloadCause(state, owner, error);
          return undefined;
        }
        // A value this device does not hold makes the message unrenderable for the same
        // reason, without turning a decided rule undecided.
        if (evaluated.kind === 'absent' || isUndetermined(evaluated.value)) return undefined;
        try {
          params[name] = toWireValue(
            evaluated.value,
            `${owner.at}.${name}`,
            payloadDeclaration(evaluated.value),
          );
        } catch (error) {
          // A value outside `WireValue` cannot be sealed into a report: the restricted reader would
          // refuse the body its own hash binds. The payload is message text, so the answer is no
          // payload plus the cause, never a coerced value and never the rule's verdict.
          if (!(error instanceof AxiomError)) throw error;
          recordPayloadCause(state, owner, error);
          return undefined;
        }
      }
      // A parameter that read a value the report must withhold (a hidden, excluded field, or one
      // whose resolved access withholds delivery) is the one place a report would quote it. A
      // binder read is the same fact for a row scope built before this window; the parameter list
      // is message payload, so the provenance-free answer is to state no payload rather than a
      // partially redacted one.
      if (
        state.reader.taintedSince(mark).length > 0 ||
        state.evaluator.touchedBinderWithheld(binderMark)
      ) {
        return undefined;
      }
      return params;
    });
  } finally {
    state.reader.exitPayload();
  }
}

/** Records why one parameter list was dropped, against the owner that stated it. */
function recordPayloadCause(state: EvaluationState, owner: PayloadOwner, error: AxiomError): void {
  // A declared option's payload has no rule to carry a diagnostic, and it is read on the isolated
  // evaluation that decides availability, whose diagnostics are discarded with it (`RULES-7.1.2`).
  // The parameters are absent from the answer, which is the contract; there is no stream to report
  // the cause on.
  if (owner.ruleId === undefined) return;
  recordEngineError(state, owner.ruleId, error);
}
