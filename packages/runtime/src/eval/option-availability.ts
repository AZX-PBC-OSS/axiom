import { AxiomError } from '../model/errors.js';
import { isRecord } from '../model/guards.js';
import type {
  CompiledField,
  ExprNode,
  FieldOption,
  FieldRef,
  Outcome,
  Undetermined,
  UndeterminedRows,
  WireValue,
} from '../model/types.js';
import { isUndetermined, UNKNOWN } from '../model/types.js';
import { isWireArray, sameWireValue, wireMembers } from '../model/values.js';
import { toWireValue, wireDeclarationOf } from '../model/wire.js';
import { fieldKey } from './access/projection.js';
import { addressingOfItems } from './addressing.js';
import type { Evaluated, EvaluatedValue } from './expr/value.js';
import { valueOf } from './expr/value.js';
import { optionCodeValue } from './options.js';
import { withoutUnreadableMembers } from './reader/member-access.js';
import { bindRow, restoreRow, saveRow, statedRowKey } from './rule/current-row.js';
import {
  paramsMembers,
  paramsOf,
  resolvedMessageKey,
  rowIdentityStateable,
  withScopedDelivery,
  withScopedQuote,
} from './rule/result.js';
import type { EvaluationState } from './rule/state.js';
import { noteAvailabilityCondition } from './state/measurement.js';
import { evaluateSuggestions } from './suggestions.js';
import type { OptionAvailabilityAnswer, OptionAvailabilityBinding } from './state/answers.js';

/**
 * Every declared option's availability, evaluated on the access-safe reader the rules use, after
 * the writers have produced their values, `RULES-7.1.2`.
 *
 * A session states the declarations its change set could move and carries the others over, so the
 * function takes the set of field ids this pass may have moved. An absent set evaluates every
 * declaration: an open, a hydrate and an access or environment change state no narrower scope.
 *
 * The answer is keyed by the binding's runtime key, `fieldKey`, so a member of an array states
 * one answer per row of the array that holds it. A condition is an Expr v1 boolean in the scope
 * of the field that declares the option, so a row member's condition reads its own row through
 * `$it` exactly as an item-scoped rule does.
 *
 * Three states, never two: a condition that decides neither way leaves the option undetermined,
 * which is not available and is never silently blocked as an invalid code (`RULES-7.1.1`). A
 * condition that raises, answers a non-boolean, or reads a value the report may not state is
 * undetermined for the same reason the presentation channel answers `UNKNOWN` there: an answer
 * derived from a withheld value would disclose it.
 *
 * The alternatives an unavailable option offers are evaluated only for the code the record holds
 * (`RULES-7.1.4`), so the snapshot carries no alternative a host could offer by mistake.
 */
export function evaluateOptionAvailability(
  state: EvaluationState,
  scope?: ReadonlySet<string>,
): ReadonlyMap<string, OptionAvailabilityBinding> {
  const bindings = new Map<string, OptionAvailabilityBinding>();
  const rows = new RowScopes(state);
  visit(state, state.compiled.fields, undefined, bindings, rows, scope);
  return bindings;
}

/** The array whose rows hold a declaration, and the path from a row root to it. */
interface RowContext {
  readonly array: CompiledField;
  /** The declaration path inside one row element; empty for a direct member of the array. */
  readonly path: readonly string[];
}

