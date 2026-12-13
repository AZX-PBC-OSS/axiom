import { diagnosticDoc } from '../../expr/diagnostics.js';
import { AxiomError, assertNever } from '../../model/errors.js';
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
import type { PreOverrideDefaultEvidence } from '../default-evidence.js';
import type {
  BinderScope,
  BinderScopeResolver,
  ScopedDelivery,
  ScopedWithholding,
} from '../expr/binder.js';
import type { Evaluated } from '../expr/value.js';
import type { EvaluationState } from './state.js';
import { statedRowKey } from './current-row.js';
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
  /** `true` when this body resolved a `defaultCompute` rule with an active companion override. */
  readonly overridden?: true;
  /** What the default would have produced, on a caller that opted into pre-override evidence. */
  readonly preOverrideDefault?: PreOverrideDefaultEvidence;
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

/**
 * Outcome of evaluating one message's `params` expressions (`[RULES-1.1.8]`, `[ACCESS-1.3.4]`).
 *
 * - `none`: the owner declared no parameters, or an argument was absent/undetermined or refused
 *   without reading a withheld binding; both `params` and `paramsWithheld` stay absent.
 * - `values`: every argument resolved to a quotable wire value; `params` is stated.
 * - `withheld`: at least one argument was omitted because its expression read a `write_only` or
 *   otherwise withheld binding; `params` is omitted and `paramsWithheld: true` marks the omission.
 */
export type ParamsEvaluation =
  | { readonly kind: 'none' }
  | { readonly kind: 'values'; readonly params: Readonly<Record<string, WireValue>> }
  | { readonly kind: 'withheld' };

/** Shared empty outcome for results whose owner evaluated no message parameters. */
export const NO_PARAMS: ParamsEvaluation = { kind: 'none' };

/** The optional `params` / `paramsWithheld` members one evaluated parameter list states. */
export function paramsMembers(evaluated: ParamsEvaluation): {
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
} {
  switch (evaluated.kind) {
    case 'none':
      return {};
    case 'values':
      return { params: evaluated.params };
    case 'withheld':
      return { paramsWithheld: true };
    default:
      return assertNever(evaluated);
  }
}

/**
 * The message key one result states, after the withheld alternate is weighed.
 *
 * A rule, gate item, screen reason or declared option may author a parameter-free alternate
 * beside its message (`RULES-1.1.8`). The alternate replaces the primary key strictly when the
 * argument list is withheld: that is the one case a reader cannot render the primary sentence,
 * because its arguments are absent rather than merely unset. Every other outcome keeps the
 * primary key, including a payload dropped by a missing input or an engine refusal, so an
 * authored alternate never speaks in place of a sentence it was not written for.
 *
 * The result keeps `paramsWithheld: true` and omits `params`; only the key changes. A consumer
 * therefore requests no `onMissingArgument` fallback for an authored alternate, and the generic
 * withheld copy remains the answer only where the author declared no alternate.
 */
export function resolvedMessageKey(
  messageKey: string,
  withheldMessageKey: string | undefined,
  params: ParamsEvaluation,
): string;
export function resolvedMessageKey(
  messageKey: string | undefined,
  withheldMessageKey: string | undefined,
  params: ParamsEvaluation,
): string | undefined;
export function resolvedMessageKey(
  messageKey: string | undefined,
  withheldMessageKey: string | undefined,
  params: ParamsEvaluation,
): string | undefined {
  return params.kind === 'withheld' && withheldMessageKey !== undefined
    ? withheldMessageKey
    : messageKey;
}

/** The result fields every rule outcome carries. */
export function baseResult(
  state: EvaluationState,
  rule: CompiledRule,
  status: Outcome,
  severity: Severity,
  params: ParamsEvaluation,
): RuleResult {
  const rowKey = statedRowKey(state);
  const messageKey = resolvedMessageKey(rule.messageKey, rule.withheldMessageKey, params);
  return {
    ruleId: rule.ruleId,
    ruleHash: ruleHashOf(state, rule),
    kind: rule.kind,
    scope: rule.scope,
    severity,
    evaluateOn: rule.evaluateOn,
    status,
    ...(messageKey === undefined ? {} : { messageKey }),
    ...paramsMembers(params),
    ...(rowKey === undefined ? {} : { rowKey }),
  };
}