/** One declaration list, with the row context its members live in. */
function visit(
  state: EvaluationState,
  members: readonly CompiledField[],
  row: RowContext | undefined,
  answers: Map<string, OptionAvailabilityBinding>,
  rows: RowScopes,
  scope: ReadonlySet<string> | undefined,
): void {
  for (const field of members) {
    const here =
      row === undefined ? undefined : { array: row.array, path: [...row.path, field.fieldId] };
    // A pass states the declarations its change set could move and carries the rest over, so a
    // write to an unrelated field does not re-evaluate every conditioned option on the record.
    // A declaration outside the scope still has its children visited: a container's own
    // availability and its members' are separate questions.
    const inScope = scope === undefined || scope.has(field.fieldId);
    if (inScope && field.options !== undefined && declaresAvailability(field.options)) {
      if (here === undefined) {
        const ref: FieldRef = { fieldId: field.fieldId };
        const binding = evaluateBinding(state, field, ref, undefined);
        if (binding !== undefined) answers.set(fieldKey(ref), binding);
      } else {
        const scopes = rows.of(here.array);
        if (scopes.length === 0) {
          const cause = rows.rowlessCause(here.array);
          if (cause !== undefined) {
            const ref: FieldRef = { fieldId: field.fieldId };
            const binding = rowlessBinding(state, field, ref, cause);
            if (binding !== undefined) answers.set(fieldKey(ref), binding);
          }
        }
        for (const rowScope of scopes) {
          const ref: FieldRef = { fieldId: field.fieldId, rowKey: rowScope.rowKey };
          const binding = evaluateBinding(state, field, ref, { scope: rowScope, path: here.path });
          if (binding !== undefined) answers.set(fieldKey(ref), binding);
        }
      }
    }
    if (field.fields === undefined || field.fields.length === 0) continue;
    visit(
      state,
      field.fields,
      // An array's children are its own rows; a record's children stay in the row that holds it.
      field.primitive === 'array' ? { array: field, path: [] } : here,
      answers,
      rows,
      scope,
    );
  }
}

/** Whether any declared option states a condition, so the binding has an answer to state. */
function declaresAvailability(options: readonly FieldOption[]): boolean {
  return options.some((option) => option.availableWhen !== undefined);
}

/**
 * Every conditioned option as undetermined with one cause.
 *
 * The answer is used where the record does not let this device decide a condition at all: the
 * list read was `DEFERRED` or `UNKNOWN`, or no row could be keyed. Every conditioned option is
 * listed because none can be read as available, and each is in `held` because the row that
 * would say which code the record holds is the row the device could not read. Readiness turns
 * each entry into an open question rather than a decided failure, so the verdict is
 * `UNDETERMINED` and no blocker claims a code the device never saw.
 */
function conditionedBinding(
  field: CompiledField,
  cause: 'deferred' | 'unknown',
): OptionAvailabilityBinding | undefined {
  const answers: OptionAvailabilityAnswer[] = (field.options ?? []).flatMap((option) =>
    option.availableWhen === undefined
      ? []
      : [{ code: option.code, kind: 'undetermined' as const, cause }],
  );
  if (answers.length === 0) return undefined;
  return { options: answers, held: answers };
}

/** One row-less open question at a member whose array addresses no row. */
function rowlessBinding(
  state: EvaluationState,
  field: CompiledField,
  ref: FieldRef,
  cause: 'deferred' | 'unknown',
): OptionAvailabilityBinding | undefined {
  // The answer names conditioned codes and reads no value, so a masked or write-only member
  // still states it. Only a declaration that is not delivered at all states nothing.
  const reason = withheldReason(state, ref);
  if (reason === 'hidden' || reason === 'redacted') return undefined;
  return conditionedBinding(field, cause);
}

/** One row's item scope, built once per array and shared by every member of it. */
interface RowScope {
  readonly arrayFieldId: string;
  readonly rowKey: string | number;
  readonly index: number;
  readonly elements: readonly EvaluatedValue[];
  readonly withheld: readonly (readonly string[])[] | undefined;
  readonly undetermined: UndeterminedRows | undefined;
  /**
   * Why the whole list read decided nothing, when it did.
   *
   * A list the reader answers `DEFERRED` or `UNKNOWN` is one this device did not receive, so no
   * member of it may be read as a value a condition decided on: every conditioned option on the
   * row is undetermined with this cause instead of being evaluated against the raw row.
   */
  readonly undecided?: 'deferred' | 'unknown';
}

/** The rows one array addresses, with the item scope each of them reads under. */
class RowScopes {
  private readonly byArray = new Map<string, readonly RowScope[]>();
  /**
   * Why one array states no row at all, when the reason is a declared condition's to report.
   *
   * An array whose rows cannot be keyed because its declaration does not reconcile them still
   * has conditioned options that no device can call available. A row-less answer carries that
   * open question to readiness, without inventing a row key the record never supplied. A
   * withheld natural key and a writer-owned identity are absent here: those are deliberately no
   * answer rather than an undecided one.
   */
  private readonly rowless = new Map<string, 'deferred' | 'unknown'>();
  private readonly state: EvaluationState;

  constructor(state: EvaluationState) {
    this.state = state;
  }

  /** The addressed rows of one array, or none when the device cannot name them. */
  of(array: CompiledField): readonly RowScope[] {
    const cached = this.byArray.get(array.fieldId);
    if (cached !== undefined) return cached;
    const scopes = this.build(array);
    this.byArray.set(array.fieldId, scopes);
    return scopes;
  }

  /** Why one array states no row, when a declared condition exists but no row can be keyed. */
  rowlessCause(array: CompiledField): 'deferred' | 'unknown' | undefined {
    // Reading the answer first is what builds it; a cached empty list carries its cause with it.
    this.of(array);
    return this.rowless.get(array.fieldId);
  }

  /**
   * One array's rows, by the invariants `evaluateItemRule` states: an absent, `null` or
   * undetermined list has no row, a list whose identity does not reconcile addresses none, and
   * the row's withheld and unproduced members travel with the elements so a binder answers
   * `UNKNOWN` rather than reading their removal as an absence.
   */
  private build(array: CompiledField): readonly RowScope[] {
    const state = this.state;
    // `addressRows` states no mode when a writer owns the natural identity: the report and the
    // submitted record must not supply two different row keys. Availability reads the same
    // effective rows, so it states no binding rather than inventing an address of its own.
    const identity = array.rowKey?.mode === 'natural' ? array.rowKey.fieldId : undefined;
    if (identity !== undefined && state.computed.writers.has(identity)) return [];
    const arrayPath = state.reader.declarationPathOf(array.fieldId);
    let read: Evaluated;
    try {
      read = state.reader.read(arrayPath);
    } catch (error) {
      // One list is validated in one call, so a cell its declaration refuses raises before any
      // row exists and would take the rows beside it with it — losing an availability answer the
      // record still supports. The refused cell is the derived field's own refusal to state (as
      // `invalidOption`), never an availability fact, so the rows are read beside it. Only a
      // refusal of this list or a cell inside it is that: any other engine error stays loud.
      if (!(error instanceof AxiomError)) throw error;
      if (!error.path.startsWith(arrayPath)) throw error;
      const beside = rowsBesideRefusal(state, array, arrayPath);
      // The refused cell is the derived field's refusal, and the rows beside it are read. When
      // the list's keys do not address either, no row carries a conditioned answer, so the
      // member keeps its row-less open question rather than silently stating nothing.
      if (beside.unaddressable) this.rowless.set(array.fieldId, 'unknown');
      return beside.scopes;
    }
    if (read.kind === 'absent') return [];
    if (isUndetermined(read.value)) {
      // The list itself is a value this device did not receive. Its rows may still be named from
      // the raw record, so an item-scoped condition is answered for the row it would read, but
      // no condition is evaluated: the row it would read is incomplete, and treating that as a
      // decided `false` would block a code the record may legitimately hold.
      const cause = read.value.undetermined === 'DEFERRED' ? 'deferred' : 'unknown';
      const beside = rowsBesideRefusal(state, array, arrayPath, cause);
      if (beside.scopes.length === 0) this.rowless.set(array.fieldId, cause);
      return beside.scopes;
    }
    if (read.value === null || !isWireArray(read.value)) return [];
    // The walk materialises one evaluated element per row, so it is bounded by the same source
    // cap an item rule and a comprehension answer before binding their first element. A refusal
    // is the evaluator's (`EXPR-17.1.1`), not an option answer: it stops the pass.
    state.evaluator.refuseElements(read.value.length);
    const addressing = addressingOfItems(
      array,
      read.value,
      state.reader.index.assignedRowKeys?.(array.fieldId),
    );
    if (addressing.outcome !== 'addressed') {
      // No row can be keyed, so a declared condition can name neither the code it judges nor the
      // row it lives in. It still cannot be read as available: one row-less open question stands
      // at the member and the verdict is undetermined (`RULES-7.1.1`).
      this.rowless.set(array.fieldId, 'unknown');
      return [];
    }
    const rowKeys = addressing.rows.map((row) => row.rowKey);
    const rowMembers = array.fields?.map((member) => member.fieldId) ?? [];
    const elements = read.value.map((item) => {
      const evaluated = valueOf(item);
      return rowMembers.length === 0 ? evaluated : { ...evaluated, closedMembers: rowMembers };
    });
    const withheld =
      read.withheldRows ?? rowKeys.map((rowKey) => state.reader.withheldAt(arrayPath, rowKey));
    // A row identity the access answer refuses must not name a row: keying the binding by it
    // would put the key in the snapshot and a readiness blocker. Check every row's key as well as
    // the column answer, matching `addressRows`.
    if (
      !rowIdentityStateable(state, array) ||
      addressing.rows.some((row) => !rowIdentityStateable(state, array, row.rowKey))
    ) {
      return [];
    }
    return addressing.rows.map((row, index) => ({
      arrayFieldId: array.fieldId,
      rowKey: row.rowKey,
      index,
      elements,
      withheld,
      undetermined: read.undeterminedRows,
    }));
  }
}