/** A rule the engine could not evaluate: `UNKNOWN` plus an `ENGINE_ERROR` diagnostic. */
export function failedResult(state: EvaluationState, rule: CompiledRule): RuleResult {
  const result = baseResult(state, rule, 'UNKNOWN', rule.severity ?? 'block', NO_PARAMS);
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
    ...baseResult(state, rule, status, rule.severity ?? 'block', NO_PARAMS),
    ...(fields.length === 0 ? {} : { fields }),
  };
}

/**
 * The field references one result states, with the row named for a read the item scope
 * made.
 *
 * A reference's `rowKey` is the row's identity, so it is stated only where that identity may be
 * (`[ACCESS-1.3.4]`): the read is still attributed to the field it crossed.
 */
export function fieldRefsOf(
  state: EvaluationState,
  readRefs: readonly ReadRef[],
): readonly FieldRef[] {
  const rowKey = statedRowKey(state);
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
 * Whether the identity that names the rows of an array may be stated in an engine output.
 *
 * A natural key is the record's own data, so a key the access answer refuses to quote is one no
 * report, diagnostic or derived row entry may spell (`[ACCESS-1.3.4]`, `[ACCESS-7.1.6]`): a
 * `write_only` key this session wrote is delivered to the rule and never stated; a stored,
 * masked, hidden or redacted key is removed before the row reaches an expression. The rule still
 * decides for each row; only which row it decided stays unstated. A
 * host-assigned key is the manifest's rather than the record's, and a value-mode array's element is
 * its own identity, so only a natural key member is asked here.
 */
export function rowIdentityStateable(
  state: EvaluationState,
  arrayField: CompiledField,
  rowKey?: string | number,
): boolean {
  if (arrayField.rowKey?.mode !== 'natural') return true;
  const identityFieldId = arrayField.rowKey.fieldId;
  if (identityFieldId === undefined) return false;
  // The key member's own answer, exactly as the derivation asks it: a row's key is the value of
  // that declaration, so a container answer folded over its rows says nothing about the one
  // member this identity *is* (`[ACCESS-1.3.1]`). A row-scoped answer names only its own row.
  return !withheldField(state, 'quote', identityFieldId, rowKey);
}

/** Whether one declared field's value is withheld, optionally for one row. */
export function withheldReference(
  state: EvaluationState,
  withholding: ScopedWithholding,
  fieldId: string,
  rowKey: string | number | undefined,
): boolean {
  const walked = walkedDeclaration(state, fieldId);
  // A declaration no single path names has no answer to state. Delivery reads it as permitted
  // because the read it guards already refused; a payload has no such guard, so it fails closed
  // rather than quoting a value nothing named.
  if (walked === undefined) return withholding === 'quote';
  return withheldDeclarations(state, withholding, walked.declared, rowKey);
}

/**
 * Whether any declaration on one path withholds its value for this reader.
 *
 * The path is the answer `reader.walked` states, never a single `fieldId`: an intrinsic member
 * such as `mime` is not a declared field, so asking the leaf alone would miss the masked array
 * that holds it. The answer is the same conjunction the write guard and a writer's reported value
 * use: a `visible` rule that excludes the field, and then — for a payload — the access answer
 * that withholds delivery, or for one that quotes — the access answer that refuses quoting.
 */
function withheldDeclarations(
  state: EvaluationState,
  withholding: ScopedWithholding,
  declared: readonly string[],
  rowKey: string | number | undefined,
): boolean {
  return declared.some((id) => withheldField(state, withholding, id, rowKey));
}

/** Whether one declaration's value is withheld, for a row or field-wide. */
function withheldField(
  state: EvaluationState,
  withholding: ScopedWithholding,
  fieldId: string,
  rowKey: string | number | undefined,
): boolean {
  // A `visible` rule whose effective `onHide` is `exclude` hides the field from the report and
  // from delivery, exactly as a hidden access answer does (`MODEL-3.1.11`). The predicate is
  // the same one the disclosure taint asks, so a payload and a read cannot disagree about it.
  if (state.isWithheld(fieldId)) return true;
  const at: FieldRef = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  if (withholding === 'quote') return !state.accessWindow.mayQuote(at);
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
 * member a read names is withheld, and a consumer that would quote the read drops it.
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
  currentRowKey?: string | number,
): T {
  return withScopedWithholding(state, 'delivery', visit, currentRowKey);
}

/**
 * Runs `visit` with the quoting resolver installed on every binder scope in force.
 *
 * It is {@link withScopedDelivery} for a consumer that would quote the read into a payload: a
 * `write_only` value this session wrote is delivered to the expression and is still not one a
 * message parameter, a suggestion or a presentation readout may state (`[ACCESS-1.3.4]`). A
 * consumer that only decides a boolean condition keeps the delivery answer, because the session
 * write is exactly what lets `availableWhen` and `visibleWhen` decide.
 */
export function withScopedQuote<T>(
  state: EvaluationState,
  visit: () => T,
  currentRowKey?: string | number,
): T {
  if (!state.quoteWithholdingActive) return visit();
  return withScopedWithholding(state, 'quote', visit, currentRowKey);
}

/** Installs one withholding's scoped resolver for the duration of `visit`. */
function withScopedWithholding<T>(
  state: EvaluationState,
  withholding: ScopedWithholding,
  visit: () => T,
  currentRowKey: string | number | undefined,
): T {
  const scopes = state.evaluator.scopes;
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
  const previous: {
    readonly scope: BinderScope;
    readonly slot: 'delivery' | 'quote';
    readonly at: ScopedDelivery | undefined;
  }[] = [];
  // The two withholding questions live on separate slots, so a read inside this window answers
  // this one and a predicate evaluating a boolean beside it keeps its own answer.
  const slot = withholding;
  const resolver: BinderScopeResolver = (scope) => {
    const origin = scope.origin;
    // A scope over an authored list names no declaration, so withholding asks nothing of it.
    if (origin === undefined) return undefined;
    const keys = keysFor(origin);
    return (index, memberPath) => {
      const rowKey =
        keys?.[index] ??
        (index === scope.index ? (currentRowKey ?? state.currentRowKey) : undefined);
      if (rowKey === undefined) {
        // A neighbour beyond the bound reads a decided empty value, so no row is asked of it.
        if (index < 0 || index >= scope.elements.length) return undefined;
        // Neither the array's identity nor the caller can name this row: a repeated business key
        // or an unbracketed manifest. The two questions answer differently. Delivery is resolved
        // per reference and a template rule states every row, so it fails closed. Quoting asks
        // `mayQuote`, which folds the declaration's own answer, its row defaults and its row
        // entries, so it states what no row restricts — withholding every read there would refuse
        // `decide_keys(t, [m.member])` for every row of a record whose key merely repeats, which
        // is data the report still decides about (`[IDENT-2.1.9]`).
        return withholding === 'quote'
          ? withheldScopedRead(state, 'quote', origin, undefined, memberPath)
          : [];
      }
      return withheldScopedRead(state, withholding, origin, rowKey, memberPath);
    };
  };
  const previousResolver = state.evaluator.installScopeResolver(slot, resolver);
  // The `try` wraps installation as well as the visit: a resolver installed on an earlier scope
  // must not survive a later scope's failure, and a scope created during the visit inherits the
  // same answer through `enterBinderScope`.
  try {
    for (const scope of scopes) {
      if (scope.origin === undefined) continue;
      previous.push({ scope, slot, at: scope[slot] });
      scope[slot] = resolver(scope);
    }
    return visit();
  } finally {
    for (const entry of previous) {
      if (entry.at === undefined) delete entry.scope[entry.slot];
      else entry.scope[entry.slot] = entry.at;
    }
    state.evaluator.installScopeResolver(slot, previousResolver);
  }
}

/**
 * The member paths one withholding withholds below one scoped read, relative to that read.
 *
 * An empty list states the read's own value is withheld (a lifted scalar mask); paths state
 * withheld members of a delivered record or row payload. `undefined` states nothing is
 * withheld, so the read may be quoted.
 */
function withheldScopedRead(
  state: EvaluationState,
  withholding: ScopedWithholding,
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
    if (withheldReference(state, withholding, field.fieldId, rowKey)) return [];
    const paths = withheldDescendants(state, withholding, field, rowKey, '');
    return paths.length === 0 ? undefined : paths;
  }
  const walked = state.reader.walked(`${origin}.${memberPath}`);
  if (walked === undefined) return undefined;
  // Every declaration the path crosses is weighed, exactly as a read of the whole record is:
  // an intrinsic member such as `mime` is not itself a declared field, so asking only the leaf
  // would let a masked array deliver its payload anyway.
  if (withheldDeclarations(state, withholding, walked.declared, rowKey)) return [];
  const paths = withheldDescendants(state, withholding, walked.field, rowKey, '');
  return paths.length === 0 ? undefined : paths;
}