/** The rows one array read beside a refused cell, and whether its keys named none of them. */
interface BesideRefusal {
  readonly scopes: readonly RowScope[];
  /**
   * Whether the record holds the list but no row can be keyed: duplicate natural keys, a value
   * mode that does not reconcile, or an assigned identity the host did not supply. It is the
   * conjunction the row-less cause exists for, and it is distinct from a row list emptied
   * because a delivered natural key was withheld, which is deliberately no answer at all.
   */
  readonly unaddressable: boolean;
}

/**
 * The rows of an array whose whole-list read a refused cell raised on.
 *
 * `RecordReader.read` validates a list in one call, so a single cell its declaration refuses
 * raises before any row exists and the rows beside it lose their answers with it. The refusal
 * itself is the derived field's to state as `invalidOption`; availability's question is only what
 * the record can still support. Every declared member is therefore read through the same wire
 * boundary on its own, and one the declaration refuses is removed from its row and named on that
 * row's undetermined sideband with `UNKNOWN` — the shape a writer's unproduced member already has
 * — so a condition reading it answers `UNKNOWN` and its removal never passes for an absence.
 *
 * A member this device may not read is withheld exactly as the ordinary read withholds it, and a
 * member whose own restriction has no per-row spelling here is stated undetermined rather than
 * delivered. A row the addressing cannot name states no row at all, and an array whose rows the
 * record no longer holds states none.
 */
function rowsBesideRefusal(
  state: EvaluationState,
  array: CompiledField,
  arrayPath: string,
  undecided?: 'deferred' | 'unknown',
): BesideRefusal {
  const held = rawListAt(state.reader.input.values, arrayPath);
  if (held === undefined) return { scopes: [], unaddressable: false };
  const addressing = addressingOfItems(
    array,
    held,
    state.reader.index.assignedRowKeys?.(array.fieldId),
  );
  if (addressing.outcome !== 'addressed') return { scopes: [], unaddressable: true };
  // This path builds a row beside the list read that refused one cell, so it is the same walk
  // and carries the same source cap. A refusal stops the pass rather than leaving rows to
  // answer `UNKNOWN` one at a time.
  state.evaluator.refuseElements(addressing.rows.length);
  const members = array.fields ?? [];
  const memberIds = members.map((member) => member.fieldId);
  const withheld: (readonly string[])[] = [];
  const undetermined: (readonly (readonly [string, Undetermined])[])[] = [];
  const elements: EvaluatedValue[] = [];
  for (const [index, row] of addressing.rows.entries()) {
    const rowKey = row.rowKey;
    const item = isRecord(row.item) ? row.item : undefined;
    const values: Record<string, WireValue> = {};
    const computedWithheld: string[] = [];
    const rowUndetermined: (readonly [string, Undetermined])[] = [];
    for (const member of members) {
      const id = member.fieldId;
      const computed = state.reader.computed?.getRow(id, rowKey) ?? state.reader.computed?.get(id);
      if (computed !== undefined) {
        if (computed.kind === 'undetermined') {
          rowUndetermined.push([id, computed.sentinel]);
          continue;
        }
        // A nested container's per-row sideband has no spelling on the member here, so the
        // member is undetermined rather than delivered with a value it lost. A nested member the
        // writer's value withheld is a dotted path inside the row, which the row's sideband states.
        if (computed.withheldRows !== undefined || computed.undeterminedRows !== undefined) {
          rowUndetermined.push([id, UNKNOWN]);
          continue;
        }
        for (const path of computed.withheldMembers ?? []) computedWithheld.push(`${id}.${path}`);
        values[id] = computed.value;
        continue;
      }
      if (item === undefined || !Object.hasOwn(item, id)) continue;
      try {
        values[id] = toWireValue(
          item[id],
          `${arrayPath}[${String(index)}].${id}`,
          wireDeclarationOf(member),
        );
      } catch (error) {
        if (!(error instanceof AxiomError)) throw error;
        rowUndetermined.push([id, UNKNOWN]);
      }
      const value = values[id];
      if (value === undefined) continue;
      // A writer below a record or array member owns its nested cell just as a direct writer owns
      // the member above. The ordinary merge is the authority for that recursive overlay and its
      // sidebands; reading only `computed.get(id)` would silently evaluate the submitted nested
      // value the writer replaced (or left undetermined) instead.
      const merged =
        member.primitive === 'record'
          ? state.reader.mergeRecord(member, value)
          : member.primitive === 'array'
            ? state.reader.mergeRows(member, value)
            : undefined;
      if (merged?.kind !== 'value') continue;
      if (isUndetermined(merged.value)) {
        delete values[id];
        rowUndetermined.push([id, merged.value]);
        continue;
      }
      if (merged.withheldRows !== undefined || merged.undeterminedRows !== undefined) {
        delete values[id];
        rowUndetermined.push([id, UNKNOWN]);
        continue;
      }
      for (const path of merged.withheldMembers ?? []) computedWithheld.push(`${id}.${path}`);
      values[id] = merged.value;
    }
    // Validation and access are separate questions. Reuse the ordinary reader's recursive row
    // filter after each member's own validation: it refuses an unreadable natural key, removes
    // only the members this row may not read, and keeps their dotted paths attributable.
    const readable = withoutUnreadableMembers({
      field: array,
      rows: [values],
      rowKeyOf: () => rowKey,
      isReadable: (ref) => state.reader.isReadable(ref),
      isRowReadable: (rowKey) => state.reader.isReadable({ fieldId: array.fieldId, rowKey }),
      isRedacted: (ref) => state.reader.isRedacted(ref),
      recordDenied: (fieldId, rowKey) => state.reader.recordDenied(fieldId, rowKey),
    });
    // A row whose natural key this device may not read or that the host redacted has no identity
    // to state: that is the withheld-key answer, deliberately no row and no row-less question.
    if (readable === undefined || readable.naturalKeyRemoval !== 'none') {
      return { scopes: [], unaddressable: false };
    }
    withheld.push([...computedWithheld, ...(readable.withheld[0] ?? [])]);
    undetermined.push(rowUndetermined);
    const element = item === undefined ? valueOf(UNKNOWN) : valueOf(readable.rows[0] ?? values);
    elements.push({ ...element, closedMembers: memberIds });
  }
  const ordered = withheld.some((row) => row.length > 0) ? withheld : undefined;
  const pending = undetermined.some((row) => row.length > 0) ? undetermined : undefined;
  // A row identity the access answer refuses names no row, exactly as `RowScopes.build` decides
  // it for the list it managed to read.
  if (
    !rowIdentityStateable(state, array) ||
    addressing.rows.some((row) => !rowIdentityStateable(state, array, row.rowKey))
  ) {
    return { scopes: [], unaddressable: false };
  }
  return {
    scopes: addressing.rows.map((row, index) => ({
      arrayFieldId: array.fieldId,
      rowKey: row.rowKey,
      index,
      elements,
      withheld: ordered,
      undetermined: pending,
      ...(undecided === undefined ? {} : { undecided }),
    })),
    unaddressable: false,
  };
}