/** The dotted paths below one declaration that one withholding withholds, relative to it. */
function withheldDescendants(
  state: EvaluationState,
  withholding: ScopedWithholding,
  field: CompiledField,
  rowKey: string | number | undefined,
  prefix: string,
): readonly string[] {
  const paths: string[] = [];
  for (const member of field.fields ?? []) {
    const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
    if (withheldReference(state, withholding, member.fieldId, rowKey)) paths.push(path);
    else paths.push(...withheldDescendants(state, withholding, member, rowKey, path));
  }
  return paths;
}

/** One message parameter list, tagged with whether a withheld binding caused its omission. */
export function paramsOf(
  state: EvaluationState,
  nodes: Readonly<Record<string, ExprNode>> | undefined,
  owner: PayloadOwner,
): ParamsEvaluation {
  if (nodes === undefined) return NO_PARAMS;
  // Payload is not the rule's decision. Its reads still record diagnostics and disclosure taint,
  // but must not become the missing or refused input that readiness attributes to the outcome.
  state.reader.enterPayload();
  try {
    return withScopedQuote(state, () => {
      const params: Record<string, WireValue> = {};
      let withheld = false;
      let incomplete = false;
      for (const [name, node] of Object.entries(nodes)) {
        const taintMark = state.reader.taintMark();
        const binderMark = state.evaluator.binderQuoteMark();
        const redactedMark = state.reader.redactedMark();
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
          return NO_PARAMS;
        }
        const quoteWithheld =
          state.reader.taintedSince(taintMark).length > 0 ||
          state.evaluator.touchedBinderQuote(binderMark);
        // A value this device does not hold makes the message unrenderable for the same
        // reason, without turning a decided rule undecided. Distinguish an omission caused by a
        // withheld or server-redacted binding from a genuinely absent input or server-tier
        // compute deferral so hosts know why the arguments were omitted (`[RULES-1.1.8]`, `[ACCESS-1.3.4]`).
        // Continue scanning remaining entries so declaration order never hides a withheld binding
        // or a wire-conversion refusal behind an earlier absent input.
        if (evaluated.kind === 'absent' || isUndetermined(evaluated.value)) {
          if (quoteWithheld || state.reader.redactedSince(redactedMark)) withheld = true;
          else incomplete = true;
          continue;
        }
        if (quoteWithheld) {
          withheld = true;
          continue;
        }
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
          return NO_PARAMS;
        }
      }
      // A parameter that read a value the report must withhold (a hidden or excluded field, a
      // field whose access withholds delivery, a server-redacted binding, or a `write_only` value
      // this session wrote) is the one place a report would quote it. A binder read is the same
      // fact for a row scope built before this window; the parameter list is message payload, so
      // the provenance-free answer is to state no payload rather than a partially redacted one,
      // and mark the omission.
      if (withheld) return { kind: 'withheld' };
      if (incomplete) return NO_PARAMS;
      return { kind: 'values', params };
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