/** The list one declaration path holds in the record, as the record holds it. */
function rawListAt(
  values: Readonly<Record<string, unknown>>,
  path: string,
): readonly unknown[] | undefined {
  let current: unknown = values;
  for (const segment of path.split('.')) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return Array.isArray(current) ? current : undefined;
}

/**
 * Why delivery withholds one binding: the control is on screen and only its value is withheld,
 * or the declaration is not delivered at all.
 *
 * A `masked` or `write_only` field is still a control a reader may paint, so its declaration's
 * domain answers are stated and no held code is named. A `hidden` field and a redacted one are
 * not delivered at all, so they state no answer: the declaration's codes are not the value
 * `ACCESS-1.3.4` protects, but a control that is not on screen has no list to paint either.
 */
type WithholdingReason = 'masked' | 'write_only' | 'hidden' | 'redacted';

/**
 * The reason delivery withholds one reference, or `undefined` when the value is delivered.
 *
 * The window states one reason per binding, strongest first, so this reads that answer rather than
 * resolving the overlay and its ancestors a second time: a declaration an ancestor hides hides the
 * value inside it whatever the member's own access states, and a `write_only` reference this
 * session has written is delivered (`[ACCESS-1.3.1]`).
 */
function withheldReason(state: EvaluationState, ref: FieldRef): WithholdingReason | undefined {
  const answer = state.accessWindow.enclosingDelivery(ref);
  if (answer.deliverable) return undefined;
  switch (answer.reason) {
    case 'masked':
    case 'write_only':
    case 'hidden':
    case 'redacted':
      return answer.reason;
    case 'read_write':
    case 'read_only':
    case 'written':
      // A delivered answer, already handled above: a caller never sees one of these here.
      return undefined;
  }
}

/** One binding's declared availability, or `undefined` when every condition left `available`. */
function evaluateBinding(
  state: EvaluationState,
  field: CompiledField,
  ref: FieldRef,
  row: { readonly scope: RowScope; readonly path: readonly string[] } | undefined,
): OptionAvailabilityBinding | undefined {
  const evaluate = (): OptionAvailabilityBinding | undefined => {
    // A row whose list read decided nothing states every conditioned code undetermined. That
    // answer reads no value at all, so it is safe even when delivery withholds the row: the
    // code it could not read is exactly what the open question is about.
    if (row?.scope.undecided !== undefined) {
      return conditionedBinding(field, row.scope.undecided);
    }
    // A value delivery withholds has no held code to state: deriving one would put it in the
    // binding and in a readiness blocker, exactly the payload `ACCESS-1.3.4` refuses. The
    // declaration's domain is a separate question, and a control that is on screen still paints
    // it, so a masked or write-only binding states its answers with no held code.
    const reason = withheldReason(state, ref);
    if (reason === 'hidden' || reason === 'redacted') return undefined;
    const held = reason === undefined ? heldValuesOf(state, ref, row) : [];
    const answers: OptionAvailabilityAnswer[] = [];
    for (const [index, option] of (field.options ?? []).entries()) {
      // One condition and its reason and alternatives are one rule-like unit of work. Without
      // this boundary every option on every row shares one expression's allowance, and a legal
      // large form turns its later rows UNKNOWN after the earlier ones spend it.
      const previous = state.evaluator.beginRule();
      try {
        const answer = availabilityOf(state, field, option, index, held);
        if (answer !== undefined) answers.push(answer);
      } finally {
        state.evaluator.endRule(previous);
      }
    }
    if (answers.length === 0) return undefined;
    return {
      options: answers,
      held:
        reason === undefined
          ? answers.filter((answer) => holdsOption(field, answer.code, held))
          : [],
    };
  };
  if (row === undefined) return evaluate();
  const array = state.prepared.fieldById.get(row.scope.arrayFieldId);
  if (array === undefined) return evaluate();
  const previousRow = saveRow(state);
  bindRow(state, row.scope.rowKey, rowIdentityStateable(state, array, row.scope.rowKey));
  try {
    return state.evaluator.withItemScope(
      state.reader.declarationPathOf(row.scope.arrayFieldId),
      row.scope.elements,
      row.scope.index,
      // The row was read before this condition ran, so its quoting answer travels with the
      // binder rather than with the reader: an alternative or dataset operand naming a member
      // this session wrote must not be sealed (`ACCESS-1.3.4`). A boolean condition keeps the
      // delivery answer it installs over this one.
      () => withScopedQuote(state, evaluate),
      row.scope.withheld,
      row.scope.undetermined,
    );
  } finally {
    restoreRow(state, previousRow);
  }
}

/**
 * One declared option's availability, or `undefined` when it is available.
 *
 * A condition that decides true states no answer, exactly as an option that declares none does.
 * The reason's parameters travel only with an unavailable answer, and the alternatives only for
 * the code the record holds: an alternative is never evaluated for a code nobody chose.
 */
function availabilityOf(
  state: EvaluationState,
  field: CompiledField,
  option: FieldOption,
  index: number,
  held: readonly WireValue[],
): OptionAvailabilityAnswer | undefined {
  if (option.availableWhen === undefined) return undefined;
  noteAvailabilityCondition();
  // The condition's reads are attributed to the binding being judged rather than to a rule, so
  // the three marks are what separate a refusal from an unfilled input and a server handoff,
  // `RULES-2.1.1`.
  const denialMark = state.reader.readMark();
  const missingMark = state.reader.missingMark();
  const deferredMark = state.reader.deferredMark();
  const { status, raised } = outcomeOf(state, option.availableWhen);
  const deferred = state.reader.deferredSince(deferredMark);
  if (status === 'UNKNOWN' && !raised) {
    const refused = state.reader.deniedSince(denialMark, undefined).length > 0;
    // A condition this device may never read is not a code it may refuse: no respondent action
    // decides it, so the option is left available and states no reason or open question
    // (`RULES-7.1.1`). A condition that also read an unfilled input stays undetermined, and one
    // that read a value the server holds keeps the handoff the redacted input is.
    if (refused && !state.reader.missingSince(missingMark) && !deferred) return undefined;
  }
  if (status === 'PASS') return undefined;
  if (status !== 'FAIL') {
    return {
      code: option.code,
      kind: 'undetermined',
      cause: deferred ? 'deferred' : causeOf(status),
    };
  }
  const at = `$.fields.${field.fieldId}.options[${String(index)}]`;
  const params = paramsOf(state, option.unavailableParams, { at: `${at}.unavailableParams` });
  const alternatives = holdsOption(field, option.code, held)
    ? evaluateSuggestions(state, option.suggests ?? [], statedRowKey(state))
    : { suggestions: [] };
  const messageKey = resolvedMessageKey(
    option.unavailableMessageKey,
    option.unavailableWithheldMessageKey,
    params,
  );
  return {
    code: option.code,
    kind: 'unavailable',
    ...(messageKey === undefined ? {} : { messageKey }),
    ...paramsMembers(params),
    ...(alternatives.suggestions.length === 0 ? {} : { suggestions: alternatives.suggestions }),
  };
}

/** Whether the record holds one declared option's code at the binding being evaluated. */
function holdsOption(
  field: CompiledField,
  code: string | number,
  held: readonly WireValue[],
): boolean {
  const value = optionCodeValue(field, code);
  return held.some((candidate) => sameWireValue(candidate, value));
}

/** The `UNKNOWN`/`DEFERRED` cause one undecided outcome states. */
function causeOf(status: Outcome): 'deferred' | 'unknown' {
  return status === 'DEFERRED' ? 'deferred' : 'unknown';
}

/** The outcome one availability condition decides, and whether an expression error caused it. */
interface AvailabilityOutcome {
  readonly status: Outcome;
  readonly raised: boolean;
}

/**
 * The outcome one availability condition decides, with the fail-safe answers stated here.
 *
 * A thrown expression, a non-boolean result, an absent read and a read of a value this device may
 * not state are all `UNKNOWN`: the option is not known to be available, and an undecided condition
 * is never turned into an availability the record cannot support. `raised` keeps a refusal observed
 * elsewhere in the expression from misclassifying an engine error as an access-only outcome.
 */
function outcomeOf(state: EvaluationState, node: ExprNode): AvailabilityOutcome {
  return withScopedDelivery(state, () => {
    const mark = state.reader.taintMark();
    const binderMark = state.evaluator.binderDeliveryMark();
    try {
      const status = state.evaluator.statusOf(state.evaluator.evaluate(node));
      // A row scope outlives the reader read that built it, so a revoked member a lifted read
      // delivered is only visible to the binder's own stream. Either answer is a value *delivery*
      // withholds — a `write_only` value this session wrote is delivered, so it still decides
      // (`[ACCESS-1.3.1]`) — and an availability condition on a withheld one decides nothing.
      return {
        status:
          state.reader.deliveryTaintedSince(mark).length > 0 ||
          state.evaluator.touchedBinderDelivery(binderMark)
            ? 'UNKNOWN'
            : status,
        raised: false,
      };
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      return { status: 'UNKNOWN', raised: true };
    }
  });
}

/** The wire values one binding holds, after the writers produced theirs. */
function heldValuesOf(
  state: EvaluationState,
  ref: FieldRef,
  row: { readonly scope: RowScope; readonly path: readonly string[] } | undefined,
): readonly WireValue[] {
  if (row !== undefined) {
    const value = decidedValue(row.scope.elements[row.scope.index], row.path);
    return value === undefined || value === null ? [] : isWireArray(value) ? value : [value];
  }
  try {
    const value = decidedValue(state.reader.read(state.reader.declarationPathOf(ref.fieldId)), []);
    return value === undefined || value === null ? [] : isWireArray(value) ? value : [value];
  } catch (error) {
    // The derived field states a declaration refusal as `invalidOption`. Availability must not
    // turn that tolerant read into a throw before the refusal reaches readiness.
    if (!(error instanceof AxiomError)) throw error;
    return [];
  }
}

/** The wire value one evaluated operand states, walking `path` into it; `undefined` if undecided. */
function decidedValue(
  evaluated: Evaluated | undefined,
  path: readonly string[],
): WireValue | undefined {
  if (evaluated?.kind !== 'value' || isUndetermined(evaluated.value)) return undefined;
  let current: WireValue | undefined = evaluated.value;
  for (const segment of path) {
    const members: Readonly<Record<string, WireValue>> | undefined =
      current === undefined ? undefined : wireMembers(current);
    current = members?.[segment];
  }
  return current;
}
